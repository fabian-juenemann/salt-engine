// Optional entry point. Sleeping bodies retain their last transform.
import {Body,Box,Cylinder,Plane,Sphere,World,SAPBroadphase,Vec3,Quaternion as Q,RaycastResult,DistanceConstraint,HingeConstraint,PointToPointConstraint,LockConstraint} from 'cannon-es';
import {Vector3,Quaternion} from 'three';
import {FixedStep} from './time.js';

function v(a){
  const result=a?.x!==undefined?new Vec3(a.x,a.y,a.z):new Vec3(...(a||[]));
  if(!(Number.isFinite(result.x)&&Number.isFinite(result.y)&&Number.isFinite(result.z)))throw RangeError('Invalid physics vector');
  return result
}
function q(a){
  const result=a?.x!==undefined?new Q(a.x,a.y,a.z,a.w):new Q(...(a||[]));
  const norm=result.x**2+result.y**2+result.z**2+result.w**2;
  if(!Number.isFinite(norm)||norm<1e-24)throw RangeError('Invalid physics rotation');
  if(Math.abs(norm-1)>1e-8)result.normalize();
  return result
}
const rv=new Vector3(),rq=new Quaternion(),pq=new Quaternion();

// The SAP list is sorted on *lower AABB bounds*. End a run on those same
// bounds, before testing masks or sleep states, even for static-static pairs.
export class Sweep extends SAPBroadphase{
  collisionPairs(world,left,right){
    // A ray may have cleared dirty, followed by a moved body or axis switch.
    // Insertion sort is linear on the usual, already ordered frame.
    this.sortList();this.dirty=false;
    const list=this.axisList,axis='xyz'[this.axisIndex];
    if(!this.next||this.next.length<list.length)this.next=new Uint32Array(Math.max(32,list.length*2));
    const next=this.next;
    for(let i=list.length-1,awake=list.length;i>=0;i--){
      const b=list[i];next[i]=awake;
      if(b.type!==Body.STATIC&&b.sleepState!==Body.SLEEPING)awake=i
    }
    let tests=0;
    const start=left.length;
    for(let i=0;i<list.length;i++){
      const a=list[i],hi=a.aabb.upperBound[axis],fixed=a.type===Body.STATIC||a.sleepState===Body.SLEEPING;
      for(let j=fixed?next[i]:i+1;j<list.length;j=fixed?next[j]:j+1){
        const b=list[j];if(b.aabb.lowerBound[axis]>hi)break;
        tests++;
        if(this.needBroadphaseCollision(a,b)&&a.aabb.overlaps(b.aabb)){left.push(a);right.push(b)}
      }
    }
    this.tests=tests;this.pairs=left.length-start
  }
  aabbQuery(world,box,result=[]){
    this.sortList();this.dirty=false;
    const axis='xyz'[this.axisIndex],end=box.upperBound[axis];
    for(const b of this.axisList){
      if(b.aabb.lowerBound[axis]>end)break;
      if(b.aabb.overlaps(box))result.push(b)
    }
    return result
  }
}
// Stable IDs survive body removal. A dense n*(n-1)/2 matrix touches all pairs
// on every solver tick even when only a few contacts exist.
function pair(a,b){
  const hi=Math.max(a.id,b.id),lo=Math.min(a.id,b.id);
  return hi<134217728?hi*(hi-1)*.5+lo:hi+'/'+lo
}
class ContactSet{
  constructor(){this.keys=new Set()}
  get(a,b){return this.keys.has(pair(a,b))?1:0}
  set(a,b,flag){if(flag)this.keys.add(pair(a,b));else this.keys.delete(pair(a,b))}
  setNumObjects(){}
  reset(){this.keys.clear()}
}
// For compounds, stage fresh local transforms first. Recomputing mass,
// bounds and radius after every single append is quadratic in shape count.
function bindShape(body,shape,offset,rotation,batch){
  if(!batch){body.addShape(shape,offset,rotation);return}
  body.shapes.push(shape);body.shapeOffsets.push(offset);body.shapeOrientations.push(rotation)
}
function attach(body,o,batch=false){
  const {shape='box',size=[1,1,1],radius=.5,height=1,segments=12,offset,rotation}=o;
  let s=shape;
  if((shape==='sphere'||shape==='capsule')&&!(Number.isFinite(radius)&&radius>0))throw RangeError('Invalid radius');
  if((shape==='cylinder'||shape==='capsule')&&!(Number.isFinite(height)&&height>0&&Number.isSafeInteger(segments)&&segments>=3))
    throw RangeError('Invalid cylinder');
  if(shape==='box'){
    const half=v(size).scale(.5);
    if(!(half.x>0&&half.y>0&&half.z>0))throw RangeError('Invalid box dimensions');
    s=new Box(half)
  }
  else if(shape==='plane')s=new Plane();
  else if(shape==='sphere')s=new Sphere(radius);
  else if(shape==='cylinder'){
    const top=o.top??radius,bottom=o.bottom??radius;
    if(!(Number.isFinite(top)&&top>=0&&Number.isFinite(bottom)&&bottom>=0&&top+bottom>0))throw RangeError('Invalid cylinder radii');
    s=new Cylinder(top,bottom,height,segments)
  }
  else if(shape==='capsule'){
    const a=v(offset),r=q(rotation),d=r.vmult(new Vec3(0,height*.5,0));
    bindShape(body,new Sphere(radius),a.vadd(d),new Q(),batch);
    bindShape(body,new Sphere(radius),a.vsub(d),new Q(),batch);
    s=new Cylinder(radius,radius,height,segments)
  }
  if(!s?.calculateWorldAABB)throw TypeError('Unknown shape');
  bindShape(body,s,v(offset),q(rotation),batch)
}
function sync(obj,b,a){
  if(typeof obj==='function'){obj(b,a);return}
  if(!obj)return;
  obj.position.lerpVectors(b.previousPosition,b.position,a);
  // Cannon quaternions expose public x,y,z,w, while Three interpolation
  // expects native Quaternion storage.
  obj.quaternion.copy(b.previousQuaternion).slerp(rq.copy(b.quaternion),a);
  if(obj.parent&&!obj.parent.isScene){
    obj.parent.worldToLocal(obj.position);
    obj.quaternion.premultiply(obj.parent.getWorldQuaternion(pq).invert());
  }
  if(!obj.matrixAutoUpdate)obj.updateMatrix()
}

