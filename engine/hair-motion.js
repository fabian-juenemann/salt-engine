import {Quaternion,Vector3} from 'three';
import {clamp as sat,smooth} from './math.js';

// Analytic solution for one damped vector mode under a constant load.
// Coordinates are relative to the moving parent. Its velocity change
// supplies the opposite impulse to the spring, in head space.
class DampedMode{
  position=new Vector3();
  velocity=new Vector3();
  last=new Vector3();
  constructor(decay,rate){this.decay=decay;this.rate=rate}
  clear(){
    this.position.setScalar(0);this.velocity.setScalar(0)
  }
  advance(dt,load){
    const {position:p,velocity:v,decay:d,rate:w}=this;
    const e=Math.exp(-d*dt),b=e*Math.sin(w*dt)/w,c=e*Math.cos(w*dt);
    if(load)p.sub(load);
    this.last.copy(p);
    p.multiplyScalar(c+d*b).addScaledVector(v,b);
    v.multiplyScalar(c-d*b).addScaledVector(this.last,-(w*w+d*d)*b);
    if(load)p.add(load)
  }
  moving(scale=1){
    const limit=1e-10*scale*scale;
    if(this.position.lengthSq()+.0025*this.velocity.lengthSq()>limit)return true;
    this.clear();return false
  }
}

const pulse=(t,start,peak,end)=>smooth(start,peak,t)*smooth(end,peak,t);
function draft(out,time,age,power,breeze){
  const first=pulse(age,0,.24,.75),second=pulse(age,.34,.62,1.18),tail=pulse(age,.76,.98,1.44);
  const a=power*(first+.44*second+.15*tail);
  const b=breeze?breeze*(.42+.18*Math.sin(time*2.7)+.09*Math.sin(time*5.6+.4)+.04*Math.sin(time*9.3)):0;
  const strength=.045*(a+b);
  out.set(.88*strength,.36*strength+.006*power*(first-tail),-.64*strength+.011*power*second)
}

// Multiple interchangeable lock layers share five damped modes. Call step(dt, pivot)
// after posing the neck, using seconds and metres. A zero step tracks
// the pose while freezing the springs. gust(1) starts a pulse and enables
// inertia. Set breeze in [0,1] for a steady draft while enabled.
// reset() cancels all motion. Disabling restores the original shaders.
// The controller owns no textures or geometry.
export class HairMotion{
  constructor(...caps){
    if(!caps.length||caps.some(c=>!c?.packed||!c.geometry?.attributes?.control3||!c.material?.uniforms?.fleece))
      throw TypeError('Expected committed CubicLocks');
    this.materials=[...new Set(caps.map(c=>c.material))];
    this._enabled=false;this.breeze=0
  }
  get enabled(){return this._enabled}
  set enabled(value){
    const on=!!value;
    if(this._enabled===on)return;
    if(on){
      const original=this.materials.map(m=>m.vertexShader);
      const code=original.map(source=>{
        if(!source.includes(marker)||source.includes('locksActive'))throw Error('Incompatible lock shader');
        return uniforms+source.replace(marker,deform)
      });
      const field=this.field??=new Field();
      this.original=original;
      for(let i=0;i<code.length;i++){
        const m=this.materials[i];
        m.vertexShader=code[i];
        Object.assign(m.uniforms,field.inputs);
        m.needsUpdate=true
      }
    }else{
      this.reset();
      for(let i=0;i<this.materials.length;i++){
        const m=this.materials[i];
        m.vertexShader=this.original[i];
        for(const key of Object.keys(this.field.inputs))delete m.uniforms[key];
        m.needsUpdate=true
      }
      this.original=null
    }
    this._enabled=on
  }
  gust(power=1){
    if(!Number.isFinite(power))throw RangeError('Expected finite gust strength');
    if(power<=0)return this;
    this.enabled=true;
    this.field.power=sat(power);this.field.age=0;
    return this
  }
  dispose(){this.enabled=false}
  reset(){
    this.field?.clear();this.breeze=0;
    return this
  }
  step(dt,pivot){
    if(!this.enabled)return false;
    if(!Number.isFinite(dt)||dt<0||!Number.isFinite(this.breeze)||!pivot?.position?.isVector3||
      !pivot.quaternion?.isQuaternion||!Number.isFinite(pivot.position.lengthSq())||
      !(Math.abs(pivot.quaternion.lengthSq()-1)<.0001))throw RangeError('Invalid hair motion');
    return this.field.step(dt,pivot,sat(this.breeze))
  }
}

