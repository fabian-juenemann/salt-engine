// Passive articulated bodies for metre-scale, Y-up humanoids.
// The neutral rig supplies segment frames. No assumptions about bone axes.
// Relative masses adapted from de Leva (1996), see docs/ragdoll.md.
import {Matrix4,Quaternion,Vector3} from 'three';
import {Body,Equation,PointToPointConstraint,Vec3} from 'cannon-es';
import {Physics} from './physics.js';

const rad=Math.PI/180, V=()=>new Vector3(), Q=()=>new Quaternion();
const x=V(),y=V(),z=V(),q=Q(),r=Q(),s=Q(),m=new Matrix4();
const finite=Number.isFinite, clamp=(n,lo,hi)=>Math.max(lo,Math.min(hi,n));
function range(v,lo,hi,label){
  if(!finite(v)||v<lo||v>hi)throw RangeError('Invalid '+label);
  return v
}
function vector(a){
  const v=Array.isArray(a)?V().fromArray(a):V().copy(a);
  if(!finite(v.x)||!finite(v.y)||!finite(v.z)||v.lengthSq()>1e14)throw RangeError('Invalid ragdoll vector');
  return v
}
function unit(v){
  if(!(v.lengthSq()>1e-10&&finite(v.lengthSq())))throw RangeError('Degenerate ragdoll frame');
  return v.normalize()
}
function basis(up,forward){
  const b=unit(up.clone()),a=unit(V().crossVectors(b,forward));
  return Q().setFromRotationMatrix(m.makeBasis(a,b,V().crossVectors(a,b)))
}
function point(node){return V().setFromMatrixPosition(node.matrixWorld)}
function size(node){
  const {x,y,z}=node.scale;
  if(!finite(x+y+z)||x<=0||Math.max(Math.abs(x-y),Math.abs(x-z))>x*1e-5)
    throw RangeError('Ragdoll requires uniform positive scales');
  if(!node.matrixWorldAutoUpdate)throw TypeError('Automatic world matrices required')
}
function measure(root,names){
  if(!root?.isObject3D)throw TypeError('Expected an actor root');
  const bones=new Map();
  root.traverse(o=>{if(o.isBone&&o.name)bones.set(o.name,bones.has(o.name)?null:o)});
  const get=(name,alternate)=>{
    const key=names?.[name]??(bones.has(name)?name:alternate??name);
    const bone=bones.get(key);
    if(!bone?.isBone||!bone.parent||!bone.matrixAutoUpdate)throw Error('Missing or ambiguous ragdoll bone '+key);
    for(let n=bone;n;n=n.parent)size(n);
    return bone
  };
  root.updateWorldMatrix(true,true);
  const hip=get('Hips'),chest=get('Chest','Spine1'),neck=get('Neck'),head=get('Head');
  const low=point(hip),waist=point(chest),high=point(neck);
  const up=unit(high.clone().sub(low)),lateral=point(get('LeftArm')).sub(point(get('RightArm')));
  const forward=unit(V().crossVectors(lateral,up)),upright=basis(up,forward),down=basis(up.clone().negate(),forward);
  const width=range(lateral.length(),.04,4,'shoulder span');
  const k=range((high.distanceTo(low)+low.distanceTo(point(get('LeftFoot'))))/1.43,.2,5,'actor dimensions');
  const parts=[],used=new Set();
  function add(name,node,parent,axes,offset,shape,mass,limit=null,joint=axes){
    if(used.has(node))throw Error('Overlapping ragdoll bones');
    used.add(node);
    const chain=[];
    if(parent){
      let n=node.parent;
      while(n!==parent.node){
        if(!n||used.has(n))throw Error('Invalid ragdoll hierarchy at '+node.name);
        chain.unshift(n);n=n.parent
      }
    }
    const local=node.getWorldQuaternion(Q()).invert().multiply(axes);
    const part={name,node,parent,chain,axes,local,inverse:local.clone().invert(),shape,mass,limit,offset,
      joint:parent&&parent.axes.clone().invert().multiply(joint),
      origin:V(),center:V(),rotation:Q(),velocity:V(),spin:V(),body:null};
    parts.push(part);return part
  }
  const waistHeight=range(waist.distanceTo(low),.04*k,.65*k,'pelvis');
  const trunk=range(high.distanceTo(waist),.08*k,.63*k,'chest');
  // Split the abdomen between the lumbar box and the rib cage.
  const hips=add('hips',hip,null,upright,V().set(0,(waistHeight-.13*k)/2,.003*k),
    {size:[.80*width,waistHeight+.13*k,.291*k]},.19335);
  const torso=add('chest',chest,hips,upright,V().set(0,trunk*.5,.014*k),
    {size:[.865*width,trunk,.269*k]},.24125,[-28,53,-42,42,-30,30]);
  const radius=clamp(.077*k+.56*high.distanceTo(point(head)),.108*k,.15*k);
  add('head',head,torso,upright,V().set(0,radius*.79,.025*k),
    {shape:'sphere',radius},.0694,[-42,49,-61,61,-34,34]);
  for(const [side,sign] of [['Left',1],['Right',-1]]){
    const tag=side.toLowerCase(),bone=suffix=>get(side+suffix);
    function segment(label,node,end,parent,radius,com,mass,limit,joint,facing=forward){
      const axis=point(end).sub(point(node)),length=range(axis.length(),.065*k,.8*k,label);
      const axes=basis(axis,facing),r=Math.min(radius*k,.34*length);
      // The collision shape is centred on the segment, the mass lies closer to the joint.
      const offset=V().set(0,(.5-com)*length,0);
      const shape={shape:'capsule',radius:r,height:length-1.6*r,segments:8,offset};
      return add(tag+label,node,parent,axes,V().set(0,com*length,0),shape,mass,limit,joint)
    }
    const a=bone('Arm'),e=bone('ForeArm'),w=bone('Hand');
    const shoulder=basis(V().set(.47*sign,-.79,.32).applyQuaternion(upright),forward);
    const arm=segment('Arm',a,e,torso,.068,.577,.0271,[106,95],shoulder);
    const fore=segment('ForeArm',e,w,arm,.054,.457,.0162,[-3,145,-55,55,-10,10],arm.axes);
    add(tag+'Hand',w,fore,fore.axes,V().set(.011*sign*k,.08*k,0),
      {size:[.084*k,.18*k,.1*k]},.0061,[-56,60,-60,60,-32,32]);
    const hipJoint=bone('UpLeg'),knee=bone('Leg'),foot=bone('Foot');
    // Use toe direction when available to preserve natural knee tracking.
    const toe=bones.get(names?.[side+'ToeBase']??side+'ToeBase');
    const toeDir=toe&&point(toe).sub(point(foot)).projectOnPlane(up).normalize();
    const facing=toeDir&&toeDir.dot(forward)>.87?toeDir:forward;
    const thigh=segment('Thigh',hipJoint,knee,hips,.093,.41,.1416,
      [-32,124,-40,40,sign===1?-20:-53,sign===1?53:20],down,facing);
    const shin=segment('Shin',knee,foot,thigh,.069,.446,.0433,[-142,2,-14,14,-5,5],thigh.axes,facing);
    const ankle=toe?clamp(point(foot).distanceTo(point(toe))*.61,.08*k,.106*k):.09*k;
    add(tag+'Foot',foot,shin,upright,V().set(.012*sign*k,-ankle+.061*k,.077*k),
      {size:[.146*k,.121*k,.315*k]},.0137,[-31,48,-19,19,-22,22])
  }
  return parts
}