// cannon-es 0.20.0 transforms the inner compound for each outer shape.
// Cache world centres per query. Retain the original order, material tests,
// contact creation and solver. Other shape types always take the normal path.
function filterBoxes(world,stats){
  const narrow=world.narrowphase,collect=narrow.getContacts.bind(narrow);
  const cache=new WeakMap(),offset=new Vec3();
  const left=[],right=[],as=[],ao=[],ar=[],bs=[],bo=[],br=[];
  let epoch=0;
  function centers(body){
    const shapes=body.shapes,n=shapes.length;
    let entry=cache.get(body);
    if(entry?.epoch===epoch)return entry.boxes?entry.data:null;
    if(!entry||entry.data.length<n*4)cache.set(body,entry={data:new Float64Array(n*4)});
    entry.epoch=epoch;entry.boxes=true;
    const out=entry.data;
    for(let i=0,k=0;i<n;i++,k+=4){
      const shape=shapes[i];
      if(shape.constructor!==Box){entry.boxes=false;return null}
      body.quaternion.vmult(body.shapeOffsets[i],offset);
      out[k]=offset.x+body.position.x;out[k+1]=offset.y+body.position.y;
      out[k+2]=offset.z+body.position.z;out[k+3]=shape.boundingSphereRadius
    }
    return out
  }
  narrow.getContacts=function(p1,p2,w,contacts,prev,friction,pool){
    epoch++;
    let first=0;
    for(let i=0;i<=p1.length;i++){
      const end=i===p1.length,a=p1[i],b=p2[i];
      let ca,cb;
      if(!end&&(a.shapes.length*b.shapes.length<128||!(ca=centers(a))||!(cb=centers(b))))continue;
      if(end&&!first)return collect(p1,p2,w,contacts,prev,friction,pool);
      if(i>first){
        for(let j=first;j<i;j++){left.push(p1[j]);right.push(p2[j])}
        try{collect(left,right,w,contacts,prev,friction,pool)}
        finally{left.length=right.length=0}
      }
      if(end)return;
      first=i+1;
      const shapesA=a.shapes,offsetsA=a.shapeOffsets,rotationsA=a.shapeOrientations;
      const shapesB=b.shapes,offsetsB=b.shapeOffsets,rotationsB=b.shapeOrientations;
      stats.pairs+=shapesA.length*shapesB.length;
      // These windows are private to the synchronous built-in box resolver.
      // Restore real arrays before contact callbacks and also on an exception.
      left[0]=a;right[0]=b;
      a.shapes=as;a.shapeOffsets=ao;a.shapeOrientations=ar;
      b.shapes=bs;b.shapeOffsets=bo;b.shapeOrientations=br;
      try{
        for(let j=0,u=0;j<shapesA.length;j++,u+=4){
          let count=0;
          for(let k=0,v=0;k<shapesB.length;k++,v+=4){
            const x=ca[u]-cb[v],y=ca[u+1]-cb[v+1],z=ca[u+2]-cb[v+2],r=ca[u+3]+cb[v+3];
            if(x*x+y*y+z*z>r*r*(1+1e-12))continue;
            bs[count]=shapesB[k];bo[count]=offsetsB[k];br[count++]=rotationsB[k]
          }
          if(!count)continue;
          stats.candidates+=count;
          as[0]=shapesA[j];ao[0]=offsetsA[j];ar[0]=rotationsA[j];
          bs.length=bo.length=br.length=count;
          collect(left,right,w,contacts,prev,friction,pool)
        }
      }finally{
        a.shapes=shapesA;a.shapeOffsets=offsetsA;a.shapeOrientations=rotationsA;
        b.shapes=shapesB;b.shapeOffsets=offsetsB;b.shapeOrientations=rotationsB;
        left.length=right.length=as.length=ao.length=ar.length=bs.length=bo.length=br.length=0
      }
    }
  }
}

