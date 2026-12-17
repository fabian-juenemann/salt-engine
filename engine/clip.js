// Capture the caller's own stage and, optionally, its Mixer master output.
// No device discovery, URL creation, downloads or server calls here.
const limit=20*1024**2;
const busy=new WeakSet();
function codec(Recorder,audio){
  for(const [type,video,sound] of [
    ['webm','vp8','opus'],['webm','vp9','opus'],['mp4','avc1.420028','mp4a.40.2'],
    ['webm'],['mp4']
  ]){
    const mime='video/'+type+(video?';codecs='+video+(audio?','+sound:''):'');
    if(Recorder.isTypeSupported(mime))return mime
  }
  return ''
}

export function clipSupport(canvas){
  const w=canvas?.ownerDocument?.defaultView;
  const R=w?.MediaRecorder;
  const ok=!!(w?.HTMLCanvasElement&&canvas instanceof w.HTMLCanvasElement&&
    typeof canvas.captureStream==='function'&&typeof R==='function'&&typeof R.isTypeSupported==='function');
  const video=ok?codec(R,false):'';
  const audio=video&&w.AudioContext?.prototype.createMediaStreamDestination?codec(R,true):'';
  return {supported:!!video,video,audio}
}
function valid(value,max){
  if(!(value>0&&value<=max&&Number.isSafeInteger(value)))throw RangeError('Invalid clip limit');
  return value
}
function failure(name,message){return new DOMException(message,name)}
function attempt(fn){try{fn()}catch{/* Already disconnected or inactive. */}}

