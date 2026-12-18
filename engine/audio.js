import {Raycaster,Vector3} from 'three';
import {clamp,MiB,random} from './math.js';

function finite(n,min=0){
  if(!Number.isFinite(n)||n<min)throw RangeError('Invalid audio parameter');
  return n
}
function count(n,min=1){
  if(!Number.isInteger(n)||n<min)throw RangeError('Invalid audio limit');
  return n
}
const abort=()=>new DOMException('Audio load canceled','AbortError');
function glide(param,value,now,seconds=0,hold=0){
  finite(value);finite(seconds);
  const held=Number.isFinite(param.value)?param.value:value;
  if(param.cancelAndHoldAtTime)param.cancelAndHoldAtTime(now);
  else param.cancelScheduledValues(now);
  if(!seconds&&!hold){param.setValueAtTime(value,now);return}
  // Even an untouched parameter needs an explicit start point for a late fade.
  param.setValueAtTime(held,now);
  if(hold)param.setValueAtTime(held,now+hold);
  if(seconds)param.linearRampToValueAtTime(value,now+hold+seconds);
  else param.setValueAtTime(value,now+hold)
}

function dbToGain(db){return 10**(db/20)}

/** Measured voice-bus true-peak compressor preset (-6 dB, 2 dB knee, 20:1, 1 ms / 150 ms, +3.06 dB makeup). */
export const TRUE_PEAK_LIMITER_PRESET=Object.freeze({
  thresholdDb:-6,kneeDb:2,ratio:20,attack:.001,release:.15,makeupDb:3.06
});

function makeLimiterCurve(ceiling,samples=4096){
  const curve=new Float32Array(samples),knee=ceiling*.88,head=Math.max(1e-5,ceiling-knee);
  for(let i=0;i<samples;i++){
    const x=(i/(samples-1))*2-1,a=Math.abs(x),s=x<0?-1:1;
    if(a<=knee)curve[i]=x;
    else curve[i]=s*(knee+head*Math.tanh((a-knee)/head))
  }
  return curve
}

const limiterWorkletSource=`
class SaltTruePeakLimiter extends AudioWorkletProcessor {
  static get parameterDescriptors(){
    return [
      { name:'ceiling', defaultValue:0.89125, minValue:0.1, maxValue:1.0, automationRate:'k-rate' },
      { name:'release', defaultValue:0.06, minValue:0.005, maxValue:1.0, automationRate:'k-rate' }
    ];
  }
  constructor(options){
    super();
    const laSec=options?.processorOptions?.lookahead??0.005;
    this.delayLen=Math.max(16,Math.min(1024,Math.round(sampleRate*laSec)));
    this.bufL=new Float32Array(this.delayLen);
    this.bufR=new Float32Array(this.delayLen);
    this.histL=[0,0,0,0];this.histR=[0,0,0,0];
    this.idx=0;this.gain=1.0;this.hold=0;
  }
  _tp4(h,x){
    const y0=h[0],y1=h[1],y2=h[2],y3=x;
    h[0]=y1;h[1]=y2;h[2]=y3;
    let peak=Math.max(Math.abs(y1),Math.abs(y2));
    // Catmull-Rom 4x inter-sample peak estimation at t = 0.25, 0.5, 0.75
    for(let k=1;k<=3;k++){
      const t=k*0.25,t2=t*t,t3=t2*t;
      const v=0.5*((2*y1)+(-y0+y2)*t+(2*y0-5*y1+4*y2-y3)*t2+(-y0+3*y1-3*y2+y3)*t3);
      const a=Math.abs(v);
      if(a>peak)peak=a;
    }
    return peak;
  }
  process(inputs,outputs,params){
    const inp=inputs[0],out=outputs[0];
    if(!out||!out.length)return true;
    const outL=out[0],outR=out[1]||out[0];
    const inL=inp?.[0],inR=inp?.[1]||inL;
    const ceil=params.ceiling[0],relSec=params.release[0];
    const relCoef=Math.exp(-1/(sampleRate*relSec));
    const attCoef=Math.exp(-1/(sampleRate*Math.max(0.0005,this.delayLen/sampleRate*0.35)));
    const n=outL.length;
    if(!inL){outL.fill(0);if(outR!==outL)outR.fill(0);return true}
    for(let i=0;i<n;i++){
      const xL=inL[i],xR=inR[i];
      const tp=Math.max(this._tp4(this.histL,xL),this._tp4(this.histR,xR));
      const dL=this.bufL[this.idx],dR=this.bufR[this.idx];
      this.bufL[this.idx]=xL;this.bufR[this.idx]=xR;
      this.idx=(this.idx+1)%this.delayLen;
      const target=tp>ceil?ceil/tp:1.0;
      if(target<this.gain){
        this.gain=target+(this.gain-target)*attCoef;
        this.hold=this.delayLen;
      }else if(this.hold>0){
        this.hold--;
      }else{
        this.gain=1.0-(1.0-this.gain)*relCoef;
      }
      let oL=dL*this.gain,oR=dR*this.gain;
      if(oL>ceil)oL=ceil;else if(oL<-ceil)oL=-ceil;
      if(oR>ceil)oR=ceil;else if(oR<-ceil)oR=-ceil;
      outL[i]=oL;if(outR!==outL)outR[i]=oR;
    }
    return true;
  }
}
registerProcessor('salt-true-peak-limiter', SaltTruePeakLimiter);
`;

const workletRegistered=new WeakMap();
function ensureLimiterWorklet(ctx){
  if(!ctx?.audioWorklet||typeof Blob==='undefined'||typeof URL==='undefined')return Promise.resolve(false);
  let p=workletRegistered.get(ctx);
  if(p)return p;
  const blob=new Blob([limiterWorkletSource],{type:'application/javascript'});
  const url=URL.createObjectURL(blob);
  p=ctx.audioWorklet.addModule(url).then(()=>true,()=>false).finally(()=>URL.revokeObjectURL(url));
  workletRegistered.set(ctx,p);
  return p
}

