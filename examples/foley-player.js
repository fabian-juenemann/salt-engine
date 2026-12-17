import {SoundLibrary} from '../engine/sound-library.js';
import {ScoreSession} from '../engine/score-session.js';
import {AudioScope,WaveformCache} from '../engine/audio-scope.js';
import {AudioIdle} from '../engine/audio-controls.js';
import {limit} from './foley-score.js';

const canceled=()=>new DOMException('Abgebrochen','AbortError');
export class RoomAudio{
  constructor(data,url,{quiet=false,level=.65,refresh,onError}={}){
    this.data=data;this.url=url;
    this.quiet=quiet;this.level=level;this.muted=false;this.onError=onError;
    this.waveforms=new WaveformCache();
    this.transport=new ScoreSession(()=>this.unlock(),{bytes:limit,waveforms:this.waveforms,onPreview:refresh});
    this.disposed=false;this.high=0
  }
  async unlock(){
    if(this.disposed)throw canceled();
    if(!this.sounds){
      if(navigator.userActivation?.isActive===false)throw new DOMException('Ton in der Seite aktivieren','NotAllowedError');
      const Context=globalThis.AudioContext??globalThis.webkitAudioContext;
      if(!Context)throw Error('Dieser Browser unterstützt kein Web Audio.');
      let c;
      try{c=new Context({sampleRate:48000,latencyHint:'interactive'})}
      catch{c=new Context()}
      this.context=c;
      const master=c.createGain(),sink=c.createGain();
      master.channelCount=2;master.channelCountMode='explicit';
      master.gain.value=this.muted?0:this.level;
      sink.gain.value=this.quiet?0:1;
      master.connect(sink).connect(c.destination);
      this.scope=new AudioScope(master);this.master=master;
      this.sounds=new SoundLibrary(this.data,this.url,{context:c,output:master,bytes:limit,parallel:2,
        onError:error=>this.onError(error)})
    }
    if(this.idle)this.idle.wake();
    else this.sounds.mixer?.pause(false);
    const ok=await this.sounds.unlock();
    if(this.disposed)throw canceled();
    if(!ok)throw new DOMException('Auf die Wiedergabetaste drücken, um Ton zu aktivieren.','NotAllowedError');
    this.idle??=new AudioIdle(this.sounds.mixer,1500);
    return this.sounds
  }
  volume(value,muted){
    this.level=value;this.muted=muted;
    if(this.master)this.master.gain.setTargetAtTime(muted?0:value,this.context.currentTime,.009)
  }
  levels(spectrum=false){
    this.idle?.cancel();
    return this.scope?.pause(false).read(spectrum?0:undefined)??null
  }
  rest(){
    this.scope?.pause();
    if(this.idle&&!this.idle.pending&&!this.sounds.mixer.paused)this.idle.rest()
  }
  freeze(){
    this.idle?.cancel();this.scope?.pause();this.sounds?.mixer?.pause()
  }
  unload(ids){
    if(this.sounds)for(const id of ids)this.sounds.release(id)
  }
  report(){
    const s=this.sounds?.report()??{used:0,limit,reserved:0,assets:0,pending:0,leases:0,ownVoices:0,evictions:0};
    this.high=Math.max(this.high,s.used);
    return {...s,peak:this.high,count:s.assets}
  }
  dispose(){
    if(this.disposed)return;
    this.disposed=true;this.idle?.dispose();this.transport.dispose();
    this.sounds?.dispose();this.waveforms.clear();this.scope?.dispose();this.scope=null;this.master?.disconnect();
    this.context?.close().catch(()=>{})
  }
}
