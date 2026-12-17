import {Matrix4,Quaternion,Vector3} from 'three';
import {TAU,clamp,lerp,smooth} from './math.js';

const X=new Vector3(1,0,0),Y=new Vector3(0,1,0),Z=new Vector3(0,0,1);
const down=new Vector3(0,-1,0),V=()=>new Vector3(),Q=()=>new Quaternion();
const {abs,max,min,sin,cos,sqrt,atan2}=Math;
const cycle=t=>t-Math.floor(t);
const angle=x=>atan2(sin(x),cos(x));
function check(v,label,a=-Infinity,b=Infinity){
  if(!Number.isFinite(v)||v<a||v>b)throw RangeError('Invalid '+label);
  return v
}
function finite(v,label){
  check(v.x,label);check(v.y,label);check(v.z,label);
  return v
}

// A skeleton can point along any bone axes. Preserve its rest frames and solve
// everything in actor space, including intermediate nodes in the spine.
function rig(root,names){
  if(!root?.isObject3D)throw TypeError('Expected an actor root');
  const bones=new Map(),parts=[],rows=[],links=new Map();
  root.traverse(n=>{
    if(n.isSkinnedMesh)parts.push(n);
    if(!n.isBone)return;
    const key=n.name.replace(/^mixamorig[:_ -]?/i,'');
    bones.set(key,bones.has(key)?null:n)
  });
  const base={n:root,p:V(),w:Q(),pos:V(),q:Q(),unit:1};
  links.set(root,base);
  function frame(n){
    if(links.has(n))return links.get(n);
    if(!n)throw RangeError('Joint outside actor');
    const parent=frame(n.parent),s=n.scale;
    if(!(s.x>0&&Number.isFinite(s.x)&&abs(s.y-s.x)<=s.x*1e-5&&abs(s.z-s.x)<=s.x*1e-5))
      throw RangeError('Joints need positive uniform scale');
    if(!(abs(n.quaternion.lengthSq()-1)<1e-4))throw RangeError('Invalid joint rotation');
    const offset=finite(n.position.clone(),'joint');
    const pos=offset.clone().multiplyScalar(parent.unit).applyQuaternion(parent.q).add(parent.pos);
    const rest=n.quaternion.clone(),q=Q().multiplyQuaternions(parent.q,rest).normalize();
    const r={n,parent,unit:s.x*parent.unit,offset,rest,pos,q,p:pos.clone(),w:q.clone(),local:rest.clone()};
    links.set(n,r);rows.push(r);return r
  }
  function joint(name,optional=false){
    const key=(names[name]??name).replace(/^mixamorig[:_ -]?/i,''),n=bones.get(key);
    if(n===undefined&&optional)return null;
    if(!n||n===root)throw RangeError('Missing or ambiguous joint '+key);
    const f=frame(n);
    if(f.role&&f.role!==name)throw RangeError('Joint used twice '+key);
    f.role=name;return f
  }
  return {rows,parts,joint}
}
function setFrame(f,delta){
  f.w.multiplyQuaternions(delta,f.q);
  f.n.quaternion.copy(f.local.copy(f.parent.w).invert().multiply(f.w).normalize())
}
function axisFrame(f,axis,child){
  const v=child.pos.clone().sub(f.pos);
  check(v.length(),'joint distance',1e-6);
  return Q().setFromUnitVectors(v.normalize(),axis)
}

