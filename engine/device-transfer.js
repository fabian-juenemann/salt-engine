import {resourceTextures,textureBytes} from './lifetime.js';
import {compileForTarget,passTarget} from './context.js';
import {primeShadows} from './prime-shadows.js';
import {MiB} from './math.js';

// Renderer property records change on disposal and context restoration.
// Keep no strong references to textures, renderers, or driver resources.
// compileAsync can finish while the lazy WEBGL program reflection is still
// pending. Resolve only the requested scene's programs and never keep them alive.
const reflected=new WeakSet();
function unresolved(renderer,root){
  const properties=renderer.properties,programs=new Set();
  if(!properties?.has)return programs;
  function collect(material){
    if(!material||!properties.has(material))return;
    const p=properties.get(material)?.currentProgram;
    if(p?.getUniforms&&p.getAttributes&&!reflected.has(p))programs.add(p)
  }
  root.traverse(o=>Array.isArray(o.material)?o.material.forEach(collect):collect(o.material));
  return programs
}
const submitted=new WeakMap(),speculative={preload:true};
function record(renderer,map){
  const image=map.image,p=renderer.properties;
  return map.version>0&&!map.isVideoTexture&&!map.isExternalTexture&&
    image&&!Array.isArray(image)&&image.complete!==false&&map.source?.dataReady!==false&&p?.has?.(map)
    ?p.get(map):null
}

// Three keeps old sampler values until the next material refresh. Collect
// current material slots through the regular visitor, and only supplement
// those with injected uniforms. The renderer owns the shared DFG lookup.
function liveTextures(renderer,root){
  const p=renderer.properties;
  if(!p?.has)return resourceTextures(renderer,root);
  const added={uniforms:[]};
  const properties={has:m=>p.has(m),get(m){
    const uniforms=p.get(m).uniforms,list=added.uniforms;
    list.length=0;
    for(const k in uniforms){
      const v=uniforms[k]?.value;
      if(!(v?.isTexture||Array.isArray(v))||k==='dfgLUT'||!Object.hasOwn(uniforms,k))continue;
      if(m.uniforms&&Object.hasOwn(m.uniforms,k))continue;
      if(Object.hasOwn(m,k)&&(m[k]===null||m[k]?.isTexture))continue;
      list.push(uniforms[k])
    }
    return added
  }};
  return resourceTextures({properties},root)
}

