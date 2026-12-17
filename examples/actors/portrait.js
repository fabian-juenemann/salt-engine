import {Quaternion,Vector3} from 'three';
import {SparseMorphs,encodeMorphs} from '../../engine/morph.js';
import {skinLighting} from '../../engine/skin.js';

const clamp=(v,lo=0,hi=1)=>Math.min(hi,Math.max(lo,v));
function smooth(a,b,n){const t=clamp((n-a)/(b-a));return t*t*(3-2*t)}
function pulse(t,start,peak,hold,end){return smooth(start,peak,t)*(1-smooth(hold,end,t))}

// One private actor. Never repurpose geometry that another clone can see.
// Run before the first draw so the renderer never allocates a dense array
// texture. The GLB itself remains usable with ordinary glTF morph support.
export function streamFace(asset,actor){
  if(!asset.closed||asset.instances!==1||actor.disposed)throw Error('Close the single-actor asset first');
  const body=actor.root.getObjectByName('Body'),g=body.geometry;
  const {position,normal}=g.morphAttributes;
  if(!g.morphTargetsRelative||!position||!normal)throw Error('Expected unmodified relative portrait shapes');
  const packed=encodeMorphs(position.map(a=>a.array),normal.map(a=>a.array));
  let end=0;
  for(const a of [...position,...normal])for(let i=a.array.length-1;i>=end;i--){
    if(a.array[i]!==0){end=i+1;break}
  }
  end=3*Math.ceil(end/3);
  const sparse=new SparseMorphs(g,packed);
  g.morphAttributes={};
  return {
    bytes:sparse.bytes,tableBytes:packed.byteLength,uploadBytes:8*end,
    update(){
      if(!sparse.apply(body.morphTargetInfluences))return false;
      sparse.position.clearUpdateRanges();sparse.position.addUpdateRange(0,end);
      sparse.normal.clearUpdateRanges();sparse.normal.addUpdateRange(0,end);
      return true
    }
  }
}

// Regions on the prepared actor's UV atlas. The hairline follows the authored
// UVs, so this never tries to identify skin from a person's complexion.
export function portraitLight(body){
  const uv=body.geometry.getAttribute('uv');
  return skinLighting(body,{mask:(p,i)=>{
    const u=uv.getX(i),v=uv.getY(i),r=Math.abs(u-.5);
    if(u>.72&&v>.79)return [0,0,0,0];
    const edge=.118+.167*smooth(.095,.21,r)+.13*smooth(.31,.43,r);
    const skin=smooth(edge-.026,edge+.026,v*.71875);
    const ear=smooth(.058,.078,Math.abs(p.x))*(1-smooth(.026,.06,Math.abs(p.y-1.664)));
    const lips=(1-smooth(.02,.036,Math.abs(p.x)))*(1-smooth(.009,.021,Math.abs(p.y-1.624)))*smooth(.09,.125,p.z);
    const beard=smooth(.06,.1,p.z)*(1-smooth(1.588,1.608,p.y));
    return [skin*(1-.82*beard),.36+.6*ear,.88-.27*lips,.81+.12*lips]
  }})
}

const ahead=new Vector3(0,0,1),vertical=new Vector3(0,1,0);
const p=new Vector3(),right=new Vector3(),up=new Vector3(),toward=new Vector3(),forward=new Vector3();
const q=new Quaternion(),tmp=new Quaternion(),parent=new Quaternion();
function aimBone(node){
  const inverse=node.getWorldQuaternion(new Quaternion()).invert();
  return {node,rest:new Quaternion(),look:ahead.clone().applyQuaternion(inverse),
    top:vertical.clone().applyQuaternion(inverse),yaw:0,pitch:0}
}
function aim(b,target,strength,yawMax,pitchMax,rate,x,y){
  const joint=b.node;
  joint.getWorldQuaternion(q);p.setFromMatrixPosition(joint.matrixWorld);
  forward.copy(b.look).applyQuaternion(q);up.copy(b.top).applyQuaternion(q);
  right.crossVectors(up,forward).normalize();toward.subVectors(target,p).normalize();
  const yaw=Math.atan2(toward.dot(right),toward.dot(forward));
  const pitch=Math.asin(clamp(toward.dot(up),-1,1));
  // Release attention behind the shoulders rather than snapping across the back.
  const visible=smooth(-.32,.42,toward.dot(forward));
  b.yaw+=(clamp((yaw*strength+x)*visible,-yawMax,yawMax)-b.yaw)*rate;
  b.pitch+=(clamp((pitch*strength+y)*visible,-pitchMax,pitchMax)-b.pitch)*rate;
  q.premultiply(tmp.setFromAxisAngle(right,-b.pitch)).premultiply(tmp.setFromAxisAngle(up,b.yaw));
  joint.quaternion.copy(parent.copy(joint.parent.getWorldQuaternion(tmp)).invert()).multiply(q).normalize()
}