// One job per canvas. Keep at most maxBytes in application-owned
// chunks. A partial container is discarded on any error or cancellation.
export class CanvasClip{
  constructor(canvas,{seconds=18,fps=30,maxBytes=limit,videoBitsPerSecond=5000000}={}){
    if(!(Number.isFinite(seconds)&&seconds>0&&seconds<=18))throw RangeError('Expected 0 < seconds <= 18');
    this.canvas=canvas;
    const options={seconds,fps:valid(fps,30),maxBytes:valid(maxBytes,limit),
      videoBitsPerSecond:valid(videoBitsPerSecond,8000000)};
    Object.defineProperty(this,'options',{value:Object.freeze(options),enumerable:true});
    this._job=null
  }
  get state(){return this._job?.state??'idle'}
  get bytes(){return this._job?.bytes??0}
  start(event,mixer){
    return new Promise((resolve,reject)=>{
      if(this._job||busy.has(this.canvas))throw failure('InvalidStateError','Canvas recording or stopping');
      const canvas=this.canvas,doc=canvas?.ownerDocument,win=doc?.defaultView;
      const {fps,seconds,maxBytes,videoBitsPerSecond}=this.options;
      const audio=mixer!=null;
      if(!event?.isTrusted||!event.currentTarget||win?.Event&&!(event instanceof win.Event)||
         !['click','pointerup','keydown','touchend'].includes(event.type)||
         win?.navigator?.userActivation?.isActive===false)
        throw failure('NotAllowedError','Start from a user gesture');
      const support=clipSupport(canvas),type=audio?support.audio:support.video;
      if(!type||!canvas.width||!canvas.height)throw failure('NotSupportedError','Canvas recording unavailable');
      if(doc.hidden)throw failure('InvalidStateError','Page hidden');
      if(audio&&(!mixer.master||mixer.closed||mixer.offline||!mixer.context.createMediaStreamDestination))
        throw failure('NotSupportedError','Expected a live Mixer');

      const {width,height}=canvas,chunks=[],listeners=new AbortController();
      const job=this._job={state:'recording',bytes:0};
      busy.add(canvas);
      let stream,source,sink,recorder,timer,start,duration,started=false,stopped=false,closing=false;
      const watch=(el,name,fn)=>el.addEventListener(name,fn,{signal:listeners.signal});
      const finish=(error,result=null)=>{
        if(this._job!==job||closing)return;
        closing=true;job.state='stopping';job.bytes=0;
        clearTimeout(timer);listeners.abort();chunks.length=0;
        const settle=()=>{
          if(this._job!==job)return;
          this._job=null;busy.delete(canvas);clearTimeout(timer);
          recorder?.removeEventListener('stop',settle);
          if(error)reject(error);else resolve(result)
        };
        // stop() sets state to inactive immediately, before the final
        // dataavailable and stop events. End the tracks now, but reject
        // another start on this canvas until the previous stop arrives.
        const wait=started&&!stopped;
        if(wait){
          recorder.addEventListener('stop',settle,{once:true});
          timer=setTimeout(settle,3000)
        }
        if(recorder&&recorder.state!=='inactive')attempt(()=>recorder.stop());
        if(sink)attempt(()=>source.disconnect(sink));
        for(const track of stream?.getTracks()??[])attempt(()=>track.stop());
        for(const track of sink?.stream.getTracks()??[])if(track.readyState!=='ended')attempt(()=>track.stop());
        if(!wait)settle()
      };
      job.cancel=()=>{if(closing)return false;finish();return true};
      job.stop=()=>{
        if(this._job!==job||job.state!=='recording')return;
        job.state='stopping';duration=(performance.now()-start)/1000;
        clearTimeout(timer);
        timer=setTimeout(()=>{stopped=true;finish(failure('TimeoutError','Encoder did not finish'))},3000);
        try{recorder.stop()}catch(error){finish(error)}
      };
      try{
        stream=canvas.captureStream(fps);
        if(!stream.getVideoTracks().length)throw failure('NotSupportedError','No canvas video track');
        if(audio){
          source=mixer.master;sink=mixer.context.createMediaStreamDestination();
          const track=sink.stream.getAudioTracks()[0];
          if(!track)throw failure('NotSupportedError','No mixer audio track');
          source.connect(sink);stream.addTrack(track)
        }
        recorder=new win.MediaRecorder(stream,{mimeType:type,videoBitsPerSecond,...(audio?{audioBitsPerSecond:96000}:{})});
        watch(doc,'visibilitychange',()=>{if(doc.hidden)finish()});
        watch(win,'pagehide',job.cancel);watch(canvas,'webglcontextlost',job.cancel);
        for(const track of stream.getTracks())watch(track,'ended',job.cancel);
        watch(recorder,'error',e=>finish(e.error||failure('EncodingError','Encoder failed')));
        watch(recorder,'dataavailable',e=>{
          if(!e.data?.size)return;
          if(canvas.width!==width||canvas.height!==height)
            return finish(failure('InvalidStateError','Canvas resized'));
          if(job.bytes+e.data.size>maxBytes)
            return finish(failure('QuotaExceededError','Clip exceeds byte limit'));
          chunks.push(e.data);job.bytes+=e.data.size
        });
        watch(recorder,'stop',()=>{
          stopped=true;
          if(doc.hidden||job.state!=='stopping')return finish();
          if(canvas.width!==width||canvas.height!==height)
            return finish(failure('InvalidStateError','Canvas resized'));
          if(!job.bytes)return finish(failure('EncodingError','Empty clip'));
          try{
            const mimeType=recorder.mimeType||chunks[0].type||type;
            const blob=new Blob(chunks,{type:mimeType});
            const extension=mimeType.toLowerCase().startsWith('video/mp4')?'mp4':'webm';
            finish(null,{blob,extension,mimeType,bytes:job.bytes,width,height,audio,duration})
          }catch(error){finish(error)}
        });
        start=performance.now();recorder.start(250);started=true;
        if(this._job===job)timer=setTimeout(job.stop,seconds*1000)
      }catch(error){finish(error)}
    })
  }
  stop(){
    if(this.state!=='recording')return false;
    this._job.stop();return true
  }
  cancel(){
    return this._job?.cancel()??false
  }
  dispose(){this.cancel();this.canvas=null}
}
