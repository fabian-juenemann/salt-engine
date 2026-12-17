import {MathUtils,Quaternion,Vector3} from 'three';
import {clamp} from './math.js';

const AXIS_Z=new Vector3(0,0,1);

// Deterministic smooth pseudo-noise without allocations.
function wave(t,seed){
  return Math.sin(t*1.0+seed)*0.55+Math.sin(t*2.37+seed*1.7)*0.30+Math.sin(t*4.13+seed*3.1)*0.15;
}

// Universal trauma-based camera shake usable with any Three.js camera, CameraTrack or orbit rig.
// Call apply(camera, dt) after your camera controller writes the base pose each frame.
// Call restore(camera) before updating a stateful camera controller if it reads back camera.position/quaternion.
export class CameraShake{
  constructor({maxOffset=0.28,maxRoll=2.4,decay=2.6,frequency=28,seed=1337}={}){
    if(![maxOffset,maxRoll,decay,frequency,seed].every(Number.isFinite)||maxOffset<0||maxRoll<0||decay<=0||frequency<=0){
      throw RangeError('Invalid CameraShake parameters');
    }
    this.maxOffset=maxOffset;this.maxRoll=maxRoll;this.decay=decay;this.frequency=frequency;this.seed=seed;
    this.level=0;this.time=0;
    this.offset=new Vector3();this.roll=0;
    this._right=new Vector3();this._up=new Vector3();this._q=new Quaternion();
    this._applied=false;this._appliedOffset=new Vector3();this._appliedQ=new Quaternion();
  }
  get active(){return this.level>1e-4}
  /** Add an impact impulse in [0, 1] (values stack and clamp to 1). */
  impact(strength=0.6){
    if(!Number.isFinite(strength)||strength<0)throw RangeError('Expected non-negative shake strength');
    this.level=clamp(this.level+strength,0,1);
    return this;
  }
  add(strength=0.5){return this.impact(strength)}
  /** Forgiving alias for impact(strength). */
  kick(strength=0.5){return this.impact(strength)}
  /** Set trauma directly in [0, 1]. */
  trauma(amount){
    if(!Number.isFinite(amount))throw RangeError('Expected finite trauma');
    this.level=clamp(amount,0,1);
    return this;
  }
  /** Remove the previously applied shake offset/roll from a stateful camera before its next update. */
  restore(camera){
    if(!this._applied||!camera)return camera;
    camera.position.sub(this._appliedOffset);
    camera.quaternion.multiply(this._appliedQ.invert());
    this._applied=false;
    return camera;
  }
  /** Advance trauma decay and apply translational + roll shake in camera-local axes. */
  apply(camera,dt=0){
    if(!Number.isFinite(dt)||dt<0)throw RangeError('Expected non-negative dt');
    if(this.level<=1e-4){
      this.level=0;this.offset.set(0,0,0);this.roll=0;this._applied=false;
      return camera;
    }
    this.time+=dt;
    const amp=this.level*this.level;
    const f=this.time*this.frequency;
    const dx=wave(f,this.seed)*this.maxOffset*amp;
    const dy=wave(f*1.11,this.seed+19.3)*this.maxOffset*amp;
    const rollDeg=wave(f*0.89,this.seed+47.1)*this.maxRoll*amp;
    this.roll=rollDeg;
    if(camera){
      this._right.set(1,0,0).applyQuaternion(camera.quaternion);
      this._up.set(0,1,0).applyQuaternion(camera.quaternion);
      this.offset.copy(this._right).multiplyScalar(dx).addScaledVector(this._up,dy);
      camera.position.add(this.offset);
      this._q.setFromAxisAngle(AXIS_Z,MathUtils.degToRad(rollDeg));
      camera.quaternion.multiply(this._q);
      this._appliedOffset.copy(this.offset);
      this._appliedQ.copy(this._q);
      this._applied=true;
    }else{
      this.offset.set(dx,dy,0);
    }
    this.level=Math.max(0,this.level-this.decay*dt);
    return camera;
  }
  cut(){return this.reset()}
  reset(){
    this.level=0;this.offset.set(0,0,0);this.roll=0;this._applied=false;
    return this;
  }
}
