import {Matrix4,Quaternion,Vector3} from 'three';
import {solveTwoBone} from './models.js';
import {clamp} from './math.js';

// Reference frames live in each hip's parent space. No inverse bind matrix,
// clip, source joint or mesh is ever used as writable scratch space.
const eps=1e-8;
const V=()=>new Vector3(),Q=()=>new Quaternion();
function scalar(name,n,min=0,max=Infinity){
  if(!(Number.isFinite(n)&&n>=min&&n<=max))throw RangeError('Invalid '+name);
  return n
}
function vector(v,name='vector'){
  if(!(Number.isFinite(v?.x)&&Number.isFinite(v.y)&&Number.isFinite(v.z)))throw RangeError('Invalid '+name);
  return v
}
function unit(v){
  const n=V().copy(vector(v));
  if(!Number.isFinite(n.lengthSq())||n.lengthSq()<eps*eps)throw RangeError('Expected a nonzero direction');
  return n.normalize()
}
function rotation(q,rig=false){
  if(!(Number.isFinite(q?.x)&&Number.isFinite(q.y)&&Number.isFinite(q.z)&&Number.isFinite(q.w)))
    throw RangeError('Invalid rotation');
  const norm=q.x*q.x+q.y*q.y+q.z*q.z+q.w*q.w;
  if(!Number.isFinite(norm)||norm<eps*eps||(rig&&Math.abs(norm-1)>1e-4))throw RangeError('Invalid rotation');
  return q
}
function space(node){
  if(!node.isObject3D||!node.matrixAutoUpdate||!node.matrixWorldAutoUpdate)
    throw TypeError('Automatic Object3D transforms required');
  const {x,y,z}=node.scale;
  // Imported float transforms can differ by a few parts per million.
  if(!(x>0&&Number.isFinite(x)&&Math.abs(y-x)<=1e-5*x&&Math.abs(z-x)<=1e-5*x))
    throw RangeError('Expected a positive uniform scale');
  const p=node.position;
  if(!(Number.isFinite(p.x)&&Number.isFinite(p.y)&&Number.isFinite(p.z)))throw RangeError('Invalid position');
  rotation(node.quaternion,true)
}
function minScale(node){
  const {x,y,z}=node.scale;
  return Math.min(x,y,z)
}
function checkParents(node){
  let scale=1;
  for(let n=node;n;n=n.parent){space(n);scale*=minScale(n)}
  if(!(scale>0&&Number.isFinite(scale)))throw RangeError('Invalid cumulative scale');
  return scale
}
function below(node,ancestor){
  for(let n=node;n;n=n.parent)if(n===ancestor)return true;
  return false
}
function collect(input){
  const bones=new Map();
  function add(b){
    if(!b.isBone||!b.name)return;
    if(bones.has(b.name))throw RangeError('Ambiguous bone '+b.name);
    bones.set(b.name,b)
  }
  const supplied=input?.skeleton?.bones??input?.bones;
  if(Array.isArray(supplied))supplied.forEach(add);
  else if(input?.isObject3D)input.traverse(add);
  if(!bones.size)throw TypeError('Expected a rig with named bones');
  return bones
}