// Evaluate the actual shoe at a small range of roll angles once. Cache the
// ankle height and rolling translation, never deform vertices during playback.
const density=96,neutral=24,count=157;
const toeBend=p=>clamp(.58*p,0,.432);
function sole(rig,leg,invRoot,splay){
  const f=leg.end,t=leg.tips,points=[],p=V(),xform=new Matrix4();
  const top=f.pos.y+.024*leg.length;
  let sx=0,sz=0,sxz=0,szz=0,n=0;
  for(const mesh of rig.parts){
    const {position,skinIndex,skinWeight}=mesh.geometry.attributes;
    if(!skinIndex||!skinWeight)continue;
    const bones=mesh.skeleton.bones,i=bones.indexOf(f.n),j=t?bones.indexOf(t.n):-1;
    if(i<0)continue;
    xform.multiplyMatrices(invRoot,mesh.matrixWorld);
    for(let k=0;k<position.count;k++){
      p.fromBufferAttribute(position,k).applyMatrix4(xform);
      if(p.y>top)continue;
      let a=0,b=0;
      for(let w=0;w<4;w++){
        const id=skinIndex.getComponent(k,w);
        if(id===i)a+=skinWeight.getComponent(k,w);
        else if(id===j)b+=skinWeight.getComponent(k,w)
      }
      if(a+b<.95)continue;
      p.sub(f.pos);
      points.push(p.x,p.y,p.z,b);
      if(p.y<-.67*f.pos.y){
        n++;sx+=p.x;sz+=p.z;sxz+=p.x*p.z;szz+=p.z*p.z
      }
    }
  }
  const span=szz*n-sz*sz;
  const yaw=span>1e-6?clamp(Math.atan((sxz*n-sx*sz)/span),-.45,.45):0;
  // A bone-only rig can still be sampled using a simple curved shoe last.
  if(!points.length)for(const z of [-.082,.04,.204,.285])
    points.push(0,-f.pos.y+(z>.25?.016:0)*leg.length,z*leg.length,0);
  const twist=leg.sign*splay-yaw,correction=Q().setFromAxisAngle(Y,twist);
  const tip=t?t.pos.clone().sub(f.pos).applyQuaternion(correction):V();
  const c=cos(twist),s=sin(twist);
  for(let i=0;i<points.length;i+=4)points[i+2]=c*points[i+2]-s*points[i];
  const h=new Float32Array(count),dz=new Float32Array(count);
  const z=(i,a)=>{
    const y=points[i+1],z=points[i+2],w=points[i+3],b=a-toeBend(a);
    return sin(a)*(y-w*(y-tip.y))+cos(a)*(z-w*(z-tip.z))+
      w*(sin(b)*(y-tip.y)+cos(b)*(z-tip.z))
  };
  // Each sub-arc pivots about the lowest *material point*, including toe
  // flexion. Only that point's motion is cancelled. The heel still lifts.
  for(let j=0;j<count;j++){
    const a=(j-neutral)/density,b=a-toeBend(a);
    const C=cos(a),S=sin(a),D=cos(b)-C,T=sin(b)-S;
    let low=Infinity,at=0;
    for(let i=0;i<points.length;i+=4){
      const y=points[i+1],v=points[i+2];
      const q=C*y-S*v+points[i+3]*(D*(y-tip.y)-T*(v-tip.z));
      if(q<low){low=q;at=i}
    }
    h[j]=-low;
    if(j){
      const start=a-1/density;
      dz[j]=dz[j-1]+z(at,start)-z(at,a)
    }
  }
  const shift=dz[neutral];
  for(let i=0;i<count;i++)dz[i]-=shift;
  leg.h=h;leg.dz=dz;leg.twist=twist
}
function fingers(pick,sign){
  const first=pick('HandIndex1',true),last=pick('HandPinky1',true);
  const joints=[];
  if(!first||!last||first.parent!==last.parent)return joints;
  const axis=last.pos.clone().sub(first.pos).normalize().multiplyScalar(sign);
  if(!axis.lengthSq())return joints;
  const names=['Index','Middle','Ring','Pinky'];
  for(let i=0;i<names.length;i++){
    for(let k=1;k<=3;k++){
      const f=pick('Hand'+names[i]+k,true);
      if(!f)break;
      f.finger=true;
      const across=axis.clone().applyQuaternion(f.q.clone().invert());
      joints.push({f,across,flex:(.77+.087*i)*(k===2?1.26:k===3?.67:1)})
    }
  }
  return joints
}
function side(r,sign,hips,invRoot,splay,curl){
  const name=sign>0?'Left':'Right',pick=(k,optional)=>r.joint(name+k,optional);
  const thigh=pick('UpLeg'),shin=pick('Leg'),end=pick('Foot'),tips=pick('ToeBase',true);
  const arm=pick('Arm',true),elbow=pick('ForeArm',true),hand=pick('Hand',true);
  if(shin.parent!==thigh||end.parent!==shin||tips&&tips.parent!==end)
    throw RangeError('Expected consecutive leg joints');
  for(let f=thigh;f!==hips;f=f.parent)if(!f)throw RangeError('Expected leg under Hips');
  const upper=shin.pos.clone().sub(thigh.pos),lower=end.pos.clone().sub(shin.pos);
  const a=check(upper.length(),'thigh length',1e-6),b=check(lower.length(),'shin length',1e-6);
  const leg={sign,thigh,shin,end,tips,foot:end.n,ankle:V(),ground:V(),orientation:Q(),
    a,b,length:a+b,upper:upper.normalize(),lower:lower.normalize(),phase:0,contact:0,
    bend:0,pitch:0,yaw:0,error:0,reachable:true};
  if(arm&&elbow&&hand){
    if(elbow.parent!==arm||hand.parent!==elbow)throw RangeError('Expected consecutive arm joints');
    leg.arms={arm,elbow,hand,upper:axisFrame(arm,down,elbow),lower:axisFrame(elbow,down,hand),
      fingers:curl?fingers(pick,sign):[]}
  }
  sole(r,leg,invRoot,splay);
  return leg
}

