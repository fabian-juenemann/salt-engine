import {BrowserLink} from './browser-link.js';

// Own a fresh canvas. A failed transfer or worker boot must leave the caller's
// existing DOM and any main-thread fallback canvas untouched.
export function openWorkerStage(parent,url,{initial,sample,onMessage,onError,signal,timeoutMs=10000,
  controls,hover,suspendOnBlur,offscreen=false}={}){
  return new Promise((resolve,reject)=>{
    signal?.throwIfAborted();
    const doc=parent?.ownerDocument,win=doc?.defaultView;
    if(!win||!(Number.isFinite(timeoutMs)&&timeoutMs>0))throw TypeError('Expected a DOM host and positive timeout');
    const canvas=doc.createElement('canvas');
    let worker,timer,link,resize,clip,channel,finish;
    let ready=false,closed=false,dirty=false,posted=false,pending=false;
    let x,y,width=parent.clientWidth,height=parent.clientHeight,blocked,holds=0;
    let outside=!!(offscreen&&win.IntersectionObserver);
    const done=new Promise(end=>{finish=end});
    const stop=()=>{
      clearTimeout(timer);
      if(worker){worker.onmessage=worker.onerror=worker.onmessageerror=null;worker.terminate();worker=null}
      finish()
    };
    const abort=()=>{if(!ready)reject(signal.reason);dispose()};
    function dispose(){
      if(closed)return done;
      closed=true;clearTimeout(timer);
      signal?.removeEventListener('abort',abort);doc.removeEventListener('visibilitychange',sync);
      link?.dispose();resize?.disconnect();clip?.disconnect();
      if(channel){channel.port1.onmessage=null;channel.port1.close();channel.port2.close()}
      canvas.remove();
      if(!ready){stop();resolve(null)}
      else{
        // Give Stage.dispose() a turn before terminating the dedicated worker.
        timer=setTimeout(stop,1000);
        try{worker.postMessage({type:'dispose'})}catch{stop()}
      }
      return done
    }
    function fail(error){
      if(closed){stop();return}
      dispose();resolve(null);onError?.(error)
    }
    function sync(){
      if(!ready||closed)return;
      const paused=!!(holds||outside||doc.hidden||!width||!height);
      if(paused===blocked&&(paused||x===width&&y===height))return;
      const resume=blocked&&!paused;
      blocked=paused;x=width;y=height;
      worker.postMessage({type:'view',blocked,width,height});
      if(!paused&&(dirty||resume&&sample))request()
    }
    function hold(){
      let held=true;holds++;sync();
      return ()=>{if(held){held=false;holds--;sync()}}
    }
    // Sample after DOM dispatch and Input handlers. While a worker is busy,
    // merge further changes into the next snapshot, without another rAF.
    function request(){
      if(closed)return;
      dirty=true;
      if(ready&&!blocked&&!posted&&!pending){posted=true;channel.port2.postMessage(null)}
    }
    function send(value,transfer){
      if(closed)throw Error('Worker stage disposed');
      worker.postMessage({type:'data',value},transfer)
    }
    function flush(){
      posted=false;
      if(closed||blocked)return;
      dirty=false;pending=true;
      try{worker.postMessage({type:'sample',value:sample?.(canvas)})}catch(error){fail(error)}
    }
    function mount(){
      clearTimeout(timer);
      channel=new win.MessageChannel();
      channel.port1.onmessage=flush;
      parent.append(canvas);
      link=new BrowserLink({canvas,continuous:!sample,remaining:0,request,hold},
        {controls,hover:sample?hover:false,suspendOnBlur});
      doc.addEventListener('visibilitychange',sync);
      resize=new win.ResizeObserver(([entry])=>{
        width=entry.contentRect.width;height=entry.contentRect.height;sync()
      });
      resize.observe(canvas);
      if(offscreen&&win.IntersectionObserver){
        clip=new win.IntersectionObserver(entries=>{outside=!entries.at(-1).isIntersecting;sync()});
        clip.observe(canvas)
      }
      ready=true;sync();
      resolve({canvas,request,send,hold,dispose,get suspended(){return blocked},get disposed(){return closed}})
    }
    try{
      if(!win.Worker||!win.MessageChannel||!win.ResizeObserver||!canvas.transferControlToOffscreen)
        throw new DOMException('Worker canvas unavailable','NotSupportedError');
      canvas.style.cssText='display:block;width:100%;height:100%';canvas.tabIndex=0;
      canvas.width=canvas.height=2;
      worker=new win.Worker(url,{type:'module'});
      worker.onerror=e=>{e.preventDefault();fail(Error(e.message||'Worker failed'))};
      worker.onmessageerror=()=>fail(Error('Worker message failed'));
      worker.onmessage=({data})=>{
        if(closed){if(data?.type==='closed'||data?.type==='error')stop();return}
        if(data?.type==='ready'&&!ready){try{mount()}catch(error){fail(error)}}
        else if(data?.type==='error')fail(Error(data.message));
        else if(data?.type==='event')onMessage?.(data.value);
        else if(data?.type==='ack'&&pending){pending=false;if(dirty)flush()}
      };
      signal?.addEventListener('abort',abort,{once:true});
      timer=setTimeout(()=>fail(Error('Worker stage startup timed out')),timeoutMs);
      const surface=canvas.transferControlToOffscreen();
      worker.postMessage({type:'boot',canvas:surface,width:width||2,height:height||2,initial},[surface])
    }catch(error){fail(error)}
  })
}

// Dedicated module worker entry point. Stage owns the only frame clock.
export function installWorkerStage(create){
  if(typeof document!=='undefined'||typeof self==='undefined')throw Error('Expected a dedicated worker');
  let stage,update,release,off,starting=false;
  const ack=()=>{off();off=null;self.postMessage({type:'ack'})};
  const emit=(value,transfer)=>self.postMessage({type:'event',value},transfer);
  const receive=async({data})=>{
    try{
      if(data.type==='boot'&&!starting){
        starting=true;
        if(typeof self.requestAnimationFrame!=='function')throw Error('Worker animation frames unavailable');
        const {canvas,width,height,initial}=data;
        ({stage,update}=await create({canvas,width,height,initial,emit}));
        if(stage.canvas!==canvas)throw Error('Stage must use the transferred canvas');
        release=stage.hold();stage.start();self.postMessage({type:'ready'})
      }else if(!stage)return;
      else if(data.type==='view'){
        if(data.blocked)release??=stage.hold();
        else{
          if(stage.width!==data.width||stage.height!==data.height)stage.resize(data.width,data.height);
          release?.();release=null
        }
      }else if(data.type==='sample'||data.type==='data'){
        if(data.value!==undefined)update?.(data.value);
        // The next sample gets a slot only when Stage consumes this one.
        // No per-frame task remains on an idle or continuously animated scene.
        if(data.type==='sample')off??=stage.use(ack);
        stage.request()
      }else if(data.type==='dispose'){
        self.removeEventListener('message',receive);stage.dispose();self.postMessage({type:'closed'})
      }
    }catch(error){self.postMessage({type:'error',message:error?.message??String(error)})}
  };
  self.addEventListener('message',receive)
}
