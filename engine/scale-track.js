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

// Input is additive along a signed sight line. A distant observer moves
// logarithmically. At the surface the slope is six times finer. Inside
// the core a tangent line crosses zero without a singularity or a snap.
// Invert the same curve once per event, including a complete crossing.
const linearEnd = .22;
const offset = 6 - 6 * Math.log(linearEnd);
export function scaleFlightStep(distance, radius, delta) {
  return moveAlongRay(distance, radius, delta, false);
}

// When both endpoints share a known axis, return the remaining distance
// directly. Subtracting two large, nearly equal numbers loses the last
// few metres when arriving from many orders of magnitude away.
export function scaleFlightDistance(distance, radius, delta, exitDistance) {
  return moveAlongRay(distance, radius, delta, true, exitDistance);
}

function moveAlongRay(distance, radius, delta, remaining, exitDistance) {
  if (!valid(distance) || !(radius > 0) || !valid(radius) || !valid(delta))
    throw RangeError('Expected finite distance and input and a positive radius');
  if (exitDistance !== undefined && (!(exitDistance >= radius) ||
      !valid(exitDistance) || !valid(exitDistance / radius)))
    throw RangeError('Expected finite exit distance at least as large as the radius');
  if (delta === 0) return remaining ? distance : 0;
  const d = Math.abs(distance) / radius;
  if (!valid(d)) throw RangeError('Flight scale out of range');
  const log = d > linearEnd ? Math.log(d) : 0;
  let coord = d <= linearEnd ? d * (6 / linearEnd) :
    offset + (log <= 0 ? 6 * log : log + 5 * log / (1 + log));
  // A through flight can end in a sparse field. Continue on the tangent
  // beyond a chosen distance so the next gesture cannot jump across it.
  // Extend the input coordinate too, to keep reversal exactly symmetric.
  let edge, slope;
  if (exitDistance !== undefined && (distance < 0 || delta < -coord)) {
    const l = Math.log(exitDistance / radius);
    edge = offset + l + 5 * l / (1 + l);
    slope = 1 + 5 / ((1 + l) * (1 + l));
    if (distance < -exitDistance) coord = edge + (-distance / exitDistance - 1) * slope;
  }
  const next = Math.sign(distance) * coord + delta;
  if (edge !== undefined && next < -edge) {
    const result = -exitDistance * (1 + (-next - edge) / slope);
    if (!valid(result)) throw RangeError('Flight step out of range');
    return result;
  }
  const a = Math.abs(next);
  if (a <= 6) {
    const end = radius * (next * (linearEnd / 6));
    const result = remaining ? end : distance - end;
    if (!valid(result)) throw RangeError('Flight step out of range');
    return result;
  }
  const t = a - offset, b = t - 6;
  const y = t <= 0 ? t / 6 : (b + Math.sqrt(b * b + 4 * t)) * .5;
  // expm1 retains fractional wheel input at very long sight lines.
  const end = Math.sign(next) * radius * Math.exp(y);
  const step = remaining ? end :
    d > linearEnd && Math.sign(next) === Math.sign(distance)
      ? -distance * Math.expm1(y - log) : distance - end;
  if (!valid(step)) throw RangeError('Flight step out of range');
  return step;
}

function ramp(a, b, x) {
  const f = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return f * f * (3 - 2 * f);
}

// One reusable speed profile per camera. No scene units, input bindings,
// catalogue state or per-frame allocations. Apply limit to the velocity
// after damping so a late target can arrest momentum on a slow device.
export class ScaleFlight {
  reach = 0;
  outer = 0;
  cruise = 0;
  limit = 0;
  floor = 0;
  coast = 0;

  sample(distance, radius, dt, held, leaving, multiplier = 1, core = linearEnd) {
    if (!(distance >= 0) || !valid(distance) || !(radius > 0) || !valid(radius) ||
        !(dt > 0) || !valid(dt) || !(held >= 0) || !valid(held) ||
        !(multiplier > 0) || !valid(multiplier) || !(core > 0 && core <= 1))
      throw RangeError('Invalid flight distance, radius, time or speed');
    const reach = Math.max(radius * core, distance);
    const outer = ramp(2, 12, reach / radius);
    const sustained = ramp(.47, .94, held);
    const through = sustained * (1 - ramp(.5, 1, distance / radius)) * radius;
    const outward = leaving ? sustained * (radius * .93 + reach * (2.1 + 3.3 * outer)) : 0;
    const rate = leaving ? 4.5 : Math.min(3.2,
      (.65 + 1.8 * ramp(1, 5, reach / radius)) * Math.max(1, multiplier));
    const limit = Math.max(reach * (-Math.expm1(-rate * dt) / dt), through * 1.1);
    const floor = Math.max(through * 1.06, outward);
    const coast = reach * (.4 + (leaving ? 4.1 : 1.15) * outer);
    if (!valid(limit) || !valid(floor) || !valid(coast)) throw RangeError('Flight speed out of range');
    this.outer = outer;
    this.reach = reach;
    this.cruise = ramp(.14, .55, held) * outer;
    this.coast = coast;
    this.floor = floor;
    this.limit = limit;
    return this;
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