// A unilateral stop. Only an outward impulse may be opposed. Inside the
// interval, allow all travel up to the nearest boundary during this tick.
class Stop extends Equation{
  constructor(a,b,h){
    super(a,b,-1e5,0);
    this.setSpookParams(5e6,1.3,h)
  }
  set(axis,angle,lo,hi,scale,travel){
    const upper=angle>=.5*(lo+hi);
    const gap=this.error=(upper?angle-hi:lo-angle)*scale;
    if(gap+travel<-.02){this.enabled=false;return}
    this.enabled=true;
    if(!upper)axis.negate();
    const A=this.jacobianElementA.rotational,B=this.jacobianElementB.rotational;
    B.copy(axis);B.negate(A)
  }
  computeB(h){
    const correction=this.error>0?Math.min(12,this.a*this.error):this.error/h;
    return -correction-this.b*this.computeGW()-h*this.computeGiMf()
  }
}

class Ball extends PointToPointConstraint{
  constructor(part,h){
    const a=part.parent.body,b=part.body,anchor=new Vec3().copy(part.origin);
    super(a,a.pointToLocalFrame(anchor),b,b.pointToLocalFrame(anchor));
    this.collideConnected=false;
    for(const e of this.equations)e.setSpookParams(1e7,1.35,h);
    this.h=h;this.frame=part.joint;
    // A deeply bent elbow reveals the flexion plane better than a near-
    // straight bind pose. Calibrate its hinge once, then leave it passive.
    if(part.name.endsWith('ForeArm')){
      r.copy(a.quaternion).multiply(this.frame).invert().multiply(s.copy(b.quaternion));
      const u=2*(r.x*r.y-r.w*r.z),w=2*(r.y*r.z+r.w*r.x);
      if(w>.4&&Math.abs(u)>.15){
        this.roll=Q().setFromAxisAngle(x.set(0,1,0),clamp(Math.atan2(u,w),-.49,.49));
        this.frame=this.frame.clone().multiply(this.roll)
      }
    }
    this.limits=part.limit.map(d=>d*rad);
    this.stops=this.limits.length===2?[new Stop(a,b,h),new Stop(a,b,h)]:
      [new Stop(a,b,h),new Stop(a,b,h),new Stop(a,b,h)];
    this.equations.push(...this.stops)
  }
  update(){
    super.update();
    this.measure(true)
  }
  measure(write){
    const {bodyA:a,bodyB:b,limits:L,stops}=this;
    const travel=write?(a.angularVelocity.length()+b.angularVelocity.length())*this.h:0;
    q.copy(a.quaternion).multiply(this.frame);
    r.copy(q).invert().multiply(s.copy(b.quaternion));
    if(this.roll)r.multiply(this.roll);
    // Child's longitudinal axis in its parent joint frame.
    const u=2*(r.x*r.y-r.w*r.z),v=1-2*(r.x*r.x+r.z*r.z),w=2*(r.y*r.z+r.w*r.x);
    if(L.length===2){
      // A circular swing cone avoids an Euler singularity on raised arms.
      const sin=Math.hypot(u,w),swing=Math.atan2(sin,v);
      const twist=2*Math.atan2(r.w<0?-r.y:r.y,Math.abs(r.w));
      if(!write)return [swing,twist];
      if(sin>1e-8)x.set(w/sin,0,-u/sin);else x.set(1,0,0);
      if(v>-.999999)y.set(u,1+v,w).normalize();else y.set(0,1,0);
      stops[0].set(x.applyQuaternion(q),swing,-Infinity,L[0],1,travel);
      stops[1].set(y.applyQuaternion(q),twist,-L[1],L[1],Math.max(.05,Math.cos(swing*.5)),travel);
      return
    }
    // XZY decomposition. For flexion, lateral excursion and axial twist
    // use the normalized gradients of the three angles, not fixed world axes.
    const c=Math.hypot(v,w),ax=Math.atan2(w,v),az=Math.atan2(-u,c);
    const ay=Math.atan2(2*(r.x*r.z+r.y*r.w),1-2*(r.y*r.y+r.z*r.z));
    if(!write)return [ax,ay,az];
    const cos=c>1e-8?v/c:1,sin=c>1e-8?w/c:0,k=Math.max(.05,c);
    x.set(c,-u*cos,-u*sin).applyQuaternion(q);
    y.set(0,cos,sin).applyQuaternion(q);
    z.set(0,-sin,cos).applyQuaternion(q);
    stops[0].set(x,ax,L[0],L[1],k,travel);
    stops[1].set(y,ay,L[2],L[3],k,travel);
    stops[2].set(z,az,L[4],L[5],1,travel)
  }
  report(){
    const a=this.bodyA.pointToWorldFrame(this.pivotA),b=this.bodyB.pointToWorldFrame(this.pivotB);
    const angles=this.measure(false).map(v=>v/rad);
    let bounds=this.limits.map(v=>v/rad);
    if(bounds.length===2)bounds=[0,bounds[0],-bounds[1],bounds[1]];
    let error=0;
    for(let i=0;i<angles.length;i++)error=Math.max(error,bounds[i*2]-angles[i],angles[i]-bounds[i*2+1]);
    return {angles,bounds,error,gap:a.distanceTo(b)}
  }
}