// Check the bytes received, including responses without a reliable Content-Length.
async function readFile(url,signal,limit){
  const r=await fetch(url,{signal});
  if(!r.ok||!r.body)throw Error('Audio request failed ('+r.status+'): '+url);
  const reader=r.body.getReader(),chunks=[];
  let bytes=0;
  try{
    if(Number(r.headers.get('content-length'))>limit)throw RangeError(`Audio file "${url}" exceeds ${(limit/MiB).toFixed(1)} MiB buffer limit. Use mixer.stream() for long audio.`);
    for(;;){
      const {done,value}=await reader.read();
      if(done)break;
      bytes+=value.byteLength;
      if(bytes>limit)throw RangeError(`Audio file "${url}" exceeds ${(limit/MiB).toFixed(1)} MiB buffer limit. Use mixer.stream() for long audio.`);
      chunks.push(value)
    }
  }catch(e){await reader.cancel().catch(()=>{});throw e}
  const out=new Uint8Array(bytes);
  let i=0;for(const c of chunks){out.set(c,i);i+=c.length}
  return out.buffer
}

// Reuse PCM, never AudioBufferSourceNodes. Active voices pin their samples.
class Bank{
  constructor({bytes=256*MiB,parallel=6,maxPending=64,fileBytes=24*MiB}){
    this.limit=count(bytes,0);this.parallel=count(parallel);
    this.maxPending=count(maxPending);this.fileBytes=count(fileBytes);
    this.items=new Map();this.jobs=new Map();this.used=this.busy=this.evictions=0
  }
  get(key){
    const it=this.items.get(key);
    if(it){this.items.delete(key);this.items.set(key,it)}
    return it
  }
  put(key,buffer,url){
    if(this.items.has(key)||this.jobs.has(key))throw Error('Audio key already in use: '+key);
    const bytes=buffer?count(buffer.length*buffer.numberOfChannels*4):0;
    let free=this.limit-this.used;
    if(bytes>free){
      const drop=[];
      for(const [k,i] of this.items){
        if(i.refs||!i.bytes)continue;
        drop.push(k);free+=i.bytes;if(free>=bytes)break
      }
      if(bytes>free){
        const fmt=b=>(b/MiB).toFixed(1)+' MiB';
        throw RangeError(`Audio buffer budget exceeded while loading '${key}' (needs ${fmt(bytes)}, only ${fmt(free)} of ${fmt(this.limit)} free). Increase Mixer({ bytes }) or use mixer.stream() for long tracks.`);
      }
      for(const k of drop){this.remove(k);this.evictions++}
      if(drop.length){
        console.warn(`[Salt Mixer] Evicted ${drop.length} audio buffer(s) (${drop.join(', ')}) to fit '${key}' inside ${(this.limit/MiB).toFixed(0)} MiB budget -- raise Mixer({ bytes }) or use mixer.stream() for long tracks.`);
      }
    }
    this.items.set(key,{url,buffer,bytes,refs:0});this.used+=bytes
  }
  remove(key){
    const j=this.jobs.get(key);
    if(j){
      this.jobs.delete(key);j.controller.abort();
      for(const w of j.waiters)w.end(abort())
    }
    const it=this.items.get(key);
    if(it){this.used-=it.bytes;this.items.delete(key)}
  }
  async load(key,url,signal){
    if(signal?.aborted)throw abort();
    const item=this.get(key);
    let j=this.jobs.get(key);
    if(item||j){
      if((item&&(!item.buffer||item.url!==url))||(j&&j.url!==url))throw Error('Audio key already in use: '+key);
      if(item)return item.buffer
    }else{
      if(this.jobs.size>=this.maxPending)throw RangeError('Audio load queue full');
      j={url,controller:new AbortController(),waiters:new Set()};this.jobs.set(key,j)
    }
    return new Promise((resolve,reject)=>{
      const cancel=()=>{
        w.end(abort());
        if(!j.waiters.size)this.remove(key)
      };
      const w={end:(error,value)=>{
        j.waiters.delete(w);signal?.removeEventListener('abort',cancel);
        if(error)reject(error);else resolve(value)
      }};
      j.waiters.add(w);signal?.addEventListener('abort',cancel,{once:true});this.pump()
    })
  }
  pump(){
    for(const [k,j] of this.jobs){
      if(this.busy>=this.parallel)break;
      if(!j.running){j.running=true;this.busy++;this.run(k,j)}
    }
  }
  async run(key,j){
    const {signal}=j.controller;
    try{
      const data=await readFile(j.url,signal,this.fileBytes);
      if(signal.aborted)return;
      // Native decoding cannot be interrupted. Keep its slot until it settles.
      const buffer=await this.context.decodeAudioData(data);
      if(signal.aborted)return;
      this.jobs.delete(key);this.put(key,buffer,j.url);
      for(const w of [...j.waiters])w.end(null,buffer)
    }catch(error){
      if(this.jobs.get(key)===j)this.jobs.delete(key);
      for(const w of [...j.waiters])w.end(error)
    }finally{this.busy--;this.pump()}
  }
  clear(){
    for(const k of this.jobs.keys())this.remove(k);
    this.items.clear();this.used=0
  }
}

function point(v,p){
  if(v.matrixWorld){v.updateWorldMatrix(true,false);p.setFromMatrixPosition(v.matrixWorld)}
  else if(v.x!==undefined)p.copy(v);
  else p.fromArray(v);
  if(!Number.isFinite(p.x+p.y+p.z))throw TypeError('Expected a finite world position');
  return p
}
function xyz(o,prefix,p){
  o[prefix+'X'].value=p.x;o[prefix+'Y'].value=p.y;o[prefix+'Z'].value=p.z
}

