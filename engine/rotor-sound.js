import {audioTargets} from './audio-controls.js';
import {noiseBuffer} from './audio-buffers.js';
import {clamp,smooth,random} from './math.js';

const frames=16381,banks=new WeakMap();
const finite=v=>Number.isFinite(v)?v:0;
function retain(c){
  let bank=banks.get(c);
  if(!bank){
    const harmonic=Float32Array.of(0,1,.46,.22,.14,.08,.063,.044,.025,.02);
    bank={users:0,wave:c.createPeriodicWave(new Float32Array(harmonic.length),harmonic),
      noise:noiseBuffer(c,{frames,rate:16000,rng:random(971)})};
    banks.set(c,bank)
  }
  bank.users++;return bank
}
function side(s,camera){
  if(Number.isFinite(s.pan))return s.pan;
  const p=camera?.position,e=camera?.matrixWorld?.elements;
  if(!p||!e)return 0;
  const x=s.x-p.x,y=s.y-p.y,z=s.z-p.z,scale=1/Math.sqrt(x*x+y*y+z*z);
  return finite(x*scale*e[0]+y*scale*e[1]+z*scale*e[2])*.82
}

// Phase-locked blade passage and turbulent air. Connect a separate warning
// destination only for instruments that need the stall reed.
export class RotorSound{
  #c;#bank;#nodes=[];#sources=[];#target;#params;#volume;#blades;#writes=0;#hz=0;
  constructor(context,{destination=context?.destination,warning=undefined,blades=2,volume=1}={}){
    const c=context;
    if(!c?.createPeriodicWave||c.state==='closed'||destination?.context!==c||warning&&warning.context!==c)
      throw TypeError('Expected rotor outputs in a live or offline audio context');
    if(!Number.isInteger(blades)||blades<1||blades>16||!Number.isFinite(volume)||volume<0||volume>1)
      throw RangeError('Expected 1 to 16 blades and volume from 0 to 1');
    this.#c=c;this.#target=audioTargets(c);this.#volume=volume;this.#blades=blades;
    const add=node=>{this.#nodes.push(node);return node};
    try{
      const bank=this.#bank=retain(c);
      const pan=c.createStereoPanner&&add(c.createStereoPanner()),prop=add(c.createGain());
      const wash=add(c.createGain()),fan=add(c.createOscillator()),air=add(c.createBufferSource());
      const filter=add(c.createBiquadFilter()),amp=add(c.createGain()),output=add(c.createBiquadFilter());
      air.buffer=bank.noise;air.loop=true;
      fan.setPeriodicWave(bank.wave);
      filter.type='bandpass';filter.frequency.value=840;filter.Q.value=.49;
      output.type='lowpass';output.frequency.value=3600;output.Q.value=.35;
      prop.gain.value=wash.gain.value=amp.gain.value=0;
      air.connect(filter).connect(wash).connect(output);
      fan.connect(amp).connect(wash.gain);fan.connect(prop).connect(output);
      if(pan)output.connect(pan).connect(destination);else output.connect(destination);
      let reed,horn;
      if(warning){
        horn=add(c.createOscillator());reed=add(c.createGain());
        horn.type='triangle';horn.frequency.value=772;reed.gain.value=0;
        horn.connect(reed).connect(warning)
      }
      this.#params={pan:pan?.pan,cutoff:output.frequency,filter:filter.frequency,frequency:fan.frequency,
        blade:prop.gain,modulation:amp.gain,wash:wash.gain,warning:reed?.gain};
      for(const src of [air,fan,horn])if(src){src.start(0);this.#sources.push(src)}
    }catch(error){this.dispose();throw error}
  }
  get bytes(){return this.#bank?4*frames:0}
  get voices(){return this.#sources.length}
  get disposed(){return !this.#c}
  update(pose,{camera=undefined,interior=false,damage=0}={}){
    if(!this.#c)return this;
    if(!Number.isFinite(pose?.rpm)||pose.rpm<0)throw RangeError('Expected nonnegative rotor rpm');
    const p=this.#params,target=this.#target;
    const rotor=smooth(180,820,pose.rpm)*(1-clamp(finite(damage))*.9);
    const torque=.35+.65*clamp(finite(pose.throttle)),level=rotor*torque;
    const speed=finite(pose.airspeed),wind=clamp(speed/76),stall=clamp(finite(pose.stall));
    const volume=this.#volume;
    this.#hz=Math.min(this.#c.sampleRate*.45,pose.rpm*this.#blades/60);
    if(p.pan&&target(p.pan,clamp(side(pose,camera)+finite(pose.beta)*.42,-.92,.92)))this.#writes++;
    if(target(p.cutoff,Math.min(this.#c.sampleRate*.48,interior?980:4200),.08))this.#writes++;
    if(target(p.filter,410+520*level+920*wind))this.#writes++;
    if(target(p.frequency,Math.max(1,this.#hz),.034))this.#writes++;
    if(target(p.blade,(interior?.115:.18)*level*volume))this.#writes++;
    if(target(p.modulation,.043*level*volume))this.#writes++;
    if(target(p.wash,(.085*level+.21*wind*wind+.093*stall)*volume))this.#writes++;
    if(p.warning&&target(p.warning,!pose.grounded&&speed>9?
      smooth(.09,.47,stall)*(interior?.081:.032)*volume:0,.025))this.#writes++;
    return this
  }
  report(){
    return {voices:this.voices,nodes:this.#nodes.length,pcmBytes:this.bytes,bankUsers:this.#bank?.users??0,
      disposed:this.disposed,writes:this.#writes,bladeHz:this.#hz}
  }
  dispose(){
    if(!this.#c)return;
    for(const src of this.#sources)src.stop();
    for(const node of this.#nodes)node.disconnect();
    this.#sources.length=this.#nodes.length=0;
    if(this.#bank&&--this.#bank.users===0)banks.delete(this.#c);
    this.#c=this.#bank=this.#params=this.#target=null
  }
}
