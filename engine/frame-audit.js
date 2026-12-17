// Analyze consecutive intervals in milliseconds. One run represents one
// continuous period of activity, without deliberate pauses or hidden tabs.
// Frame counts are half-open (start, start + 1000]. Between two completions,
// moving the start can only add frames, so only frame boundaries need testing.
export function frameAudit(intervals,options){
  return analyze(Float64Array.from(intervals),options)
}
function analyze(data,{minFps=30,tolerance=2/3}={}){
  if(!(Number.isFinite(minFps)&&minFps>0&&Number.isFinite(tolerance)&&tolerance>=0))throw RangeError('Invalid frame budget');
  const samples=data.length,budget=1000/minFps;
  let duration=0,overBudget=0,overTolerance=0,longestRun=0,run=0;
  let minFps1s=null,worstStart=null,start=0,end=0,first=0;
  for(let i=0;i<samples;i++){
    const ms=data[i];
    if(!Number.isFinite(ms)||ms<0)throw RangeError('Invalid frame interval at '+i);
    duration+=ms;
    if(ms>budget)overBudget++;
    if(ms>budget+tolerance){
      overTolerance++;longestRun=Math.max(longestRun,++run)
    }else run=0
  }
  // 1 ns of slack compensates for accumulated floating point roundoff.
  const second=1000,eps=1e-6;
  for(let i=0;duration-start>=second-eps&&i<samples;i++){
    while(first<samples&&end+data[first]<=start+second+eps)end+=data[first++];
    const count=Math.max(0,first-i);
    if(minFps1s===null||count<minFps1s){minFps1s=count;worstStart=start}
    if(!count)break;
    start+=data[i]
  }
  data.sort();
  const q=p=>samples?data[Math.ceil(p*samples)-1]:null;
  return {samples,duration,fps:duration?1000*samples/duration:null,p50:q(.5),p95:q(.95),p99:q(.99),max:q(1),
    budget,tolerance,overBudget,overTolerance,minFps1s,worstStart,longestRun}
}

// Names the likely cause of single long frames. The interval that ends with a
// frame contains the work of the frame before it, so counters are compared one
// frame back. Allocates only when there is a spike to record.
export class SpikeLog{
  constructor({keep=8,factor=1.6,margin=8}={}){
    if(!(Number.isInteger(keep)&&keep>0&&factor>=1&&margin>=0))throw RangeError('Invalid spike log');
    this.keep=keep;this.factor=factor;this.margin=margin;
    this.programs=this.textures=this.geometries=-1;this.reset()
  }
  reset(){this.worst=[];this.count=0;return this.cut()}
  // Forget the open frame after a pause, so the pause itself is not a spike.
  cut(){this.open=false;return this}
  interval(ms,expected=1000/60,gpu=0){
    const open=this.open;this.open=false;
    if(!open||!(ms>expected*this.factor&&ms>expected+this.margin))return false;
    this.count++;
    const worst=this.worst;
    if(worst.length===this.keep&&worst[this.keep-1].ms>=ms)return true;
    const causes=[],add=(n,word)=>{if(n>0)causes.push('+'+n+' '+word+(n>1?'s':''))};
    add(this.newPrograms,'program');add(this.newTextures,'texture');
    if(this.newGeometries>0)causes.push('+'+this.newGeometries+(this.newGeometries>1?' geometries':' geometry'));
    const outside=ms-this.cpu-expected;
    if(this.cpu>expected*.8)causes.push('frame script '+Math.round(this.cpu)+' ms');
    if(gpu>expected)causes.push('graphics '+Math.round(gpu)+' ms');
    else if(outside>Math.max(this.margin,ms*.3))causes.push('outside the frame '+Math.round(outside)+' ms');
    worst.push({ms,frame:this.frame,time:this.time,cpu:this.cpu,gpu,causes});
    worst.sort((a,b)=>b.ms-a.ms);
    if(worst.length>this.keep)worst.length=this.keep;
    return true
  }
  // Call after the frame was submitted.
  work(frame,time,cpu,info){
    const p=info?.programs?.length??0,t=info?.memory?.textures??0,g=info?.memory?.geometries??0;
    this.newPrograms=this.programs<0?0:p-this.programs;
    this.newTextures=this.textures<0?0:t-this.textures;
    this.newGeometries=this.geometries<0?0:g-this.geometries;
    this.programs=p;this.textures=t;this.geometries=g;
    this.frame=frame;this.time=time;this.cpu=cpu;this.open=true
  }
  read(){return this.worst.map(s=>({...s,causes:[...s.causes]}))}
}

// Fixed memory, no per-frame allocations. Capture dt from requestAnimationFrame
// or a monotonic production timestamp, never a clamped simulation step.
export class FrameAudit{
  constructor(capacity=3600){
    if(!Number.isSafeInteger(capacity)||capacity<1||capacity>16777216)throw RangeError('Invalid trace capacity');
    this.data=new Float64Array(capacity);this.reset()
  }
  reset(){this.total=0;this.last=null;return this}
  add(ms){
    if(!Number.isFinite(ms)||ms<0)throw RangeError('Invalid frame interval');
    this.data[this.total++%this.data.length]=ms;return this
  }
  tick(now){
    if(!Number.isFinite(now))throw RangeError('Invalid frame timestamp');
    if(this.last!==null)this.add(now-this.last);
    this.last=now;return this
  }
  get samples(){return Math.min(this.total,this.data.length)}
  intervals(){
    const n=this.samples,offset=(this.total-n)%this.data.length;
    if(!offset)return this.data.slice(0,n);
    const res=new Float64Array(n);
    res.set(this.data.subarray(offset));res.set(this.data.subarray(0,offset),n-offset);
    return res
  }
  report(options){return {...analyze(this.intervals(),options),discarded:this.total-this.samples}}
}
