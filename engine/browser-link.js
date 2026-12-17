// Event Timing omits continuous events and fast interactions. Match discrete
// input by event name and the original high-resolution timestamp so unrelated
// work on the page cannot become a canvas sample. Never retain DOM events.
function watchPaint(win,stage,signal,ready,notify){
  const Observer=win.PerformanceObserver;
  if(!Observer?.supportedEntryTypes?.includes('event'))return;
  const times=new Float64Array(32),names=new Array(32),ids=new Uint32Array(32);
  const targets=new WeakMap();
  let index=0,serial=0,epoch,observer,watching=false;
  function stop(){
    if(watching){watching=false;observer.disconnect();epoch=undefined}
  }
  try{
    observer=new Observer(list=>{
      for(const entry of list.getEntries()){
        if(!watching||epoch!==stage.stats.epoch||!ready()){stop();return}
        if(!Number.isFinite(entry.duration)||entry.duration<16)continue;
        let i=times.indexOf(entry.startTime);
        if(i<0)continue;
        const id=entry.target&&targets.get(entry.target);
        while(i>=0&&(names[i]!==entry.name||entry.target&&ids[i]!==id))
          i=times.indexOf(entry.startTime,i+1);
        if(i<0)continue;
        names[i]=null;
        notify(entry.duration,entry.name)
      }
    })
  }catch{return}
  signal.addEventListener('abort',stop,{once:true});
  watch.stop=stop;
  return watch;
  function watch(e){
    if(!observer||!e.isTrusted||e.type==='pointermove'||e.type==='wheel'||e.type==='change')return;
    if(!watching){
      try{observer.observe({type:'event',durationThreshold:16});watching=true}
      catch{observer.disconnect();observer=null;return}
    }
    if(epoch!==stage.stats.epoch){epoch=stage.stats.epoch;names.fill(null)}
    let id=targets.get(e.target);
    if(!id)targets.set(e.target,id=++serial);
    ids[index]=id;times[index]=e.timeStamp;names[index]=e.type;index=(index+1)&31
  }
}