// Single producer, including startup before Stage.start(). For simultaneous
// producers use UploadQueue on the running Stage. Never block a visible draw.
export async function warmDevice(stage,root,budget,{
  camera,scene,target,signal,maxUploads=4,maxBytes=8*MiB,budgetMs=2,
  maxDeferrals=2,background=false,fences=true,yieldFrame,shadows,own,reflect=true
}={}){
  if(!(Number.isSafeInteger(maxUploads)&&maxUploads>0&&Number.isSafeInteger(maxBytes)&&maxBytes>0&&
    Number.isFinite(budgetMs)&&budgetMs>=0&&Number.isInteger(maxDeferrals)&&maxDeferrals>=0&&maxDeferrals<=8))
    throw RangeError('Invalid upload slice');
  const {renderer,canvas}=stage;
  if(!renderer?.initTexture||!root?.traverse)throw TypeError('Expected a WebGL stage and scene root');
  const limits=budget.limits,start=performance.now();
  const report={textures:0,reused:0,bytes:0,slices:0,yields:0,maxMs:0,peakBytes:0,peakMs:0,
    programs:0,depthVariants:0,reflectionMs:0,deferrals:0,fences:0,fenceChecks:0,fenceStalls:0,fenceFailures:0,totalMs:0};
  let pending,raf,lost=false,gl,carry;
  function check(){
    signal?.throwIfAborted();
    if(lost||stage.lost)throw Error('Graphics context lost');
    if(stage.disposed||budget.disposed||background&&(!budget.active||stage.paused||stage.hidden||stage.outside||stage.holds))
      throw new DOMException('Texture warmup cancelled','AbortError')
  }
  function abort(){pending?.(signal.reason)}
  function loss(){lost=true;pending?.(Error('Graphics context lost'))}
  // Keep cancellation live even while a hidden tab suspends animation frames.
  async function wait(task){
    check();
    try{
      await new Promise((resolve,reject)=>{
        pending=reject;
        if(task)Promise.resolve(task()).then(resolve,reject);
        else raf=requestAnimationFrame(()=>{raf=undefined;resolve()})
      });
      check()
    }finally{
      pending=undefined;
      if(raf!==undefined){cancelAnimationFrame(raf);raf=undefined}
    }
  }
  const pressed=compile=>background&&(!limits.workMS||!limits.uploadBytes||compile&&!limits.compiles);
  // Query completion only after a frame boundary and only when more work
  // follows a heavy submission. Timeout zero keeps the CPU free to draw.
  async function advance(bytes,nextBytes,remaining){
    let sync=carry,late=false,created=false;
    carry=null;
    if(!sync&&fences&&maxDeferrals&&bytes>=MiB){
      // A browser can need another task to publish completion. Allow two
      // slices before checking the first only if both fit the staging plan.
      const next=Math.max(nextBytes,Math.min(maxBytes,limits.uploadBytes));
      // Include retained decoder buffers, pending leases and handoff space.
      const overlap=(limits.bottleneck==='none'||limits.bottleneck==='unknown')&&
        bytes+next<=limits.streamBytes&&budget.canLoad('stream',bytes+next,speculative);
      if(!overlap||remaining>1){
        gl??=renderer.getContext?.();
        if(gl?.fenceSync&&gl.clientWaitSync&&gl.deleteSync){
          sync=gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE,0);
          if(sync){
            report.fences++;created=true;
            if(overlap){carry=sync;sync=null}
          }else{fences=false;report.fenceFailures++}
        }else fences=false
      }
    }
    try{
      // A stopped or on-demand stage may have no following draw to submit
      // this fence. Dispatch once at insertion, never on a polling retry.
      if(created&&(!stage.running||!stage.continuous||stage.paused||stage.hidden||stage.outside||stage.holds))
        gl.flush?.();
      for(let extra=bytes===undefined?1:0;extra<=maxDeferrals;extra++){
        if(extra)report.deferrals++;
        report.yields++;
        await wait(yieldFrame);
        if(sync){
          const status=gl.clientWaitSync(sync,0,0);
          report.fenceChecks++;
          late=status===gl.TIMEOUT_EXPIRED;
          if(late)report.fenceStalls++;
          else{
            if(status!==gl.ALREADY_SIGNALED&&status!==gl.CONDITION_SATISFIED){
              fences=false;report.fenceFailures++
            }
            gl.deleteSync(sync);sync=null
          }
        }
        if(!late&&!pressed(bytes===undefined&&camera))break
      }
    }finally{if(sync)gl.deleteSync(sync)}
    return late
  }
  check();
  signal?.addEventListener('abort',abort);
  canvas?.addEventListener('webglcontextlost',loss);
  try{
    let split=false;
    if(camera){
      if(maxDeferrals&&pressed(true)){
        const watched=target===undefined?passTarget(stage):target;
        let w=watched?.width,h=watched?.height,d=watched?.depth,error;
        function released(){
          // Three setSize also emits dispose. The resized target is valid.
          if(w!==watched.width||h!==watched.height||d!==watched.depth){
            w=watched.width;h=watched.height;d=watched.depth;return
          }
          error=new DOMException('Render target released before compilation','AbortError');
          if(target!==undefined)pending?.(error);
          else{
            // A pass can dispose and replace its main target in one turn.
            // If it still points at the released object, interrupt even a
            // suspended frame wait without cancelling a later operation.
            const stop=pending;
            queueMicrotask(()=>{if(stop===pending&&passTarget(stage)===watched)stop?.(error)})
          }
        }
        watched?.addEventListener?.('dispose',released);
        try{await advance()}finally{watched?.removeEventListener?.('dispose',released)}
        if(error&&(target!==undefined||passTarget(stage)===watched))throw error
      }
      if((shadows??renderer.shadowMap?.enabled)&&typeof own==='function'){
        // Driver links can outlive a hidden tab or a cancelled stream. The wait
        // rejects immediately. The in-flight pass owns its material until linked.
        const controller=new AbortController();
        let lease;
        try{
          await wait(async()=>{
            lease=await primeShadows(renderer,root,{camera,scene,
              target:target===undefined?passTarget(stage):target,signal:controller.signal});
            if(controller.signal.aborted){lease.dispose();lease=null}
          });
          if(lease.count)own(lease);
          report.depthVariants=lease.count
        }catch(e){controller.abort(e);lease?.dispose();throw e}
      }
      const frame=stage.frame;
      let end;
      await wait(()=>{
        const at=performance.now();
        // Three keys the program by light counts and shadow state. Only the
        // synchronous dispatch reads this flag. Never hold it across a frame.
        const shadow=renderer.shadowMap,was=shadow?.enabled;
        let job;
        try{
          if(shadow&&shadows!==undefined)shadow.enabled=!!shadows;
          job=compileForTarget(renderer,root,camera,scene,target===undefined?passTarget(stage):target)
        }finally{if(shadow&&shadows!==undefined)shadow.enabled=was}
        end=performance.now();
        const ms=end-at;
        split=ms>0&&ms>=Math.min(limits.workMS,budgetMs);
        budget.submitted(0,ms);
        return job
      });
      // Only synchronous work belongs to this CPU slice. Never bill the
      // asynchronous shader link as texture bandwidth or CPU time.
      split=split&&stage.frame===frame&&performance.now()-end<Math.min(4,(stage.pacer?.refresh||16)*.25)
      if(reflect){
        let cost=0;
        for(const p of unresolved(renderer,root)){
          if(background&&cost>=budgetMs&&cost>0){
            budget.submitted(0,cost);cost=0;report.yields++;await wait(yieldFrame)
          }
          check();
          if(p.isReady&&!p.isReady())continue;
          const before=performance.now();
          p.getUniforms();p.getAttributes();
          reflected.add(p);
          const ms=performance.now()-before;
          report.programs++;report.reflectionMs+=ms;cost+=ms
        }
        if(cost>0)budget.submitted(0,cost);
        split=split||cost>=budgetMs&&cost>0
      }
    }
    const textures=liveTextures(renderer,root);
    let slice=performance.now(),count=0,bytes=0,cost=0,late=false;
    function finish(){
      report.slices++;report.bytes+=bytes;report.textures+=count;
      report.peakMs=Math.max(report.peakMs,cost);report.peakBytes=Math.max(report.peakBytes,bytes);
      budget.submitted(bytes,cost)
    }
    for(const texture of textures){
      check();
      const prior=record(renderer,texture);
      if(prior&&submitted.get(prior)===texture.version){
        report.reused++;report.textures++;continue
      }
      if(!count&&!report.slices&&maxDeferrals){
        if(split){report.deferrals++;report.yields++;await wait(yieldFrame);slice=performance.now()}
        else if(!camera&&pressed()){await advance();check();slice=performance.now()}
      }
      let size=textureBytes(texture);
      if(count&&(late||count>=maxUploads||bytes+size>Math.min(limits.uploadBytes,maxBytes)||
        performance.now()-slice>=Math.min(limits.workMS,budgetMs))){
        finish();
        late=await advance(bytes,size,textures.size-report.textures);
        check();size=textureBytes(texture);
        count=bytes=cost=0;slice=performance.now()
      }
      // An indivisible foreground map can always progress alone. The caller
      // must reserve its resident memory and any retained decoded image.
      const version=texture.version,before=performance.now();
      renderer.initTexture(texture);
      const ms=performance.now()-before;
      const key=record(renderer,texture);
      if(key&&texture.version===version)submitted.set(key,version);
      count++;bytes+=size;cost+=ms;report.maxMs=Math.max(report.maxMs,ms)
    }
    check();
    if(count)finish();
    report.totalMs=performance.now()-start;
    return report
  }finally{
    if(carry)gl.deleteSync(carry);
    canvas?.removeEventListener('webglcontextlost',loss);
    signal?.removeEventListener('abort',abort)
  }
}