// Include unnamed and unmapped intermediates in forward kinematics. Both
// source and destination may have extra spine or twist nodes.
function hierarchy(hip,needed){
  const rows=[],index=new Map();
  function visit(node){
    if(index.has(node))return index.get(node);
    const parent=node===hip?null:visit(node.parent);
    space(node);
    const frame=node.quaternion.clone().normalize();
    if(parent)frame.premultiply(parent.frame).normalize();
    const row={node,parent,frame,reference:node.quaternion.clone(),previous:Q(),position:node.position.clone(),
      scale:node.scale.clone(),attachment:node.parent,source:null,
      minScale:(parent?.minScale??1)*minScale(node)};
    index.set(node,row);rows.push(row);
    return row
  }
  visit(hip);
  for(const node of needed)visit(node);
  return {rows,index}
}
function separation(root,node){
  const end=node.getWorldPosition(V());
  if(root.parent)root.parent.worldToLocal(end);
  const length=end.distanceTo(root.position);
  if(length<eps)throw RangeError('Zero reference length');
  return length
}
function prepare(source,target,options,alignment){
  const from=collect(source),to=collect(target);
  const {names={},directions={},hip=to.has('Hips')?'Hips':undefined}=options;
  // Target-to-source names and hipInfluence follow Three.js r187
  // SkeletonUtils.retarget (MIT, see NOTICE.txt). Resolve names only once.
  const sourceName=name=>Object.hasOwn(names,name)?names[name]:name;
  let root=to.get(hip);
  if(!root&&hip===undefined){
    const roots=[...to.values()].filter(node=>!node.parent?.isBone);
    if(roots.length===1)root=roots[0]
  }
  if(!root)throw RangeError('Specify a target hip');
  const origin=from.get(sourceName(root.name));
  if(!origin)throw RangeError('Missing source hip');
  if(below(root,origin)||below(origin,root))throw RangeError('Source and target must be separate rigs');
  checkParents(root.parent);checkParents(origin.parent);
  const bindings=new Map(),used=new Set();
  for(const name of Object.keys(names))if(!below(to.get(name),root))throw RangeError('Unknown target '+name);
  for(const [name,node] of to){
    if(!below(node,root))continue;
    const match=sourceName(name);
    if(match===null)continue;
    const bone=from.get(match);
    if(!bone){
      if(Object.hasOwn(names,name))throw RangeError('Unknown source '+match);
      continue
    }
    if(!below(bone,origin))throw RangeError('Source joint outside hip subtree');
    if(used.has(bone))throw RangeError('Duplicate source '+match);
    used.add(bone);bindings.set(node,bone)
  }
  const src=hierarchy(origin,used),dst=hierarchy(root,bindings.keys()),mapped=new Map();
  const back=alignment.clone().invert();
  for(const [node,bone] of bindings){
    const row=dst.index.get(node),s=src.index.get(bone);
    row.source=s;
    // At playback the animated source frame replaces its reference. Store
    // the constant right product so omitted helper rotations still propagate.
    row.suffix=s.frame.clone().invert().multiply(back).multiply(row.frame);
    mapped.set(node.name,row)
  }
  for(const [joint,child] of Object.entries(directions)){
    const row=mapped.get(joint),next=mapped.get(child);
    if(!row||!next||next.parent!==row||next.source.parent!==row.source)
      throw RangeError('Direction needs a mapped direct child on both rigs');
    const a=unit(next.position).applyQuaternion(row.frame);
    const b=unit(next.source.position).applyQuaternion(row.source.frame).applyQuaternion(alignment);
    const swing=Q().setFromUnitVectors(a,b);
    row.suffix.copy(row.source.frame).invert().multiply(back).multiply(swing).multiply(row.frame)
  }
  let scale=options.scale??1;
  if(options.scaleFrom!==undefined){
    const ref=mapped.get(options.scaleFrom);
    if(!ref||options.scale!==undefined)throw RangeError('Use a mapped scaleFrom joint or a scalar scale');
    scale=separation(root,ref.node)/separation(origin,ref.source.node)
  }
  // Matched parents cancel the animated common frame. With K = suffix,
  // inverse(A * Sparent * Kparent) * A * Sparent * q * K reduces to
  // inverse(Kparent) * q * K. Use general FK when either side has helpers.
  const parallel=dst.rows.every(r=>r.source&&(!r.parent||r.parent.source===r.source.parent));
  if(parallel)for(const r of dst.rows)r.prefix=r.parent?r.parent.suffix.clone().invert():alignment;
  return {src:src.rows,dst:dst.rows,root,origin,mapped,parallel,scale:scalar('motion scale',scale)}
}

// Scratch reused within a synchronous solve. No global mutable pose state.
function workspace(){
  return {p:V(),v:V(),pole:V(),axis:V(),cross:V(),scale:V(),delta:V(),sum:V(),q:Q(),r:Q(),
    candidate:V(),best:V(),circle:V(),radial:V(),limbs:[],edges:[],cost:0,length:0}
}
function worldShift(root,delta,point){
  point.setFromMatrixPosition(root.matrixWorld).add(delta);
  if(root.parent)root.parent.worldToLocal(point);
  root.position.copy(point);
  root.updateWorldMatrix(false,true)
}
// Transfer, anchor validation and solveTwoBone keep these matrices current.
// Calling getWorldQuaternion here would repeatedly walk the same parents.
function worldRotation(node,out,tmp){
  node.matrixWorld.decompose(tmp.v,out,tmp.scale);
  return out.normalize()
}
function orient(tip,world,weight,tmp){
  worldRotation(tip,tmp.q,tmp).slerp(world,weight);
  if(tip.parent)tmp.q.premultiply(worldRotation(tip.parent,tmp.r,tmp).invert());
  tip.quaternion.copy(tmp.q.normalize());
  tip.updateWorldMatrix(false,false)
}

