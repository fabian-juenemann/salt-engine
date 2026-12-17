import {clamp,lerp} from './math.js';

const stride=9;
const angle=a=>Math.atan2(Math.sin(a),Math.cos(a));

// One compact, monotone tape. Exceeding capacity preserves the timing
// record without publishing an incomplete trajectory.
export class GhostLap {
  constructor({capacity=4500,hz=15}={}){
    if(!Number.isInteger(capacity)||capacity<2||capacity>500000||!Number.isFinite(hz)||hz<=0)
      throw RangeError('Invalid ghost recording budget');
    this.capacity=capacity;this.interval=1/hz;
    this.buffer=new Float32Array(stride*capacity);
    this.reset()
  }
  reset(){this.index=0;this.next=0;this.full=false;this.lastTime=this.lastDistance=0;return this}
  take(s,time,progress,finish=false){
    if(!Number.isFinite(time+progress)||time<this.lastTime||progress<this.lastDistance)
      throw RangeError('Ghost time and progress must not decrease');
    if(!finish&&time<this.next)return false;
    const a=this.buffer,i=this.index;
    if(i>=a.length){this.full=true;return false}
    if(!Number.isFinite(s.x+s.y+s.z+s.yaw+s.pitch+s.roll+s.speed))throw RangeError('Invalid ghost pose');
    a[i]=time;a[i+1]=s.x;a[i+2]=s.y;a[i+3]=s.z;a[i+4]=s.yaw;
    a[i+5]=s.pitch;a[i+6]=s.roll;a[i+7]=s.speed;a[i+8]=progress;
    this.index+=stride;this.next+=this.interval;
    if(this.next<=time)this.next=time+this.interval;
    this.lastTime=time;this.lastDistance=progress;
    return true
  }
  save(time,splits=[]){
    const samples=this.full||this.index<2*stride?[]:Array.from(this.buffer.subarray(0,this.index),v=>Math.round(v*10000)/10000);
    return {time,splits:splits.slice(),samples}
  }
}

export function validGhost(best,length,{capacity=4500,splitCount,maxSpeed=135,maxTime=3600,maxPose=10000}={}){
  if(!(Number.isFinite(length)&&length>0&&Number.isInteger(capacity)&&capacity>=2&&capacity<=500000)||
    ![maxSpeed,maxTime,maxPose].every(v=>Number.isFinite(v)&&v>0)||
    splitCount!==undefined&&(!Number.isInteger(splitCount)||splitCount<0)||
    !best||!Number.isFinite(best.time)||best.time<length/maxSpeed||best.time>maxTime||
    !Array.isArray(best.splits)||(splitCount!==undefined&&best.splits.length!==splitCount))return false;
  let previous=0;
  for(const time of best.splits){
    if(!Number.isFinite(time)||time<=previous||time>=best.time)return false;
    previous=time
  }
  const a=best.samples;
  if(!Array.isArray(a)||a.length%stride||a.length>stride*capacity)return false;
  if(!a.length)return true;
  if(a.length<stride*2||a[0]!==0||a[8]!==0||Math.abs(a.at(-stride)-best.time)>.002||Math.abs(a.at(-1)-length)>.05)return false;
  for(let i=0;i<a.length;i+=stride){
    if(i>0&&(a[i]<a[i-stride]||a[i+8]<a[i-1]))return false;
    for(let j=0;j<stride;j++)if(!Number.isFinite(a[i+j])||(j>0&&j<8&&Math.abs(a[i+j])>maxPose))return false
  }
  return true
}

function bracket(a,value,field){
  let lo=0,hi=a.length/stride-1;
  while(hi>lo+1){
    const mid=(lo+hi)>>1;
    if(a[mid*stride+field]<=value)lo=mid;else hi=mid
  }
  return lo*stride
}

export function sampleGhost(record,time,out){
  const a=record?.samples;
  if(!a||a.length<2*stride||!Number.isFinite(time)||time<0||time>=record.time)return false;
  const i=bracket(a,time,0),b=i+stride;
  const t=clamp((time-a[i])/Math.max(.0001,a[b]-a[i]));
  out.x=lerp(a[i+1],a[b+1],t);out.y=lerp(a[i+2],a[b+2],t);out.z=lerp(a[i+3],a[b+3],t);
  out.yaw=a[i+4]+angle(a[b+4]-a[i+4])*t;
  out.pitch=lerp(a[i+5],a[b+5],t);out.roll=lerp(a[i+6],a[b+6],t);out.speed=lerp(a[i+7],a[b+7],t);
  return true
}

export function ghostTime(record,progress){
  const a=record?.samples;
  if(!a||a.length<2*stride||!Number.isFinite(progress))return null;
  if(progress<0)return a[0];
  if(progress>=a[a.length-1])return a[a.length-stride];
  const i=bracket(a,progress,8),b=i+stride;
  const t=(progress-a[i+8])/(a[b+8]-a[i+8]);
  return lerp(a[i],a[b],t)
}