function readPath(path,distance,out){
  out.set(NaN,0,NaN);
  const a=path(distance,out);
  finite(out,'path sample');return check(a,'path yaw')
}

// Integrate a smooth velocity ramp analytically. Evaluate both stance
// stations from the same clock, so seeking needs no saved contact history.
function travelAt(c,p){
  const x=max(0,min(p,c.end-p)),u=min(1,x/c.ramp);
  const a=x<c.ramp?x*u*u*(1-.5*u):x-.5*c.ramp;
  return p<=c.end*.5?c.start+a*c.stride:c.stop-a*c.stride
}
function station(c,p,lead){
  return p<=0?c.start:p>=c.end-.5?c.stop:travelAt(c,p+lead)
}
function narrowAt(c,p){
  return smooth(0,.5,min(p,c.end-.5-p))
}
function step(g,leg,path,c){
  const {run,weight,phase,stance,scale,distance}=g;
  const offset=leg.sign>0?0:.5;
  const p=leg.phase=cycle(phase+offset);
  const anchor=c?Math.round((c.clock-p)*2)*.5:0;
  // Start the trailing shoe on the floor, even when both feet normally fly.
  const support=anchor<0?max(stance,.5):stance;
  const u=clamp((p-support)/(1-support)),swing=sin(Math.PI*u);
  const t=u*u*(3-2*u)-lerp(.015,.101,run)*16*u*u*(1-u)*(1-u);
  // Anchor in path distance. During support the phase term exactly cancels
  // travel even if the frame rate, playback rate or path curvature changes.
  const bias=lerp(.219,.105,run);
  const forward=c?lerp(station(c,anchor,bias),station(c,anchor+1,bias),t)-distance:
    (bias-p+t)*g.stride*weight;
  const narrow=c?lerp(narrowAt(c,anchor),narrowAt(c,anchor+1),t):weight;
  const lane=leg.sign*scale*(.115-narrow*(.042+.016*run)+weight*.014*swing*swing);
  const ground=leg.ground;
  let yaw=0;
  if(path){
    yaw=angle(readPath(path,distance+forward,ground)-g.heading);
    ground.sub(g.origin).applyQuaternion(g.inverse)
  }else ground.set(0,0,forward);
  const S=sin(yaw),C=cos(yaw);
  ground.x+=lane*C;ground.z-=lane*S;
  leg.yaw=yaw;leg.contact=p<=support||weight===0?1:0;
  const lift=lerp(.074,.247,run)*swing*swing*(1+lerp(.21,.13,run)*cos(Math.PI*u));
  const lead=smooth(.099,0,p)+smooth(.851,1,p);
  const push=smooth(lerp(.342,.146,run),lerp(.677,.478,run),p)*
    smooth(.857,lerp(.691,.525,run),p);
  // Keep the trailing shoe clear through the final transfer of weight.
  const release=c?weight*(1+.88*(1-weight)*(1-run)):weight;
  const pitch=leg.pitch=release*lerp(.877,1.179,run)*(leg.tips?1:.791)*push-weight*lerp(.195,.132,run)*lead;
  const x=pitch*density+neutral,i=x|0,m=x-i;
  const roll=lerp(leg.dz[i],leg.dz[i+1],m),y=lerp(leg.h[i],leg.h[i+1],m);
  leg.ankle.set(ground.x+S*roll,ground.y+y+scale*(.00045+release*lift),ground.z+C*roll)
}
function solve(g,leg,dy){
  const {a,b,thigh,shin,end,tips,upper,lower}=leg;
  const {v,dir,bend,q,t}=g;
  dir.subVectors(leg.ankle,thigh.p);dir.y-=dy;
  const length=dir.length(),d=clamp(length,max(1e-8,abs(a-b)),a+b);
  if(length<1e-8)dir.copy(down);else dir.multiplyScalar(1/length);
  leg.error=abs(length-d);leg.reachable=leg.error<1e-6;
  bend.set(.103*leg.sign+.5*sin(leg.yaw),0,1);
  bend.addScaledVector(dir,-bend.dot(dir));
  if(bend.lengthSq()<1e-8)bend.copy(Y).addScaledVector(dir,-dir.y);
  const along=(a*a-b*b+d*d)/(2*d),height=sqrt(max(0,a*a-along*along));
  leg.bend=atan2(height,along)+atan2(height,d-along);
  bend.normalize().multiplyScalar(height);
  v.copy(dir).multiplyScalar(along).add(bend).normalize();
  setFrame(thigh,q.setFromUnitVectors(upper,v));
  v.copy(dir).multiplyScalar(d-along).sub(bend).normalize();
  setFrame(shin,q.setFromUnitVectors(lower,v));
  const yaw=leg.yaw,pitch=leg.pitch;
  q.setFromAxisAngle(Y,yaw).multiply(t.setFromAxisAngle(X,pitch)).multiply(t.setFromAxisAngle(Y,leg.twist));
  setFrame(end,q);leg.orientation.copy(end.w);
  if(tips){
    q.setFromAxisAngle(Y,yaw).multiply(t.setFromAxisAngle(X,pitch-toeBend(pitch)))
      .multiply(t.setFromAxisAngle(Y,leg.twist));
    setFrame(tips,q)
  }
}
function armMotion(g,leg,torso){
  const {arm,elbow,hand,upper,lower}=leg.arms;
  const {q,t,weight,run}=g,s=leg.sign;
  // The elbow trails the shoulder. The forearm swings through the front a
  // little later, flexing on the upswing and opening on the backswing.
  const r=TAU*(leg.phase-.032+.008*s);
  const drive=-cos(r)+.118*sin(r*2+.24);
  const swing=-.099+weight*((.275+.238*run)*drive+.041*run-.014*s);
  const angle=.371+weight*(.106*drive-.084*sin(r)+run*(1.171+.033*drive));
  const guard=.172+weight*(.079*run+.027*cos(r*2)+.024*drive);
  q.copy(torso).multiply(t.setFromAxisAngle(Z,s*guard))
    .multiply(t.setFromAxisAngle(X,-swing)).multiply(upper);
  setFrame(arm,q);
  const forward=smooth(-.08,.82,drive);
  q.copy(torso).multiply(t.setFromAxisAngle(Y,-s*(.062+weight*forward*(.217+.135*run))))
    .multiply(t.setFromAxisAngle(Z,s*(.092+.048*run*weight)))
    .multiply(t.setFromAxisAngle(X,-swing-angle)).multiply(lower);
  setFrame(elbow,q);
  q.premultiply(t.setFromAxisAngle(X,.042+.064*weight*sin(r-.16)));
  setFrame(hand,q);
  const curl=.194+weight*(.46*run+.042*drive-.023*sin(r));
  for(const {f,across,flex} of leg.arms.fingers)
    f.n.quaternion.copy(f.local.setFromAxisAngle(across,curl*flex).premultiply(f.rest))
}

