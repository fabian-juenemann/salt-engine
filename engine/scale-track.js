// Shape-preserving Hermite tracks. Slopes inside a span use the weighted
// harmonic mean from Fritsch & Butland, SIAM J. Sci. Stat. Comput. 5 (1984).
// Optional log channels give constant relative velocity across many scales.
// Samples are pure, including reverse traversal and random-access seeks.
const valid=Number.isFinite;
const weights=[1/64,6/64,15/64,20/64,15/64,6/64,1/64];
export class ScaleTrack{
  constructor(keys,{log=[],rest=false}={}){
    if(!Array.isArray(keys)||!keys.length||keys.length>65536)throw RangeError('Expected 1..65536 keys');
    const k=keys.length,n=keys[0]?.length-1;
    if(!(n>0&&n<=64&&Number.isInteger(n)))throw RangeError('Expected keys [time, value, ...] with 1..64 values');
    this.size=n;
    const time=this._times=new Float64Array(k),p=this._p=new Float64Array(k*n),m=this._m=new Float64Array(k*n);
    const logarithmic=this._log=new Uint8Array(n);
    for(const j of log){
      if(!Number.isInteger(j)||j<0||j>=n)throw RangeError('Invalid log channel '+j);
      logarithmic[j]=1
    }
    for(let i=0;i<k;i++){
      const row=keys[i];
      if(!Array.isArray(row)||row.length!==n+1||!valid(row[0])||i&&!(row[0]>time[i-1]))
        throw RangeError('keys['+i+'] needs increasing time and '+n+' values');
      time[i]=row[0];
      for(let j=0;j<n;j++){
        const a=row[j+1];
        if(!valid(a)||logarithmic[j]&&a<=0)throw RangeError('keys['+i+']['+(j+1)+'] must be '+(logarithmic[j]?'positive and ':'')+'finite');
        p[i*n+j]=logarithmic[j]?Math.log(a):a
      }
    }
    this.start=time[0];this.end=time[k-1];
    if(k===1)return;
    for(let i=1;i<k;i++){
      const h=time[i]-time[i-1],prev=i>1?time[i-1]-time[i-2]:0;
      if(!valid(h))throw RangeError('Invalid time span');
      for(let j=0;j<n;j++){
        const l=(i-1)*n+j;
        const b=(p[l+n]-p[l])/h;
        if(!valid(b))throw RangeError('Too steep at key '+i);
        if(!rest&&i===k-1)m[l+n]=b;
        if(i===1){if(!rest)m[l]=b;continue}
        const a=(p[l]-p[l-n])/prev;
        if(!a||!b||Math.sign(a)!==Math.sign(b))continue;
        // Scale by min(|a|,|b|) to avoid reciprocal overflow for tiny slopes.
        const s=Math.min(Math.abs(a),Math.abs(b)),left=(2*h+prev)/(3*(h+prev));
        m[l]=s/(left*(s/a)+(1-left)*(s/b));
        if(!valid(m[l]))throw RangeError('Invalid slope at key '+i)
      }
    }
  }
  sample(t,out=new Float64Array(this.size),step=0){
    if(!valid(t)||out.length<this.size)throw RangeError('Expected finite time and a full output vector');
    if(step===0){this.#row(t,out,0,0);return out}
    if(!valid(step)||step<0||!valid(t-3*step)||!valid(t+3*step))
      throw RangeError('Expected a finite nonnegative sample step');
    // Accumulate in physical units. Sorted sample times share a lower
    // interval bound and need no temporary output row or frame history.
    out.fill(0,0,this.size);
    let lo=0;
    for(let i=0;i<7;i++)lo=this.#row(t+(i-3)*step,out,lo,weights[i]);
    return out
  }
  #row(t,out,lo,weight){
    const p=this._p,m=this._m,n=this.size,ts=this._times;
    let hi=ts.length-1;
    if(weight&&t<ts[lo+1])hi=lo+1;
    while(lo+1<hi){
      const mid=(lo+hi)>>1;
      if(ts[mid]<=t)lo=mid;else hi=mid
    }
    const a=lo*n,b=hi*n,h=ts[hi]-ts[lo];
    const x=!h||t<=ts[lo]?0:t>=ts[hi]?1:(t-ts[lo])/h;
    const y=x*x*(3-2*x),d=h*x*(1-x);
    for(let j=0;j<n;j++){
      const f=p[a+j]*(1-y)+p[b+j]*y+d*((1-x)*m[a+j]-x*m[b+j]);
      const value=this._log[j]?Math.exp(f):f;
      if(weight)out[j]+=value*weight;else out[j]=value
    }
    return lo
  }
}

