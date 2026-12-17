import {Vector4,WebGLRenderTarget} from 'three';
import {passTarget} from './context.js';

const pending=new WeakSet();

// Leave native quality intact if even one native sample fits. Estimate a
// constant cost and a cost proportional to the active raster area.
function fit(budget,headroom,area,[first,small,last]){
  const lower=Math.min(first,last);
  if(lower<=budget.ms)return {status:'fits'};
  if(small>=lower*.9)return {status:'flat'};
  // A single slow sample must not double the estimated load.
  const native=Math.min(lower*1.2,(first+last)/2);
  const fixed=Math.max(0,(small-area*native)/(1-area));
  const fraction=(budget.ms*(1-headroom)-fixed)/(native-fixed);
  const scale=Math.max(budget.min,Math.floor(budget.scale*Math.sqrt(Math.max(0,fraction))*100)/100);
  return {status:'scaled',scale,fixedMs:fixed}
}

function ready(gl,query,signal,deadline,stale,doc){
  return new Promise((resolve,reject)=>{
    let raf,timer;
    function done(status,error){
      clearTimeout(timer);
      if(raf!==undefined)cancelAnimationFrame(raf);
      signal?.removeEventListener('abort',cancel);
      doc?.removeEventListener('visibilitychange',hide);
      if(error!==undefined)reject(error);else resolve(status)
    }
    function cancel(){done(null,signal.reason)}
    function hide(){if(doc.hidden)done('stale')}
    function poll(){
      try{
        if(gl.isContextLost())return done('lost');
        if(stale())return done('stale');
        if(performance.now()>=deadline)return done('timeout');
        if(gl.getQueryParameter(query,gl.QUERY_RESULT_AVAILABLE))return done('ready');
        raf=requestAnimationFrame(poll)
      }catch(error){done(null,error)}
    }
    signal?.addEventListener('abort',cancel,{once:true});
    doc?.addEventListener('visibilitychange',hide);
    timer=setTimeout(()=>done('timeout'),Math.max(0,deadline-performance.now()));
    poll()
  })
}

// Time of the LensPass chain per pixel on integrated graphics. The probe cannot
// run the pass itself, because that would draw to the screen and start its history.
const POST_MS=3.2/2073600;

