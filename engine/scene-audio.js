import {Vector3} from 'three';
import {AudioStartup} from './audio-preparation.js';
import {Score} from './score.js';
import {SoundLibrary} from './sound-library.js';

// Load only the metadata before a gesture. Hardware, decoding and the score
// are all deferred until set(true). Silent sessions own no audio resources.
export class SceneAudio{
  #options;#session;#pending;#enabled=false;#paused=false;#closed=false;#time=0;
  #events=[];#count=0;
  static async open(url,{signal,...options}={}){
    if(options.silent)return new SceneAudio(options);
    const res=await fetch(url,{signal,redirect:'error'});
    if(!res.ok)throw Error('Sound catalog unavailable ('+res.status+')');
    return new SceneAudio({...options,url:res.url||url,catalog:await res.json()})
  }
  constructor({camera,objects={},cues=[],duration=120,bpm=100,group='world',wet=.31,
    catalog={version:1,entries:[]},url=globalThis.document?.baseURI??globalThis.location?.href??'file:///',
    silent=false,eventTarget=globalThis.window??null,
    volume=.72,maxVoices=16,bytes=24*2**20}={}){
    if(!Number.isFinite(duration)||duration<=0)throw RangeError('Expected positive duration in seconds');
    if(!Array.isArray(cues)||typeof group!=='string'||!group)throw TypeError('Expected an array of cues and a bus name');
    if(!silent){
      this.#options={camera,objects,cues,duration,bpm,group,wet,catalog,url,eventTarget,bytes};
      this.#session=new AudioStartup({volume,maxVoices,wetGroups:[group],bytes})
    }
  }
  get enabled(){return this.#enabled}
  async set(on){
    const session=this.#session;
    if(!session||this.#closed||on&&this.#paused)return;
    this.#enabled=!!on;
    if(!on){
      if(session.cancel())this.#pending=null;
      session.value?.score?.pause();session.mixer?.mute(true,.2);return
    }
    const {catalog,url,wet,eventTarget,cues,objects,camera,bpm,duration,bytes}=this.#options;
    let library;
    const pending=this.#pending=session.start(async(m,{own,signal})=>{
      m.arm(eventTarget);
      if(!cues.length)return {library};
      const v=new Vector3(),p=new Float64Array(3),at=new Float64Array(3),right=new Float64Array(3),ear={at,right};
      const score=own(new Score(cues,{duration,bpm,bytes,
        position:id=>objects[id]?.getWorldPosition(v).toArray(p),
        listener:camera?()=>{
          camera.getWorldPosition(v).toArray(at);
          v.setFromMatrixColumn(camera.matrixWorld,0).toArray(right);return ear
        }:undefined}));
      await score.prepare(library,{signal});
      return {library,score}
    },{unlock:(m,{own})=>{
      m.environment(wet);
      library=own(new SoundLibrary(catalog,url,{mixer:m}));
      return library.unlock()
    }});
    try{
      await pending;
      if(pending!==this.#pending||!this.enabled)return;
      session.mixer.mute(false,.2);this.tick(this.#time)
    }catch(error){
      if(pending!==this.#pending)return;
      this.#enabled=false;this.#pending=null;session.reset();throw error
    }
  }
  play({sound,gain=.6,pitch=1,follow},time=this.#time){
    if(this.#closed)return;
    if(!this.#session){
      this.#count++;
      if(this.#events.length<8)this.#events.push({time:+time.toFixed(5),sound,gain,pitch,...(follow?{follow}:{})});
      return
    }
    if(!this.enabled||this.#paused)return;
    const pending=this.#pending;
    pending?.then(({library})=>{
      if(pending!==this.#pending||!this.enabled||this.#paused)return;
      const {group,objects}=this.#options;
      return library.play(sound.replace(/^sound\//,''),{group,pitch,volume:gain,
        position:follow?objects[follow]:undefined,refDistance:6,rolloff:.67})
    },()=>{}).catch(error=>{if(!this.#closed&&error.name!=='AbortError')console.warn(error)})
  }
  tick(time){
    const previous=this.#time;this.#time=time;
    const session=this.#session;
    if(!this.enabled||this.#paused||!session?.running)return;
    const {duration,group,camera}=this.#options,m=session.mixer,{score}=session.value;
    m.update(camera);
    if(score){
      const t=time%duration;
      if(score.paused||t<previous%duration)score.play(m.context,{time:t,output:m.bus(group)});
      else score.update(t)
    }
  }
  pause(flag=true){
    if(this.#closed||this.#paused===flag||!this.#session)return;
    this.#paused=flag;
    if(flag)this.#session.value?.score?.pause();
    this.#session.mixer?.pause(flag)
  }
  clear(){this.#events.length=this.#count=0}
  report(){
    const s=this.#session;
    if(!s)return {enabled:false,active:false,voices:0,cues:[],triggered:[...this.#events],triggerCount:this.#count};
    return {enabled:this.enabled,active:s.ready,voices:s.mixer?.report().voices??0,cues:s.value?.score?.report().active??[]}
  }
  dispose(){
    if(this.#closed)return;
    this.#closed=true;this.#enabled=false;this.#pending=this.#options=null;
    this.#session?.dispose();this.clear()
  }
}