// Smooth upper bound. Softening the approach to full reach keeps the knee from
// snapping into full extension just as the opposite heel arrives.
function ceiling(y,limit,span){
  const d=limit-y;
  return .5*(limit+y-sqrt(d*d+span*span*.25))
}
function attitude(dst,tmp,pitch,yaw,roll){
  return dst.setFromAxisAngle(Y,yaw).multiply(tmp.setFromAxisAngle(Z,roll)).multiply(tmp.setFromAxisAngle(X,pitch))
}
function pose(g,idle){
  const {hip,legs,scale,phase,run,weight,q,t}=g;
  const r=TAU*phase;
  const load=.5+.5*cos(2*(r-TAU*.146*run));
  const sway=sin(r+.168)+.106*sin(3*r-.66);
  const roll=weight*(.053-.018*run)*(sin(r+.633)+.184*sin(3*r-.1));
  const yaw=-weight*(.125+.034*run)*(cos(r+.142)+.113*sin(2*r-.17));
  const bank=clamp(-g.turn*scale,-.64,.64)*weight*(.147+.5*run);
  const rest=1-weight,breathe=rest?rest*sin(idle*1.472):0;
  const settle=rest?rest*sin(idle*.816):0;
  const lean=.009*breathe+weight*(.049+.169*run+.012*sin(2*r-.27));
  const counter=.025*settle-yaw*(1.09+.13*run)+weight*.018*sin(r-.5);
  attitude(g.pelvis,t,lean*.33,yaw,roll+bank*(.115+.235*run));
  attitude(g.chest,t,lean,counter,bank-.51*roll);
  attitude(g.head,t,lean*.124+weight*.012*sin(2*r-.9),counter*.21+g.look+.032*settle,bank*.29-.081*roll);

  const pos=g.v.copy(hip.pos);
  pos.x+=scale*(.013*settle+weight*(.034-.014*run)*sway-bank*.21);
  pos.z=lerp(pos.z,0,weight)+scale*weight*(.004*sin(2*r-.15)+.006-.011*run);
  pos.y=g.height-scale*(.006-.0012*breathe+weight*(.0054+load*.034*(1+run)+.0236*run));
  const y=pos.y;
  for(const f of g.torso){
    if(f===hip){
      f.p.copy(pos);
      f.n.position.copy(pos).sub(f.parent.pos).applyQuaternion(g.inverseHip)
        .multiplyScalar(1/f.parent.unit)
    }else f.p.copy(f.offset).multiplyScalar(f.parent.unit).applyQuaternion(f.parent.w).add(f.parent.p);
    if(f.kind===1)setFrame(f,g.pelvis);
    else if(f.kind===2)setFrame(f,g.chest);
    else if(f.kind===3)setFrame(f,g.head);
    else if(f.kind===4)setFrame(f,q.copy(g.pelvis).slerp(g.chest,.49));
    else{
      f.n.quaternion.copy(f.rest);
      f.w.multiplyQuaternions(f.parent.w,f.rest)
    }
  }
  let constrained=y;
  for(const leg of legs){
    const from=leg.thigh.p,dx=from.x-leg.ankle.x,dz=from.z-leg.ankle.z;
    const reach=leg.length-.0008*scale,dy=sqrt(max(0,reach*reach-dx*dx-dz*dz));
    const limit=leg.ankle.y+dy+y-from.y;
    constrained=ceiling(constrained,limit,(.006+.013*run*weight)*scale)
  }
  const dy=max(-.167*scale,constrained-y);
  hip.n.position.add(g.v.set(0,dy/hip.parent.unit,0).applyQuaternion(g.inverseHip));
  g.hipHeight=y+dy;
  for(const leg of legs){
    solve(g,leg,dy);
    if(leg.arms)armMotion(g,leg,g.chest)
  }
}
function ancestor(r,parent){
  while(r){if(r===parent)return true;r=r.parent}
  return false
}