// Stage owns timing, visibility and rendering. This adapter only supplies demand.
export class BrowserLink{
  constructor(stage,{controls=[],whileActive,onLatency,onPaint,suspendOnBlur,hover=true}={}){
    const canvas=stage.canvas,doc=canvas.ownerDocument,win=doc?.defaultView;
    if(!win||stage.disposed)throw TypeError('Expected a live Stage with a DOM canvas');
    if(onPaint!==undefined&&typeof onPaint!=='function')throw TypeError('Expected an onPaint callback');
    // Let embedded scenes draw before a user first focuses the frame.
    suspendOnBlur??=win===win.top;
    const controller=this._controller=new AbortController(),options={passive:true,signal:controller.signal};
    const on=(target,names,listener,opts=options)=>{
      for(const type of names.split(' '))target.addEventListener(type,listener,opts)
    };
    // The worker bridge supplies demand and holds but no running flag.
    let away=suspendOnBlur&&!doc.hasFocus(),gone=false,frozen=false,hidden=!!doc.hidden;
    const blocked=()=>hidden||away||gone||frozen||stage.paused||stage.hidden||stage.outside||stage.holds||stage.lost||stage.disposed;
    const ready=()=>stage.running!==false&&!blocked();
    const request=()=>{if(!stage.continuous&&!stage.remaining&&ready())stage.request()};
    const paint=onPaint&&watchPaint(win,stage,controller.signal,ready,onPaint);
    let epoch,stamp;
    const step=()=>{
      // A timing-only listener should not keep the camera update and task
      // loop active on frames with no input. Preserve reentrant requests.
      try{
        if(!ready()){epoch=undefined;paint?.stop();return}
        if(onLatency&&epoch===stage.stats.epoch){
          epoch=undefined;
          const ms=win.performance.now()-stamp;
          if(ms>=0)onLatency(ms)
        }
        if(!stage.continuous&&!stage.remaining&&whileActive?.())stage.request()
      }finally{
        if(!whileActive&&epoch!==stage.stats.epoch){this._off?.();this._off=null}
      }
    };
    const wake=onLatency||paint?event=>{
      if(!ready()){paint?.stop();return}
      paint?.(event);
      // One pre-render sample per frame from its first contributing event.
      if(onLatency&&epoch!==stage.stats.epoch){
        epoch=stage.stats.epoch;stamp=event.timeStamp;
        this._off??=stage.use(step)
      }
      if(!stage.continuous&&!stage.remaining)stage.request()
    }:request;
    const pointers=new Map(),capture={passive:true,capture:true},passive={passive:true};
    let locked=false,dragging=false,fallback=false,moving=false;
    // Keep global release handlers only during a drag. A missing capture must
    // still release when a contact ends over another element.
    const track=()=>{
      if(dragging!==!!pointers.size){
        dragging=!!pointers.size;
        const method=dragging?'addEventListener':'removeEventListener';
        win[method]('pointerup',release,capture);win[method]('pointercancel',release,capture)
      }
      let watch=false;
      for(const held of pointers.values())if(!held){watch=true;break}
      if(watch!==fallback){
        fallback=watch;
        const method=watch?'addEventListener':'removeEventListener';
        win[method]('pointermove',outside,capture);win[method]('pointerout',leave,capture)
      }
      if(!hover&&moving!==(locked||dragging)){
        moving=locked||dragging;
        canvas[moving?'addEventListener':'removeEventListener']('pointermove',move,passive)
      }
    };
    const clear=this._clear=()=>{
      paint?.stop();epoch=undefined;
      if(!whileActive&&this._off){this._off();this._off=null}
      if(pointers.size||locked){pointers.clear();locked=false;track()}
    };
    const release=e=>{
      if(pointers.delete(e.pointerId)){track();wake(e)}
    };
    const move=e=>{
      const drag=pointers.size&&pointers.has(e.pointerId);
      // The pointer can leave the window and return after a missed release.
      if(drag&&e.pointerType!=='touch'&&e.buttons===0)release(e);
      else if(hover||locked||drag)wake(e)
    };
    const outside=e=>{if(e.target!==canvas&&pointers.has(e.pointerId))move(e)};
    const leave=e=>{
      if(!e.relatedTarget&&pointers.get(e.pointerId)===false)release(e)
    };
    const lock=()=>{
      const active=(canvas.getRootNode?.()??doc).pointerLockElement===canvas;
      if(locked!==active){locked=active;track();request()}
    };
    const sync=()=>{
      if(away||gone||frozen){
        clear();this._release??=stage.hold()
      }else{this._release?.();this._release=null}
    };
    try{
      for(const target of controls)on(target,'input change',wake);
      on(canvas,'keydown keyup wheel',wake);
      if(hover){on(canvas,'pointermove',move);on(canvas,'pointerleave',request)}
      on(doc,'pointerlockchange',lock);lock();
      on(canvas,'pointerdown',e=>{
        if(blocked()){paint?.stop();return}
        pointers.set(e.pointerId,false);track();wake(e)
      });
      on(canvas,'gotpointercapture',e=>{
        if(pointers.has(e.pointerId)&&canvas.hasPointerCapture?.(e.pointerId)){
          pointers.set(e.pointerId,true);track()
        }
      });
      on(canvas,'lostpointercapture',e=>{
        if(!e.isTrusted||!e.buttons||locked)release(e);
        else if(pointers.has(e.pointerId)){pointers.set(e.pointerId,false);track()}
      });
      on(canvas,'focus',request);
      on(canvas,'blur',()=>{clear();request()});
      on(win,'blur',()=>{
        const drag=pointers.size||locked;
        clear();away=suspendOnBlur;sync();
        if(!away&&(drag||(canvas.getRootNode?.()??doc).activeElement===canvas))request()
      });
      if(suspendOnBlur)on(win,'focus',()=>{away=false;sync()});
      on(doc,'visibilitychange',()=>{hidden=!!doc.hidden;if(hidden)clear()});
      on(win,'pagehide',()=>{gone=true;sync()});
      on(win,'pageshow',()=>{gone=frozen=false;hidden=!!doc.hidden;away=suspendOnBlur&&!doc.hasFocus();sync()});
      on(doc,'freeze resume',e=>{frozen=e.type==='freeze';sync()});
      if(whileActive)this._off=stage.use(step);
      sync()
    }catch(error){this.dispose();throw error}
  }
  get suspended(){return !!this._release}
  dispose(){
    this._controller.abort();
    this._clear?.();this._clear=null;
    this._off?.();this._off=null;
    this._release?.();this._release=null
  }
}

export {browserSettled} from './browser-settled.js';
