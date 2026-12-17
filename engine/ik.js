import {Quaternion,Vector3} from 'three';
import {solveTwoBone} from './models.js';
import {clamp} from './math.js';

// Temporary world coordinates. Persistent contact data is private to each limb.
const start=new Vector3(),middle=new Vector3(),axis=new Vector3(),hint=new Vector3(),cross=new Vector3();
const target=new Vector3(),normalWorld=new Vector3();
const scratch=new Quaternion(),goal=new Quaternion(),animated=new Quaternion();
const eps=1e-8;
function check(v){
  if(!Number.isFinite(v?.x)||!Number.isFinite(v.y)||!Number.isFinite(v.z))throw RangeError('Expected finite coordinates');
  return v
}
function unit(out,v){
  out.copy(check(v));
  if(out.lengthSq()<eps*eps)throw RangeError('Expected a nonzero direction');
  return out.normalize()
}
function checkSpace(node,exclude){
  for(let n=node;n;n=n.parent){
    if(n===exclude)throw RangeError('Contact anchor depends on the solved limb');
    if(!n.isObject3D)throw TypeError('Expected an Object3D');
    if(!n.matrixWorldAutoUpdate)throw RangeError('World matrices need automatic updates');
    const {x,y,z}=check(n.scale);
    if(!(x>0&&Math.abs(x-y)<=x*1e-6&&Math.abs(x-z)<=x*1e-6))
      throw RangeError('Limb and anchor require positive uniform scales')
  }
}
function project(v){return v.addScaledVector(axis,-v.dot(axis))}

