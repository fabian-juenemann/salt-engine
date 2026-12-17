// Modified from Google Resonance Audio Web SDK, Copyright 2017 Google Inc. All Rights Reserved.
// Apache-2.0. https://github.com/resonance-audio/resonance-audio-web-sdk
// src/{room,utils,late-reflections}.js adapted to three bands, stereo taps,
// a deterministic finite tail and a shared two-convolver transition.
import {clamp,random,TAU,MiB} from './math.js';

// Selected absorption coefficients at 125, 1000 and 4000 Hz.
const materials={
  brick:[.03,.04,.07],concrete:[.36,.29,.25],curtain:[.14,.72,.65],glass:[.18,.03,.02],
  tile:[.01,.02,.02],wood:[.28,.09,.11],metal:[.04,.05,.07],acoustic:[.70,.92,.75],open:[1,1,1]
};
const faces=['left','right','floor','ceiling','front','back'];
const bands=[125,1000,4000],air=[.0007,.0015,.006],speed=343;
function range(x,min=0,max=1){
  if(!Number.isFinite(x)||x<min||x>max)throw RangeError('Room parameter out of range');
  return x
}
function triple(values,min=0,max=1){
  if(!values||values.length!==3)throw TypeError('Expected three room values');
  return [range(values[0],min,max),range(values[1],min,max),range(values[2],min,max)]
}
function absorption(value){
  if(typeof value!=='string')return triple(value);
  if(!Object.hasOwn(materials,value))throw RangeError('Unknown acoustic material '+value);
  return materials[value]
}

export function roomResponse({size=[6,3,5],listener=[.5,.5,.5],material='wood',surfaces={},maxSeconds=1.6}={}){
  range(maxSeconds,.05,3);
  const [x,y,z]=triple(size,.2,100),p=triple(listener),length=[x,y,z],area=[y*z,x*z,x*y];
  const volume=x*y*z,total=2*(area[0]+area[1]+area[2]),mean=[0,0,0],taps=[];
  const base=absorption(material);
  for(const name of Object.keys(surfaces))if(!faces.includes(name))throw RangeError('Unknown surface '+name);
  for(let i=0;i<6;i++){
    const face=faces[i],axis=i>>1;
    const a=Object.hasOwn(surfaces,face)?absorption(surfaces[face]):base;
    for(let b=0;b<3;b++)mean[b]+=area[axis]*a[b];
    // A round trip from the listener to each plane. Lateral returns favor one ear.
    const distance=2*length[axis]*(i%2?1-p[axis]:p[axis]);
    const reflect=Math.sqrt(1-(a[0]+a[1]+a[2])/3);
    taps.push({face,delay:Math.max(.001,distance/speed),gain:.24*reflect/(1+distance*.2),pan:i===0?-.76:i===1?.76:0})
  }
  for(let b=0;b<3;b++)mean[b]=mean[b]>=total*(1-1e-12)?1:mean[b]/total;
  // Eyring decay in seconds, before the independent bake duration cap.
  const rt60=mean.map((a,b)=>a>=1?0:24*Math.LN10*volume/(speed*(-total*Math.log1p(-a)+4*air[b]*volume)));
  const predelay=clamp(4*volume/(total*speed),.002,.08);
  const duration=Math.min(maxSeconds,Math.max(.03,predelay+Math.max(...rt60),...taps.map(t=>t.delay+.01)));
  return {absorption:mean,rt60,predelay,duration,taps}
}

// Fill the live context's sample rate directly. No worklet, network or dry impulse.
export function bakeRoom(context,options={}){
  const rate=range(context.sampleRate,8000,192000),model=roomResponse(options);
  const n=Math.ceil(rate*model.duration),bytes=n*8,seed=options.seed??42;
  if(!Number.isSafeInteger(seed))throw RangeError('Invalid room seed');
  if(bytes>range(options.bytes??8*MiB,0,Number.MAX_SAFE_INTEGER))throw RangeError('Room impulse exceeds PCM budget');
  const buffer=context.createBuffer(2,n,rate),start=Math.round(model.predelay*rate);
  let energy=0;
  for(let ch=0;ch<2;ch++){
    const out=buffer.getChannelData(ch),rand=random(seed+ch),side=ch?1:-1;
    for(const tap of model.taps){
      const offset=Math.round((tap.delay+Math.max(0,-side*tap.pan)*.00052)*rate);
      if(offset<n)out[offset]+=tap.gain*Math.sqrt(1+side*tap.pan)
    }
    for(let b=0;b<3;b++){
      const time=model.rt60[b];
      if(time<=0)continue;
      // Seeded white noise through a two-pole bandpass, 60 dB decay at RT60.
      const w=TAU*Math.min(.42,bands[b]/rate),a=Math.sin(w)*.82,k=a/(1+a);
      const u=2*Math.cos(w)/(1+a),v=(a-1)/(1+a);
      const fall=Math.exp(-Math.log(1000)/(time*rate));
      const stop=Math.min(n,start+Math.ceil(time*rate));
      let env=1.65*Math.sqrt((1-model.absorption[b])/(rate*k)),x1=0,x2=0,y1=0,y2=0;
      for(let i=start;i<stop;i++){
        const x=2*rand()-1,y=k*(x-x2)+u*y1+v*y2;
        out[i]+=env*y*Math.min(1,(i-start)/(.006*rate));
        env*=fall;x2=x1;x1=x;y2=y1;y1=y
      }
    }
    let sum=0;
    for(let i=0;i<n;i++){
      out[i]*=Math.min(1,(n-1-i)/(.012*rate));
      sum+=out[i]*out[i]
    }
    energy=Math.max(energy,sum)
  }
  // Scale both channels together so off-center reflections retain their balance.
  if(energy>.64)for(let ch=0;ch<2;ch++){
    const a=buffer.getChannelData(ch),gain=.8/Math.sqrt(energy);
    for(let i=0;i<n;i++)a[i]*=gain
  }
  return buffer
}