export class Physics{
  constructor({gravity=[0,-9.81,0],hz=60,maxSteps=5,iterations=9,friction=.54,restitution=.06,axis=0,broadphase,
    onImpact,threshold=.5,impactRadius=0,impactLimit=impactRadius?8:0,sparse=true,compoundCull=true}={}){
    if(![0,1,2].includes(axis)||!Number.isSafeInteger(iterations)||iterations<1||
      !Number.isFinite(friction)||friction<0||!Number.isFinite(restitution)||restitution<0||
      !Number.isFinite(threshold)||threshold<0||!Number.isFinite(impactRadius)||impactRadius<0||
      !Number.isSafeInteger(impactLimit)||impactLimit<0)throw RangeError('Invalid physics settings');
    this.clock=new FixedStep({hz,maxSteps});
    const sweep=broadphase||new Sweep();sweep.axisIndex=axis;
    const w=this.world=new World({gravity:v(gravity),allowSleep:true,broadphase:sweep});
    if(sparse){w.collisionMatrix=new ContactSet();w.collisionMatrixPrevious=new ContactSet()}
    this.hits=new Set();
    w.solver.iterations=iterations;Object.assign(w.defaultContactMaterial,{friction,restitution});
    this.onImpact=onImpact;this.threshold=threshold;this.active=new Set();this.changed=new Set();
    this.views=new Map();this.before=new Set();this.after=new Set();this.slept=new Set();
    this.impactHandlers=new Set();this.solved=new Set();
    this.result=new RaycastResult();this.stepped=0;
    this.impactLimit=impactLimit;this.impactRadius=impactRadius;
    this.impacts={pairs:0,merged:0,dropped:0,emitted:0};
    this.compoundStats={pairs:0,candidates:0};this._enableCull=compoundCull;
    this._events=[];this._used=0;
    this._wake=e=>{
      const b=e.target;
      b.previousPosition.copy(b.position);b.previousQuaternion.copy(b.quaternion);this.active.add(b)
    };
    this._sleep=e=>{this.active.delete(e.target);this.changed.add(e.target);this._justSlept=true};
    this._supported=new Set();
    this._guard=()=>this._guardSleep();
    w.addEventListener('preStep',this._guard);
    this._hit=e=>{
      if(!this.onImpact&&!this.impactHandlers.size)return;
      const c=e.contact;
      if(!c.enabled||c.bi.isTrigger||c.bj.isTrigger||e.target!==c.bi&&c.bi.type!==Body.STATIC)return;
      const speed=c.getImpactVelocityAlongNormal();
      if(speed>0&&speed>=this.threshold){
        const id=pair(c.bi,c.bj);if(this.hits.has(id))return;
        this.hits.add(id);this.impacts.pairs++;
        if(this.impactLimit)this._cluster(speed,c);
        else this._deliver(speed,c)
      }
    };
    this._step=(dt,t,n)=>{
      const running=this.active.size>0;
      if(running){
        if(this.hits.size)this.hits.clear();
        for(const fn of this.before)fn(dt,t,n);
        w.step(dt);this.stepped++;
        if(this._used){
          try{
            for(let i=0;i<this._used;i++){
              const hit=this._events[i];this._deliver(hit.speed,hit.contact,hit)
            }
          }finally{
            for(let i=0;i<this._used;i++)this._events[i].contact=null;
            this._used=0
          }
        }
        for(const fn of this.solved)fn(dt,t,n);
        this._notifySleep()
      }
      for(const fn of this.after)fn(dt,t,n,running)
    }
  }
  _deliver(speed,c,hit){
    this.impacts.emitted++;this.onImpact?.(speed,c.bi,c.bj,c,hit);
    for(const fn of this.impactHandlers)fn(speed,c.bi,c.bj,c,hit)
  }
  _notifySleep(){
    if(this._justSlept){
      this._justSlept=false;
      for(const fn of this.slept)fn()
    }
  }
  // Under weak local gravity a freely falling body can stay slower than
  // the normal sleep threshold for an entire timeout. Just before cannon
  // clears forces, require a resisting contact or a joint in this case.
  _guardSleep(){
    const w=this.world,supported=this._supported;
    let checked=false;
    for(const b of this.active){
      if(b.sleepState!==Body.SLEEPY||w.time-b.timeLastSleepy<=b.sleepTimeLimit||!b.force.lengthSquared())continue;
      if(!checked){
        checked=true;
        for(const c of w.contacts)if(c.enabled&&c.multiplier>0){
          if(c.bi.force.dot(c.ni)>0)supported.add(c.bi);
          if(c.bj.force.dot(c.ni)<0)supported.add(c.bj)
        }
        for(const c of w.constraints){supported.add(c.bodyA);supported.add(c.bodyB)}
      }
      if(!supported.has(b))b.wakeUp()
    }
    if(checked)supported.clear()
  }
  // Bounded audio/event selection. Contact equations and solver order stay intact.
  _cluster(speed,c){
    const p=c.bi.position,r=c.ri,x=p.x+r.x,y=p.y+r.y,z=p.z+r.z,range=this.impactRadius**2;
    let weak=0,slot,count=1;
    for(let i=0;i<this._used;i++){
      const hit=this._events[i];
      if((x-hit.x)**2+(y-hit.y)**2+(z-hit.z)**2<=range){
        this.impacts.merged++;hit.count++;
        if(hit.speed>=speed)return;
        slot=hit;count=hit.count;break
      }
      if(hit.speed<this._events[weak].speed)weak=i
    }
    if(!slot){
      if(this._used<this.impactLimit)slot=this._events[this._used++]??={};
      else{
        slot=this._events[weak];this.impacts.dropped++;
        if(slot.speed>=speed)return
      }
    }
    slot.speed=speed;slot.contact=c;slot.x=x;slot.y=y;slot.z=z;slot.count=count
  }
  add(o={}){
    const {object,parts,shape,position,quaternion,velocity,angularVelocity,mode,material}=o;
    let {mass=0}=o;
    if(!Number.isFinite(mass)||mass<0)throw RangeError('Invalid body mass');
    if([o.linearDamping,o.angularDamping].some(x=>x!=null&&!(Number.isFinite(x)&&x>=0&&x<=1))||
      [o.sleepSpeed,o.sleepAfter].some(x=>x!=null&&!(Number.isFinite(x)&&x>=0)))throw RangeError('Invalid damping or sleep settings');
    const type=mode==='kinematic'?Body.KINEMATIC:mode==='static'?Body.STATIC:mass>0?Body.DYNAMIC:Body.STATIC;
    if(type!==Body.DYNAMIC)mass=0;
    const b=new Body({
      mass,type,material,position:v(position??object?.getWorldPosition?.(rv)),
      quaternion:q(quaternion??object?.getWorldQuaternion?.(rq)??(shape==='plane'?[-Math.SQRT1_2,0,0,Math.SQRT1_2]:undefined)),
      velocity:v(velocity),angularVelocity:v(angularVelocity),
      linearDamping:o.linearDamping??.025,angularDamping:o.angularDamping??.08,
      sleepSpeedLimit:o.sleepSpeed??.16,sleepTimeLimit:o.sleepAfter??.55,
      allowSleep:type!==Body.KINEMATIC&&o.sleep!==false,fixedRotation:!!o.fixedRotation,
      collisionFilterGroup:o.group??1,collisionFilterMask:o.mask??-1,collisionResponse:!o.trigger,isTrigger:!!o.trigger
    });
    if(parts){
      if(!parts.length)throw Error('Empty compound');
      const batch=parts.length>1;
      for(const part of parts)attach(b,part,batch);
      if(batch){
        b.updateMassProperties();b.updateBoundingRadius();b.aabbNeedsUpdate=true;
        for(const s of b.shapes)s.body=b
      }
    }else attach(b,o);
    if(this._enableCull&&b.shapes.length>=12){
      filterBoxes(this.world,this.compoundStats);this._enableCull=false
    }
    this.views.set(b,object);
    if(type!==Body.STATIC){
      this.active.add(b);b.addEventListener('wakeup',this._wake);b.addEventListener('sleep',this._sleep);b.addEventListener('collide',this._hit)
    }
    this.world.addBody(b);this.world.broadphase.dirty=true;
    sync(object,b,1);if(o.asleep){b.sleep();this.active.delete(b)}return b
  }
  link(a,b,{type='point',pivotA,pivotB,axisA=[0,1,0],axisB=axisA,distance,maxForce=1e6,collide=false}={}){
    let c;
    if(type==='hinge')c=new HingeConstraint(a,b,{pivotA:v(pivotA),pivotB:v(pivotB),axisA:v(axisA),axisB:v(axisB),maxForce});
    else if(type==='lock')c=new LockConstraint(a,b,{maxForce});
    else if(type==='distance')c=new DistanceConstraint(a,b,distance,maxForce);
    else if(type==='point')c=new PointToPointConstraint(a,v(pivotA),b,v(pivotB),maxForce);
    else throw TypeError('Unknown joint');
    c.collideConnected=collide;this.world.addConstraint(c);a.wakeUp();b.wakeUp();return c
  }
  unlink(c){this.world.removeConstraint(c);c.bodyA.wakeUp();c.bodyB.wakeUp()}
  teleport(b,position,quaternion=b.quaternion,stop=true){
    const pos=v(position),rot=q(quaternion);
    this._wakeNeighbors(b);
    b.position.copy(pos);b.previousPosition.copy(b.position);b.quaternion.copy(rot);b.previousQuaternion.copy(b.quaternion);
    if(stop){b.velocity.setZero();b.angularVelocity.setZero();b.force.setZero();b.torque.setZero()}
    b.aabbNeedsUpdate=true;this.world.broadphase.dirty=true;b.updateInertiaWorld(true);b.wakeUp();
    this._wakeNeighbors(b);
    sync(this.views.get(b),b,1);return b
  }
  impulse(b,force,offset){b.applyImpulse(v(force),v(offset));b.wakeUp();return b}
  ray(from,to,options={},out=this.result){
    out.reset();return this.world.raycastClosest(v(from),v(to),options,out)?out:null
  }
  _wakeNeighbors(b){
    if(b.aabbNeedsUpdate)b.updateAABB();
    this.wakeBounds(b.aabb.lowerBound,b.aabb.upperBound,.03,b)
  }
  wakeBounds(min,max,pad=.03,except){
    let count=0;
    for(const b of this.world.bodies)if(b!==except&&b.type===Body.DYNAMIC&&b.sleepState===Body.SLEEPING){
      if(b.aabbNeedsUpdate)b.updateAABB();
      const lo=b.aabb.lowerBound,hi=b.aabb.upperBound;
      if(hi.x+pad>=min.x&&lo.x-pad<=max.x&&hi.y+pad>=min.y&&lo.y-pad<=max.y&&hi.z+pad>=min.z&&lo.z-pad<=max.z){
        b.wakeUp();count++
      }
    }
    return count
  }
  _detach(b){
    b.removeEventListener('wakeup',this._wake);b.removeEventListener('sleep',this._sleep);b.removeEventListener('collide',this._hit);
    this.active.delete(b);this.changed.delete(b)
  }
  // Only for unlinked, sleeping fragments owned by Structure. Keep the same
  // shapes, pose and world index, releasing the interpolated view closure.
  _freeze(b){
    this._detach(b);this.views.set(b,undefined);
    b.mass=0;b.type=Body.STATIC;b.force.setZero();b.torque.setZero();
    b.updateMassProperties();b.updateSolveMassProperties();this.world.broadphase.dirty=true
  }
  remove(b,wake=true){
    if(!this.views.has(b))return false;
    const w=this.world;
    if(wake)this._wakeNeighbors(b);
    for(let i=w.constraints.length-1;i>=0;i--){
      const c=w.constraints[i];if(c.bodyA===b||c.bodyB===b)this.unlink(c)
    }
    this._detach(b);this.views.delete(b);
    w.removeBody(b);w.broadphase.dirty=true;return true
  }
  advance(dt){
    if(!Number.isFinite(dt)||dt<0)throw RangeError('Expected finite nonnegative seconds');
    // Explicit Body.sleep() does not emit cannon's automatic sleep event.
    for(const b of this.active)if(b.sleepState===Body.SLEEPING){
      this.active.delete(b);this.changed.add(b);this._justSlept=true
    }
    this._notifySleep();
    let alpha=this.clock.alpha;
    if(!dt||!this.active.size&&!this.after.size){
      this.clock.count=0;if(!this.changed.size)return alpha
    }else alpha=this.clock.advance(dt,this._step);
    for(const b of this.changed)if(!this.active.has(b))sync(this.views.get(b),b,1);
    this.changed.clear();
    for(const b of this.active){
      if(b.sleepState===Body.SLEEPING){this.active.delete(b);sync(this.views.get(b),b,1)}
      else sync(this.views.get(b),b,alpha)
    }
    return alpha
  }
  dispose(){
    this.world.removeEventListener('preStep',this._guard);
    this.before.clear();this.after.clear();this.slept.clear();this.solved.clear();this.impactHandlers.clear();
    for(const b of this.views.keys())this.remove(b,false);
    this.onImpact=null;this.result.reset();this.clock.reset();this.hits.clear();
    this._events.length=this._used=0;
    this.world.contacts.length=this.world.frictionEquations.length=0;
    this.world.addBodyEvent.body=this.world.removeBodyEvent.body=null;
    this.world.collisionMatrix.reset();this.world.collisionMatrixPrevious.reset()
  }
}