// Hold an ankle or wrist in world space or relative to a moving contact.
// The solver rotates three joints. Root motion stays with the application.
export class LimbPlant{
  #upper;#lower;#tip;#pole;#up=new Vector3();#fade;
  #anchor=null;#point=new Vector3();#orientation=new Quaternion();#bend=new Vector3();
  #a=new Quaternion();#b=new Quaternion();#c=new Quaternion();#posed=false;
  #locked=false;#phase=0;#reachable=null;
  constructor(upper,lower,tip,{pole,up=new Vector3(0,1,0),fade=.12}={}){
    if(!Number.isFinite(fade)||fade<0)throw RangeError('Expected non-negative fade seconds');
    this.#upper=upper;this.#lower=lower;this.#tip=tip;this.#fade=fade;
    this.#pole=pole?unit(new Vector3(),pole):null;unit(this.#up,up);
    this.#check(null)
  }
  get active(){return this.#locked||this.#phase>0}
  get weight(){const t=this.#phase;return t*t*(3-2*t)}
  get reachable(){return this.#reachable}
  #check(anchor){
    const a=this.#upper,b=this.#lower,c=this.#tip;
    if(!a?.isObject3D||b?.parent!==a||c?.parent!==b)throw RangeError('Expected consecutive joints');
    if(!a.matrixAutoUpdate||!b.matrixAutoUpdate||!c.matrixAutoUpdate)
      throw RangeError('Joints need automatic matrix updates');
    if(!check(b.position).lengthSq()||!check(c.position).lengthSq())throw RangeError('Zero length limb');
    checkSpace(c);checkSpace(anchor,a)
  }
  lock({point,normal,offset=0,rotation,anchor=null}={}){
    this.#check(anchor);
    if(!Number.isFinite(offset)||offset&&!normal)throw RangeError('A finite contact offset needs a normal');
    if(point)target.copy(check(point));else this.#tip.getWorldPosition(target);
    if(rotation){
      goal.copy(check(rotation));
      if(!Number.isFinite(goal.w)||goal.lengthSq()<eps*eps)throw RangeError('Invalid contact rotation');
      goal.normalize()
    }else this.#tip.getWorldQuaternion(goal);
    if(normal){
      unit(normalWorld,normal);
      target.addScaledVector(normalWorld,offset);
      hint.copy(this.#up).applyQuaternion(goal);
      goal.premultiply(scratch.setFromUnitVectors(hint,normalWorld))
    }
    if(anchor){
      anchor.worldToLocal(target);
      goal.premultiply(anchor.getWorldQuaternion(scratch).invert())
    }
    this.#point.copy(target);this.#orientation.copy(goal).normalize();this.#anchor=anchor;
    if(!this.active)this.#bend.setScalar(0);
    this.#locked=true;this.#reachable=null;
    return this
  }
  release(){
    this.#locked=false;
    if(!this.active)this.#anchor=null;
    return this
  }
  // Restore before animation so the mixer never samples an old IK correction.
  restore(){
    if(this.#posed){
      this.#upper.quaternion.copy(this.#a);this.#lower.quaternion.copy(this.#b);this.#tip.quaternion.copy(this.#c);
      this.#tip.updateWorldMatrix(true,false);this.#posed=false
    }
    return this
  }
  #plane(dt){
    start.setFromMatrixPosition(this.#upper.matrixWorld);
    middle.setFromMatrixPosition(this.#lower.matrixWorld).sub(start);
    axis.subVectors(target,start);
    if(axis.lengthSq()<eps*eps)axis.setFromMatrixPosition(this.#tip.matrixWorld).sub(start);
    if(axis.lengthSq()<eps*eps)axis.copy(middle);
    axis.normalize();
    if(this.#pole){
      hint.copy(this.#pole);
      if(this.#upper.parent)hint.applyQuaternion(this.#upper.parent.getWorldQuaternion(scratch))
    }else hint.copy(middle).normalize();
    const bend=project(this.#bend);
    project(hint);
    // Transport the last bend across a parallel pole. Limit recovery to two
    // revolutions per second so a sign change cannot flip the knee in one tick.
    if(bend.lengthSq()>eps*eps){
      bend.normalize();
      if(hint.lengthSq()>1e-6){
        hint.normalize();
        const angle=Math.atan2(cross.crossVectors(bend,hint).dot(axis),bend.dot(hint));
        const max=4*Math.PI*dt;
        bend.applyAxisAngle(axis,clamp(angle,-max,max))
      }
    }else{
      if(hint.lengthSq()<1e-6)project(hint.copy(middle));
      if(hint.lengthSq()<eps*eps)project(Math.abs(axis.z)<.9?hint.set(0,0,1):hint.set(1,0,0));
      bend.copy(hint).normalize()
    }
    return bend
  }
  update(dt){
    if(!Number.isFinite(dt)||dt<0)throw RangeError('Expected non-negative delta seconds');
    this.restore();
    if(!this.active)return this;
    this.#check(this.#anchor);
    const step=this.#fade?dt/this.#fade:1;
    this.#phase=clamp(this.#phase+(this.#locked?step:-step));
    if(this.#phase<1e-10)this.#phase=0;
    if(this.#phase>1-1e-10)this.#phase=1;
    if(!this.#phase){
      if(!this.#locked)this.#anchor=null;
      this.#reachable=null;
      return this
    }
    const a=this.#upper,b=this.#lower,c=this.#tip,w=this.weight;
    target.copy(this.#point);goal.copy(this.#orientation);
    if(this.#anchor){
      this.#anchor.localToWorld(target);
      goal.premultiply(this.#anchor.getWorldQuaternion(scratch))
    }
    this.#a.copy(a.quaternion);this.#b.copy(b.quaternion);this.#c.copy(c.quaternion);
    c.getWorldQuaternion(animated);
    this.#reachable=solveTwoBone(a,b,c,target,this.#plane(dt),w);
    // Blend in world space independent of how far the parent has rotated.
    animated.slerp(goal,w);
    c.quaternion.copy(b.getWorldQuaternion(scratch).invert()).multiply(animated).normalize();
    c.updateWorldMatrix(true,false);this.#posed=true;
    return this
  }
  dispose(){
    this.restore();this.#locked=false;this.#phase=0;this.#anchor=null;this.#reachable=null
  }
}