class Voice{
  constructor(m,key,item,o,swap){
    this.m=m;this.key=key;this.item=item;this.streaming=item?!item.buffer:false;
    this.group=o.group??'sfx';this.speech=o.speech??this.group==='speech';
    this.priority=finite(o.priority??(this.speech?3:this.group==='music'?2:o.loop?1:0));
    this.volume=finite(o.volume??1);this.pitch=finite(o.pitch??1,.001);
    this.fadeIn=finite(o.fade??0);this.swap=swap;this.onEnded=o.onEnded;
    this.position=o.position;this.scaled=m.scaled.has(this.group);this.token=0;
    this.soundSpeed=o.soundSpeed!=null?finite(o.soundSpeed,0):0;
    this.airAbsorption=!!o.airAbsorption;
    this.delay=0;this._delayTimer=null;this._streamSlot=null;
    this._analyser=null;this._levelBuf=null;
    this._rateMuted=false;this._pendingOcclusion=o.occlusion;
    this.pendingLoad=!item;this._loadWaiter=null;
    this.active=true;this.started=this.stopping=false
  }
  _effectiveCutoff(){
    const c=this.m.context,hi=Math.min(20000,c.sampleRate*.48);
    const occ=this.occlusion??0;
    let hz=hi*(650/hi)**occ;
    if(this.airAbsorption&&this.world){
      const d=this.m.origin.distanceTo(this.world);
      const airHz=Math.max(1200,hi*Math.exp(-d*.0065));
      if(airHz<hz)hz=airHz
    }
    return hz
  }
  start(o,offset){
    const c=this.m.context,buffer=this.item.buffer;
    this.gain=c.createGain();this.gain.gain.value=this.fadeIn?0:this.volume;
    this._gate=c.createGain();this._gate.gain.value=1;
    this.gain.connect(this._gate);
    this._gate.connect(this.m.bus(this.group));
    if(buffer){
      this.source=c.createBufferSource();this.source.buffer=buffer;this.source.loop=!!o.loop;
      this.source.onended=()=>this.end(this.stopping?'stopped':'ended')
    }else{
      const slot=this._streamSlot=this.m._acquireStream();
      const a=this.media=slot.media;
      a.loop=!!o.loop;a.preservesPitch=false;
      a.onended=()=>this.end('ended');a.onerror=()=>this.fail(a.error);
      this.source=slot.source;
      if(a.src!==this.item.url){a.src=this.item.url}
      try{a.currentTime=offset||0}catch{}
      if(offset){
        a.onloadedmetadata=()=>{
          if(!a.duration||offset<a.duration)return;
          if(a.loop)a.currentTime=offset%a.duration;else this.end('ended')
        }
      }
    }
    this.rate(true);
    let output=this.source;
    if(this.position||this._pendingOcclusion!=null||this.airAbsorption){
      const f=this.filter=c.createBiquadFilter();
      f.type='lowpass';f.Q.value=-3;
      this.occlusion=clamp(finite(this._pendingOcclusion??0));
      f.frequency.value=this._effectiveCutoff();
      output=output.connect(f)
    }
    let delay=0;
    if(this.position){
      this.world=new Vector3();this.probe=o.probe!==false;
      const p=this.panner=c.createPanner();
      p.panningModel='equalpower';p.distanceModel='inverse';
      p.refDistance=finite(o.refDistance??1,.001);p.rolloffFactor=finite(o.rolloff??1);
      this.nextProbe=0;this.move();output=output.connect(p);
      if(this.soundSpeed>0){
        const d=this.m.origin.distanceTo(this.world);
        delay=clamp(d/this.soundSpeed,0,8)
      }
    }
    this.delay=delay;
    output.connect(this.gain);
    if(this.speech||o.meter)this._ensureAnalyser();
    if(buffer){
      const when=c.currentTime+delay;
      this.source.start(when,offset);
      this.begin(when)
    }else if(this.m.context.state==='running'&&!this.m.paused){
      if(delay>0.005){
        const tok=this.token;
        this._delayTimer=setTimeout(()=>{
          this._delayTimer=null;
          if(this.active&&!this.stopping&&tok===this.token&&!this.m.paused)this.wake()
        },Math.round(delay*1000))
      }else this.wake()
    }
  }
  move(){
    const p=point(this.position,this.world),a=this.panner;
    if(a.positionX)xyz(a,'position',p);else a.setPosition(p.x,p.y,p.z);
    if(this.airAbsorption&&this.filter&&this.m){
      glide(this.filter.frequency,this._effectiveCutoff(),this.m.context.currentTime,.04)
    }
  }
  get mediaTime(){return this.media?.currentTime??null}
  rate(initial=false){
    const m=this.m,r=this.pitch*(this.scaled?m.scale:1);
    const shouldMute=(m.offline&&m.paused)||r<=0.001;
    if(this._gate){
      const now=m.context.currentTime;
      if(shouldMute&&!this._rateMuted){
        this._rateMuted=true;
        glide(this._gate.gain,0,now,initial?0:.012)
      }else if(!shouldMute&&this._rateMuted){
        this._rateMuted=false;
        glide(this._gate.gain,1,now,initial?0:.015)
      }
    }
    if(this.media){
      if(shouldMute){if(!this.media.paused)this.sleep()}
      else{
        this.media.playbackRate=clamp(r,.25,4);
        if(this.started&&this.media.paused&&!m.paused&&m.context.state==='running')this.wake()
      }
    }else if(this.source){
      const eff=shouldMute?0:r;
      // A scheduled event at currentTime can round past the first k-rate
      // quantum. Set the intrinsic rate before starting a fresh buffer.
      if(initial&&!this.started)this.source.playbackRate.value=eff;
      else glide(this.source.playbackRate,eff,m.context.currentTime,initial?0:.025)
    }
  }
  _ensureAnalyser(){
    if(this._analyser||!this.gain||!this.m)return this._analyser;
    try{
      const an=this._analyser=this.m.context.createAnalyser();
      an.fftSize=1024;an.smoothingTimeConstant=.55;
      this._levelBuf=new Float32Array(an.fftSize);
      this._freqBuf=new Uint8Array(an.frequencyBinCount);
      this._vis={aa:0,E:0,I:0,O:0,U:0,PP:0,FF:0,SS:0,sil:1,level:0};
      this._prevLvl=0;
      // Tap dry source pre-panner/pre-occlusion so distant/behind-wall speech still drives facial lip-sync!
      (this.source||this.gain).connect(an);
      return an
    }catch{return null}
  }
  level(){
    if(!this.active||!this.started||!this.gain||!this.m||this.m.paused||this._rateMuted)return 0;
    const an=this._ensureAnalyser();
    if(!an)return 0;
    an.getFloatTimeDomainData(this._levelBuf);
    let sq=0;
    for(let i=0;i<this._levelBuf.length;i++)sq+=this._levelBuf[i]*this._levelBuf[i];
    return clamp(Math.sqrt(sq/this._levelBuf.length)*3.2,0,1)
  }
  /** Live zero-allocation spectral formant viseme weights ({ aa, E, I, O, U, PP, FF, SS, sil, level }). */
  visemes(){
    const out=this._vis??(this._vis={aa:0,E:0,I:0,O:0,U:0,PP:0,FF:0,SS:0,sil:1,level:0});
    const lvl=this.level();
    if(lvl<.025||!this._analyser||!this._freqBuf){
      out.aa=out.E=out.I=out.O=out.U=out.PP=out.FF=out.SS=0;out.sil=1;out.level=0;this._prevLvl=0;
      return out
    }
    const an=this._analyser,fb=this._freqBuf,sr=this.m.context.sampleRate||48000,binHz=sr/an.fftSize;
    an.getByteFrequencyData(fb);
    const band=(lo,hi)=>{
      const a=Math.max(1,Math.floor(lo/binHz)),b=Math.min(fb.length-1,Math.ceil(hi/binHz));
      let s=0;for(let i=a;i<=b;i++)s+=fb[i];
      return s/Math.max(1,(b-a+1)*255)
    };
    const low=band(100,320),f1lo=band(320,600),f1hi=band(600,1050),
      f2lo=band(1050,1750),f2hi=band(1750,2900),fric=band(3200,8500);
    const tot=low+f1lo+f1hi+f2lo+f2hi+fric+1e-5;
    const nLow=low/tot,nF1lo=f1lo/tot,nF1hi=f1hi/tot,nF2lo=f2lo/tot,nF2hi=f2hi/tot,nFric=fric/tot;
    const attack=Math.max(0,lvl-this._prevLvl);this._prevLvl=lvl;
    const blend=(prev,next)=>prev+(next-prev)*.45;
    out.SS=blend(out.SS,clamp(nFric*2.6*lvl,0,1));
    out.FF=blend(out.FF,clamp(nFric*1.4*(1-nF1hi)*lvl,0,1));
    out.PP=blend(out.PP,clamp(attack*3.2*(nLow+nF1lo),0,1));
    out.aa=blend(out.aa,clamp((nF1hi*1.9+nF2lo*1.1)*lvl,0,1));
    out.O=blend(out.O,clamp((nF1lo*1.6+nF1hi*.9)*(1-nF2hi)*lvl,0,1));
    out.U=blend(out.U,clamp((nLow*1.5+nF1lo*1.2)*(1-nF2lo-nF2hi)*lvl,0,1));
    out.E=blend(out.E,clamp((nF1lo+nF2hi*1.6)*lvl,0,1));
    out.I=blend(out.I,clamp((nLow+nF2hi*2.2)*(1-nF1hi)*lvl,0,1));
    out.sil=clamp(1-lvl*1.5,0,1);
    out.level=lvl;
    return out
  }
  // Promise completion from an earlier play must not defeat a newer pause or stop.
  wake(){
    if(!this.media||!this.media.paused||this.pending)return;
    const token=++this.token;this.pending=true;
    this.media.play().then(()=>{
      if(token===this.token){this.pending=false;this.begin()}
    },error=>{
      if(token!==this.token)return;
      this.pending=false;
      if(error.name!=='NotAllowedError')this.fail(error)
    })
  }
  sleep(){
    this.token++;this.pending=false;
    if(this._delayTimer){clearTimeout(this._delayTimer);this._delayTimer=null}
    this.media?.pause()
  }
  begin(atTime){
    if(this.started)return;
    this.started=true;
    const c=this.m.context,now=c.currentTime,when=Math.max(now,atTime??now),hold=Math.max(0,when-now);
    if(this.speech){this.m.say(1,hold);this._ensureAnalyser()}
    if(this.fadeIn)glide(this.gain.gain,this.volume,now,this.fadeIn,hold);
    // Keep the old track audible until its successor actually starts.
    if(this.swap){
      for(const v of this.m.voices)if(v!==this&&v.group===this.group)v.stop(this.fadeIn)
    }
  }
  fail(error){
    const m=this.m;this.end('error');m?.onError(error,this.key)
  }
  occlude(amount,seconds=.08){
    if(!this.active)return this;
    const x=clamp(finite(amount));
    this._pendingOcclusion=x;
    if(!this.filter)return this;
    if(this.occlusion!==x){
      this.occlusion=x;
      glide(this.filter.frequency,this._effectiveCutoff(),this.m.context.currentTime,seconds)
    }
    return this
  }
  fade(volume,seconds=.15){
    if(!this.active||this.stopping)return this;
    this.volume=finite(volume);
    if(this.gain)glide(this.gain.gain,volume,this.m.context.currentTime,seconds);
    return this
  }
  setVolume(volume,seconds=.05){return this.fade(volume,seconds)}
  /** Bind this voice directly to a makePerson() or actor lip-sync target. */
  speak(person){
    if(typeof person?.speak==='function'){
      this.speech=true;
      if(this.gain)this._ensureAnalyser();
      person.speak(this)
    }
    return this
  }
  stop(seconds=0){
    if(!this.active)return;
    if(this.pendingLoad||!finite(seconds)||!this.started){this.end('stopped');return}
    if(this.stopping)return;
    this.fade(0,seconds);this.stopping=true;
    const c=this.m.context,when=c.currentTime+seconds;
    if(this.media){
      // A context clock, so a pause also holds the deadline of a stream fade.
      const clock=this.clock=c.createConstantSource();clock.offset.value=0;
      clock.onended=()=>this.end('stopped');clock.start();clock.stop(when)
    }else if(this.source)this.source.stop(when)
  }
  end(reason){
    if(!this.active)return;
    this.active=false;
    const m=this.m;
    if(this._delayTimer){clearTimeout(this._delayTimer);this._delayTimer=null}
    if(this._loadWaiter){this._loadWaiter.cancel();this._loadWaiter=null}
    if(this.media){
      this.media.onended=this.media.onerror=this.media.onloadedmetadata=null;this.sleep();
      try{this.source?.disconnect()}catch{}
      if(this._streamSlot&&m)m._releaseStream(this._streamSlot);
      this._streamSlot=null
    }else if(this.source){
      this.source.onended=null;
      if(this.started)try{this.source.stop()}catch{}
      try{this.source.disconnect()}catch{}
    }
    if(this.clock){this.clock.onended=null;try{this.clock.stop()}catch{}this.clock.disconnect()}
    try{this.filter?.disconnect()}catch{}
    try{this.panner?.disconnect()}catch{}
    try{this._analyser?.disconnect()}catch{}
    try{this.gain?.disconnect()}catch{}
    try{this._gate?.disconnect()}catch{}
    if(this.item)this.item.refs--;
    m.voices.delete(this);if(this.streaming)m.streams--;
    if(this.speech&&this.started)m.say(-1);
    this.item=this.m=this.source=this.media=this.clock=this.filter=this.panner=this.gain=this._gate=this._analyser=this._levelBuf=this._freqBuf=this._vis=this.position=null;
    const done=this.onEnded;this.onEnded=null;
    if(done)queueMicrotask(()=>done(this,reason))
  }
}