// Match both slopes and curvatures across an interval without probing the
// opposite side of either cut. The six records are captured once. Project
// them at playback for view-dependent joins such as a moving camera target.
const scalar=x=>x;
export function curveJoin(start,end,sample,step=(end-start)/4096){
  const span=end-start,scale=span/step;
  if(!valid(start)||!valid(end)||!(span>0)||!valid(step)||!(step>0)||!valid(scale*scale)||
      !valid(start-2*step)||!valid(end+2*step)||start-step===start||end+step===end)
    throw RangeError('Expected increasing join times and a finite positive step');
  if(typeof sample!=='function')throw TypeError('Expected a join sampler');
  const first=sample(start-2*step),before=sample(start-step),left=sample(start);
  const right=sample(end),after=sample(end+step),last=sample(end+2*step);
  return (time,project=scalar,param)=>{
    if(!valid(time)||time<start||time>end)throw RangeError('Time outside curve join');
    const f=(time-start)/span,a=project(left,param),b=project(right,param);
    const a1=project(before,param),a2=project(first,param);
    const b1=project(after,param),b2=project(last,param);
    const d0=(3*a-4*a1+a2)*scale*.5,d1=(4*b1-3*b-b2)*scale*.5;
    const k0=(a2-2*a1+a)*scale*scale,k1=(b2-2*b1+b)*scale*scale;
    // Two shoulders restore curvature with zero slope at both endpoints.
    const w=f*(1-f),l=(1-f)*(1-f),r=f*f;
    const c0=k0-6*(b-a)+4*d0+2*d1;
    const c1=k1+6*(b-a)-2*d0-4*d1;
    const value=a+(b-a)*(f*f*(3-2*f))+w*((1-f)*d0-f*d1)+.5*w*w*(c0*l*l+c1*r*r);
    if(!valid(value))throw RangeError('Expected finite projected join values');
    return time===start?a:time===end?b:value
  }
}

// A pausable clock with ordered chapter boundaries. The last boundary is
// the end. Nothing advances in background tabs or during a streaming hold.
export class ChapterClock{
  constructor(times,{rate=1,paused=false,time=0}={}){
    if(!Array.isArray(times)||times.length<2||times[0]!==0||
       times.some((t,i)=>!valid(t)||i>0&&t<=times[i-1]))throw RangeError('Need increasing chapter times starting at zero');
    this.times=Object.freeze(times.slice());this.duration=times.at(-1);
    this.paused=!!paused;this.rate=rate;this.seek(time)
  }
  set rate(v){
    if(!valid(v)||v<0||v>32)throw RangeError('Expected speed 0..32');
    this._rate=v
  }
  get rate(){return this._rate}
  get done(){return this.time===this.duration}
  seek(t){
    if(!valid(t))throw RangeError('Expected finite time');
    const m=this.times;this.time=Math.max(0,Math.min(this.duration,t));
    let i=0,b=m.length-1;
    while(i+1<b){
      const mid=(i+b)>>1;
      if(m[mid]<=this.time)i=mid;else b=mid
    }
    this.index=i;this.progress=(this.time-m[i])/(m[i+1]-m[i]);return this
  }
  next(dt,hold=false){
    if(!valid(dt)||dt<0)throw RangeError('Expected nonnegative seconds');
    return hold||this.paused?this.time:Math.min(this.duration,this.time+dt*this.rate)
  }
  tick(dt,hold=false){return this.seek(this.next(dt,hold))}
}
