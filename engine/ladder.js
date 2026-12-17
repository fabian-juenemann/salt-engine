import {Vector3} from 'three';
import {smooth} from './math.js';
import {Walk,WalkWorld} from './walk.js';
import {Swim} from './swim.js';

const owners=new WeakMap(),eps=1e-8;

function point(value){
  const x=value?.x??value?.[0],y=value?.y??value?.[1],z=value?.z??value?.[2];
  if(![x,y,z].every(Number.isFinite))throw TypeError('Expected finite ladder coordinates');
  return new Vector3(x,y,z)
}

// A vertical sweep is a taller capsule. Horizontal legs reuse the rounded
// corner cast from WalkWorld, including tangency at the far endpoint.
function clear(world,terrain,a,b,r,h,hit){
  const dx=b.x-a.x,dz=b.z-a.z,low=Math.min(a.y,b.y);
  if(world._occupied(a.x,low,a.z,r,h+Math.abs(b.y-a.y)))return false;
  if((dx||dz)&&(world._occupied(b.x,b.y,b.z,r,h)||
     world._sweep(a.x,a.y,a.z,r,h,dx,dz,hit)&&hit.time<1-eps))return false;
  if(typeof terrain.ground==='number')return terrain.ground<=low+eps;
  const n=Math.max(1,Math.min(256,Math.ceil(Math.hypot(dx,dz)/Math.min(.06,r*.5))));
  for(let i=0;i<=n;i++){
    if(!(terrain._terrain(a.x+dx*i/n,a.z+dz*i/n)<=low+eps))return false
  }
  return true
}

