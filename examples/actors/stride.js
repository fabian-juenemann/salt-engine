import {Quaternion,Vector3} from 'three';
import {solveTwoBone} from '../../engine/models.js';
import {Gait} from '../../engine/gait.js';
import {clamp,smooth} from '../../engine/math.js';

const xAxis=new Vector3(1,0,0),yAxis=new Vector3(0,1,0),zAxis=new Vector3(0,0,1);
const q=new Quaternion(),qt=new Quaternion(),inv=new Quaternion();
const from=new Vector3(),target=new Vector3(),bend=new Vector3(),hip=new Vector3();
const R=2.06,turn=R*Math.PI,straight=5.38,lap=2*(turn+straight);
const pulse=(t,a,b,c,d)=>smooth(a,b,t)*smooth(d,c,t);

// Arc-length parameterisation of a loop down the platform. Both straights
// meet a tangent semicircle, and positions agree exactly at the lap seam.
export function routeAt(distance,v){
  let s=((distance+.5*turn)%lap+lap)%lap;
  let yaw;
  if(s<turn){
    yaw=s/R-.5*Math.PI;
    v.set(R-R*Math.cos(yaw),0,R*Math.sin(yaw))
  }else if((s-=turn)<straight){
    yaw=.5*Math.PI;v.set(R+s,0,R)
  }else if((s-=straight)<turn){
    yaw=s/R+.5*Math.PI;
    v.set(R+straight-R*Math.cos(yaw),0,R*Math.sin(yaw))
  }else{
    yaw=1.5*Math.PI;v.set(R+straight-(s-turn),0,-R)
  }
  return yaw
}

// Resume on the actual landing spot. A cubic segment rejoins the original
// route with the correct tangent at each end, even after a sideways roll.
function lane(){
  let at=null,yaw=0,exit=0;
  const from=new Vector3(),to=new Vector3(),span=2.84;
  function path(s,v){
    if(at===null||s>=at+span)return routeAt(s,v);
    const t=(s-at)/span,u=1-t,w=t*t*(3-2*t);
    const ax=Math.sin(yaw),az=Math.cos(yaw),bx=Math.sin(exit),bz=Math.cos(exit);
    v.lerpVectors(from,to,w);
    v.x+=span*t*u*(ax*u-bx*t);v.z+=span*t*u*(az*u-bz*t);
    const da=u*(1-3*t),db=t*(3*t-2),k=6*t*u/span;
    return Math.atan2((to.x-from.x)*k+da*ax+db*bx,(to.z-from.z)*k+da*az+db*bz)
  }
  return {path,rejoin(s,root){
    at=s;from.copy(root.position);yaw=root.rotation.y;
    exit=routeAt(s+span,to)
  }}
}

function localTarget(root,v,x,y,z){
  return v.set(x,y,z).applyQuaternion(root.quaternion).add(root.position)
}
function worldOrientation(node,world){
  node.quaternion.copy(node.parent.getWorldQuaternion(inv).invert()).multiply(world).normalize()
}
function tipForward(node,root,pitch,roll){
  // World pitch around the current tangent, independent of the model's bone axes.
  node.getWorldQuaternion(q);
  q.premultiply(qt.setFromAxisAngle(bend.copy(xAxis).applyQuaternion(root.quaternion),pitch));
  q.premultiply(qt.setFromAxisAngle(bend.copy(zAxis).applyQuaternion(root.quaternion),roll));
  worldOrientation(node,q)
}

function limbs(get,sign,light){
  const prefix=sign===1?'Left':'Right',pick=id=>get(prefix+id);
  const thigh=pick('UpLeg'),shin=pick('Leg'),foot=pick('Foot');
  const upper=pick('Arm'),lower=pick('ForeArm'),hand=pick('Hand');
  const length=shin.position.length()+foot.position.length(),toe=pick('ToeBase');
  // Bind-space points under the outsole. Only used while blending poses,
  // when slerping two valid limb rotations can still cross the floor.
  const source=get(light?'Body':'Wardrobe').geometry.getAttribute('position');
  const sole=[],p=new Vector3();
  for(let i=0;i<source.count;i++)if(source.getY(i)<.044&&source.getX(i)*sign>0){
    foot.worldToLocal(p.fromBufferAttribute(source,i));sole.push(p.x,p.y,p.z)
  }
  return {sign,thigh,shin,foot,upper,lower,hand,length,sole:new Float32Array(sole),
    ankle:new Vector3(),orientation:new Quaternion(),rest:foot.getWorldQuaternion(new Quaternion()),
    toe,toeRest:toe?.quaternion.clone(),light,contact:0,phase:0,ground:new Vector3(),error:0,reachable:true}
}

