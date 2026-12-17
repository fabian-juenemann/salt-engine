// Count completed draws, not callbacks scheduled by a browser. No render loop
// is started by this meter. Its owner decides when to read summary statistics.
const now=()=>performance.now();
const finite=v=>Number.isFinite(v)&&v>=0;
function distribution(out,data,n,sum){
  out.samples=n;
  if(!n)return;
  // Sort just the populated prefix of a reusable typed workspace.
  const a=data.subarray(0,n).sort();
  out.mean=sum/n;out.p50=a[Math.ceil(.50*n)-1];out.p95=a[Math.ceil(.95*n)-1];
  out.p99=a[Math.ceil(.99*n)-1];out.max=a[n-1]
}
const snapshot=d=>d.samples?{...d}:null;
function samples(size){
  return {dt:new Float64Array(size),cpu:new Float32Array(size)}
}
// Keep the left edge of the five-second window, excluding it for FPS.
function boundary(ring,start,end,t,span){
  while(start<end){
    const k=start+((end-start)>>>1),age=t-ring.dt[k%ring.dt.length];
    if(age>span||age===span&&span===1000)start=k+1;
    else end=k
  }
  return start
}
function pools(source){
  const result=[];
  const add=owner=>{
    const pool=owner?.pool??owner;
    if(pool&&typeof pool.report==='function'&&Number.isFinite(pool.reserved)&&Number.isFinite(pool.limit)){
      const r=pool.report();
      if(finite(r.used)&&finite(r.limit))result.push(r)
    }
  };
  if(source.pools)for(const item of source.pools)add(item);
  else if(source.stage?.handles)for(const item of source.stage.handles)add(item);
  return result
}

// For custom render loops only. Salt Stage already tracks delayed timer
// queries. A GPU sample is independent of CPU time and never a utilization.
class SparseQueries{
  constructor(gl){
    this.gl=gl;this.ext=gl?.getExtension?.('EXT_disjoint_timer_query_webgl2');
    this.busy=[];this.free=[];this.step=0;this.active=null;
    this.results=new Float64Array(4);this.count=0
  }
  begin(){
    const {gl,ext,busy,free}=this;this.count=0;
    if(!ext||this.active)return;
    if(gl.isContextLost()){this.dispose();return}
    if(this.step++%4)return;
    const target=ext.TIME_ELAPSED_EXT;
    // GPU_DISJOINT_EXT is context-wide and clears on read. Leave another
    // profiler's marker alone and drop overlapping samples.
    if(gl.getQuery(target,gl.CURRENT_QUERY)){if(busy.length)this.dispose();return}
    // Test availability before consuming the shared disjoint marker. One
    // disjoint check covers this ready prefix, even after a delayed batch.
    let ready=0;
    while(ready<busy.length&&gl.getQueryParameter(busy[ready],gl.QUERY_RESULT_AVAILABLE))ready++;
    if(ready&&gl.getParameter(ext.GPU_DISJOINT_EXT)){this.dispose();return}
    while(this.count<ready){
      const q=busy.shift();
      this.results[this.count++]=gl.getQueryParameter(q,gl.QUERY_RESULT)/1e6;
      free.push(q)
    }
    if(busy.length<4){
      this.active=free.pop()||gl.createQuery();
      if(this.active)gl.beginQuery(target,this.active)
    }
  }
  end(){
    if(!this.active)return;
    if(!this.gl.isContextLost()){
      this.gl.endQuery(this.ext.TIME_ELAPSED_EXT);
      this.busy.push(this.active)
    }
    this.active=null
  }
  dispose(){
    this.end();
    if(!this.gl?.isContextLost?.())for(const q of [...this.busy,...this.free])this.gl.deleteQuery(q);
    this.busy.length=this.free.length=0
  }
}