// Save centre-of-mass motion in world coordinates before taking over a rig.
// The shortest quaternion arc is invariant to q and -q encoding the same pose.
function track(p,dt){
  p.node.matrixWorld.decompose(p.origin,q,x);
  q.multiply(p.local).normalize();
  y.copy(p.offset).applyQuaternion(q).add(p.origin);
  if(!finite(y.lengthSq()+q.lengthSq()))throw RangeError('Invalid ragdoll pose');
  if(dt>0){
    p.velocity.subVectors(y,p.center).multiplyScalar(1/dt);
    r.copy(q).multiply(s.copy(p.rotation).invert());
    const n=p.spin.set(r.x,r.y,r.z).length();
    if(n>1e-10)p.spin.multiplyScalar((r.w<0?-2:2)*Math.atan2(n,Math.abs(r.w))/(n*dt));
    else p.spin.set(0,0,0)
  }else if(dt===0){p.velocity.set(0,0,0);p.spin.set(0,0,0)}
  p.rotation.copy(q);p.center.copy(y)
}
// Snapshot all bones under the pelvis, including intermediate spine bones,
// shoulders and fingers. Allocate the two flat buffers only on demand.
function save(nodes,data){
  let i=0;
  for(const n of nodes){n.position.toArray(data,i);n.quaternion.toArray(data,i+3);i+=7}
}
function restore(nodes,data){
  let i=0;
  for(const n of nodes){n.position.fromArray(data,i);n.quaternion.fromArray(data,i+3);i+=7}
}
function blend(nodes,data,t){
  const hip=nodes[0];
  hip.position.lerp(hip.parent.worldToLocal(x.fromArray(data)),t);
  hip.parent.getWorldQuaternion(q);
  hip.quaternion.slerp(q.invert().multiply(r.fromArray(data,3)),t);
  for(let i=1;i<nodes.length;i++){
    nodes[i].position.lerp(x.fromArray(data,i*7),t);
    nodes[i].quaternion.slerp(q.fromArray(data,i*7+3),t)
  }
}
function worldPose(part,alpha){
  const n=part.node,b=part.body;
  q.copy(b.previousQuaternion).slerp(r.copy(b.quaternion),alpha);
  if(!part.parent){
    n.position.lerpVectors(b.previousPosition,b.position,alpha).sub(x.copy(part.offset).applyQuaternion(q));
    n.parent.worldToLocal(n.position);
    n.parent.getWorldQuaternion(r)
  }else{
    // Parents precede children. Reuse the parent rotation without traversing
    // the full scene hierarchy for every joint of the character.
    r.copy(part.parent.rotation);
    for(const node of part.chain)r.multiply(node.quaternion)
  }
  part.rotation.copy(q).multiply(part.inverse).normalize();
  n.quaternion.copy(r.invert()).multiply(part.rotation).normalize()
}