class Field{
  firm=new DampedMode(23,19);
  loose=new DampedMode(12,13);
  drift=new DampedMode(17,15);
  west=new DampedMode(16,16);
  east=new DampedMode(16,16);
  previous=new Quaternion();
  inverse=new Quaternion();
  change=new Quaternion();
  translation=new Vector3();
  lastTurn=new Vector3();
  lastSpeed=new Vector3();
  tmp=new Vector3();
  inputs={
    locksActive:{value:0},locksFirm:{value:this.firm.position},locksLoose:{value:this.loose.position},
    locksDrift:{value:this.drift.position},locksWest:{value:this.west.position},locksEast:{value:this.east.position}
  };
  constructor(){this.clear()}
  clear(){
    this.firm.clear();this.loose.clear();this.drift.clear();
    this.west.clear();this.east.clear();
    this.inputs.locksActive.value=0;
    this.lastTurn.setScalar(0);this.lastSpeed.setScalar(0);
    this.bound=false;this.age=2;this.power=0;this.time=0
  }
  step(dt,pivot,breeze){
    const {quaternion:q,position:p}=pivot;
    const {previous,translation,inverse,change,tmp,lastTurn,lastSpeed,firm,loose,drift,west,east}=this;
    if(!dt||!this.bound){
      if(!q.equals(previous)||!p.equals(translation)){
        lastTurn.setScalar(0);lastSpeed.setScalar(0)
      }
      previous.copy(q);translation.copy(p);this.bound=true;
      if(!dt)return !!this.inputs.locksActive.value
    }
    // A resumed tab must not turn a camera cut into a large impulse.
    dt=Math.min(.12,dt);
    if(this.age>=1.6&&!breeze&&!this.inputs.locksActive.value&&q.equals(previous)&&p.equals(translation)&&
       !lastTurn.lengthSq()&&!lastSpeed.lengthSq()){
      this.time+=dt;return false
    }
    const rate=1/Math.max(1/500,dt);
    inverse.copy(q).invert();
    change.copy(previous).invert().multiply(q);
    tmp.set(change.x,change.y,change.z).multiplyScalar((change.w<0?-2:2)*rate).clampLength(0,4);
    firm.velocity.add(lastTurn).sub(tmp);
    loose.velocity.add(lastTurn).sub(tmp);lastTurn.copy(tmp);
    tmp.subVectors(p,translation).multiplyScalar(rate).applyQuaternion(inverse).clampLength(0,.45);
    drift.velocity.add(lastSpeed).sub(tmp);lastSpeed.copy(tmp);
    previous.copy(q);translation.copy(p);
    firm.advance(dt);loose.advance(dt);drift.advance(dt);
    // Send a broad air front across the part, followed by two softer eddies.
    // Midpoint loads keep a 30 Hz view close to a 120 Hz view.
    if(breeze||this.age<1.6){
      const n=Math.ceil(dt*120),h=dt/n;
      for(let i=0;i<n;i++){
        const t=this.time+(i+.5)*h,a=this.age+(i+.5)*h;
        draft(tmp,t,a,this.power,breeze);west.advance(h,tmp.applyQuaternion(inverse));
        draft(tmp,t-.11,a-.11,this.power,breeze);east.advance(h,tmp.applyQuaternion(inverse))
      }
    }else{west.advance(dt);east.advance(dt)}
    this.age=Math.min(2,this.age+dt);this.time+=dt;
    // Evaluate every decay test so each mode can settle to exact zero.
    const short=firm.moving(),long=loose.moving(),slide=drift.moving(.12);
    const left=west.moving(),right=east.moving();
    const active=short||long||slide||left||right;
    this.inputs.locksActive.value=active?1:0;
    return active||this.age<1.6||breeze>0
  }
}