// Support envelopes of the two supplied shoes, measured relative to their
// ankle in bind space. The contact rolls over bevels as the foot pitches.
function shoeHeight(leg,c,s){
  return leg.light?Math.max(.089*c+.021*s,.088*c-.064*s,.086*c+.226*s,.078*c+.245*s)
    :Math.max(.103*c-.057*s,.102*c-.072*s,.099*c+.178*s,.093*c+.228*s)
}

function jumpFoot(leg,root,t,flight,tuck){
  const s=leg.sign;
  const lift=.12*tuck*(1+.36*s),pitch=.26*pulse(t,.705,.852,1.04,1.358);
  const H=leg.light?.089:.103;
  leg.phase=t;leg.contact=flight>0?0:1;
  localTarget(root,leg.ground,.128*s,0,-.013*s);
  leg.ankle.copy(leg.ground);
  const dz=H*Math.sin(pitch)+.165*(1-Math.cos(pitch))-(.088+.042*s)*tuck;
  leg.ankle.x+=dz*Math.sin(root.rotation.y);leg.ankle.z+=dz*Math.cos(root.rotation.y);
  leg.ankle.y=shoeHeight(leg,Math.cos(pitch),Math.sin(pitch))+.0007+flight+lift;
  leg.orientation.copy(root.quaternion).multiply(q.setFromAxisAngle(xAxis,pitch))
    .multiply(q.setFromAxisAngle(yAxis,-leg.sign*.168)).multiply(leg.rest)
}

function plant(hips,legs,root){
  // Respect the shorter reach before orienting either knee. The torso may
  // sink a little as a heel lands but the shoe must never be dragged along.
  let limit=hips.position.y;
  for(const leg of legs){
    if(leg.toe)leg.toe.quaternion.copy(leg.toeRest);
    leg.thigh.getWorldPosition(hip);
    const dx=hip.x-leg.ankle.x,dz=hip.z-leg.ankle.z;
    const span=Math.sqrt(Math.max(.001,(leg.length-.0017)**2-dx*dx-dz*dz));
    const max=leg.ankle.y+span-hip.y+hips.position.y;
    limit=Math.min(limit,max)
  }
  hips.position.y=limit;
  for(const leg of legs){
    bend.set(.084*leg.sign,0,1).applyQuaternion(root.quaternion);
    leg.reachable=solveTwoBone(leg.thigh,leg.shin,leg.foot,leg.ankle,bend);
    worldOrientation(leg.foot,leg.orientation);
    leg.error=leg.foot.getWorldPosition(from).distanceTo(leg.ankle)
  }
}
function clearFloor(leg){
  const {foot,thigh,shin,sole}=leg;
  foot.updateWorldMatrix(true,false);
  const a=foot.matrixWorld.elements;
  let floor=0;
  for(let i=0;i<sole.length;i+=3)floor=Math.min(floor,
    sole[i]*a[1]+sole[i+1]*a[5]+sole[i+2]*a[9]+a[13]);
  if(floor>=-.0003)return;
  foot.getWorldQuaternion(leg.orientation);
  target.setFromMatrixPosition(foot.matrixWorld);target.y+=.0002-floor;
  bend.setFromMatrixPosition(shin.matrixWorld).sub(from.setFromMatrixPosition(thigh.matrixWorld));
  solveTwoBone(thigh,shin,foot,target,bend);
  worldOrientation(foot,leg.orientation)
}

