import {Quaternion} from 'three';
import {clamp} from '../../engine/math.js';
import {adult,person} from './rise-track.js';

// CC0 KinemIQ v1.0, adapted to the proportions and support points of both
// station actors. tools/check-figure-track.mjs reproduces the local tracks.
function unpack(bytes,width){
  // "Smallest three": the omitted component has the largest magnitude and
  // is always positive. The other three fit inside [-1/sqrt(2),1/sqrt(2)].
  const bits=atob(bytes),byte=i=>bits.charCodeAt(i);
  const frames=new Float32Array(57*width);
  for(let i=0,at=0;i<frames.length;i+=width){
    for(let k=0;k<3;k++,at+=2)frames[i+k]=((byte(at)|byte(at+1)<<8)<<16>>16)/10000;
    for(let j=i+3;j<i+width;j+=4,at+=4){
      let code=byte(at)|byte(at+1)<<8|byte(at+2)<<16|byte(at+3)<<24;
      const main=code>>>30;
      let rest=1;
      for(let k=0;k<4;k++)if(k!==main){
        const f=((code&1023)-511.5)/(511.5*Math.SQRT2);
        frames[j+k]=f;rest-=f*f;code>>>=10
      }
      frames[j+main]=Math.sqrt(rest)
    }
  }
  return frames
}

// Starts lying on the back, feet toward +Z. Leaves the root placement and
// face untouched. Sample after the mixer. Time can move in either direction.
export function standUp(root){
  const light=!!root.getObjectByName('Chest');
  const ids=['Hips','Spine',...light?['Chest']:['Spine1','Spine2'],'Neck','Head'];
  for(const side of ['Left','Right']){
    for(const name of ['Arm','ForeArm','Hand','Shoulder','UpLeg','Leg','Foot'])ids.push(side+name);
    if(!light)ids.push(side+'ToeBase')
  }
  const bones=ids.map(name=>root.getObjectByName(name));
  if(bones.some(b=>!b?.isBone))throw RangeError('Expected the station adult or person skeleton');
  const width=3+4*bones.length,frames=unpack(light?person:adult,width);
  const next=new Quaternion(),duration=2.6;
  function sample(seconds){
    if(!Number.isFinite(seconds))throw RangeError('Expected finite stand-up time');
    const t=clamp(seconds/duration),key=t*(40+16*t);
    const i=Math.min(55,Math.floor(key)),u=key-i;
    let a=i*width,b=a+width;
    bones[0].position.set(
      frames[a]+u*(frames[b]-frames[a]),
      frames[a+1]+u*(frames[b+1]-frames[a+1]),
      frames[a+2]+u*(frames[b+2]-frames[a+2]));
    a+=3;b+=3;
    for(const bone of bones){
      bone.quaternion.fromArray(frames,a).slerp(next.fromArray(frames,b),u);
      a+=4;b+=4
    }
    return key
  }
  return {sample,duration}
}
