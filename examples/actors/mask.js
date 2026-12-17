import {smooth,clamp} from '../../engine/math.js';

// Bind-space mask calibrated only for person.glb. It reads joint names,
// skinning weights and geometry, never colour or image pixels.
export function personMask(mesh){
  const {skinIndex,skinWeight}=mesh.geometry.attributes;
  const region=mesh.skeleton.bones.map(b=>{
    if(b.name==='Head'||b.name==='Neck')return 1;
    if(b.name==='RightHand'||b.name==='LeftHand')return 2;
    return 0
  });
  const channels=[0,0,0,0];
  return (p,index)=>{
    let head=0,hand=0;
    for(let k=0;k<4;k++){
      const part=region[skinIndex.getComponent(index,k)];
      if(part===1)head+=skinWeight.getComponent(index,k);
      if(part===2)hand+=skinWeight.getComponent(index,k)
    }
    const x=Math.abs(p.x),y=p.y,z=p.z;
    if(hand>0&&x>.24&&y<.959){
      channels[0]=clamp(hand*smooth(.959,.932,y));
      channels[1]=.62;channels[2]=.82;channels[3]=.55;
      return channels
    }
    if(head<.2||y<1.6||y>1.84)return 0;
    const face=smooth(.032,.077,z)*smooth(1.63,1.66,y)*smooth(1.841,1.806,y);
    const ear=smooth(.076,.091,x)*smooth(-.052,-.026,z)*smooth(1.71,1.735,y)*smooth(1.79,1.767,y);
    const neck=smooth(.073,.055,x)*smooth(1.61,1.64,y)*smooth(1.70,1.666,y);
    const eyes=smooth(.025,.012,Math.abs(y-1.763))*smooth(.026,.012,Math.abs(x-.034));
    channels[0]=clamp(head*Math.max(face,ear,neck)*(1-.9*eyes));
    channels[1]=.35+.65*ear;channels[2]=.82;channels[3]=.75;
    return channels
  }
}
