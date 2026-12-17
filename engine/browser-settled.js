// A single warmup boundary. Unlike a frame-based timeout, the deadline and
// abort handlers can settle even when the browser stops delivering frames.
export async function browserSettled(renderer,{signal,timeout=4000}={}){
  if(signal?.aborted)throw signal.reason;
  const canvas=renderer.domElement,doc=canvas?.ownerDocument??globalThis.document;
  const win=doc?.defaultView??globalThis;
  if(doc?.hidden||!Number.isFinite(timeout)||timeout<=0||!win.requestAnimationFrame)return false;
  const gl=renderer.getContext?.();
  if(!gl?.fenceSync)return false;
  if(gl.isContextLost())throw Error('Graphics context lost');
  const fence=gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE,0);
  if(!fence)return false;
  let raf,timer,scope;
  try{
    gl.flush();
    const deadline=win.performance.now()+timeout;
    if(signal?.aborted)throw signal.reason;
    // WebGL requires a return to the event loop before a new fence can signal.
    return await new Promise((resolve,reject)=>{
      scope=new AbortController();
      const options={signal:scope.signal},stop=()=>resolve(false);
      const poll=()=>{
        raf=undefined;
        try{
          if(gl.isContextLost())throw Error('Graphics context lost');
          if(doc?.hidden||win.performance.now()>=deadline)return stop();
          const state=gl.clientWaitSync(fence,0,0);
          if(state===gl.WAIT_FAILED)return stop();
          if(state===gl.ALREADY_SIGNALED||state===gl.CONDITION_SATISFIED)return resolve(true);
          raf=win.requestAnimationFrame(poll)
        }catch(error){reject(error)}
      };
      signal?.addEventListener('abort',()=>reject(signal.reason),options);
      canvas?.addEventListener?.('webglcontextlost',()=>reject(Error('Graphics context lost')),options);
      doc?.addEventListener('visibilitychange',()=>{if(doc.hidden)stop()},options);
      doc?.addEventListener('freeze',stop,options);
      win.addEventListener?.('pagehide',stop,options);
      timer=win.setTimeout(stop,Math.max(0,deadline-win.performance.now()));
      raf=win.requestAnimationFrame(poll)
    })
  }finally{
    scope?.abort();
    if(raf!==undefined)win.cancelAnimationFrame(raf);
    if(timer!==undefined)win.clearTimeout(timer);
    gl.deleteSync(fence)
  }
}
