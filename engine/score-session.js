import {Score} from './score.js';

const canceled=()=>new DOMException('Score session canceled','AbortError');

// One prepared edit and an independent catalog audition. The owner supplies
// the library, optional waveform cache and output graph.
export class ScoreSession{
  #source;#library;#bytes;#parallel;#peaks;#volume;#change;
  #pending;#listener;#revision;#current=null;#preview='';#closed=false;
  constructor(source,{bytes=24*1024**2,parallel=2,waveforms,previewVolume=.82,onPreview}={}){
    if(typeof source!=='function'&&typeof source?.unlock!=='function')throw TypeError('Expected a SoundLibrary or activation callback');
    if(!Number.isSafeInteger(bytes)||bytes<1||bytes>128*1024**2)throw RangeError('Expected a PCM budget up to 128 MiB');
    if(!Number.isInteger(parallel)||parallel<1||parallel>16)throw RangeError('Expected 1 to 16 concurrent acquisitions');
    if(!Number.isFinite(previewVolume)||previewVolume<0)throw RangeError('Invalid preview gain');
    if(onPreview!==undefined&&typeof onPreview!=='function')throw TypeError('Expected an onPreview callback');
    this.#source=source;this.#bytes=bytes;this.#parallel=parallel;
    this.#peaks=waveforms;this.#change=onPreview;this.#volume=previewVolume
  }
  get current(){return this.#current}
  get preview(){return this.#preview}
  get time(){return this.#current?.time??0}
  async #open(signal){
    signal.throwIfAborted();
    const library=typeof this.#source==='function'?await this.#source():this.#source;
    signal.throwIfAborted();
    if(!library.ready&&!await library.unlock())throw new DOMException('Activate audio in a user gesture','NotAllowedError');
    signal.throwIfAborted();return library
  }
  cancel(){this.#pending?.abort();this.#pending=null}
  stopPreview(){
    if(!this.#listener)return;
    const pending=this.#listener;
    this.#listener=null;this.#preview='';pending.abort();this.#change?.('')
  }
  stop(){
    this.cancel();this.stopPreview();this.#current?.pause()
  }
  clear(){
    this.stop();this.#current?.dispose();this.#current=this.#library=null;this.#revision=undefined
  }
  async listen(id){
    if(this.#closed)throw canceled();
    if(typeof id!=='string'||!id.trim())throw TypeError('Expected a sound id');
    if(this.#preview===id&&this.#listener){this.stopPreview();return null}
    this.stop();
    const ctl=this.#listener=new AbortController(),{signal}=ctl;
    const finish=()=>{
      if(this.#listener!==ctl)return;
      this.#preview='';this.#listener=null;this.#change?.('')
    };
    try{
      this.#preview=id;this.#change?.(id);
      const lib=await this.#open(signal);
      signal.throwIfAborted();
      const mode=lib.playbackMode(id);
      const voice=await lib.play(id,{mode,signal,group:'preview',volume:this.#volume,onEnded:finish});
      if(signal.aborted){voice.stop();throw canceled()}
      if(mode==='buffer'&&this.#peaks&&!this.#peaks.hasPCM(lib.get(id))){
        const lease=await lib.acquire(id,{signal});
        try{signal.throwIfAborted();this.#peaks.capture(lib.get(id),lease.buffer)}
        finally{lease.release()}
      }
      if(this.#listener===ctl)this.#change?.(id);
      return voice
    }catch(error){
      const cause=signal.aborted?signal.reason:error;
      ctl.abort();finish();throw cause
    }
  }
  async prepare(data,revision=data){
    if(this.#closed)throw canceled();
    this.cancel();this.stopPreview();
    const ctl=this.#pending=new AbortController(),{signal}=ctl;
    let next;
    try{
      const lib=await this.#open(signal);
      signal.throwIfAborted();
      if(this.#current&&!this.#current.disposed&&this.#library===lib&&Object.is(revision,this.#revision))return this.#current;
      next=new Score(data.cues,{duration:data.duration,bytes:this.#bytes});
      // Release old pins before borrowing the next set. A changed document
      // does not need enough RAM to hold two complete mixes at once.
      this.#current?.dispose();this.#current=this.#library=null;
      const onBuffer=this.#peaks?(id,buffer)=>{this.#peaks.capture(lib.get(id),buffer)}:undefined;
      await next.prepare(lib,{signal,parallel:this.#parallel,onBuffer});
      signal.throwIfAborted();
      this.#current=next;next=null;this.#library=lib;this.#revision=revision;
      return this.#current
    }catch(error){
      const cause=signal.aborted?signal.reason:error;
      ctl.abort();throw cause
    }
    finally{next?.dispose();if(this.#pending===ctl)this.#pending=null}
  }
  play(time=0){
    if(!this.#current)throw Error('Prepare a score before playback');
    this.stopPreview();
    const m=this.#library.mixer;
    this.#current.play(m.context,{time,output:m.bus('score')});
    return this
  }
  dispose(){
    if(this.#closed)return;
    this.#closed=true;this.#change=null;this.clear();this.#source=this.#peaks=null
  }
}