class Contact{
  constructor(row,root,changed,{offset=V(),pole,up=V().set(0,1,0),fade=0}){
    this.tip=row.node;this.root=root;this.seat=this.tip===root;this.changed=changed;
    this.offset=V().copy(vector(offset,'contact offset'));this.up=unit(up);
    this.pole=pole?unit(pole):null;this.fade=scalar('contact fade',fade);
    if(!this.seat){
      if(!row.parent?.source||!row.parent.parent?.source||row.parent.parent.node===root)
        throw RangeError('Expected three consecutive mapped limb joints below the hip');
      this.lower=this.tip.parent;this.upper=this.lower.parent;
      this.shortest=Math.min(this.lower.position.length()*row.parent.parent.minScale,
        this.tip.position.length()*row.parent.minScale);
      if(!(this.shortest>0&&Number.isFinite(this.shortest)))throw RangeError('Zero length limb')
    }
    this.anchorPose=new Matrix4();this.local=V();this.localRotation=Q();
    this.marker=V();this.orientation=Q();this.goal=V();this.center=V();this.fallback=V();
    this.axis=V();this.bend=V();
    this.outerEdge={center:this.center,radius:0};this.innerEdge={center:this.center,radius:0};
    this.clear()
  }
  clear(){
    this.locked=false;this.phase=0;this.weight=0;this.anchor=null;
    this.bend.setScalar(0);this.recovering=false;
    this.reachable=null;this.error=this.angleError=0
  }
  get active(){return this.locked||this.phase>0}
  lock({point,rotation:desired,normal,anchor=null}={}){
    this.changed();
    if(anchor){
      if(below(anchor,this.root))throw RangeError('Anchor depends on the target rig');
      checkParents(anchor)
    }
    const p=point?V().copy(vector(point,'contact point')):this.tip.localToWorld(this.offset.clone());
    const q=desired?Q().copy(rotation(desired)).normalize():this.tip.getWorldQuaternion(Q()).normalize();
    if(normal){
      const up=this.up.clone().applyQuaternion(q);
      q.premultiply(Q().setFromUnitVectors(up,unit(normal)))
    }
    if(anchor){
      anchor.worldToLocal(p);
      q.premultiply(anchor.getWorldQuaternion(Q()).normalize().invert())
    }
    this.local.copy(p);this.localRotation.copy(q).normalize();
    this.turn=!this.seat||!!desired||!!normal;
    this.anchor=anchor;this.locked=true;this.reachable=null;
    return this
  }
  release(){this.changed();this.locked=false;return this}
  moved(dt,parentScale){
    if(!this.active)return false;
    if(!this.seat&&this.shortest*parentScale<=eps)throw RangeError('Zero length limb in world space');
    let moving=dt>0&&(this.recovering||this.phase!==(this.locked?1:0));
    if(this.anchor){
      if(below(this.anchor,this.root))throw RangeError('Anchor depends on the target rig');
      checkParents(this.anchor);this.anchor.updateWorldMatrix(true,false);
      moving=moving||!this.anchorPose.equals(this.anchor.matrixWorld)
    }
    return moving
  }
  advance(dt,cut,tmp){
    this.phase=this.fade&&!cut?clamp(this.phase+(this.locked?dt:-dt)/this.fade):Number(this.locked);
    if(this.phase<1e-10)this.phase=0;
    if(this.phase>1-1e-10)this.phase=1;
    this.weight=this.phase*this.phase*(3-2*this.phase);
    if(!this.phase){
      this.reachable=null;this.error=this.angleError=0;
      this.bend.setScalar(0);this.recovering=false;
      if(!this.locked)this.anchor=null;
      return
    }
    this.marker.copy(this.local);this.orientation.copy(this.localRotation);
    if(this.anchor){
      this.anchorPose.copy(this.anchor.matrixWorld);
      this.marker.applyMatrix4(this.anchorPose);
      this.orientation.premultiply(worldRotation(this.anchor,tmp.q,tmp))
    }
    if(this.seat)return;
    const s=tmp.scale.setFromMatrixScale(this.tip.matrixWorld);
    // The marker is in tip-local units and rotates about the joint. Moving
    // platform scale affects the captured point, never the length of a limb.
    this.goal.copy(this.offset).multiplyScalar((s.x+s.y+s.z)/3).applyQuaternion(this.orientation);
    this.goal.subVectors(this.marker,this.goal)
  }
  place(tmp,shift){
    if(this.turn)orient(this.root,this.orientation,this.weight,tmp);
    const p=tmp.p.copy(this.offset).applyMatrix4(this.root.matrixWorld);
    shift.subVectors(this.marker,p).multiplyScalar(this.weight);
    worldShift(this.root,shift,tmp.p);
    this.reachable=true
  }
  shell(tmp){
    const p=tmp.p.setFromMatrixPosition(this.upper.matrixWorld);
    const v=tmp.v.setFromMatrixPosition(this.lower.matrixWorld);
    const tip=this.fallback.setFromMatrixPosition(this.tip.matrixWorld);
    const a=p.distanceTo(v),b=tip.distanceTo(v);
    this.inner=Math.abs(a-b);this.outer=a+b;
    this.center.subVectors(this.goal,p);
    tip.sub(p);
    if(tip.lengthSq()<eps*eps)tip.subVectors(v,p);
    tip.normalize()
  }
  // A pole parallel to the reach axis has no projected direction. Transport
  // the previous bend through that singularity, then turn towards the hint
  // at most twice per second, matching the angular limit in LimbPlant.
  plane(dt,cut,tmp){
    const p=tmp.p.setFromMatrixPosition(this.upper.matrixWorld),axis=tmp.axis.subVectors(this.goal,p);
    if(axis.lengthSq()<eps*eps)axis.setFromMatrixPosition(this.tip.matrixWorld).sub(p);
    if(axis.lengthSq()<eps*eps)axis.setFromMatrixPosition(this.lower.matrixWorld).sub(p);
    axis.normalize();
    const hint=tmp.pole,bend=this.bend;
    if(this.pole){
      hint.copy(this.pole);
      if(this.upper.parent)hint.applyQuaternion(worldRotation(this.upper.parent,tmp.q,tmp))
    }else hint.setFromMatrixPosition(this.lower.matrixWorld).sub(p).normalize();
    hint.addScaledVector(axis,-axis.dot(hint));
    this.recovering=false;
    if(!cut&&bend.lengthSq()){
      bend.applyQuaternion(tmp.q.setFromUnitVectors(this.axis,axis));
      bend.addScaledVector(axis,-bend.dot(axis)).normalize();
      if(hint.lengthSq()>1e-6){
        hint.normalize();
        const angle=Math.atan2(tmp.cross.crossVectors(bend,hint).dot(axis),bend.dot(hint));
        const step=4*Math.PI*dt;
        if(dt&&Math.abs(angle)>step){
          bend.applyAxisAngle(axis,Math.sign(angle)*step);
          this.recovering=true
        }else bend.copy(hint)
      }
    }else{
      if(hint.lengthSq()<=1e-6){
        hint.setFromMatrixPosition(this.lower.matrixWorld).sub(p).normalize();
        hint.addScaledVector(axis,-axis.dot(hint));
        if(hint.lengthSq()<eps*eps){
          if(Math.abs(axis.y)<.9)hint.set(0,1,0);else hint.set(1,0,0);
          hint.addScaledVector(axis,-axis.dot(hint))
        }
      }
      bend.copy(hint).normalize()
    }
    this.axis.copy(axis)
  }
  solve(dt,cut,tmp){
    this.plane(dt,cut,tmp)
    worldRotation(this.tip,tmp.r,tmp).slerp(this.orientation,this.weight);
    this.reachable=solveTwoBone(this.upper,this.lower,this.tip,this.goal,this.bend,this.weight);
    worldRotation(this.lower,tmp.q,tmp).invert().multiply(tmp.r).normalize();
    this.tip.quaternion.copy(tmp.q);
    const branch=this.upper.children.length>1?this.upper:this.lower.children.length>1?this.lower:this.tip;
    branch.updateWorldMatrix(false,true)
  }
  measure(tmp){
    this.error=tmp.p.copy(this.offset).applyMatrix4(this.tip.matrixWorld).distanceTo(this.marker);
    this.angleError=this.turn?worldRotation(this.tip,tmp.q,tmp).angleTo(this.orientation):0
  }
}