const gestures=['pointerdown','mousedown','keydown','touchstart','touchend','click'];

export class Mixer{
  constructor(options={}){
    const {context,output,maxVoices=48,maxStreams=4,volume=1,scaledGroups=['sfx','world'],
      wetGroups=['sfx','world'],duck=.28,attack=.035,hold=.12,release=.32,
      limiter=true,limiterCeiling=-1,limiterLookahead=.005,limiterRelease=.06,
      voiceTrims=null,obstruction,maxProbes=3,probeInterval=.1,onError=console.warn}=options;
    this.maxVoices=count(maxVoices);this.maxStreams=count(maxStreams,0);
    this.duck=clamp(finite(duck));this.attack=finite(attack);this.hold=finite(hold);this.release=finite(release);
    this.obstruction=obstruction;this.maxProbes=count(maxProbes,0);this.probeInterval=finite(probeInterval);
    this.scaled=new Set(scaledGroups);this.wetGroups=new Set(wetGroups);this.onError=onError;
    if(context&&output&&output.context!==context)throw Error('Mismatched audio output');
    this.owns=!context&&!output;this.level=finite(volume);this.bank=new Bank(options);
    const c=this.context=this.bank.context=context??output?.context??new AudioContext({latencyHint:'interactive'});
    this.offline=typeof c.startRendering==='function';
    const dest=output??c.destination;
    this.master=c.createGain();this.master.gain.value=this.level;
    this.output=c.createGain();this.output.gain.value=1;
    this.output.connect(dest);
    this._inserts=[];this._masterDisconnected=false;this._warnedMasterDisconnect=false;
    this._rawMasterDisconnect=this.master.disconnect.bind(this.master);
    this.master.disconnect=(...args)=>{
      if(args.length===0&&!this.closed){
        this._masterDisconnected=true;
        if(!this._warnedMasterDisconnect){
          this._warnedMasterDisconnect=true;
          this.onError?.('[Salt Mixer] mixer.master.disconnect() detaches the built-in true-peak limiter and mixer.output capture tap (making captures read -120 dB). Use mixer.insert(node) instead.');
        }
      }
      return this._rawMasterDisconnect(...args)
    };
    this._limiterNodes=[];this._workletLimiter=null;
    const ceilingDb=Number.isFinite(limiterCeiling)?Math.min(0,Math.max(-24,limiterCeiling)):-1;
    const ceiling=dbToGain(ceilingDb);
    this.limiter={enabled:!!limiter,ceilingDb,ceiling,lookahead:finite(limiterLookahead),release:finite(limiterRelease),workletActive:false};
    this._tailNode=this.output;
    if(this.limiter.enabled){
      const comp=c.createDynamicsCompressor();
      comp.threshold.value=Math.max(-60,ceilingDb-2.5);
      comp.knee.value=2.5;comp.ratio.value=18;comp.attack.value=.002;comp.release.value=this.limiter.release;
      const shaper=c.createWaveShaper();
      shaper.curve=makeLimiterCurve(ceiling);
      shaper.oversample='4x';
      comp.connect(shaper);shaper.connect(this.output);
      this._limiterNodes=[comp,shaper];
      this._tailNode=comp;
      this._rewireMasterChain();
      // Upgrade to look-ahead true-peak AudioWorklet on live contexts while keeping the 4x shaper ceiling.
      if(!this.offline&&c.audioWorklet){
        ensureLimiterWorklet(c).then(ok=>{
          if(!ok||this.closed||!this.limiter.enabled||this._masterDisconnected)return;
          try{
            const node=new AudioWorkletNode(c,'salt-true-peak-limiter',{
              numberOfInputs:1,numberOfOutputs:1,outputChannelCount:[2],
              processorOptions:{lookahead:this.limiter.lookahead}
            });
            node.parameters.get('ceiling')?.setValueAtTime(ceiling,c.currentTime);
            node.parameters.get('release')?.setValueAtTime(this.limiter.release,c.currentTime);
            node.connect(shaper);
            this._tailNode=node;
            this._rewireMasterChain();
            try{comp.disconnect()}catch{}
            this._workletLimiter=node;
            this._limiterNodes=[node,shaper];
            this.limiter.workletActive=true
          }catch{/* Keep compressor + 4x WaveShaper fallback */}
        })
      }
    }else{
      this._rewireMasterChain()
    }
    this.music=c.createGain();this.music.connect(this.master);
    this.groups=new Map();this.voices=new Set();this.spatial=[];this.scale=1;this._warnedMissing=new Set();
    this._streamPool=[];this._voiceTrims=new Map();this._preDuckTimer=null;
    if(voiceTrims)this.setVoiceTrims(voiceTrims);
    this.origin=new Vector3();this.forward=new Vector3();this.up=new Vector3();
    this.streams=this.speaking=this.cursor=this.probes=0;this.closed=this.muted=this.paused=false;
    this.gesture=()=>{
      if(!this.paused&&(c.state!=='running'||this.streams||this.suspending))this.unlock().catch(this.onError)
    };
    this.state=()=>{
      if(c.state==='closed'){this.dispose();return}
      this.media(!this.paused&&c.state==='running')
    };
    if(!this.offline){
      c.addEventListener('statechange',this.state);
      if(typeof globalThis!=='undefined')(globalThis.__saltMixers??=new Set()).add(this);
    }
  }
  _rewireMasterChain(){
    if(this.closed||this._masterDisconnected)return;
    try{this._rawMasterDisconnect()}catch{}
    for(const item of this._inserts)try{item.out.disconnect()}catch{}
    let prev=this.master;
    for(const item of this._inserts){
      prev.connect(item.inp);
      prev=item.out
    }
    prev.connect(this._tailNode)
  }
  /** Insert an AudioNode or { input, output } effect pair cleanly before the built-in limiter & output tap. */
  insert(nodeOrPair,outputNode=null){
    this.check();
    const inp=nodeOrPair?.input??nodeOrPair;
    const out=outputNode??nodeOrPair?.output??nodeOrPair;
    if(!inp?.connect||!out?.connect)throw TypeError('mixer.insert expects an AudioNode or { input, output } pair');
    const entry={inp,out};
    this._inserts.push(entry);
    this._masterDisconnected=false;
    this._rewireMasterChain();
    return {
      remove:()=>{
        const idx=this._inserts.indexOf(entry);
        if(idx<0)return false;
        this._inserts.splice(idx,1);
        try{out.disconnect()}catch{}
        this._rewireMasterChain();
        return true
      }
    }
  }
  _acquireStream(){
    let slot=this._streamPool.find(s=>!s.inUse);
    if(!slot){
      const media=new Audio();
      media.preload='metadata';media.crossOrigin='anonymous';
      const source=this.context.createMediaElementSource(media);
      slot={media,source,inUse:false};
      this._streamPool.push(slot)
    }
    slot.inUse=true;
    return slot
  }
  _releaseStream(slot){
    if(slot)slot.inUse=false
  }
  check(){if(this.closed)throw Error('Mixer disposed')}
  arm(target=window){
    this.check();
    for(const event of gestures){
      this.target?.removeEventListener(event,this.gesture,true);
      target?.addEventListener(event,this.gesture,true)
    }
    this.target=target;return this
  }
  media(play){
    if(this.streams)for(const v of this.voices)if(v.media){if(play)v.wake();else v.sleep()}
  }
  async unlock(){
    this.check();
    if(this.paused)return false;
    if(this.offline)return true;
    const c=this.context,resume=c.state!=='running'||this.suspending?c.resume():null;
    // Keep HTMLMediaElement.play in the same gesture as context.resume.
    this.media(true);if(resume)await resume;
    return !this.closed&&!this.paused&&c.state==='running'
  }
  pause(flag=true){
    if(this.closed||this.paused===flag)return this;
    this.paused=flag;
    if(this.offline){
      for(const v of this.voices)v.rate(true);
      this.volume(this.level,0)
    }else if(flag){
      this.media(false);
      this.suspending=this.context.suspend().then(()=>{if(!this.paused&&!this.closed)this.gesture()})
        .catch(this.onError).finally(()=>{this.suspending=null})
    }else this.gesture();
    return this
  }
  async load(key,url,{signal}={}){
    this.check();return this.bank.load(key,String(url),signal)
  }
  add(key,buffer){
    this.check();
    if(typeof buffer?.getChannelData!=='function')throw TypeError('Expected an AudioBuffer');
    this.bank.put(key,buffer);return this
  }
  stream(key,url){
    this.check();
    if(this.offline)throw Error('Streaming requires a live AudioContext');
    this.bank.put(key,null,String(url));return this
  }
  has(key){return this.bank.items.has(key)}
  unload(key){
    for(const v of [...this.voices])if(v.key===key)v.stop();
    this.bank.remove(key);return this
  }
  bus(name){
    this.check();
    if(!this.groups.has(name)){
      const g=this.context.createGain();g.connect(name==='music'?this.music:this.master);
      if(this.room&&this.wetGroups.has(name))this.tap(name,g).connect(this.room);
      this.groups.set(name,g)
    }
    return this.groups.get(name)
  }
  tap(name,g){return name==='music'?this.music:g}
  say(delta,holdDelay=0){
    if(this._preDuckTimer){clearTimeout(this._preDuckTimer);this._preDuckTimer=null}
    this.speaking+=delta;
    const t=this.context.currentTime;
    if(!this.speaking)glide(this.music.gain,1,t,this.release,this.hold+holdDelay);
    else if(this.speaking===1&&delta>0)glide(this.music.gain,this.duck,t,this.attack,holdDelay)
  }
  /** Register per-clip loudness trims in dB (clamped to [-24, +24] dB). Accepts a plain object or Map. */
  setVoiceTrims(trims){
    this.check();
    this._voiceTrims.clear();
    const entries=trims instanceof Map?trims.entries():Object.entries(trims??{});
    for(const [k,db] of entries){
      if(Number.isFinite(db))this._voiceTrims.set(String(k),clamp(db,-24,24));
    }
    return this
  }
  /** Return the registered loudness trim in dB for `key` (0 if unset). */
  getVoiceTrim(key){return this._voiceTrims.get(String(key))??0}
  /** Duck music ahead of an incoming speech cue; releases after `hold` if no speech voice starts. */
  preDuck(seconds=.08,{level=this.duck,hold=Math.max(this.hold,.35)}={}){
    this.check();
    if(this._preDuckTimer){clearTimeout(this._preDuckTimer);this._preDuckTimer=null}
    const t=this.context.currentTime;
    glide(this.music.gain,clamp(finite(level)),t,finite(seconds));
    if(!this.offline&&!this.speaking){
      const waitMs=Math.max(10,Math.round((finite(seconds)+finite(hold))*1000));
      this._preDuckTimer=setTimeout(()=>{
        this._preDuckTimer=null;
        if(!this.closed&&!this.speaking)glide(this.music.gain,1,this.context.currentTime,this.release);
      },waitMs);
    }
    return this
  }
  volume(value,seconds=.015){
    this.check();this.level=finite(value);
    glide(this.master.gain,this.muted||this.offline&&this.paused?0:value,this.context.currentTime,seconds);
    return this
  }
  mute(flag=true,seconds=.015){this.muted=flag;return this.volume(this.level,seconds)}
  fade(group,level,seconds=.25){
    glide(this.bus(group).gain,level,this.context.currentTime,seconds);return this
  }
  // One short deterministic stereo response shared by all room sends.
  environment(wet,seconds=.18){
    this.check();const c=this.context,x=clamp(finite(wet));
    if(x&&!this.room){
      const n=Math.floor(c.sampleRate*.52),ir=c.createBuffer(2,n,c.sampleRate),next=random(117);
      for(let ch=0;ch<2;ch++){
        const a=ir.getChannelData(ch);
        for(let i=Math.floor(c.sampleRate*.016);i<n;i++)a[i]=(next()-.5)*Math.exp(-6*i/n)*12/Math.sqrt(n)
      }
      this.room=c.createConvolver();this.room.normalize=false;this.room.buffer=ir;
      this.wet=c.createGain();this.wet.gain.value=0;this.room.connect(this.wet).connect(this.master);
      for(const [name,g] of this.groups)if(this.wetGroups.has(name))this.tap(name,g).connect(this.room)
    }
    if(this.room&&this.wetness!==x){
      glide(this.wet.gain,x*.5,c.currentTime,seconds);this.wetness=x
    }
    return this
  }
  play(key,options={}){return this.launch(key,options,false)}
  crossfade(key,seconds=1,options={}){
    return this.launch(key,{group:'music',loop:true,...options,fade:seconds},true)
  }
  restart(key,options={}){
    for(const v of [...this.voices])if(v.key===key&&v.group===(options.group??'sfx'))v.stop();
    return this.play(key,options)
  }
  _evictFor(v){
    const full=v.streaming&&this.streams>=this.maxStreams;
    if(full||this.voices.size>=this.maxVoices){
      let victim;
      for(const w of this.voices){
        if(full&&!w.streaming||w.priority>v.priority)continue;
        if(!victim||w.priority<victim.priority)victim=w
      }
      if(!victim)return false;
      victim.end('stolen')
    }
    return true
  }
  launch(key,o,swap){
    this.check();
    const item=this.bank.get(key);
    const pendingJob=!item?this.bank.jobs.get(key):null;
    if(!item&&!pendingJob){
      if(!this._warnedMissing.has(key)){
        this._warnedMissing.add(key);
        this.onError?.(new Error(`Audio key "${key}" is not loaded (never registered, failed to decode, or evicted from bank).`),key);
      }
      return null;
    }
    if(!this.offline&&!this.paused&&this.context.state==='suspended'){
      try{this.context.resume?.().catch(()=>{})}catch{}
    }
    const trimDb=Number.isFinite(o.trimDb)?clamp(o.trimDb,-24,24):this.getVoiceTrim(key);
    const trimmedVol=trimDb!==0?(o.volume??1)*dbToGain(trimDb):o.volume;
    const optsBase=trimmedVol!==o.volume?{...o,volume:trimmedVol}:o;
    const opts0=optsBase.speaker?{...optsBase,speech:optsBase.speech??true}:optsBase;
    if(pendingJob){
      const opts={...opts0};
      const v=new Voice(this,key,null,opts,swap);
      if(opts.speaker)v.speak(opts.speaker);
      if(swap)for(const w of [...this.voices])if(w.group===v.group&&w.swap&&!w.started)w.stop();
      if(!this._evictFor(v))return null;
      this.voices.add(v);
      const w={
        end:(error)=>{
          v._loadWaiter=null;
          if(!v.active||v.stopping||this.closed)return;
          if(error){v.fail(error);return}
          const loaded=this.bank.get(key);
          if(!loaded){v.end('error');return}
          let offset=finite(opts.offset??0);
          if(loaded.buffer&&offset>=loaded.buffer.duration){
            if(!opts.loop){v.end('ended');return}
            offset%=loaded.buffer.duration
          }
          v.item=loaded;v.streaming=!loaded.buffer;v.pendingLoad=false;
          loaded.refs++;if(v.streaming)this.streams++;
          try{v.start(opts,offset)}catch(err){v.fail(err)}
        },
        cancel:()=>{pendingJob.waiters.delete(w)}
      };
      v._loadWaiter=w;
      pendingJob.waiters.add(w);
      return v
    }
    let offset=finite(o.offset??0);
    if(item.buffer&&offset>=item.buffer.duration){
      if(!o.loop)return null;
      offset%=item.buffer.duration
    }
    const v=new Voice(this,key,item,opts0,swap);
    if(swap)for(const w of [...this.voices])if(w.group===v.group&&w.swap&&!w.started)w.stop();
    if(!this._evictFor(v))return null;
    this.voices.add(v);item.refs++;if(v.streaming)this.streams++;
    try{v.start(opts0,offset)}catch(error){v.end('error');throw error}
    if(opts0.speaker)v.speak(opts0.speaker);
    return v
  }
  stopGroup(name,seconds=0){
    for(const v of [...this.voices])if(v.group===name)v.stop(seconds);
    return this
  }
  stopAll(){
    for(const v of [...this.voices])v.stop();
    glide(this.music.gain,1,this.context.currentTime);
    if(this.room){const ir=this.room.buffer;this.room.buffer=null;this.room.buffer=ir}
    return this
  }
  /** Wire spatial wall/door acoustic occlusion automatically via a pooled Three.js Raycaster. */
  setOcclusionMeshes(meshes,{maxOcclusion=.78,probeInterval=.1}={}){
    const list=Array.isArray(meshes)?meshes:(meshes?[meshes]:[]);
    if(!list.length){
      this.obstruction=null;
      for(const v of this.voices){
        if(v.occlusion){v.occlusion=0;if(v.filter)glide(v.filter.frequency,v._effectiveCutoff(),this.context.currentTime,.04)}
      }
      return this
    }
    const ray=new Raycaster(),dir=new Vector3(),hits=[];
    this.probeInterval=Math.max(.03,Number(probeInterval)||.1);
    this.obstruction=(listenerPos,sourcePos)=>{
      dir.subVectors(sourcePos,listenerPos);
      const dist=dir.length();
      if(dist<.15)return 0;
      dir.divideScalar(dist);
      ray.set(listenerPos,dir);ray.far=dist-.08;
      hits.length=0;
      ray.intersectObjects(list,true,hits);
      return hits.length?Math.min(1,maxOcclusion*(hits.length>1?1:.72)):0
    };
    return this
  }
  update(camera,scale=this.scale){
    if(this.closed)return this;
    const c=this.context,l=c.listener,changed=scale!==this.scale,list=this.spatial;
    this.scale=finite(scale);this.probes=0;list.length=0;
    if(camera){
      const p=point(camera,this.origin);
      const f=this.forward.setFromMatrixColumn(camera.matrixWorld,2).normalize().negate();
      const u=this.up.setFromMatrixColumn(camera.matrixWorld,1).normalize();
      if(l.positionX){xyz(l,'position',p);xyz(l,'forward',f);xyz(l,'up',u)}
      else{l.setPosition(p.x,p.y,p.z);l.setOrientation(f.x,f.y,f.z,u.x,u.y,u.z)}
    }
    for(const v of this.voices){
      if(v.pendingLoad)continue;
      if(changed&&v.scaled)v.rate();
      if(v.panner){v.move();if(v.probe)list.push(v)}
    }
    // Fair round-robin. Bound work even on a camera cut or a long frame.
    if(!this.paused&&this.obstruction){
      for(let i=0;i<list.length&&this.probes<this.maxProbes;i++){
        this.cursor%=list.length;const v=list[this.cursor++];
        if(!v.active||v.nextProbe>c.currentTime)continue;
        this.probes++;v.nextProbe=c.currentTime+this.probeInterval;
        const x=this.obstruction(this.origin,v.world,v);
        if(Number.isFinite(x))v.occlude(clamp(x))
      }
    }
    list.length=0;return this
  }
  report(){
    const b=this.bank;
    return {voices:this.voices.size,streams:this.streams,speaking:this.speaking,probes:this.probes,
      used:b.used,limit:b.limit,evictions:b.evictions,assets:b.items.size,loading:b.busy,pending:b.jobs.size,
      inserts:this._inserts.length,masterDisconnected:this._masterDisconnected,
      limiter:this.limiter.enabled?{ceilingDb:this.limiter.ceilingDb,workletActive:this.limiter.workletActive}:null}
  }
  dispose(){
    if(this.closed)return;
    if(this._preDuckTimer){clearTimeout(this._preDuckTimer);this._preDuckTimer=null}
    this.arm(null);this.closed=true;
    if(typeof globalThis!=='undefined')globalThis.__saltMixers?.delete(this);
    if(!this.offline)this.context.removeEventListener('statechange',this.state);
    for(const v of [...this.voices])v.end('disposed');
    for(const s of this._streamPool){
      try{s.media.pause()}catch{}
      try{s.source.disconnect()}catch{}
    }
    this._streamPool.length=0;
    this.bank.clear();for(const g of this.groups.values())g.disconnect();this.groups.clear();
    this.room?.disconnect();this.wet?.disconnect();this.room=this.wet=null;
    this.music.disconnect();
    try{this._rawMasterDisconnect()}catch{}
    for(const item of this._inserts)try{item.out.disconnect()}catch{}
    this._inserts.length=0;
    for(const n of this._limiterNodes)try{n.disconnect()}catch{}
    this._limiterNodes.length=0;this._workletLimiter=null;
    this.output.disconnect();
    if(this.owns&&this.context.state!=='closed')this.context.close().catch(this.onError)
  }
}
