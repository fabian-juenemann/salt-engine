import {Body} from 'cannon-es';
import {Vector3} from 'three';

function vector(v){
  const out=v?.x===undefined?new Vector3().fromArray(v):new Vector3().copy(v);
  if(![out.x,out.y,out.z].every(Number.isFinite))throw RangeError('Invalid gravity vector');
  return out
}
function zone({center=[0,0,0],radius=1,gravity=[0,0,0],radial=0,feather=0,mask=-1}){
  if(!(radius>0&&Number.isFinite(radius)&&Number.isFinite(feather)&&feather>=0&&feather<=radius&&
    Number.isFinite(radial)&&Number.isInteger(mask)&&mask>=-2147483648&&mask<=4294967295))
    throw RangeError('Invalid gravity zone');
  return {center:vector(center),gravity:vector(gravity),radius,radial,feather,mask}
}

// Spherical acceleration overrides in insertion order. Apply only the
// difference from world gravity, once before each actual solver step.
export class LocalGravity{
  constructor(physics,{maxZones=8}={}){
    if(!Number.isSafeInteger(maxZones)||maxZones<1)throw RangeError('Invalid zone budget');
    this.physics=physics;this.maxZones=maxZones;this._zones=new Map();this._id=0;
    const acceleration=new Vector3();
    this._apply=()=>{
      const g=physics.world.gravity;
      for(const b of physics.active){
        if(b.type!==Body.DYNAMIC||b.sleepState===Body.SLEEPING)continue;
        const a=this.sample(b.position,acceleration,b.collisionFilterGroup);
        b.force.x+=(a.x-g.x)*b.mass;b.force.y+=(a.y-g.y)*b.mass;b.force.z+=(a.z-g.z)*b.mass
      }
    }
  }
  get size(){return this._zones.size}
  _wake(z){
    for(const b of this.physics.world.bodies)if(b.type===Body.DYNAMIC&&b.sleepState===Body.SLEEPING&&
      (z.mask&b.collisionFilterGroup)&&z.center.distanceToSquared(b.position)<z.radius*z.radius)b.wakeUp()
  }
  add(options={}){
    if(!this.physics||this.size>=this.maxZones)throw RangeError('No free gravity zone');
    const z=zone(options),id=++this._id;
    this._zones.set(id,z);this.physics.before.add(this._apply);this._wake(z);return id
  }
  update(id,options){
    const old=this._zones.get(id);
    if(!old)throw RangeError('Unknown gravity zone');
    const next=zone({...old,...options});
    if(next.center.equals(old.center)&&next.gravity.equals(old.gravity)&&next.radial===old.radial&&
      next.radius===old.radius&&next.feather===old.feather&&next.mask===old.mask)return this;
    this._wake(old);this._zones.set(id,next);this._wake(next);return this
  }
  remove(id){
    const z=this._zones.get(id);if(!z)return false;
    this._wake(z);this._zones.delete(id);
    if(!this.size)this.physics.before.delete(this._apply);
    return true
  }
  sample(point,out=new Vector3(),group=1){
    const x=point.x??point[0],y=point.y??point[1],z=point.z??point[2];
    if(!Number.isFinite(x)||!Number.isFinite(y)||!Number.isFinite(z)||!Number.isInteger(group))
      throw RangeError('Invalid gravity sample');
    out.copy(this.physics.world.gravity);
    for(const field of this._zones.values()){
      if(!(field.mask&group))continue;
      const {center,gravity,radius,radial,feather}=field;
      const dx=center.x-x,dy=center.y-y,dz=center.z-z,d2=dx*dx+dy*dy+dz*dz;
      if(d2>=radius*radius)continue;
      const d=Math.sqrt(d2),t=feather?Math.min(1,(radius-d)/feather):1,w=t*t*(3-2*t);
      // Soften the innermost 5% to avoid a direction singularity at the centre.
      const k=radial/Math.max(d,radius*.05);
      out.x+=w*(gravity.x+k*dx-out.x);out.y+=w*(gravity.y+k*dy-out.y);out.z+=w*(gravity.z+k*dz-out.z)
    }
    return out
  }
  clear(){for(const id of this._zones.keys())this.remove(id);return this}
  dispose(){this.clear();this.physics=this._apply=null}
}