function ramp(param,level,time,seconds){
  const value=param.value;
  param.cancelScheduledValues(time);
  param.setValueAtTime(seconds?value:level,time);
  if(seconds)param.linearRampToValueAtTime(level,time+seconds)
}
function disconnect(input,slot){
  if(!slot)return;
  input.disconnect(slot.fx);slot.fx.disconnect();slot.send.disconnect()
}

export class RoomReverb{
  constructor(mixer,{groups=['sfx','world'],returnGroup='room',wet=.26,bytes=2*MiB}={}){
    if(!Array.isArray(groups))throw TypeError('Expected source groups');
    const from=[...new Set(groups)];
    if(!from.length||from.includes(returnGroup)||[...from,returnGroup].some(s=>typeof s!=='string'||!s)){
      throw RangeError('Expected distinct source and return groups')
    }
    if(mixer.closed)throw Error('Mixer disposed');
    this.limit=range(bytes,1,Number.MAX_SAFE_INTEGER);this.used=0;this.level=range(wet);
    const c=this.context=mixer.context;
    this.input=c.createGain();this.output=c.createGain();this.output.gain.value=wet;
    this.sources=from.map(g=>mixer.bus(g));this.output.connect(mixer.bus(returnGroup));
    for(const node of this.sources)node.connect(this.input);
    this.cache=new Map();this.current=this.fade=this.pending=null;this.closed=false
  }
  check(){if(this.closed)throw Error('RoomReverb disposed')}
  prepare(name,options={}){
    this.check();
    if(typeof name!=='string'||!name||this.cache.has(name))throw Error('Invalid or occupied room name');
    const ir=bakeRoom(this.context,{...options,bytes:this.limit-this.used});
    this.cache.set(name,ir);this.used+=ir.length*8;return this
  }
  remove(name){
    this.check();
    if(this.current?.name===name||this.fade?.old?.name===name||this.pending?.name===name)throw Error('Room in use');
    const ir=this.cache.get(name);
    if(ir){this.used-=ir.length*8;this.cache.delete(name)}
    return this
  }
  wet(level,seconds=.08){
    this.check();range(seconds,0,30);this.level=range(level);
    ramp(this.output.gain,level,this.context.currentTime,seconds);return this
  }
  open(name,seconds){
    if(name===null)return null;
    const c=this.context,fx=c.createConvolver(),send=c.createGain();
    fx.normalize=false;fx.buffer=this.cache.get(name);send.gain.value=seconds?0:1;
    this.input.connect(fx);fx.connect(send);send.connect(this.output);
    return {name,fx,send}
  }
  finish(){
    if(!this.fade)return;
    const {old,clock}=this.fade;
    clock.onended=null;clock.stop();clock.disconnect();disconnect(this.input,old);this.fade=null
  }
  enter(name,seconds=.16){
    this.check();range(seconds,0,30);
    if(name!==null&&!this.cache.has(name))throw Error('Prepare the room first');
    if(seconds&&this.fade){
      // A third room waits for the current overlap. Repeated triggers retain one request.
      this.pending=name===(this.current?.name??null)?null:{name,seconds};return this
    }
    this.pending=null;
    const old=this.current;
    if(!this.fade&&name===(old?.name??null))return this;
    this.finish();
    const c=this.context,slot=this.open(name,seconds),now=c.currentTime;
    this.current=slot;
    if(!seconds){disconnect(this.input,old);return this}
    if(old)ramp(old.send.gain,0,now,seconds);
    if(slot)ramp(slot.send.gain,1,now,seconds);
    // A silent audio-clock deadline follows context pauses. No wall-clock timer.
    const clock=c.createConstantSource();clock.offset.value=0;clock.connect(this.output);
    this.fade={old,clock};
    clock.onended=()=>{
      if(this.fade?.clock!==clock)return;
      this.finish();
      const p=this.pending;this.pending=null;
      if(p&&c.state!=='closed')this.enter(p.name,p.seconds)
    };
    clock.start(now);clock.stop(now+seconds);return this
  }
  clear(){
    this.check();
    const name=this.current?.name??null;
    this.enter(null,0);return this.enter(name,0)
  }
  report(){
    return {rooms:this.cache.size,bytes:this.used,limit:this.limit,wet:this.level,
      active:this.current?.name??null,pending:this.pending?.name,fading:!!this.fade,
      processors:Number(!!this.current)+Number(!!this.fade?.old)}
  }
  dispose(){
    if(this.closed)return;
    this.enter(null,0);this.closed=true;
    for(const node of this.sources){
      try{node.disconnect(this.input)}catch(e){if(e.name!=='InvalidAccessError')throw e}
    }
    this.sources.length=0;this.input.disconnect();this.output.disconnect();this.cache.clear();this.used=0
  }
}
