import {damp,smooth} from './math.js';

const clock=()=>performance.now()*.001;
function number(n){
  if(!Number.isFinite(n))throw RangeError('Expected finite time or level');
  return n
}
function positive(n){
  if(number(n)<=0)throw RangeError('Expected a positive value');
  return n
}
function integer(n){
  if(!Number.isSafeInteger(n)||n<1)throw RangeError('Expected a positive integer');
  return n
}
// Snap only numerical noise near grid boundaries, including negative offsets.
function snap(x){
  const n=Math.round(x);
  if(!Number.isSafeInteger(n))throw RangeError('Beat index out of range');
  return Math.abs(x-n)<1e-9?(n||0):x
}

export class BeatMap{
  constructor({bpm=120,beatsPerBar=4,offset=0}={}){
    this.bpm=positive(bpm);this.period=positive(60/bpm);
    this.beatsPerBar=integer(beatsPerBar);this.offset=number(offset)
  }
  seconds(beat){return number(this.offset+number(beat)*this.period)}
  beat(time){return snap((number(time)-this.offset)/this.period)}
  quantize(time,every=1,mode='ceil'){
    if(mode!=='ceil'&&mode!=='round'&&mode!=='floor')throw TypeError('Expected ceil, round or floor');
    return this.seconds(Math[mode](snap(this.beat(time)/positive(every)))*every)
  }
  at(time){
    const t=this.beat(time),beat=Math.floor(t),bar=Math.floor(beat/this.beatsPerBar);
    const beatInBar=beat-bar*this.beatsPerBar;
    return {beat,bar,beatInBar,phase:t-beat,barPhase:(beatInBar+t-beat)/this.beatsPerBar}
  }
}

// Optical pulses use real seconds, independent of tempo, seeks and time scaling.
// Share one gate between a score and a live analyser for a single visual output.
export class PulseGate{
  constructor(hz=2.5){this.gap=1/Math.min(3,positive(hz));this.last=-Infinity}
  trigger(now=clock()){
    if(number(now)-this.last<this.gap)return false;
    this.last=now;return true
  }
  value(now=clock()){
    const t=number(now)-this.last;
    if(t<=0||t>=.32)return 0;
    return t<.065?smooth(0,.065,t):1-smooth(.065,.32,t)
  }
}

export class Rhythm{
  constructor({map,divisions=1,maxEvents=64,gate=new PulseGate(),onStep,onBeat,onBar,onPulse,...tempo}={}){
    this.map=map??new BeatMap(tempo);this.gate=gate;
    this.divisions=integer(divisions);this.maxEvents=integer(maxEvents);
    this.onStep=onStep;this.onBeat=onBeat;this.onBar=onBar;this.onPulse=onPulse;
    this.version=0;this.pulse=0;this.seek(0,true)
  }
  seek(time,includeAt=false){
    const step=snap(this.map.beat(time)*this.divisions);
    this.next=Math.max(0,includeAt?Math.ceil(step):Math.floor(step)+1);
    this.time=time;this.count=this.dropped=0;this.version++;return this
  }
  // Absolute transport seconds. No accumulated delta drift and no event replay on a seek.
  advance(time,now=clock()){
    number(now);
    if(time<this.time){this.seek(time);this.pulse=this.gate.value(now);return this}
    const n=this.divisions,end=Math.floor(snap(this.map.beat(time)*n)),version=++this.version;
    const first=Math.max(this.next,end-this.maxEvents+1);
    this.dropped=first-this.next;this.count=0;this.time=time;this.next=Math.max(0,end+1);
    let latest;
    for(let i=first;i<=end;i++){
      const beat=Math.floor(i/n),bar=Math.floor(beat/this.map.beatsPerBar),at=this.map.seconds(i/n);
      const event={step:i,beat,bar,beatInBar:beat-bar*this.map.beatsPerBar,part:i%n,at,offset:Math.max(0,time-at)};
      this.count++;this.onStep?.(event);
      if(version!==this.version)return this;
      if(i%n)continue;
      this.onBeat?.(event);
      if(version!==this.version)return this;
      if(!event.beatInBar)this.onBar?.(event);
      if(version!==this.version)return this;
      latest=event
    }
    if(latest&&this.gate.trigger(now))this.onPulse?.(latest);
    this.pulse=this.gate.value(now);return this
  }
}

export class Envelope{
  constructor({attack=.025,release=.18,floor=.018,ratio=1.65,gate=new PulseGate(),onPulse}={}){
    this.attack=positive(attack);this.release=positive(release);this.floor=positive(floor);
    if(number(ratio)<=1)throw RangeError('Onset ratio must exceed one');
    this.ratio=ratio;this.gate=gate;this.onPulse=onPulse;this.reset()
  }
  reset(){
    this.rms=this.level=this.baseline=this.pulse=0;
    this.time=null;this.ready=true;this.triggered=false;return this
  }
  attach(node){
    this.detach();
    if(typeof node.getFloatTimeDomainData==='function')this.analyser=node;
    else{
      const a=node.context.createAnalyser();a.fftSize=512;
      node.connect(a);this.source=node;this.analyser=a
    }
    this.samples=new Float32Array(Math.min(this.analyser.fftSize,2048));return this
  }
  update(now=clock()){
    if(!this.analyser)throw Error('Attach an audio node or call sample() with PCM');
    this.analyser.getFloatTimeDomainData(this.samples);
    return this.sample(this.samples,now)
  }
  sample(samples,now=clock()){
    number(now);
    const dt=this.time===null?1/60:now-this.time;
    if(dt<0)throw RangeError('Use monotonic seconds for the envelope');
    this.time=now;
    let sum=0,squares=0;
    for(let i=0;i<samples.length;i++){
      const x=samples[i];sum+=x;squares+=x*x
    }
    // Remove DC and compare energy to a slower local baseline, with hysteresis.
    const n=samples.length||1,rms=Math.min(1,Math.sqrt(Math.max(0,squares/n-(sum/n)**2)));
    this.rms=Number.isFinite(rms)?rms:0;
    this.level=damp(this.level,this.rms,1/(this.rms>this.level?this.attack:this.release),dt);
    this.triggered=false;
    if(this.rms<Math.max(this.floor*.7,this.baseline*(1+.2*(this.ratio-1))))this.ready=true;
    if(this.ready&&this.rms>=Math.max(this.floor,this.baseline*this.ratio)){
      this.ready=false;this.triggered=this.gate.trigger(now)
    }
    this.baseline=damp(this.baseline,this.rms,this.rms>this.baseline?2.5:4,dt);
    this.pulse=this.gate.value(now);
    if(this.triggered)this.onPulse?.(this);
    return this
  }
  detach(){
    if(this.source){
      try{this.source.disconnect(this.analyser)}catch(e){if(e.name!=='InvalidAccessError')throw e}
    }
    this.source=this.analyser=this.samples=null;return this
  }
  dispose(){this.detach();this.reset();this.onPulse=null}
}