export class RenderMeter{
  constructor(source={},options={}){
    const {capacity=2048,clock=now,enabled=false}=options;
    if(!Number.isInteger(capacity)||capacity<60||capacity>65536)throw RangeError('Bad capacity');
    if(typeof clock!=='function')throw TypeError('Expected a clock in milliseconds');
    this.source=source;
    this.capacity=capacity;this.clock=clock;
    this.ring=this.workspace=null;
    this.enabled=false;this.disposed=false;this.reset();
    if(enabled)this.enable(true)
  }
  reset(){
    this.n=this.gpuCount=0;this.since=this.clock();this._cache=this.last=this.memory=null;this.cut()
  }
  cut(){
    // Drop an interrupted draw and the next interval only. Preserve the
    // preceding window and never classify an ordinary long frame as a pause.
    this.start=null;this.interrupted=this.n>0;
    const stage=this.source.stage;
    this._cursor(stage?.stats,stage?.frame);
    this.queries?.dispose()
  }
  enable(active=true){
    if(this.disposed||this.enabled===!!active)return;
    this.enabled=!!active;
    if(active)this.ring=samples(this.capacity);
    else this.ring=this.workspace=null;
    const s=this.source,stage=s.stage;
    if(!active){
      const owner=this._measured;this._measured=null;
      if(owner&&!owner.disposed){owner.measure=this.original;owner._syncTimer?.()}
      this.queries?.dispose();this.queries=null
    }else if(s.timer!==false){
      if(stage&&!stage.disposed&&!stage.renderer?.isCanvasRenderer){
        // Share Stage's existing timer, including adaptive quality samples.
        this._measured=stage;this.original=stage.measure;stage.measure=true;stage._syncTimer?.()
      }else if(!stage&&s.renderer?.isWebGLRenderer)this.queries=new SparseQueries(s.renderer.getContext())
    }
    this.reset()
  }
  begin(){
    if(!this.enabled||this.disposed)return;
    this.queries?.begin();
    this.start=this.clock()
  }
  end(){
    this.queries?.end();
    if(!this.enabled||this.disposed||this.start===null)return;
    const t=this.clock();
    this.frame(t-this.start,undefined,t);this.start=null;
    const q=this.queries;
    if(q)for(let i=0;i<q.count;i++)this._gpu(q.results[i])
  }
  stageFrame(){
    if(!this.enabled||this.disposed)return;
    const {stats,frame}=this.source.stage;
    const changed=stats!==this._stats||stats.epoch!==this._epoch;
    // Stage counts real draws independently of timing samples. A demand
    // frame after sleep has dt=0 and deliberately leaves stats.i unchanged.
    // An epoch can also change on resize without another draw. A restored
    // context can restart at the previous frame number after a cut.
    const restarted=changed&&(this.interrupted||stats!==this._stats||stats.i<this.lastCPU||stats.j<this.lastGPU);
    const repeat=Number.isSafeInteger(frame)&&(!frame||frame===this._draw&&!restarted);
    if(repeat&&!changed&&stats.j===this.lastGPU)return;
    if(!repeat){
      const cpu=stats.i>0&&(stats!==this._stats||stats.i!==this.lastCPU)?stats.cpu[(stats.i-1)%stats.capacity]:undefined;
      this.frame(cpu)
    }
    if(this.n&&stats.j>0&&(changed||stats.j!==this.lastGPU)){
      // invalidate() preserves the old rings but clears lastGpu. Avoid
      // importing old values from a resize, disjoint or context restoration.
      if(changed||!stats.gpu)this._gpu(stats.lastGpu);
      else for(let j=Math.max(this.lastGPU,stats.j-stats.capacity);j<stats.j;j++)
        this._gpu(stats.gpu[j%stats.capacity])
    }
    this._cursor(stats,frame)
  }
  _cursor(stats,frame){
    this._stats=stats;this._epoch=stats?.epoch;this._draw=frame;
    this.lastGPU=stats?.j||0;this.lastCPU=stats?.i||0
  }
  _gpu(ms){
    if(!(Number.isFinite(ms)&&ms>0&&ms<5000))return;
    const {ring,capacity}=this;
    // Independently bound delayed GPU samples. Each draw stores its starting
    // cursor so a batch can be retired without manufacturing extra frames.
    if(!ring.gpu){
      ring.gpu=new Float32Array(capacity);
      ring.base=new Uint32Array(capacity)
    }
    ring.gpu[this.gpuCount++%capacity]=ms
  }
  frame(cpuMS,gpuMS,time){
    if(!this.enabled||this.disposed)return;
    if(time===undefined)time=this.clock();
    if(!finite(time)||time<this.since||this.last!==null&&time<this.last)throw RangeError('Expected monotonic completed frame times');
    const ring=this.ring,i=this.n++%this.capacity;
    if(this.interrupted){
      (ring.cuts??=new Uint8Array(this.capacity))[i]=1;this.interrupted=false
    }else if(ring.cuts)ring.cuts[i]=0;
    ring.dt[i]=this.last=time;
    ring.cpu[i]=finite(cpuMS)?cpuMS:NaN;
    if(ring.base)ring.base[i]=this.gpuCount;
    if(gpuMS!==undefined)this._gpu(gpuMS)
  }
  inspect(){
    if(this.source.measureMemory){
      const mark=this.clock();
      const report=this.source.measureMemory();
      this.memory=report==null?null:{...report,measuredAt:mark,costMS:this.clock()-mark}
    }
    return this.memory
  }
  _summarize(start){
    const {capacity,ring,n,gpuCount}=this;
    const cache=this._cache??={frame:{},cpu:{},gpu:{}};
    if(cache.n===n&&cache.start===start&&cache.gpuCount===gpuCount)return cache;
    cache.n=n;cache.start=start;cache.gpuCount=gpuCount;
    const size=n-start;
    const nGPU=size&&gpuCount?Math.min(capacity,(gpuCount-ring.base[start%capacity])>>>0):0;
    let work=this.workspace;
    if(size&&(!work||work.dt.length<size)){
      const count=Math.min(capacity,Math.max(64,2**Math.ceil(Math.log2(size))));
      work=this.workspace=samples(count)
    }
    if(nGPU&&(!work.gpu||work.gpu.length<nGPU))
      work.gpu=new Float32Array(Math.min(capacity,Math.max(64,2**Math.ceil(Math.log2(nGPU)))));
    let previous=null,slow=0,nCPU=0,nDT=0,cpu=0,gpu=0,dt=0;
    for(let k=start,i=start%capacity;k<n;k++,i++){
      if(i===capacity)i=0;
      const time=ring.dt[i],c=ring.cpu[i];
      if(finite(c)){work.cpu[nCPU++]=c;cpu+=c}
      if(previous!==null&&!ring.cuts?.[i]){
        const delta=time-previous;
        if(delta>1000/30+.01)slow++;
        work.dt[nDT++]=delta;dt+=delta
      }
      previous=time
    }
    for(let k=0,i=(gpuCount-nGPU)%capacity;k<nGPU;k++,i++){
      if(i===capacity)i=0;
      const g=ring.gpu[i];work.gpu[k]=g;gpu+=g
    }
    cache.slow=slow;
    distribution(cache.frame,work?.dt,nDT,dt);
    distribution(cache.cpu,work?.cpu,nCPU,cpu);
    distribution(cache.gpu,work?.gpu,nGPU,gpu);
    return cache
  }
  read(t=this.clock()){
    if(!finite(t)||t<this.since||this.last!==null&&t<this.last)throw RangeError('Expected monotonic read time');
    const s=this.source,stage=s.stage,r=s.renderer??stage?.renderer,canvas=s.canvas??r?.domElement;
    const capacity=this.capacity,first=Math.max(0,this.n-capacity),since=this.enabled?t-this.since:0;
    const start=boundary(this.ring,first,this.n,t,5000);
    const second=this.n-boundary(this.ring,start,this.n,t,1000);
    const summary=this._summarize(start);
    const render=r?.info?.render,memory=r?.info?.memory;
    const idle=this.last===null?since>=1000:t-this.last>=1000;
    return {
      backend:s.backend??(r?.isCanvasRenderer?'Canvas 2D':r?.isWebGLRenderer?'WebGL 2':null),
      seconds:since/1000,frames:this.n,active:this.enabled,idle,
      fps:since<1000||first&&second>=this.capacity?null:second,
      frame:snapshot(summary.frame),slow:summary.slow,cpu:snapshot(summary.cpu),gpu:snapshot(summary.gpu),
      cap:stage?.pacer?.fps??s.cap??null,adaptive:stage?.adaptive??s.adaptive??null,
      targetMS:stage?.budget?.ms??null,scale:s.scale??stage?.budget?.scale??null,
      width:r?.isCanvasRenderer?(r.width??canvas?.width??null):stage?.dimensions?.x??canvas?.width??null,
      height:r?.isCanvasRenderer?(r.height??canvas?.height??null):stage?.dimensions?.y??canvas?.height??null,
      draws:render?.calls??null,triangles:render?.triangles??null,points:render?.points??null,
      programs:r?.info?.programs?.length??null,geometries:memory?.geometries??null,
      textures:memory?.textures??null,heapBytes:globalThis.performance?.memory?.usedJSHeapSize??null,
      pools:pools(s),memory:this.memory,drawScope:r?.info?.autoReset===false?'frame':'last pass'
    }
  }
  dispose(){
    if(this.disposed)return;
    this.enable(false);this.disposed=true;this.source={};this.memory=this._stats=null
  }
}