function arm(leg,root,x,y,z,weight){
  const s=leg.sign;
  leg.upper.getWorldPosition(from);
  target.set(s*x,y,z).applyQuaternion(root.quaternion).add(from);
  bend.set(.224*s,-.68,-1).applyQuaternion(root.quaternion);
  solveTwoBone(leg.upper,leg.lower,leg.hand,target,bend,weight)
}

const durations={Run:.736,Jump:2.48,Ticket:6.48};
const pace={Run:1.886,Walk:1.21404};
const underlying={Run:'Walk',Jump:'Idle',Ticket:'Idle'};
const walkTime=1.2000000476837158;

export function passenger(actor,light,ticket){
  const {root}=actor,get=id=>root.getObjectByName(id),hips=get('Hips');
  const spine=light?get('Chest'):get('Spine1');
  const legs=[limbs(get,1,light),limbs(get,-1,light)];
  const gait=new Gait(root),course=lane(),pose=[];
  let fall,phaseOffset=.228,departure=0,age=0;
  root.traverse(node=>{
    if(!node.isBone||/^Bip01|Eye$/.test(node.name))return;
    pose.push({node,rest:node.quaternion.clone(),base:new Quaternion(),last:new Quaternion()})
  });
  const baseHip=new Vector3(),lastHip=new Vector3();
  let active=false,ramp=false,fade=1,source='Idle',duration=0,t=0,distance=0,lapStart=0,stride=0,speed=1;
  function restore(){
    if(!active)return;
    for(const entry of pose)entry.node.quaternion.copy(entry.base);
    hips.position.copy(baseHip);active=false
  }
  function install(factory){
    if(fall)return;
    const saved=pose.map(p=>p.node.quaternion.clone()),pos=hips.position.clone();
    try{
      gait.restore();
      for(const entry of pose)entry.node.quaternion.copy(entry.rest);
      fall=factory(root,light,gait,course.path)
    }finally{
      for(let i=0;i<pose.length;i++)pose[i].node.quaternion.copy(saved[i]);
      hips.position.copy(pos);root.updateMatrixWorld(true)
    }
  }
  function cut(name,preview=null){
    if(name==='Fall'&&!fall)throw Error('Load the balance module first');
    if(active&&preview===null){
      for(const entry of pose)entry.last.copy(entry.node.quaternion);
      lastHip.copy(hips.position);fade=0
    }else fade=1;
    const previous=body.clip,repeat=previous==='Fall'&&name==='Fall';
    const moving=preview===null&&!!pace[previous];
    if(body.clip==='Fall'){
      if(repeat){distance=lapStart;fade=1}
      else course.rejoin(distance,root);
      fall.reset()
    }
    restore();
    body.clip=name;body.hit=null;body.phase='';body.finished=false;
    body.face=body.focus=null;body.cue='';body.low=body.slip=body.brace=0;
    source=name==='Fall'||light&&pace[name]?'Idle':underlying[name]??name;
    duration=name==='Fall'?fall.duration:light&&name==='Walk'?walkTime:durations[name]??actor.clips.find(c=>c.name===source).duration;
    body.duration=duration;
    stride=pace[name]??0;speed=name==='Run'?walkTime/duration:1;
    lapStart=distance;
    ramp=fade<1&&(!body.moving||previous==='Fall')&&stride>0;
    phaseOffset=moving&&stride?gait.phase:.228;
    if(ramp){departure=distance;age=0;phaseOffset=0}
    body.moving=stride>0||name==='Fall';

    if(name==='Fall'){
      actor.sample('Idle',0);
      if(moving)fade=1;
      fall.begin(lapStart,moving,repeat);
      t=clamp(preview??0,0,duration)
    }else if(preview===null){
      t=0;actor.play(source,{fade:0,start:0,speed})
    }else seek(preview)
  }
  function seek(value){
    t=clamp(value,0,duration);fade=1;ramp=false;
    if(body.clip==='Fall')return;
    restore();
    distance=lapStart+stride*t/duration;
    actor.sample(source,t*speed)
  }
  function resume(){
    if(body.clip==='Fall')return;
    restore();actor.play(source,{fade:0,start:t*speed,speed})
  }
  function capture(){
    for(const entry of pose)entry.base.copy(entry.node.quaternion);
    baseHip.copy(hips.position);active=true
  }
  function apply(dt){
    if(body.clip==='Fall'){
      if(!active)capture();
      t=Math.min(duration,t+dt);
      fall.sample(t,body,dt);distance=body.distance;
      body.lift=0;ticket?.pose(false,t,body);blend(dt);
      return
    }
    restore();
    if(dt>0){
      actor.update(dt);t+=dt;
      if(t>=duration){
        const n=Math.floor(t/duration);
        lapStart+=n*stride;t-=duration*n
      }
    }
    const cycle=t/duration;
    distance=lapStart+stride*cycle;
    const yaw=course.path(distance,root.position);
    root.rotation.y=yaw;
    body.heading=yaw;body.time=t;body.distance=distance;
    capture();
    const run=body.clip==='Run',jump=body.clip==='Jump';
    const oldImpact=body.hit;
    body.lift=0;body.impact=0;
    if(stride){
      if(ramp){
        // The first stance begins planted. Once both feet have completed
        // the acceleration zone the periodic gait has identical anchors.
        age+=dt;
        gait.travel({time:age,steps:9,run:run?1:0,duration:4.5*duration,start:departure,path:course.path});
        root.position.copy(gait.origin);root.rotation.y=body.heading=gait.heading;
        distance=body.distance=gait.distance;lapStart=distance-stride*cycle;
        if(age>=1.5*duration)ramp=false
      }else gait.sample({distance,phase:cycle+phaseOffset,stride,run:run?1:0,path:course.path});
      body.hit=gait.hit;
      if(dt>0&&oldImpact!==null&&oldImpact!==body.hit)body.impact=run?.94:.61
    }else if(jump){
      const u=clamp((t-.805)/.497);
      const flight=4.905*.497*.497*u*(1-u),tuck=Math.sin(Math.PI*u);
      const crouch=pulse(t,.164,.568,.57,.805);
      const land=pulse(t,1.302,1.493,1.495,2.053);
      const compress=crouch+.87*land;
      const reach=pulse(t,.522,.897,1.225,1.642);
      hips.position.set(0,.881+flight-.211*compress-.024*tuck,-.094*compress);
      tipForward(spine,root,.41*compress-.084*reach,0);
      for(const leg of legs)jumpFoot(leg,root,t,flight,tuck);
      plant(hips,legs,root);
      for(const leg of legs)arm(leg,root,.054+.174*reach+.063*land,-.514+.52*reach+.139*compress,
        .03+.404*reach-.297*crouch+.148*land,1);
      body.hit=t>=1.302?1:0;
      if(dt>0&&oldImpact===0&&body.hit===1)body.impact=1.42;
      body.lift=flight
    }else body.hit=null;
    ticket?.pose(body.clip==='Ticket',t,body);
    blend(dt)
  }
  function blend(dt){
    if(body.moving){
      // Gait samples in rig space, while the station sound and foot probes
      // need absolute points on the platform.
      for(let i=0;i<legs.length;i++){
        const out=legs[i],input=gait.legs[i];
        out.phase=input.phase;out.contact=input.contact;
        out.reachable=input.reachable;out.error=input.error;
        out.ground.copy(input.ground).applyQuaternion(root.quaternion).add(root.position);
        out.ankle.copy(input.ankle).applyQuaternion(root.quaternion).add(root.position)
      }
    }
    if(fade<1){
      fade=clamp(fade+dt/.314);
      const weight=smooth(0,1,fade);
      for(const entry of pose)entry.node.quaternion.slerp(entry.last,1-weight);
      hips.position.lerp(lastHip,1-weight);
      if(fade<1)for(const leg of legs)clearFloor(leg)
    }
    body.headHeight=hips.position.y-.895;
    body.easing=fade<1
  }
  const body={clip:'Idle',distance:0,duration,time:0,heading:0,hit:null,impact:0,lift:0,headHeight:0,legs,
    moving:false,easing:false,cut,seek,resume,restore,apply,install,
    get doll(){return fall?.doll},dispose(){fall?.dispose()}};
  return body
}
