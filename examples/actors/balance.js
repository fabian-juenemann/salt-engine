import {Quaternion,Vector3} from 'three';
import {solveTwoBone} from '../../engine/models.js';
import {smooth,clamp} from '../../engine/math.js';
import {Ragdoll} from '../../engine/ragdoll.js';
import {standUp} from './stand-up.js';

const X=new Vector3(1,0,0),Y=new Vector3(0,1,0);
const target=new Vector3(),pole=new Vector3(),temp=new Quaternion(),to=new Quaternion();
const launch=1.85,dynamic=1.48,recover=.59,slide=.29;
const elapsed=launch-slide*.5;
function orient(node,world,w){
  to.copy(node.parent.getWorldQuaternion(temp).invert()).multiply(world).normalize();
  node.quaternion.slerp(to,w)
}
function aim(u,m,e,root,point,bend,w){
  point.applyQuaternion(root.quaternion).add(root.position);
  bend.applyQuaternion(root.quaternion);
  solveTwoBone(u,m,e,point,bend,w)
}

// Capsules approximate the body, while a cuff or a tilted outsole can still
// meet the stone first. Cache extremal skin vertices at bind time. Evaluate
// just their weighted world Y, and only while a slip is in progress.
function support(root,legs,hip){
  const trunk=[],p=new Vector3(),joint=new Vector3(),point=new Vector3(),axis=new Vector3(),frame=new Quaternion();
  const directions=[];
  for(let x=-2;x<=2;x++)for(let y=-2;y<=2;y++)for(let z=-2;z<=2;z++){
    if(x*x+y*y+z*z>=4)directions.push(x,y,z)
  }
  const axes=Int8Array.from(directions),count=axes.length/3;
  const regions=[trunk];
  for(const leg of legs){
    leg.arms=[];leg.soles=[];
    regions.push(leg.arms,leg.soles)
  }
  root.traverse(mesh=>{
    if(!mesh.isSkinnedMesh)return;
    const {position,skinWeight,skinIndex}=mesh.geometry.attributes;
    const {bones,boneInverses}=mesh.skeleton;
    const chosen=new Set(),buckets=new Map();
    const groups=bones.map(b=>{
      const id=b.name.replace(/^Bip01_.+|.*Eye$/,'Head').replace(/Hand.+/,'Hand');
      if(!buckets.has(id))buckets.set(id,{dots:new Float64Array(count).fill(-Infinity),picks:new Uint32Array(count),sole:[]});
      return buckets.get(id)
    });
    for(let i=0;i<position.count;i++){
      let k=0;
      for(let j=1;j<4;j++)if(skinWeight.getComponent(i,k)<skinWeight.getComponent(i,j))k=j;
      const {picks,dots,sole}=groups[skinIndex.getComponent(i,k)];
      p.fromBufferAttribute(position,i);
      if(p.y<.012)sole.push(i);
      for(let n=0,j=0;n<count;n++,j+=3){
        const d=p.x*axes[j]+p.y*axes[j+1]+p.z*axes[j+2];
        if(d>dots[n]){dots[n]=d;picks[n]=i}
      }
    }
    for(const [id,{picks,dots,sole}] of buckets){
      if(dots[0]===-Infinity)continue;
      const leg=legs[id.startsWith('Left')?0:1];
      const list=/Arm|Hand/.test(id)?leg.arms:/Leg|Toe|Foot/.test(id)?leg.soles:trunk;
      for(const i of sole.length?[...picks,...sole]:picks){
        if(chosen.has(i))continue;
        chosen.add(i);
        const terms=[];
        for(let j=0;j<4;j++){
          const w=skinWeight.getComponent(i,j);
          if(!w)continue;
          const b=skinIndex.getComponent(i,j);
          p.fromBufferAttribute(position,i).applyMatrix4(mesh.bindMatrix).applyMatrix4(boneInverses[b]).multiplyScalar(w);
          terms.push({a:bones[b].matrixWorld.elements,x:p.x,y:p.y,z:p.z,w})
        }
        list.push(terms)
      }
    }
  });
  let contact;
  function level(list){
    let h=Infinity;
    for(const v of list){
      let y=0;
      for(const t of v)y+=t.x*t.a[1]+t.y*t.a[5]+t.z*t.a[9]+t.w*t.a[13];
      if(y<h){contact=v;h=y}
    }
    return h
  }
  function lift(list,u,m,e,delta){
    const y=level(list)+delta;
    if(y>=.001)return;
    const dy=.0015-y;
    if(e){
      e.getWorldQuaternion(frame);
      point.setFromMatrixPosition(e.matrixWorld);point.y+=dy;
      joint.setFromMatrixPosition(u.matrixWorld);
      axis.setFromMatrixPosition(m.matrixWorld).sub(joint);
      solveTwoBone(u,m,e,point,axis);
      orient(e,frame,1)
    }else{
      // Resolve from the same weighted bind points in XYZ. This also
      // works between render passes when bindMatrixInverse may be stale.
      point.set(0,y-delta,0);
      for(const t of contact){
        point.x+=t.x*t.a[0]+t.y*t.a[4]+t.z*t.a[8]+t.w*t.a[12];
        point.z+=t.x*t.a[2]+t.y*t.a[6]+t.z*t.a[10]+t.w*t.a[14]
      }
      point.sub(joint.setFromMatrixPosition(u.matrixWorld));
      axis.crossVectors(point,Y);
      const radius=axis.length();
      if(radius<.071)return;
      frame.setFromAxisAngle(axis.divideScalar(radius),Math.min(.44,dy/radius));
      frame.multiply(u.getWorldQuaternion(temp));
      orient(u,frame,1)
    }
    u.updateWorldMatrix(true,true)
  }
  return planted=>{
    root.updateWorldMatrix(true,true);
    const dy=Math.max(0,.001-level(trunk));
    for(const l of legs){
      lift(l.arms,l.arm,null,null,dy);
      lift(l.soles,l.thigh,planted?l.shin:null,planted?l.foot:null,dy)
    }
    let h=Infinity;
    for(const list of regions)h=Math.min(h,level(list));
    if(h<.001||planted)hip.position.y+=.001-h
  }
}