// Compare possible pelvis shifts against every active reach shell. Within
// the shift budget, prefer any feasible shift over a compromise, then the
// shortest feasible one. For a conflict compare weighted squared residuals.
function consider(tmp,limit,stats){
  const v=tmp.candidate;
  let length=v.lengthSq();
  if(length>limit*limit){
    v.multiplyScalar(limit/Math.sqrt(length));length=limit*limit
  }
  stats.candidates++;
  if(tmp.cost===0&&length>=tmp.length)return false;
  let cost=0;
  for(const p of tmp.limbs){
    const d=v.distanceTo(p.center),gap=d-clamp(d,p.inner,p.outer);
    if(Math.abs(gap)>eps*.25)cost+=gap*gap*p.weight;
    if(cost>tmp.cost)return false
  }
  if(cost===tmp.cost&&length>=tmp.length)return false;
  tmp.cost=cost;tmp.length=length;tmp.best.copy(v);
  return true
}

// With two active sphere boundaries the intersection is a circle. Check
// its closest point to the origin and both points cut out by any third
// boundary. This handles almost straight arms on a common moving rail,
// where repeated radial projections alone make very little progress.
function intersections(tmp,limit,stats){
  const {edges,axis,circle,radial,cross,candidate,p}=tmp;
  for(let i=0;i<edges.length;i++){
    const a=edges[i],r=a.radius;
    for(let j=i+1;j<edges.length;j++){
      const b=edges[j],s=b.radius,d=axis.subVectors(b.center,a.center).length();
      if(d<eps||d>r+s+eps||d<Math.abs(r-s)-eps)continue;
      axis.multiplyScalar(1/d);
      const along=(r*r-s*s+d*d)/(2*d),h2=Math.max(0,r*r-along*along),h=Math.sqrt(h2);
      circle.copy(a.center).addScaledVector(axis,along);
      radial.copy(circle).addScaledVector(axis,-axis.dot(circle));
      if(radial.lengthSq()<eps*eps){
        if(Math.abs(axis.y)<.9)radial.set(0,1,0);else radial.set(1,0,0);
        radial.addScaledVector(axis,-axis.dot(radial))
      }
      candidate.copy(circle).addScaledVector(radial.normalize(),-h);
      consider(tmp,limit,stats);
      if(h<eps)continue;
      for(let k=j+1;k<edges.length;k++){
        const c=edges[k];
        radial.subVectors(c.center,circle);
        const delta=radial.lengthSq()+h2-c.radius*c.radius;
        radial.addScaledVector(axis,-axis.dot(radial));
        const spacing=radial.length();
        if(spacing<eps)continue;
        const x=delta/(2*spacing);
        if(Math.abs(x)>h+eps)continue;
        radial.multiplyScalar(1/spacing);
        p.copy(circle).addScaledVector(radial,x);
        cross.crossVectors(axis,radial).multiplyScalar(Math.sqrt(Math.max(0,h2-x*x)));
        candidate.addVectors(p,cross);consider(tmp,limit,stats);
        candidate.subVectors(p,cross);consider(tmp,limit,stats)
      }
    }
  }
}