// Insert the bend after reconstructing the curl and its tangent, before
// projecting, lighting and computing ribbon coverage. Keep the original
// packed controls and the rest-pose shadow volume for both cuts.
const marker='// LOCKS_BEND';
const uniforms=`
  uniform float locksActive;
  uniform vec3 locksPivot;
  uniform vec2 locksLimit;
  uniform vec3 locksFirm,locksLoose,locksDrift,locksWest,locksEast;
`;
const deform=`
// Short curls resist bending more than lifted locks. Bound the bend angle
// by 0.057 rad. The cubic stays in its control hull and the wave envelope
// never exceeds .8 times its amplitude. A monotone bend field can displace
// the centreline by at most 2 * .057 * that radius, by parts. Leave 3 mm
// beyond the top or front supporting plane of a protected region, even at full gust.
if(locksActive>0. && t>0.){
  float a2=dot(guide,guide),b2=dot(bow,bow),c2=dot(tip,tip);
  vec2 low=root.yz+min(min(vec2(0.),guide.yz),min(bow.yz,tip.yz))-locksLimit;
  float limit=max(low.x,low.y)-.114*sqrt(max(max(a2,b2),c2))-.892*spec.y;
  float reach=sqrt(a2+.4*b2+.55*c2);
  float slack=smoothstep(.003,.017,limit)*smoothstep(.006,.058,reach);
  if(slack>0.){
    vec3 shaft=tip+.45*bow;
    shaft*=inversesqrt(max(1.e-10,dot(shaft,shaft)));
    vec3 spin=mix(locksFirm,locksLoose,smoothstep(.022,.082,reach));
    vec3 arm=root-locksPivot+.5*tip;
    vec2 sidePoint=root.xz-lockOrigin.xz;
    float region=clamp(.4484+4.4*sidePoint.x+1.3*sidePoint.y+.11*(style.x-.5),0.,1.);
    vec3 flow=mix(locksWest,locksEast,region)+6.3*(locksDrift+cross(spin,arm));
    flow-=.62*min(0.,dot(n,flow))*n;
    vec3 omega=cross(shaft,flow)+.23*spin;
    slack*=(.87+.13*style.z)*(.83+.17*smoothstep(.002,.026,dot(n,bow)));
    omega*=slack*inversesqrt(max(1.,dot(omega,omega)/(.057*.057)));

    // Integrate f(s) times the derivative of the actual strand. This
    // turns its tangent locally, preserving length to first order even
    // for a tightly curled tip. The root position and tangent stay pinned.
    float f=t*(2.-t);
    vec3 integrated=t*t*((3.-t)*guide+t*((4.-1.5*t)*(bow-2.*guide)
                     +t*(1.5-.6*t)*(tip-3.*bow+3.*guide)));
    // Exact wave integral by parts. F = f' times the amplitude envelope.
    float inv=1./max(1.,spec.z),i2=inv*inv;
    float F=t*(3.44+t*(-5.3+t*1.86)),dF=3.44+t*(-10.6+t*5.58);
    float A=inv*(F-i2*(-10.6+11.16*t)),B=i2*(dF-11.16*i2);
    float A0=10.6*inv*i2,B0=i2*(3.44-11.16*i2);
    float phase=style.x*6.2831853,c0=cos(phase),s0=sin(phase);
    vec3 extra=side*(A*s+B*c-A0*s0-B0*c0)+.77*n*(-A*c+B*s+A0*c0-B0*s0);
    integrated+=f*amp*wave-spec.y*extra;
    vec3 shift=cross(omega,integrated);
    p+=shift;curve+=shift;
    tangent+=cross(f*omega,tangent);
  }
}`;
