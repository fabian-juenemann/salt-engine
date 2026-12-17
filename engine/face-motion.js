// Controls in seconds and local metres. The caller owns the clock, the
// authored poses and all scene objects. No timers or per-frame containers.
import {Vector3} from 'three';
import {clamp,smooth} from './math.js';

function elapsed(dt){
  if(!(dt>=0&&Number.isFinite(dt)))throw RangeError('Invalid time step')
}

// Modify only a private SparseMorphs table before playback. Compute a
// spatial mask once per vertex even when it participates in many targets.
export function maskMorphs(morph,mask){
  const {base,deltas,stride,last}=morph??{};
  if(!(base instanceof Float32Array)||!(deltas instanceof Int16Array)||![4,7].includes(stride)||
    typeof mask!=='function'||!last?.every(x=>x===0))throw TypeError('Expected neutral sparse morphs and a mask');
  const p=new Vector3(),gain=new Float64Array(base.length/3);
  for(let i=0;i<gain.length;i++){
    const value=mask(p.fromArray(base,i*3),i);
    if(!(Number.isFinite(value)&&value>=0&&value<=1))throw RangeError('Expected a morph mask in [0,1]');
    gain[i]=value
  }
  for(let i=0;i+stride<=deltas.length;i+=stride){
    const w=gain[deltas[i]&65535];
    if(w<1)for(let k=1;k<stride;k++)deltas[i+k]=Math.round(deltas[i+k]*w)
  }
  return morph
}