function balance(root,contacts,tmp,limit,iterations,tolerance,stats){
  const {limbs,edges,delta,sum,candidate,best}=tmp;
  limbs.length=edges.length=0;
  if(!limit)return;
  let needed=false;
  for(const p of contacts)if(p.weight&&!p.seat){
    p.shell(tmp);limbs.push(p);
    // Fade only this limb's request for pelvis movement. A fully locked,
    // already satisfied foot must not amplify a newly fading hand.
    const d=p.center.length();
    if(d>p.outer)p.outer=d-Math.min(d-p.outer,limit)*p.weight;
    else if(d<p.inner)p.inner=d+Math.min(p.inner-d,limit)*p.weight;
    if(d>p.outer+eps||d<p.inner-eps)needed=true;
    if(Math.abs(d-p.outer)<=limit+eps){
      p.outerEdge.radius=p.outer;edges.push(p.outerEdge)
    }
    if(p.inner>eps&&Math.abs(d-p.inner)<=limit+eps){
      p.innerEdge.radius=p.inner;edges.push(p.innerEdge)
    }
  }
  if(!needed)return;
  tmp.cost=tmp.length=Infinity;
  candidate.setScalar(0);consider(tmp,limit,stats);
  for(const p of limbs){
    const d=p.center.length(),gap=d-clamp(d,p.inner,p.outer);
    if(!gap)continue;
    if(d<eps)candidate.copy(p.fallback).multiplyScalar(gap);
    else candidate.copy(p.center).multiplyScalar(gap/d);
    consider(tmp,limit,stats);
    if(!tmp.cost)break
  }
  // Limit enumeration to four independent limbs, at most eight boundaries.
  // Larger sets and inconsistent requirements use bounded projection steps.
  if(tmp.cost&&limbs.length<=4)intersections(tmp,limit,stats);
  for(let i=0;i<iterations&&tmp.cost;i++){
    let weights=0;
    sum.setScalar(0);
    for(const p of limbs){
      delta.subVectors(p.center,best);
      const d=delta.length(),gap=d-clamp(d,p.inner,p.outer);
      if(Math.abs(gap)<=eps*.25)continue;
      if(d<eps)delta.copy(p.fallback);else delta.multiplyScalar(1/d);
      sum.addScaledVector(delta,gap*p.weight);weights+=p.weight
    }
    if(!weights)break;
    candidate.copy(best).addScaledVector(sum,1/weights);
    stats.iterations++;
    const step=candidate.distanceToSquared(best);
    if(!consider(tmp,limit,stats)||step<=tolerance*tolerance)break
  }
  if(best.lengthSq()){
    worldShift(root,best,tmp.p);
    stats.shift.add(best)
  }
}