const blinks=[1.93,4.7,7.44,7.85,12.32,15.61,18.79,22.72,24.3,28.22];
const keys=['Smile','Blink','BrowRaise','JawOpen','Focus','Squint','Wide','Round','Pucker','Press','LowerLip','UpperLip','Frown','Close'];

// Capture axes in the neutral bind pose before starting clips. Restore the
// additive layer before each mixer step, including paused scrubs and cuts.
export function portraitMotion(actor){
  const get=id=>actor.root.getObjectByName(id),body=get('Body');
  const head=aimBone(get('Head')),left=aimBone(get('LeftEye')),rightEye=aimBone(get('RightEye'));
  const bones=[head,left,rightEye],values=body.morphTargetInfluences,map=body.morphTargetDictionary;
  const base=values.slice(),manual=Object.create(null);
  const automatic=new Float32Array(keys.length),goal=new Float32Array(keys.length);
  let live=false,started=false;
  function restore(){
    if(!live)return;
    for(const b of bones)b.node.quaternion.copy(b.rest);
    for(let i=0;i<base.length;i++)values[i]=base[i];
    live=false
  }
  function apply(target,dt,time,follow=true,cut=false){
    restore();
    for(const b of bones)b.rest.copy(b.node.quaternion);
    for(let i=0;i<base.length;i++)base[i]=values[i];
    live=true;
    const snap=!started||cut||dt===0;
    const a=actor.action,t=a?.time??0,clip=a?.getClip().name;
    const talk=clip==='Talk',think=clip==='Think',wave=clip==='Wave';
    const rhythm=.5+.5*Math.sin(time*1.1-.63);
    const smile=wave ? .68:think ? .055:talk ? .15+.08*rhythm:.18+.15*rhythm;
    const breath=.5+.5*Math.sin(time*1.72);
    // Silent speech rhythm. Vary articulation and introduce complete pauses.
    const syllable=.52+.21*Math.sin(22*t)+.18*Math.sin(13*t+1)+.09*Math.sin(33*t+.42);
    const phrase=talk?smooth(.14,.43,.5+.5*Math.sin(t*2.9-.83)):0;
    const closed=talk?pulse(t%1.71,.69,.76,.79,.88):0;
    const open=phrase*syllable*(1-closed);
    let blink=0;
    for(const at of blinks)blink=Math.max(blink,pulse(time%31,at,at+.07,at+.10,at+.23));
    const emphasis=think ? .18:wave ? .41:talk ? .16+.17*rhythm:.12+.08*breath;
    goal[0]=smile;goal[1]=blink;goal[2]=emphasis;goal[3]=.014+.4*open;
    goal[4]=think ? .21:.06;goal[5]=.095+.18*(manual.Smile??smile);
    goal[6]=.025*(1-(manual.Blink??blink));
    goal[7]=.34*open*(.5+.5*Math.sin(t*9));goal[8]=.16*open;
    goal[9]=.055*(1-phrase)+.24*closed;goal[10]=.11*open;goal[11]=.16*open;
    goal[12]=think ? .06:0;goal[13]=.04*(1-phrase)+.04*closed;
    const speed=snap?1:1-Math.exp(-11*dt),lipSpeed=snap?1:1-Math.exp(-27*dt);
    for(let i=0;i<keys.length;i++){
      const name=keys[i];
      const k=i===1?1:i===3||i>=7?lipSpeed:speed;
      automatic[i]+=(goal[i]-automatic[i])*k;
      values[map[name]]=clamp(manual[name]??automatic[i])
    }
    const focus=follow?(think ? .42:.84):0;
    const glance=pulse(time%9.4,4.62,4.87,5.25,5.65);
    const shift=.009*Math.sin(3.2*time)+.004*Math.sin(6.7*time);
    aim(head,target,focus*.56,.49,.21,snap?1:1-Math.exp(-5.3*dt),-.021*glance,.004*breath);
    const eyeRate=snap?1:1-Math.exp(-23*dt);
    const x=shift-.096*glance,y=.004*Math.cos(4*time)-.04*glance-.005;
    aim(left,target,focus,.31,.19,eyeRate,x,y);
    aim(rightEye,target,focus,.31,.19,eyeRate,x,y);
    started=true
  }
  return {apply,restore,manual,
    read:key=>values[map[key]],
    reset(){for(const key of keys)delete manual[key]},
    dispose:restore}
}
