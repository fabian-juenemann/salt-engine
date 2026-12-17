// An optional live instrument bus. Recipes occupy no PCM until prepared or played.
// It owns its Mixer, but never closes a supplied AudioContext.
import {Mixer} from './audio.js';
import {registerSounds} from './audio-preparation.js';
import {AudioScope} from './audio-scope.js';
import {RoomReverb,roomResponse} from './room.js';
import {Envelope,Rhythm} from './rhythm.js';
import {clamp} from './math.js';

export class SpatialInstrument{
  #limiter;#scope;#owns;#closed=false;#bank=new Map();#rooms=new Map();
  #phones=false;#warmed=false;#late;#idle;#clock;#tail=.19;#running=false;#asleep=false;#silent=true;
  constructor({context,output,rooms={},roomBytes,meters=false,binaural=false,maxLate=.045,idleAfter,...options}={}){
    this.#owns=!context&&!output;
    if(idleAfter!==undefined&&(!this.#owns||!Number.isFinite(idleAfter)||idleAfter<0))
      throw RangeError('Automatic suspension requires a dedicated context and a nonnegative delay');
    if(!Number.isFinite(maxLate)||maxLate<0)throw RangeError('Expected a nonnegative late offset');
    this.#late=maxLate;this.#idle=idleAfter;
    const c=this.context=context??output?.context??new AudioContext({latencyHint:'interactive'});
    this.meters=[];this.room=null;
    try{
      this.headphones(binaural);
      const limiter=this.#limiter=c.createDynamicsCompressor();
      limiter.threshold.value=-14;limiter.knee.value=5;limiter.ratio.value=8;
      limiter.attack.value=.003;limiter.release.value=.18;
      limiter.connect(output??c.destination);
      if(meters){
        this.#scope=new AudioScope(limiter,{fftSize:1024});
        this.meters=this.#scope.analysers.map(tap=>new Envelope({attack:.018,release:.12}).attach(tap))
      }
      this.mixer=new Mixer({...options,context:c,output:limiter});
      const limit=roomBytes??Math.max(2*1048576,24*c.sampleRate);
      let bytes=0;
      for(const [name,{wet=.26,...recipe}] of Object.entries(rooms)){
        if(!name||!Number.isFinite(wet)||wet<0||wet>1)throw RangeError('Expected a named room and a wet gain in [0,1]');
        const {duration}=roomResponse(recipe);
        bytes+=Math.ceil(c.sampleRate*duration)*8;
        if(bytes>limit)throw RangeError('Room impulses exceed roomBytes');
        this.#tail=Math.max(this.#tail,duration+.19);
        this.#rooms.set(name,{recipe,wet,ready:false})
      }
      if(this.#rooms.size)this.room=new RoomReverb(this.mixer,{groups:['sfx','score'],bytes:limit})
    }catch(error){this.dispose();throw error}
  }
  #check(){if(this.#closed||this.mixer?.closed)throw Error('SpatialInstrument disposed')}
  register(recipes,{render}={}){
    this.#check();
    if(!recipes||typeof recipes!=='object'||Array.isArray(recipes)||render!==undefined&&typeof render!=='function')
      throw TypeError('Expected named sound recipes and an optional renderer');
    const entries=Object.entries(recipes);
    for(const [key] of entries)if(!key||this.#bank.has(key)||this.mixer.has(key))throw Error('Missing or occupied sound key '+key);
    for(const [key,recipe] of entries)this.#bank.set(key,{recipe,render});
    return this
  }
  #build(key){
    if(this.mixer.has(key))return;
    const entry=this.#bank.get(key);
    if(!entry)throw RangeError('Unknown instrument key '+key);
    registerSounds(this.mixer,{[key]:entry.recipe},{render:entry.render})
  }
  prepare(keys=this.#bank.keys()){
    this.#check();
    if(typeof keys==='string')this.#build(keys);
    else for(const key of keys)this.#build(key);
    return this
  }
  enter(name,seconds=.16){
    this.#check();
    if(!Number.isFinite(seconds)||seconds<0||seconds>30)throw RangeError('Expected a room fade of 0 to 30 seconds');
    const item=this.#rooms.get(name);
    if(name!==null&&!item)throw RangeError('Unknown room '+name);
    if(item&&!item.ready){this.room.prepare(name,item.recipe);item.ready=true}
    this.room?.enter(name,seconds);
    if(item)this.room.wet(item.wet,seconds);
    return this
  }
  headphones(on){
    this.#check();
    // Start the optional HRTF kernel once. Do not change decaying voices.
    if(on&&!this.#warmed){
      this.context.createPanner().panningModel='HRTF';this.#warmed=true
    }
    this.#phones=!!on;return this
  }
  #cancel(){
    const clock=this.#clock;
    if(!clock)return;
    this.#clock=null;clock.onended=null;clock.stop();clock.disconnect()
  }
  #wake(){
    this.#cancel();
    this.#silent=false;this.#scope?.pause(false);
    if(this.#asleep){this.#asleep=false;this.mixer.pause(false)}
  }
  #rest(){
    if(this.#idle===undefined||this.#clock||this.#closed||this.#silent||this.#running||
       this.mixer.closed||this.mixer.paused||this.mixer.report().voices)return;
    // The final sample may still resonate. A silent deadline also pauses
    // when the device is interrupted, unlike a wall-clock timeout.
    const c=this.context,clock=this.#clock=c.createConstantSource();
    clock.offset.value=0;clock.connect(this.#limiter);
    clock.onended=()=>{
      if(this.#clock!==clock)return;
      this.#clock=null;clock.disconnect();
      if(this.mixer.closed||this.mixer.paused||this.#running||this.mixer.report().voices)return;
      this.#scope?.pause();this.#asleep=true;this.mixer.pause()
    };
    clock.start();clock.stop(c.currentTime+this.#tail+this.#idle)
  }
  running(on){
    this.#check();this.#running=!!on;
    if(on)this.#wake();else this.#rest();
    return this
  }
  play(key,{late=0,...options}={}){
    this.#check();
    if(!Number.isFinite(late))throw RangeError('Expected finite lateness');
    this.#build(key);this.#wake();
    if(late>0)options.offset=(options.offset??0)+clamp(late*(options.pitch??1),0,this.#late);
    if(this.#idle!==undefined){
      const ended=options.onEnded;
      options.onEnded=(voice,reason)=>{this.#rest();ended?.(voice,reason)}
    }
    const voice=this.mixer.play(key,options);
    if(this.#phones&&voice?.panner)voice.panner.panningModel='HRTF';
    if(!voice)this.#rest();
    return voice
  }
  fade(seconds){
    this.#check();
    this.mixer.stopGroup('sfx',seconds).stopGroup('score',seconds);
    return this
  }
  clear(){
    this.#check();this.#cancel();this.#silent=true;
    this.mixer.stopAll();this.room?.enter(null,0);this.#scope?.pause();
    for(const m of this.meters)m.reset();
    return this
  }
  dispose(){
    if(this.#closed)return;
    this.#closed=true;this.#cancel();
    this.room?.dispose();this.mixer?.dispose();
    for(const m of this.meters)m.dispose();
    this.#scope?.dispose();this.#limiter?.disconnect();
    this.#bank.clear();this.#rooms.clear();
    if(this.#owns&&this.context.state!=='closed')this.context.close().catch(()=>{})
  }
}

// Keep beat phase independent of tempo. The browser audio clock may advance
// farther than the physics step on a slow frame.
export class NoteLoop{
  #last;#clock;#length;#rate;#phase=0;#recording=false;
  constructor({length=8,bpm=96,onBeat,onStep,divisions=2,maxEvents=2,gate,onPulse}={}){
    if(!Number.isSafeInteger(length)||length<1)throw RangeError('Expected positive phrase length');
    this.#length=length;this.bpm=bpm;this.notes=[];
    this.rhythm=new Rhythm({bpm:60,divisions,maxEvents,gate,onPulse,
      onStep:e=>onStep?.(e,e.offset/this.#rate),
      onBeat:e=>onBeat?.(e,this.complete?this.notes[e.beat%length]:undefined,e.offset/this.#rate)})
  }
  get recording(){return this.#recording}
  get complete(){return this.notes.length===this.#length}
  get phase(){return this.#phase}
  get bpm(){return this.#rate*60}
  set bpm(value){
    if(!Number.isFinite(value)||value<=0)throw RangeError('Expected a positive tempo');
    this.#rate=value/60
  }
  resetClock(){this.#clock=this.#last=undefined;return this}
  seek(beat=0,includeAt=false){
    if(!Number.isFinite(beat)||beat<0)throw RangeError('Expected a nonnegative beat');
    this.rhythm.seek(beat,includeAt);this.#phase=beat;return this.resetClock()
  }
  clear(){
    this.#recording=false;this.notes.length=0;
    return this.seek(0,true)
  }
  begin(){this.clear();this.#recording=true;return this}
  record(note){
    if(!this.#recording)throw Error('Call begin before recording a phrase');
    this.notes.push(note);
    if(this.complete){
      // The final manually played note has already sounded.
      this.#recording=false;this.seek(this.#length-1)
    }
    return this.complete
  }
  advance(dt,now,context){
    if(this.#recording)return this;
    if(!Number.isFinite(dt)||dt<0)throw RangeError('Expected nonnegative elapsed seconds');
    if(context){
      const t=context.currentTime;
      if(!Number.isFinite(t))throw TypeError('Expected an audio clock');
      if(this.#clock===context)dt=Math.max(0,t-this.#last);
      this.#clock=context;this.#last=t
    }else this.resetClock();
    this.#phase+=dt*this.#rate;
    this.rhythm.advance(this.#phase,now);return this
  }
}