function apply(g,phase,distance,run,stride,weight,path,turn,idle,c){
  check(idle,'idle');check(phase,'phase');check(distance,'distance');
  check(run,'run',0,1);check(weight,'weight',0,1);
  check(stride,'stride',0,3.8*g.scale);
  if(turn!==undefined)check(turn,'turn');
  if(path!=null&&typeof path!=='function')throw TypeError('Expected a path callback');
  phase=cycle(phase);
  // A path may be stateful. For an identical local pose, repair externally
  // changed joints from the last result without touching unchanged rotations.
  const reuse=g.cached&&!path&&!c&&phase===g.phase&&distance===g.distance&&
    weight===g.weight&&run===g.run&&stride===g.stride&&idle===g.idle&&(turn??0)===g.turn;
  for(const f of g.rows){
    const {n,parent,unit}=f,s=n.scale;
    if(n.parent!==parent.n||unit!==s.x*parent.unit||
       !(abs(s.y-s.x)<=s.x*1e-5&&abs(s.z-s.x)<=s.x*1e-5))
      throw RangeError('Rebind Gait after hierarchy or scale changes');
    if(f!==g.hip&&!n.position.equals(f.offset))n.position.copy(f.offset);
    if(reuse&&!n.quaternion.equals(f.local))n.quaternion.copy(f.local)
  }
  if(reuse){
    if(!g.hip.n.position.equals(g.hipPose))g.hip.n.position.copy(g.hipPose);
    return g
  }
  g.cached=false;
  g.phase=phase;g.distance=distance;g.run=run;g.weight=weight;
  g.stance=lerp(.61,.36,run);g.hit=g.phase<.5?0:1;g.stride=stride;
  g.heading=g.look=0;
  if(path){
    g.heading=readPath(path,distance,g.origin);
    g.inverse.setFromAxisAngle(Y,-g.heading);
    const span=.36*g.scale;
    const ahead=angle(readPath(path,c?min(c.stop,distance+span):distance+span,g.v)-g.heading);
    const behind=angle(g.heading-readPath(path,c?max(c.start,distance-span):distance-span,g.v));
    g.look=clamp(.75*ahead,-.45,.45)*weight;
    turn??=(ahead+behind)/(2*span)
  }else g.origin.set(0,0,distance);
  g.turn=turn??0;
  for(const leg of g.legs)step(g,leg,path,c);
  pose(g,idle);
  g.duration=c?c.duration:0;
  if(!path&&!c){g.hipPose.copy(g.hip.n.position);g.idle=idle;g.cached=true}
  return g
}