export class Ladder{
  constructor(rig,{bottom,top,pass=[],reach=.95,speed=1.55}={}){
    if(!(rig instanceof Walk)||rig.disposed)throw TypeError('Expected a live Walk or Swim');
    this._lo=point(bottom);this._hi=point(top);
    if(!(this._hi.y>this._lo.y)||![speed,reach].every(n=>Number.isFinite(n)&&n>0))
      throw RangeError('Expected a positive ladder rise, reach and speed');
    if(!Array.isArray(pass)||pass.some(id=>!Number.isSafeInteger(id)&&!(typeof id==='string'&&id.length)))
      throw TypeError('Expected an array of WalkWorld blocker IDs');
    this.rig=rig;this._wet=rig instanceof Swim;
    this._reach=reach;this._speed=speed;this._pass=new Set(pass);
    this.direction=null;this.returning=this.blocked=this.disposed=false
  }
  get active(){return this._owns()}
  get available(){
    const a=this.rig;
    if(this.disposed||a.disposed||a.paused||owners.get(a)?._owns())return null;
    const start=a.feet,lo=this._lo,hi=this._hi,up=start.distanceToSquared(lo)<=start.distanceToSquared(hi);
    const entry=up?lo:hi,exit=up?hi:lo;
    const dx=start.x-entry.x,dz=start.z-entry.z;
    if(Math.abs(start.y-entry.y)>this._reach||dx*dx+dz*dz>this._reach*this._reach){
      if(this._version>=0)this._drop();
      return null
    }
    if(!this._p){
      this._p=Array.from({length:6},()=>new Vector3());
      this._at=new Float64Array(6);this._last=new Vector3();this._hit={};
      this._all=new WalkWorld({ground:(x,z)=>a.world._terrain(x,z)});
      this._path=new WalkWorld()
    }
    const p=this._p,y=Math.max(start.y,entry.y);
    p[0].copy(start);p[1].set(start.x,y,start.z);p[2].set(entry.x,y,entry.z);
    p[3].copy(entry);p[4].set(lo.x,hi.y,lo.z);p[5].copy(exit);
    for(let i=1;i<=5;i++){
      const d=p[i-1].distanceTo(p[i]);
      this._at[i]=this._at[i-1]+(d?Math.max(.16,d/this._speed):0)
    }
    if(!Number.isFinite(this._at[5]))return null;
    this._elapsed=0;this._collect();
    return this._landing(entry)&&this._route(false)?(up?'up':'down'):null
  }
  _drop(){
    this._all.clear();this._path.clear();this._version=-1
  }
  // Every valid approach is within reach of an anchor. Filter that region
  // once per world revision. Only the two climb legs may skip named rails.
  _collect(){
    const a=this.rig,w=a.world;
    if(this._version===w._version)return;
    const lo=this._lo,hi=this._hi,r=this._reach+a.radius+eps;
    const x0=Math.min(lo.x,hi.x)-r,x1=Math.max(lo.x,hi.x)+r;
    const z0=Math.min(lo.z,hi.z)-r,z1=Math.max(lo.z,hi.z)+r;
    const all=this._all._boxes,path=this._path._boxes;
    all.length=path.length=0;
    for(const b of w._boxes){
      if(b.max.x<x0||b.min.x>x1||b.max.z<z0||b.min.z>z1)continue;
      all.push(b);if(!this._pass.has(b.id))path.push(b)
    }
    this._version=w._version
  }
  _landing(p){
    const a=this.rig,w=this._all;
    if(w._occupied(p.x,p.y,p.z,a.radius,a.height))return false;
    const floor=w._floor(p.x,p.y,p.z,a.radius,this._hit);
    if(!Number.isFinite(floor)||floor>p.y+eps)return false;
    if(floor>=p.y-eps)return true;
    if(!this._wet||p.y!==this._lo.y)return false;
    const b=a._bounds;
    if(b&&(p.x<b.minX||p.x>b.maxX||p.z<b.minZ||p.z>b.maxZ))return false;
    const water=typeof a._water==='function'?a._water(p.x,p.z):a._water;
    return Number.isFinite(water)&&water-p.y>=a._draft-eps
  }
  _route(back){
    this._collect();
    const a=this.rig,w=this._all,p=this._p,t=this._at;
    if(back){
      const q=p[0];
      if(!(w._terrain(q.x,q.z)<=q.y+eps)||w._occupied(q.x,q.y,q.z,a.radius,a.height))return false
    }else if(!this._landing(p[5]))return false;
    for(let i=1;i<=5;i++){
      if(t[i]===t[i-1]||(back?t[i-1]>=this._elapsed:t[i]<=this._elapsed))continue;
      const from=!back&&t[i-1]<this._elapsed?a.feet:p[i-1];
      const to=back&&t[i]>this._elapsed?a.feet:p[i];
      if(!clear(i>3?this._path:w,a.world,from,to,a.radius,a.height,this._hit))return false
    }
    return true
  }
  start(){
    const direction=this.available;
    if(!direction)return false;
    const a=this.rig;
    this.direction=direction;owners.set(a,this);
    this._last.copy(a.feet);this._yaw=a.yaw;this._pitch=a.pitch;
    this._phase=a._phase;this._weight=a._weight;this._offset=a._offset;this._roll=a._roll;
    if(this._wet)this._tuck=a._tuck;
    a.stop();return true
  }
  _pose(weight,seed){
    const a=this.rig;
    a._phase=this._phase;a._weight=this._weight*weight;
    a._offset=this._offset*weight;a._roll=this._roll*weight;
    if(this._wet){a._tuck=this._tuck*weight;a._tuckRate=0}
    a._pose();
    if(this._wet){a._sample();a._cross(seed)}
  }
  _release(){
    if(owners.get(this.rig)===this)owners.delete(this.rig);
    this.direction=null;this.blocked=this.returning=this._cancelled=false
  }
  _owns(){
    const a=this.rig;
    if(owners.get(a)!==this)return false;
    if(a.disposed||!a.feet.equals(this._last)||a.yaw!==this._yaw||a.pitch!==this._pitch){
      this._release();return false
    }
    return true
  }
  cancel(){
    if(!this._owns()||this._cancelled||!this._route(true))return false;
    if(!this._elapsed){this._release();this._pose(1,true);return true}
    this.returning=this._cancelled=true;return true
  }
  _arrive(back){
    const a=this.rig,wet=a.underwater;
    if(!a.teleport(this._p[back?0:5])){
      this.blocked=true;this.returning=true;a.velocity.set(0,0,0);return
    }
    this._release();
    // Teleports seed water state silently. A terminal ladder step is still
    // continuous motion, so use the same hysteresis as an intermediate step.
    if(this._wet)a.underwater=wet;
    if(back)this._pose(1,false);
    else if(this._wet)a._cross(false)
  }
  update(dt){
    if(!Number.isFinite(dt)||dt<0)throw RangeError('Expected nonnegative elapsed seconds');
    if(!this._owns())return false;
    const a=this.rig;
    if(!dt||a.paused)return true;
    // A changed landing sends us back along the already travelled path.
    if(!this._route(this.returning)){
      if(this._cancelled||!this._route(!this.returning)){
        this.blocked=true;a.velocity.set(0,0,0);return true
      }
      this.returning=!this.returning
    }
    this.blocked=false;
    const elapsed=Math.min(dt,.125),times=this._at,total=times[5];
    a.droppedTime+=dt-elapsed;
    const now=this._elapsed+(this.returning?-elapsed:elapsed);
    if(now<=0||now>=total){this._arrive(now<=0);return true}
    this._elapsed=now;
    let i=1;
    while(times[i]<now)i++;
    const start=times[i-1],span=times[i]-start,t=(now-start)/span;
    const from=this._p[i-1],to=this._p[i];
    a.feet.lerpVectors(from,to,smooth(0,1,t));
    a.velocity.subVectors(to,from).multiplyScalar((this.returning?-6:6)*t*(1-t)/span);
    a.grounded=false;a.surface=null;
    this._last.copy(a.feet);this._pose(1-smooth(0,total,now),false);
    return true
  }
  dispose(){
    if(this.disposed)return;
    // Teardown is synchronous. Prefer the approach, then the current pose,
    // then a reachable landing if a rail prevents release in place.
    const a=this.rig;
    if(this._owns()){
      if(this._route(true)&&a.teleport(this._p[0]))this._pose(1,true);
      else if(!a.teleport(a.feet)&&!(this._route(false)&&a.teleport(this._p[5]))){
        a.stop();a.blocked=a.stuck=true
      }
    }
    if(this._p)this._drop();
    this._release();this._pass.clear();this.disposed=true
  }
}