function inspect(rows,destination){
  let dirty=false;
  for(const row of rows){
    const n=row.node;
    if((row.parent&&n.parent!==row.attachment)||!row.scale.equals(n.scale)||
      (destination&&row.parent&&!row.position.equals(n.position)))
      throw RangeError('Rebuild after changing bone proportions or hierarchy');
    if(!n.matrixAutoUpdate||!n.matrixWorldAutoUpdate)throw RangeError('Joint updates disabled');
    if(!row.previous.equals(n.quaternion)){
      rotation(n.quaternion,true);dirty=true
    }
  }
  return dirty
}

export class PoseRetargeter{
  #rig;#alignment;#influence;#limit;#iterations;#tolerance;#tmp=workspace();
  #contacts=[];#seat=null;#dirty=true;#disposed=false;#baseValid=false;
  #sourcePosition=V();#targetPosition=V();#parent=null;#parentWorld=new Matrix4();
  constructor(source,target,options={}){
    const {alignment=Q(),hipInfluence=V().setScalar(1),maxShift=0,iterations=16,tolerance=1e-6}=options;
    this.#alignment=Q().copy(rotation(alignment)).normalize();
    this.#influence=V().copy(vector(hipInfluence,'hip influence'));
    for(const n of this.#influence)scalar('hip influence',n,0,1);
    this.#limit=scalar('maximum shift',maxShift);
    if(!Number.isInteger(iterations))throw RangeError('Expected integer iterations');
    this.#iterations=scalar('iterations',iterations,1,64);
    this.#tolerance=scalar('tolerance',tolerance);
    const rig=this.#rig=prepare(source,target,options,this.#alignment);
    this.scale=rig.scale;
    this.mapped=Object.freeze([...rig.mapped.keys()]);
    this.stats={active:0,unreachable:0,maxError:0,maxAngle:0,candidates:0,iterations:0,shift:V(),applied:0,cacheHits:0}
  }
  #assert(){if(this.#disposed)throw Error('PoseRetargeter disposed')}
  contact(name,options){
    this.#assert();
    const row=this.#rig.mapped.get(name);
    if(!row)throw RangeError('Contact needs a mapped target joint');
    for(const other of this.#contacts)if(other.tip===row.node){
      if(options!==undefined)throw RangeError('Contact already configured');
      return other
    }
    const p=new Contact(row,this.#rig.root,()=>{this.#assert();this.#dirty=true},options??{});
    if(p.seat)this.#seat=p;
    else for(const other of this.#contacts){
      if(!other.seat&&(below(other.upper,p.upper)||below(p.upper,other.upper)))
        throw RangeError('Overlapping contact chains')
    }
    this.#contacts.push(p);
    return p
  }
  #transfer(refresh){
    const {src,dst,root,origin,scale,parallel}=this.#rig;
    if(parallel){
      for(const row of dst){
        if(refresh){
          const q=row.source.node.quaternion;
          row.frame.multiplyQuaternions(row.prefix,q).multiply(row.suffix).normalize();
          row.source.previous.copy(q)
        }
        if(!row.node.quaternion.equals(row.frame))row.node.quaternion.copy(row.frame)
      }
    }else{
      if(refresh)for(const row of src){
        row.frame.copy(row.node.quaternion);
        if(row.parent)row.frame.premultiply(row.parent.frame);
        row.frame.normalize();row.previous.copy(row.node.quaternion)
      }
      for(const row of dst){
        const local=row.node.quaternion;
        if(row.source){
          if(refresh)row.frame.multiplyQuaternions(this.#alignment,row.source.frame).multiply(row.suffix).normalize();
          // A write to an Object3D quaternion also recalculates its Euler angles.
          const goal=row.parent?this.#tmp.q.copy(row.parent.frame).invert().multiply(row.frame).normalize():row.frame;
          if(!local.equals(goal))local.copy(goal)
        }else row.frame.multiplyQuaternions(row.parent.frame,local).normalize()
      }
    }
    this.#baseValid=true;
    root.position.subVectors(origin.position,src[0].position).applyQuaternion(this.#alignment)
      .multiplyScalar(scale).multiply(this.#influence).add(dst[0].position);
    root.updateWorldMatrix(false,true)
  }
  #clearStats(){
    const s=this.stats;
    s.active=s.unreachable=s.candidates=s.iterations=s.maxError=s.maxAngle=0;
    s.shift.setScalar(0)
  }
  // Returns true if the target pose was written. Compare both inputs and
  // outputs: a layer applied after this solver must invalidate a held pose.
  update(dt=0,{cut=false}={}){
    this.#assert();scalar('delta time',dt);
    const {src,dst,root,origin}=this.#rig;
    const tmp=this.#tmp,stats=this.stats,parent=root.parent;
    if(below(root,origin)||below(origin,root))throw RangeError('Source and target must be separate rigs');
    const refresh=inspect(src,false)||!this.#baseValid||cut;
    let dirty=this.#dirty||refresh||this.#parent!==parent;
    vector(origin.position,'hip position');
    if(!this.#sourcePosition.equals(origin.position))dirty=true;
    if(inspect(dst,true)||!this.#targetPosition.equals(root.position))dirty=true;
    const parentScale=checkParents(parent);
    if(parent){
      parent.updateWorldMatrix(true,false);
      if(!this.#parentWorld.equals(parent.matrixWorld))dirty=true
    }
    for(const p of this.#contacts)if(p.moved(dt,parentScale))dirty=true;
    if(!dirty){stats.cacheHits++;return false}
    this.#dirty=true;
    this.#clearStats();this.#transfer(refresh);
    for(const p of this.#contacts)p.advance(dt,cut,tmp);
    if(this.#seat?.weight)this.#seat.place(tmp,stats.shift);
    const limit=this.#limit*(1-(this.#seat?.weight??0));
    balance(root,this.#contacts,tmp,limit,this.#iterations,this.#tolerance,stats);
    for(const p of this.#contacts)if(p.weight){
      if(!p.seat)p.solve(dt,cut,tmp);
      p.measure(tmp);stats.active++;
      if(!p.reachable)stats.unreachable++;
      stats.maxError=Math.max(stats.maxError,p.error);
      stats.maxAngle=Math.max(stats.maxAngle,p.angleError)
    }
    for(const row of dst)row.previous.copy(row.node.quaternion);
    this.#sourcePosition.copy(origin.position);this.#targetPosition.copy(root.position);
    this.#parent=parent;
    if(parent)this.#parentWorld.copy(parent.matrixWorld);
    stats.applied++;this.#dirty=false;
    return true
  }
  reset(){
    this.#assert();
    for(const p of this.#contacts)p.clear();
    const {dst,root}=this.#rig;
    for(const row of dst)if(row.source)row.node.quaternion.copy(row.reference);
    root.position.copy(dst[0].position);root.updateWorldMatrix(true,true);
    this.#clearStats();this.stats.applied=this.stats.cacheHits=0;
    this.#dirty=true;
    return this
  }
  dispose(){
    if(this.#disposed)return;
    this.reset();this.#disposed=true;
    for(const pin of this.#contacts)pin.tip=pin.upper=pin.lower=pin.root=null;
    this.#contacts.length=0;this.#rig=this.#seat=this.#parent=this.#tmp=null
  }
}