// Optional, before the first Stage frame. Rasterize only the scene. With a
// LensPass the probe uses the same target format and adds the pass as an estimate.
// Any other pass can bind the screen, own its viewport or advance history.
export async function preflight(stage,{headroom=.2,timeoutMs=1000,postMs,signal}={}){
  if(!(Number.isFinite(headroom)&&headroom>=0&&headroom<1&&Number.isFinite(timeoutMs)&&timeoutMs>0&&
    (postMs===undefined||Number.isFinite(postMs)&&postMs>=0)))
    throw RangeError('Invalid preflight options');
  signal?.throwIfAborted();
  const started=performance.now(),deadline=started+timeoutMs;
  const {renderer:r,budget,scene,camera,stats,width,height}=stage;
  const {scale,min,ms}=budget,epoch=stats.epoch;
  const {x:w,y:h}=stage.dimensions,pass=stage.pass,main=pass?passTarget(stage):null;
  // A render mode keeps the canvas at full size while the scene is drawn smaller.
  const {x:outW,y:outH}=stage.output?.x>0?stage.output:stage.dimensions;
  const post=pass?postMs??POST_MS*w*h:0;
  const samples=[];
  const result={startScale:scale,frameMs:ms,headroom,area:0,samples,postMs:post};
  const finish=status=>({...result,status,scale:stage.budget.scale,elapsedMs:performance.now()-started});
  const doc=stage.canvas.ownerDocument??globalThis.document;
  const busy=()=>stage.running||stage.disposed||stage.frame!==0||r.xr?.isPresenting||
    stage.hidden||stage.outside||doc?.hidden;
  if(stage.lost)return finish('lost');
  if(busy()||pending.has(r))return finish('busy');
  if(!stage.adaptive||scale<=min)return finish('fixed');
  if(!r.isWebGLRenderer||pass&&!main)return finish('unsupported');
  if(r.getRenderTarget()!==null)return finish('busy');
  const view=r.getViewport(new Vector4());
  if(r.getScissorTest()||view.x||view.y||view.z!==outW||view.w!==outH)return finish('unsupported');
  const gl=r.getContext();
  if(gl.isContextLost())return finish('lost');
  const matches=()=>gl.drawingBufferWidth===outW&&gl.drawingBufferHeight===outH;
  if(!matches())return finish('unsupported');
  const stale=()=>busy()||!matches()||stage.pass!==pass||stage.renderer!==r||stage.scene!==scene||
    stage.camera!==camera||stage.budget!==budget||stage.width!==width||stage.height!==height||
    !stage.adaptive||scale!==budget.scale||stats.epoch!==epoch||r.getRenderTarget()!==null;
  const ext=gl.getExtension('EXT_disjoint_timer_query_webgl2');
  if(!ext||gl.getContextAttributes()?.antialias||typeof requestAnimationFrame!=='function')return finish('unsupported');
  if(gl.getQuery(ext.TIME_ELAPSED_EXT,gl.CURRENT_QUERY))return finish('busy');
  if(gl.getParameter(ext.GPU_DISJOINT_EXT))return finish('disjoint');
  const x=Math.max(2,2*Math.round(w*min/scale/2)),y=Math.max(2,2*Math.round(h*min/scale/2));
  result.area=x*y/(w*h);
  if(result.area>.9)return finish('fixed');
  const {type,format,internalFormat}=main?.texture??{};
  const target=new WebGLRenderTarget(w,h,main?{type,format,internalFormat}:undefined);
  pending.add(r);
  try{
    // At most one probe in flight. Yield with the screen restored, and do
    // not queue another frame when a full-sized sample would miss the deadline.
    for(let i=0;i<3;i++){
      signal?.throwIfAborted();
      if(gl.isContextLost())return finish('lost');
      if(stale())return finish('stale');
      if(performance.now()+(samples[0]||0)>=deadline)return finish('timeout');
      if(i&&gl.getQuery(ext.TIME_ELAPSED_EXT,gl.CURRENT_QUERY))return finish('busy');
      const q=gl.createQuery();
      if(!q)return finish('unsupported');
      try{
        const small=i===1;
        target.viewport.set(0,0,small?x:w,small?y:h);
        target.scissor.copy(target.viewport);target.scissorTest=small;
        try{
          r.setRenderTarget(target);
          if(!i&&gl.checkFramebufferStatus(gl.FRAMEBUFFER)!==gl.FRAMEBUFFER_COMPLETE)return finish('unsupported');
          gl.beginQuery(ext.TIME_ELAPSED_EXT,q);
          try{r.render(scene,camera)}finally{if(!gl.isContextLost())gl.endQuery(ext.TIME_ELAPSED_EXT)}
        }finally{r.setRenderTarget(null)}
        signal?.throwIfAborted();
        if(gl.isContextLost())return finish('lost');
        gl.flush();
        const status=await ready(gl,q,signal,deadline,stale,doc);
        if(status!=='ready')return finish(status);
        signal?.throwIfAborted();
        if(gl.isContextLost())return finish('lost');
        if(stale())return finish('stale');
        if(gl.getParameter(ext.GPU_DISJOINT_EXT))return finish('disjoint');
        const time=gl.getQueryParameter(q,gl.QUERY_RESULT)*1e-6;
        if(!(time>0&&time<5000))return finish('invalid');
        samples.push(time);
        if(!i&&time+post<=ms)return finish('fits')
      }finally{gl.deleteQuery(q)}
    }
  }finally{pending.delete(r);target.dispose()}
  if(gl.isContextLost())return finish('lost');
  const choice=fit(budget,headroom,result.area,samples.map((time,i)=>time+post*(i===1?result.area:1)));
  if(choice.status==='scaled'){
    stage.quality(choice.scale,true);
    result.fixedMs=choice.fixedMs
  }
  return finish(choice.status)
}