export function falling(root,light,gait,path){
  const doll=new Ragdoll(root),rise=standUp(root),get=n=>root.getObjectByName(n);
  const hip=get('Hips'),head=get('Head');
  const rel=b=>root.quaternion.clone().invert().multiply(b.getWorldQuaternion(new Quaternion()));
  const spine=[],legs=[],fingers=[];
  root.traverse(bone=>{if(bone.isBone&&/Hand.+/.test(bone.name))fingers.push({bone,rest:bone.quaternion.clone(),relaxed:new Quaternion()})});
  for(const [name,tilt] of [['Hips',-.4],['Spine',-.39],['Chest',-.56],['Spine1',-.52],['Spine2',-.56],['Neck',-.5],['Head',-.11]]){
    const bone=get(name);if(bone)spine.push({bone,rest:rel(bone),tilt})
  }
  for(const sign of [1,-1]){
    const pick=id=>get((sign>0?'Left':'Right')+id),foot=pick('Foot');
    legs.push({sign,foot,rest:rel(foot),thigh:pick('UpLeg'),shin:pick('Leg'),
      arm:pick('Arm'),fore:pick('ForeArm'),hand:pick('Hand')})
  }
  const correct=support(root,legs,hip);
  const rot=new Quaternion();
  const headFrame=rel(head),neutral=headFrame.clone().invert();
  const direction=new Vector3(),up=new Vector3();
  function faceAxes(){
    head.getWorldQuaternion(rot).multiply(neutral);
    direction.set(0,0,1).applyQuaternion(rot);
    up.set(0,1,0).applyQuaternion(rot)
  }
  function tuck(){
    // A small active chin tuck as the back meets the paving. Leave the
    // shoulders and the solver untouched. Both rigs attach Head below the
    // centre of the skull, so rotating Neck would also move the clavicles.
    faceAxes();
    if(up.y>=-.115||direction.y<.2)return;
    const theta=Math.min(.71,Math.max(0,Math.atan2(-up.y,direction.y)-.116));
    rot.multiply(temp.setFromAxisAngle(X,theta)).multiply(headFrame);
    orient(head,rot,1)
  }
  let start=0,heading=0,distance=0,carry;
  function approach(t){
    const u=clamp((t-launch+slide)/slide);
    // Start from planted feet. Lose traction just as the left heel returns
    // after four steps. The remaining stride is replaced by the slip.
    const x=(t-slide*.5*u*u)/elapsed;
    if(carry){
      // A switch made in mid-stride retains the exact stance and cadence.
      const {phase,run,stride,cycles,pace}=carry;
      const travel=x*(cycles+(pace-cycles)*(1-x)**2);
      gait.sample({distance:start+travel*stride,phase:phase+travel,run,stride,path})
    }else gait.travel({time:x,steps:9,run:.79,duration:4.5/2.035,start,path});
    distance=gait.distance;heading=gait.heading;
    root.position.copy(gait.origin);root.rotation.y=heading;
    if(!u)return;
    const w=smooth(0,1,u);
    hip.position.lerp(target.set(-.018,.694,-.071),w);
    for(const {bone,rest,tilt} of spine){
      rot.copy(root.quaternion).multiply(temp.setFromAxisAngle(X,tilt)).multiply(rest);
      orient(bone,rot,w)
    }
    for(const {sign,foot,rest,thigh,shin,arm,fore,hand} of legs){
      const left=sign>0;
      target.set(.133*sign,(left?.122:.128)-(light?.017:0),left?.436:.054);
      pole.set(.16*sign,.28,1);
      aim(thigh,shin,foot,root,target,pole,w);
      rot.copy(root.quaternion).multiply(temp.setFromAxisAngle(X,left?-.35:.11)).multiply(rest);
      orient(foot,rot,w);
      target.set(.595*sign,1.02,left?.047:-.206);
      pole.set(.66*sign,-.69,-1);
      aim(arm,fore,hand,root,target,pole,w)
    }
    for(const f of fingers)f.bone.quaternion.slerp(f.rest,w);
    correct(true)
  }
  function launchNow(){
    doll.reset();
    approach(launch-1/60);doll.update(0);
    approach(launch);doll.update(1/60);
    doll.activate({inherit:.7,angularVelocity:pole.set(-1.48,0,0).applyQuaternion(root.quaternion)})
  }
  const before=launch+dynamic,release=before+recover,duration=release+rise.duration;
  const landed=new Vector3(),face=new Vector3(),center=new Vector3();
  let time=-1,hasGrip=false;
  function reset(){
    doll.reset();time=-1;hasGrip=false
  }
  function begin(s,moving,repeat){
    reset();start=s;
    if(!repeat)carry=null;
    if(moving){
      const {phase,run,stride}=gait,pace=elapsed/(run?.736:1.2);
      const cycles=Math.round(phase+pace-.035)+.035-phase;
      carry={phase,run,stride,cycles,pace}
    }
    for(const f of fingers)f.relaxed.copy(f.bone.quaternion)
  }
  function sample(t,ride,dt){
    if(t<time&&t<release)reset();
    const previous=time;
    let key=0;
    ride.hit=null;ride.impact=0;ride.cue='';
    if(t<launch){
      const last=gait.hit;
      approach(t);
      ride.hit=gait.hit;
      if(dt>0&&previous>=0&&last!==gait.hit&&t<launch-slide)ride.impact=.85
    }else{
      // Resample the final two animation frames at a fixed interval. This
      // gives a direct seek and a live launch the same measured velocities.
      if(time<launch){launchNow();time=launch}
      if(doll.physical){
        const at=Math.min(t,before);
        let remaining=at-time;
        while(remaining>1/20){doll.update(1/20);remaining-=1/20}
        doll.update(Math.max(0,remaining));
        tuck();correct(false);
        time=at;
        if(!hasGrip&&hip.getWorldPosition(target).y<.251){
          hasGrip=true;
          if(dt>0)ride.cue='landing'
        }
        if(t>=before){
          // The solver owns the landing, including lateral slide and yaw.
          // Keep the first authored sample on the same spot on the paving.
          hip.getWorldPosition(landed);head.getWorldPosition(face);
          const yaw=Math.atan2(landed.x-face.x,landed.z-face.z);
          doll.recover(recover);
          root.position.set(landed.x,0,landed.z);
          root.rotation.y=heading=yaw
        }
      }
      if(t>=before){
        doll.restore();
        key=rise.sample(Math.max(0,t-release));
        for(const f of fingers)f.bone.quaternion.copy(f.rest).slerp(f.relaxed,smooth(26,52,key));
        if(doll.state==='blending'){
          doll.update(Math.max(0,t-time));
          if(t<release)correct(false)
        }
      }
    }
    if(dt>0&&previous>=0){
      if(previous<launch-.189&&t>=launch-.189)ride.cue='skid';
      if(previous<release+.35&&t>=release+.35)ride.cue='palm';
      if(previous<release+1.92&&t>=release+1.92)ride.cue='step';
      if(previous<release+2.51&&t>=release+2.51)ride.cue='step'
    }
    time=t;
    hip.getWorldPosition(center);head.getWorldPosition(face);
    // Keep an eye on the whole silhouette as the long axis changes.
    center.multiplyScalar(.52).addScaledVector(face,.24);
    for(const l of legs)center.addScaledVector(l.foot.getWorldPosition(target),.12);
    ride.face=face;ride.focus=center;ride.heading=heading;
    ride.distance=distance;ride.time=t;ride.finished=t>=duration;
    ride.low=smooth(1.48,.36,face.y);
    faceAxes();
    ride.pitch=Math.asin(clamp(direction.y,-1,1));
    face.addScaledVector(up,light?.038:.074).addScaledVector(direction,.069);
    ride.slip=smooth(launch-slide,launch,t)*smooth(40,13,key);
    ride.brace=smooth(launch+.156,launch+.32,t)*smooth(launch+.75,launch+.53,t);
    ride.phase=t<launch-slide?'Anlauf':t<launch?'Ausrutschen':t<before?'Ragdoll':
      t<release?'Abfangen':key<23?'Abstützen':key<41?'Aufrichten':key<54?'Ausgleichsschritt':'Stand'
  }
  return {doll,duration,begin,sample,reset,dispose:()=>doll.dispose()}
}