export class Ragdoll{
  constructor(root,{physics,mass=72,ground=physics?null:0,names,group=1,mask=-1,
    sleepAfter=.5,sleepSpeed=.12,maxSpeed=18,maxSpin=32}={}){
    this._parts=measure(root,names);
    this.root=root;
    this.mass=range(mass,.1,1000,'actor mass');
    this._group=group;this._mask=mask;
    for(const bits of [group,mask])if(!Number.isInteger(bits)||bits< -2147483648||bits>4294967295)
      throw RangeError('Invalid collision bits');
    this._sleepAfter=range(sleepAfter,.05,30,'sleep duration');
    this._sleepSpeed=range(sleepSpeed,.001,2,'sleep speed');
    this._speed=range(maxSpeed,.1,100,'maximum speed');
    this._spin=range(maxSpin,1,120,'maximum spin');
    for(const p of this._parts){
      track(p,0);
      p.scale=p.node.getWorldScale(V()).x
    }
    if(physics!=null&&(!physics.world?.addConstraint||!physics.solved?.add||!physics.clock?.step||!physics.views?.get))
      throw TypeError('Expected a Salt Physics world');
    this.ownsPhysics=physics==null;
    this.physics=physics??new Physics({hz:120,maxSteps:8,iterations:20,friction:.62,restitution:.02});
    this.ground=ground==null?null:this.physics.add({shape:'plane',position:[0,range(ground,-1e7,1e7,'floor'),0]});
    this.bodies=new Map();this._owned=new Set();this._joints=[];
    this._nodes=[];this._parts[0].node.traverse(n=>{if(n.isBone)this._nodes.push(n)});
    this._base=this._held=null;
    this._state='animated';this._pose=false;this._restored=true;
    this._quiet=this._ticks=this._contacts=this._elapsed=this._duration=0;
    this._support=false;this._final=false;
    this._solve=dt=>this._settle(dt);
    this._wake=()=>this.wake()
  }
  get state(){return this._state}
  get physical(){return this._state==='dynamic'||this.sleeping}
  get sleeping(){return this._state==='sleeping'}
  get disposed(){return this._state==='disposed'}
  get weight(){
    if(this.physical)return 1;
    if(this._state!=='blending')return 0;
    const t=this._elapsed/this._duration;
    return 1-t*t*(3-2*t)
  }
  _check(){if(this.disposed)throw Error('Ragdoll disposed')}
  _sample(dt){
    this.root.updateWorldMatrix(true,true);
    for(const p of this._parts){
      track(p,dt);
      if(Math.abs(x.x-p.scale)+Math.abs(x.y-p.scale)+Math.abs(x.z-p.scale)>p.scale*1e-4)
        throw RangeError('Rebind the ragdoll after rescaling')
    }
    this._pose=true
  }
  activate({part='chest',impulse,offset,velocity,angularVelocity,inherit=1}={}){
    this._check();
    if(this.physical)return this;
    if(!this._parts.some(p=>p.name===part))throw RangeError('Unknown ragdoll part '+part);
    const v=velocity==null?V():vector(velocity),w=angularVelocity==null?V():vector(angularVelocity);
    const kick=impulse==null?null:vector(impulse),arm=offset==null?V():vector(offset);
    range(inherit,0,1,'inherited motion');
    this._sample(this._pose?undefined:0);
    this._base??=new Float64Array(7*this._nodes.length);
    if(this._restored)save(this._nodes,this._base);
    const sim=this.physics;
    this._state='dynamic';this._restored=false;
    this._quiet=this._ticks=this._contacts=0;this._support=false;this._final=false;
    this._elapsed=this._duration=0;
    // In a private world each take starts at the same fixed tick phase.
    if(this.ownsPhysics)sim.clock.reset();
    try{
      const origin=this._parts[0].center;
      for(const p of this._parts){
        const speed=x.copy(p.velocity).multiplyScalar(inherit).add(v)
          .add(z.subVectors(p.center,origin).cross(w).negate()).clampLength(0,this._speed);
        const spin=y.copy(p.spin).multiplyScalar(inherit).add(w).clampLength(0,this._spin);
        // Cannon estimates inertia from an AABB. Build in local axes first
        // so the inertia tensor is independent of the animated launch pose.
        const b=p.body=sim.add({parts:[p.shape],mass:this.mass*p.mass,position:p.center,
          group:this._group,mask:this._mask,velocity:speed,angularVelocity:spin,
          linearDamping:.085,angularDamping:.82,sleep:false});
        this._owned.add(b);this.bodies.set(p.name,b);
        b.quaternion.copy(p.rotation);b.previousQuaternion.copy(b.quaternion);
        b.interpolatedQuaternion.copy(b.quaternion);b.initQuaternion.copy(b.quaternion);
        // Condition light distal segments against very heavy neighbours.
        // Their physical mass and centre of mass remain unchanged.
        if(p.mass<.03){b.inertia.scale(1.7,b.inertia);b.invInertia.scale(1/1.7,b.invInertia)}
        b.aabbNeedsUpdate=true;b.updateInertiaWorld(true);b.addEventListener('wakeup',this._wake);
        if(p.parent){
          const joint=new Ball(p,sim.clock.step);
          this._joints.push(joint);sim.world.addConstraint(joint)
        }
      }
      sim.solved.add(this._solve);
      if(kick)this.impulse(part,kick,arm)
    }catch(error){this.reset();throw error}
    return this
  }
  impulse(part,impulse,offset=[0,0,0]){
    this._check();
    const b=this.bodies.get(part);
    if(!b)throw RangeError('No physical ragdoll part '+part);
    const v=vector(impulse),a=vector(offset);
    if(a.lengthSq()>1e4||v.lengthSq()>1e14)throw RangeError('Ragdoll impulse out of range');
    this.wake();this.physics.impulse(b,v,a);
    this._bound(b);this._quiet=0;
    return this
  }
  _bound(b){
    const l=b.velocity.lengthSquared(),a=b.angularVelocity.lengthSquared();
    if(l>this._speed*this._speed)b.velocity.scale(this._speed/Math.sqrt(l),b.velocity);
    if(a>this._spin*this._spin)b.angularVelocity.scale(this._spin/Math.sqrt(a),b.angularVelocity)
  }
  _settle(dt){
    if(this._state!=='dynamic')return;
    this._ticks++;
    let max=0,spin=0;
    for(const b of this._owned){
      if(b.sleepState===Body.SLEEPING)b.wakeUp();
      this._bound(b);
      max=Math.max(max,b.velocity.lengthSquared());spin=Math.max(spin,b.angularVelocity.lengthSquared())
    }
    const w=this.physics.world,g=w.gravity;
    this._support=g.lengthSquared()<1e-14;
    this._contacts=0;
    for(const c of w.contacts){
      if(!c.enabled||c.bi.isTrigger||c.bj.isTrigger)continue;
      const a=this._owned.has(c.bi),b=this._owned.has(c.bj);
      if(a===b)continue;
      this._contacts++;
      if(c.multiplier>0&&(a?1:-1)*g.dot(c.ni)>0)this._support=true
    }
    if(!this._support||max>this._sleepSpeed**2||spin>(this._sleepSpeed*32)**2){this._quiet=0;return}
    // Discount brief angular chatter on a small contact patch. Sustained
    // motion, lost support and any fast limb still restart the quiet window.
    if(spin>(this._sleepSpeed*8)**2){this._quiet=Math.max(0,this._quiet-2*dt);return}
    this._quiet+=dt;
    if(this._quiet<this._sleepAfter)return;
    // Park the island as a whole. A shared world keeps collision proxies
    // but no ragdoll equations or fixed-step callbacks at rest.
    this._state='sleeping';this._final=true;
    this.physics.solved.delete(this._solve);
    for(const joint of this._joints)w.removeConstraint(joint);
    for(const b of this._owned){b.allowSleep=true;b.sleep()}
    // Explicit cannon sleep does not dispatch its automatic sleep event.
    for(const b of this._owned)if(this.sleeping)b.dispatchEvent({type:'sleep'})
  }
  wake(){
    this._check();
    if(!this.sleeping)return this;
    this._state='dynamic';this._quiet=0;this._final=false;
    for(const b of this._owned){b.allowSleep=false;b.wakeUp()}
    for(const j of this._joints)this.physics.world.addConstraint(j);
    this.physics.solved.add(this._solve);
    return this
  }
  sync(alpha=this.physics.clock.alpha){
    this._check();range(alpha,0,1,'interpolation phase');
    if(!this.physical||this.sleeping&&!this._final)return this;
    const a=this.sleeping?1:alpha;
    for(const p of this._parts)worldPose(p,a);
    this.root.updateWorldMatrix(true,true);
    this._final=false;
    return this
  }
  restore(){
    this._check();
    if(this._state==='blending'&&!this._restored){
      restore(this._nodes,this._base);this._restored=true
    }
    return this
  }
  update(dt){
    this._check();range(dt,0,1e6,'elapsed seconds');
    if(this.physical){
      if(this.ownsPhysics&&!this.sleeping)this.physics.advance(dt);
      return this.sync()
    }
    if(this._state==='blending'){
      if(!this._restored)this.restore();
      save(this._nodes,this._base);
      this._elapsed=Math.min(this._duration,this._elapsed+dt);
      if(this._elapsed>=this._duration*(1-1e-12))this._state='animated';
      else{
        blend(this._nodes,this._held,this.weight);
        this._restored=false
      }
    }
    this._sample(!this._pose||dt<1e-6||dt>.25?0:dt);
    return this
  }
  _remove(){
    const sim=this.physics;
    sim.solved.delete(this._solve);
    for(const b of this._owned)b.removeEventListener('wakeup',this._wake);
    for(const j of this._joints)sim.world.removeConstraint(j);
    this._joints.length=0;
    const wake=sim.views.size>this._owned.size+Number(!!this.ground);
    for(const b of this._owned)sim.remove(b,wake);
    for(const p of this._parts)p.body=null;
    this.bodies.clear();this._owned.clear();
    this._pose=this._final=false;this._support=false;this._contacts=this._quiet=0
  }
  recover(seconds=.65){
    this._check();range(seconds,0,3600,'blend duration');
    if(!seconds)return this.reset();
    if(!this.physical)return this;
    const hip=this._parts[0].node;
    this._held??=new Float64Array(this._base.length);
    save(this._nodes,this._held);
    hip.getWorldPosition(x).toArray(this._held);hip.getWorldQuaternion(q).toArray(this._held,3);
    this._remove();this._state='blending';this._restored=false;
    this._elapsed=0;this._duration=seconds;
    return this
  }
  reset(){
    this._check();
    if(this.physical)this._remove();
    if(!this._restored)restore(this._nodes,this._base);
    this._state='animated';this._restored=true;this._pose=false;
    this._elapsed=this._duration=this._ticks=0;
    this.root.updateWorldMatrix(true,true);
    return this
  }
  report(){
    const joints={};
    let maxError=0,maxGap=0,speed=0,spin=0;
    for(let i=0;i<this._joints.length;i++){
      const record=this._joints[i].report();
      joints[this._parts[i+1].name]=record;
      maxError=Math.max(maxError,record.error);maxGap=Math.max(maxGap,record.gap)
    }
    for(const b of this._owned){speed=Math.max(speed,b.velocity.length());spin=Math.max(spin,b.angularVelocity.length())}
    return {state:this.state,weight:this.weight,bodies:this.bodies.size,mass:this.mass,
      contacts:this._contacts,supported:this._support,ticks:this._ticks,speed,spin,maxError,maxGap,joints}
  }
  dispose(){
    if(this.disposed)return;
    this.reset();
    if(this.ownsPhysics)this.physics.dispose();
    else if(this.ground)this.physics.remove(this.ground);
    this._state='disposed';this._parts.length=this._nodes.length=0;
    this._base=this._held=null
  }
}