export class ExpressionMixer{
  #rate;#channel;#blend;#snap;
  constructor(count,{rate=9,rates={},snap=.0004}={}){
    if(!Number.isInteger(count)||count<1||count>4096||!Number.isFinite(rate)||rate<0||
       !(snap>0&&Number.isFinite(snap)))throw RangeError('Invalid expression budget');
    const groups=[rate],channel=new Uint16Array(count);
    for(const [key,value] of Object.entries(rates)){
      if(!/^(?:0|[1-9]\d*)$/.test(key)||+key>=count||!(value>=0&&Number.isFinite(value)))
        throw RangeError('Invalid expression channel or rate');
      let i=groups.indexOf(value);
      if(i<0)i=groups.push(value)-1;
      channel[+key]=i
    }
    this.weights=new Float32Array(count);
    this.#rate=groups;this.#channel=channel;this.#snap=snap;
    this.#blend=new Float64Array(groups.length)
  }
  // Zero-rate channels follow a direct signal, such as a blink.
  // Return true only while convergence still requires another frame.
  step(dt,goals){
    elapsed(dt);
    const w=this.weights,rate=this.#rate,groups=this.#channel,blend=this.#blend;
    if(goals?.length!==w.length)throw RangeError('Wrong number of expression targets');
    for(let i=0;i<w.length;i++)if(!Number.isFinite(goals[i])||Math.abs(goals[i])>1e4)
      throw RangeError('Invalid expression target');
    for(let i=0;i<rate.length;i++)blend[i]=rate[i]?-Math.expm1(-dt*rate[i]):1;
    let moving=false;
    for(let i=0;i<w.length;i++){
      const target=Math.fround(goals[i]),k=blend[groups[i]];
      const value=w[i]+(target-w[i])*k;
      // A tiny last step can round back to the same float indefinitely.
      if(Math.abs(value-target)<this.#snap||k>0&&Math.fround(value)===w[i])w[i]=target;
      else{w[i]=value;moving=true}
    }
    return moving
  }
}

export function blinkPulse(t,start=0){
  if(!Number.isFinite(t)||!Number.isFinite(start))throw RangeError('Invalid blink time');
  const u=t-start;
  return smooth(0,.063,u)*(1-smooth(.072,.191,u))
}

export class EyeAim{
  #point=new Vector3();#ray=new Vector3();
  constructor(head,eyes,{yaw=.47,pitch=[-.29,.245],toe=0,lens,tearline,corner}={}){
    if(!head?.isObject3D||!Array.isArray(eyes)||!eyes.length||[...eyes].some(e=>!e?.isObject3D||e.parent!==head))
      throw TypeError('Expected eyes sharing one direct parent');
    if(!Number.isFinite(yaw)||yaw<0||!Number.isFinite(toe)||pitch.length!==2||
       !pitch.every(Number.isFinite)||pitch[1]<pitch[0])throw RangeError('Invalid eye limits');
    if(lens&&!lens.isVector4||tearline&&!tearline.material?.uniforms?.gloss||corner&&!corner.material?.uniforms?.lidOpen)
      throw TypeError('Expected the corneal lens vector and compatible wet eye surfaces');
    this.head=head;this.eyes=eyes;this.yaw=yaw;this.pitch=pitch;this.toe=toe;
    this.lens=lens;this.tearline=tearline;this.corner=corner;
    this.gloss=tearline?.material.uniforms.gloss.value
  }
  aim(target,local=false){
    const p=this.#point.copy(target),ray=this.#ray;
    if(!Number.isFinite(p.lengthSq()))throw RangeError('Invalid point of regard');
    if(!local)this.head.worldToLocal(p);
    for(const eye of this.eyes){
      ray.subVectors(p,eye.position).normalize();
      if(ray.lengthSq()===0)continue;
      eye.rotation.set(-clamp(Math.asin(clamp(ray.y,-1,1)),this.pitch[0],this.pitch[1]),
        clamp(Math.atan2(ray.x,ray.z)+this.toe*Math.sign(eye.position.x),-this.yaw,this.yaw),0,'YXZ')
    }
    return this
  }
  respond(dt,blink,pupil,snap=false){
    elapsed(dt);
    if(!Number.isFinite(blink)||blink<0||blink>1||this.lens&&!(Number.isFinite(pupil)&&pupil>=.01&&pupil<.96))
      throw RangeError('Invalid blink or pupil');
    const {lens,corner,tearline}=this;
    if(lens)lens.z+=(pupil-lens.z)*(snap?1:1-Math.exp(-dt*(pupil>lens.z?3.6:6.4)));
    if(corner){
      corner.material.uniforms.lidOpen.value=1-smooth(.16,.65,blink);
      corner.visible=blink<.65
    }
    if(tearline){
      tearline.material.uniforms.gloss.value=this.gloss*(1-smooth(0,.29,blink));
      tearline.visible=blink<.29
    }
    return this
  }
}

// Integrate a linear speed ramp. An out-of-range manual view keeps its
// residual angle until it has eased back into the available arc.
export class OrbitArc{
  elapsed=0;
  constructor({arc=.98,speed=.4,ramp=.56}={}){
    if(!(arc>0&&ramp>0&&Number.isFinite(arc+ramp+speed)))throw RangeError('Invalid orbit arc');
    this.arc=arc;this.speed=speed;this.ramp=ramp
  }
  step(dt,yaw,enabled=true){
    elapsed(dt);
    if(!Number.isFinite(yaw))throw RangeError('Invalid view angle');
    if(!enabled){this.elapsed=0;return yaw}
    if(!this.elapsed){
      const edge=clamp(yaw,-this.arc,this.arc);
      this.phase=Math.asin(edge/this.arc);
      this.tail=yaw-edge;
      this.duration=this.ramp+Math.abs(this.tail)
    }
    this.elapsed+=dt;
    const u=Math.min(this.elapsed/this.duration,1);
    const travel=this.elapsed-this.duration*u*(1-.5*u);
    return this.arc*Math.sin(this.phase+this.speed*travel)+this.tail*(1-smooth(0,1,u))
  }
}

// Crossfade key/rim directions, linear radiance and hemisphere together.
// A transient light cue recomputes only rim energy while the rig is still.
export class StudioBlend{
  constructor(key,presets,{plate,duration=.351,boost=1}={}){
    if(!Array.isArray(presets)||!presets.length||presets.length>64||[...presets].some(row=>
      !Array.isArray(row)||row.length!==6||[...row].some((v,i)=>v?.length!==3||![...v].every(Number.isFinite)||
        (i===0||i===2)&&!v.some(Boolean))))throw TypeError('Expected six light triplets per preset');
    if(!(duration>0&&boost>=0&&Number.isFinite(duration+boost))||plate&&(!plate.isVector3||presets.length!==3))
      throw RangeError('Invalid light fade or background weights');
    this.channels=[key.mainDir.value,key.mainLux.value,key.edgeDir.value,key.edgeLux.value,
      key.skyLux.value,key.groundLux.value];
    this.presets=presets;this.plate=plate;this.duration=duration;this.boost=boost;
    this.start=new Float32Array(this.count);this.weight=new Float32Array(this.count);
    this.channel=new Float32Array(3);this.glow=0;this.select(0,true)
  }
  get count(){return this.presets.length}
  select(index,snap=false){
    if(!Number.isInteger(index)||index<0||index>=this.count)throw RangeError('Unknown light preset');
    if(index===this.mode&&!snap)return this;
    this.start.set(this.weight);this.mode=index;this.age=0;
    if(snap)this.step(this.duration,this.glow);
    return this
  }
  step(dt,glow=0){
    elapsed(dt);
    if(!(glow>=0&&Number.isFinite(glow)))throw RangeError('Invalid light cue');
    const moving=this.age<this.duration;
    if(!moving&&this.glow===glow)return false;
    this.age=Math.min(this.duration,this.age+dt);this.glow=glow;
    const w=this.weight,out=this.channels,q=this.channel;
    if(moving){
      const blend=smooth(0,this.duration,this.age);
      for(let i=0;i<w.length;i++)w[i]=this.start[i]*(1-blend)+(this.mode===i?blend:0);
      this.plate?.fromArray(w)
    }
    for(let i=moving?0:3;i<(moving?6:4);i++){
      for(let j=0;j<3;j++){
        let v=0;
        for(let k=0;k<w.length;k++)v+=w[k]*this.presets[k][i][j];
        q[j]=v
      }
      if(i===0||i===2){
        if(q[0]||q[1]||q[2])out[i].fromArray(q).normalize()
      }else out[i].fromArray(q)
    }
    out[3].multiplyScalar(1+this.boost*glow);
    return true
  }
}