export class Gait{
  constructor(root,{names={},splay=.066,fingers=true}={}){
    check(splay,'foot splay',-.2,.45);
    const r=rig(root,names);
    root.updateWorldMatrix(true,true);
    const determinant=root.matrixWorld.determinant();
    if(!Number.isFinite(determinant)||!determinant)
      throw RangeError('Actor transform is singular');
    const inv=new Matrix4().copy(root.matrixWorld).invert();
    const hip=this.hip=r.joint('Hips');
    this.hipPose=V();this.cached=false;
    this.inverseHip=hip.parent.q.clone().invert();
    const legs=this.legs=[side(r,1,hip,inv,splay,fingers),side(r,-1,hip,inv,splay,fingers)];
    const neck=r.joint('Neck',true),head=r.joint('Head',true);
    const spine=r.joint('Spine',true),middle=r.joint('Spine1',true);
    this.rows=r.rows;
    this.torso=r.rows.filter(f=>{
      if(f.finger||legs.some(l=>f===l.shin||f===l.end||f===l.tips||f===l.arms?.arm||f===l.arms?.elbow||f===l.arms?.hand))return false;
      if(f===hip||ancestor(legs[0].thigh.parent,f)&&ancestor(f,hip))f.kind=1;
      else if(f===head)f.kind=3;
      else if(f===spine||f===middle)f.kind=4;
      else if(f===neck||ancestor(f,hip)&&legs.some(l=>l.arms&&ancestor(l.arms.arm.parent,f)))f.kind=2;
      return true
    });
    this.scale=(legs[0].length+legs[1].length)/1.58;
    this.height=min(...legs.map(l=>l.h[neutral]+l.length-l.thigh.pos.y+hip.pos.y));
    this.v=V();this.dir=V();this.bend=V();this.origin=V();
    this.q=Q();this.t=Q();this.inverse=Q();
    this.pelvis=Q();this.chest=Q();this.head=Q();
    this.hit=this.heading=this.distance=this.phase=this.run=this.turn=this.look=this.stride=0;
    this.hipHeight=hip.pos.y;this.stance=.61;this.weight=1;
    this.route={};this.duration=0
  }
  sample({phase=0,distance=0,run=0,stride=lerp(1.21404,1.886,run),weight=1,path,turn,idle=0}={}){
    return apply(this,phase,distance,run,stride,weight,path,turn,idle,null)
  }
  travel({time=0,steps,run=0,path,start=0,distance,duration}){
    if(!Number.isSafeInteger(steps)||steps<2)throw RangeError('Expected at least two steps');
    check(time,'time');check(start,'start');check(run,'run',0,1);
    const c=this.route;
    c.end=.5*steps;c.ramp=min(.72+.21*run,c.end*.5);c.start=start;
    c.duration=check(duration??c.end*lerp(1.2,.736,run),'duration',1e-6);
    c.clock=c.end*clamp(time/c.duration);
    const units=c.end-c.ramp;
    distance??=units*(steps===2?1:lerp(1.21404,1.886,run));
    c.stop=check(start+check(distance,'distance',1e-6),'endpoint');
    c.stride=distance/units;
    const weight=smooth(0,c.ramp,min(c.clock,c.end-c.clock));
    return apply(this,c.clock,travelAt(c,c.clock),run,c.stride,weight,path,undefined,0,c)
  }
  restore(){
    this.cached=false;
    for(const f of this.rows){f.n.quaternion.copy(f.rest);f.n.position.copy(f.offset)}
    return this
  }
}
