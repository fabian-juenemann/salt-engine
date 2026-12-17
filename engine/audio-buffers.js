import {TAU,MiB,random,smooth} from './math.js';
const {sin,cos,exp,min,max,round}=Math;

function samples(x){
  if(!(x instanceof Float32Array)||!x.length)throw TypeError('Expected a non-empty Float32Array')
}
function stereo(c,n,seed,bytes){
  if(!Number.isSafeInteger(seed)||!Number.isSafeInteger(n)||n<=0||!Number.isSafeInteger(bytes)||n*8>bytes)
    throw RangeError('Invalid impulse length, seed or PCM budget');
  return c.createBuffer(2,n,c.sampleRate)
}

// Damped second-order recurrence. step is radians per sample, and decay
// is the exponent of the amplitude loss per sample.
export function* addPartial(x,step,amp,phase=0,decay=0){
  samples(x);
  if(!Number.isFinite(step+amp+phase+decay)||decay<0||decay>40)
    throw RangeError('Expected finite partial parameters and decay from 0 to 40');
  const r=exp(-decay),a=2*cos(step)*r,b=r*r;
  let u=sin(phase-step)*amp/r,v=sin(phase)*amp;
  function fill(start,end){
    let p=u,q=v;
    for(let i=start;i<end;i++){
      x[i]+=q;
      const w=a*q-b*p;p=q;q=w
    }
    u=p;v=q
  }
  for(let i=0;i<x.length;i+=8192){
    fill(i,min(i+8192,x.length));yield
  }
}

// Fractional delay and pressure are sampled at a slow control rate.
// Functions receive a phase in radians. A periodic function preserves the seam.
export function* modulateLoop(x,delay,pressure){
  samples(x);
  const y=x.slice(),n=x.length;
  let d=delay(0),g=pressure(0);
  function fill(start,end){
    const a=TAU*end/n,step=1/(end-start);
    const dd=(delay(a)-d)*step,dg=(pressure(a)-g)*step;
    if(!Number.isFinite(d+g+dd+dg))throw RangeError('Expected finite delay and pressure');
    for(let i=start;i<end;i++){
      let u=i+d;
      if(u<0)u+=n;else if(u>=n)u-=n;
      if(u<0||u>=n)u=(u%n+n)%n;
      const j=u|0,k=j+1===n?0:j+1;
      x[i]=g*(y[j]+(u-j)*(y[k]-y[j]));
      d+=dd;g+=dg
    }
  }
  for(let i=0;i<n;i+=64){
    fill(i,min(i+64,n));
    if(!(i&4032))yield
  }
}
export function noiseBuffer(context,{rate=context.sampleRate,frames=rate,rng=Math.random}={}){
  if(!Number.isSafeInteger(rate)||rate<8000||rate>192000||!Number.isSafeInteger(frames)||
    frames<1||frames>2*MiB||typeof rng!=='function')throw RangeError('Invalid noise settings');
  const buffer=context.createBuffer(1,frames,rate),out=buffer.getChannelData(0);
  for(let i=0;i<frames;i++)out[i]=rng()*2-1;
  return buffer
}

// Prime up to four one-pole filters from the tail before overwriting the
// source. All bands share one circular noise field and a single sample pass.
export function* filteredNoise(x,rng,poles,combine,warmup=480){
  samples(x);
  if(typeof rng!=='function'||typeof combine!=='function'||!Array.isArray(poles)||
    !poles.length||poles.length>4||!poles.every(p=>Number.isFinite(p)&&p>=0&&p<=1)||
    !Number.isSafeInteger(warmup)||warmup<0)throw RangeError('Invalid noise filters or warmup');
  const [a,b=0,c=0,d=0]=poles,n=x.length;
  for(let i=0;i<n;i++){x[i]=rng()*2-1;if((i&2047)===2047)yield}
  let l=0,m=0,h=0,t=0;
  for(let i=-min(n,warmup);i<n;i++){
    const v=x[i<0?n+i:i];
    l+=a*(v-l);m+=b*(v-m);h+=c*(v-h);t+=d*(v-t);
    if(i<0){if((i&2047)===0)yield;continue}
    x[i]=combine(i,v,l,m,h,t);
    if((i&2047)===2047)yield
  }
}

// An exponentially damped grain with rising pitch, optionally mixed with
// deterministic spray. Wrap over the tail instead of truncating the decay.
export function addDrop(x,at,rate,hz,level,seconds,{attack=.18,drift=.91,tone=1,grain=0,rng=Math.random}={}){
  samples(x);
  const n=round(rate*seconds);
  if(!Number.isInteger(at)||at<0||at>=x.length||!Number.isSafeInteger(n)||n<1||n>x.length||
    !Number.isFinite(rate+hz+level+attack+drift+tone+grain)||rate<=0||hz<=0||attack<0||typeof rng!=='function')
    throw RangeError('Invalid drop position, duration or pitch');
  const fall=exp(-6/n);
  let phase=0,w=TAU*hz/rate;
  const delta=w*drift/n;
  for(let i=0;i<n;i++){
    const j=at+i<x.length?at+i:at+i-x.length;
    x[j]+=level*min(1,i*attack)*(tone*sin(phase)+(grain?grain*(rng()-.5):0));
    phase+=w;w+=delta;level*=fall
  }
}

// One wet return for a prepared impulse. Reset only behind a closed gate
// to drop old tails without changing the dry paths or rebaking the PCM.
export class ImpulseReturn{
  #c;#ir;#inputs;#output;#node;
  constructor(context,impulse,inputs,output){
    const sources=Array.isArray(inputs)?inputs.slice():[inputs];
    if(!context?.createConvolver||!impulse?.getChannelData||impulse.sampleRate!==context.sampleRate||
      ![1,2,4].includes(impulse.numberOfChannels))throw TypeError('Expected an impulse at the context sample rate');
    if(!sources.length||sources.includes(output)||new Set(sources).size!==sources.length||
      [...sources,output].some(n=>!n?.connect||!n.disconnect||n.context&&n.context!==context))
      throw TypeError('Expected input and return nodes on distinct paths in this context');
    this.#c=context;this.#ir=impulse;this.#inputs=sources;this.#output=output;
    this.reset()
  }
  get active(){return !!this.#node}
  #release(){
    if(!this.#node)return;
    for(const input of this.#inputs){
      try{input.disconnect(this.#node)}catch{/* The bus may already be detached. */}
    }
    this.#node.disconnect();this.#node=null
  }
  reset(){
    if(!this.#c)return this;
    this.#release();
    const fx=this.#node=this.#c.createConvolver();
    try{
      fx.normalize=false;fx.buffer=this.#ir;
      fx.connect(this.#output);
      for(const input of this.#inputs)input.connect(fx)
    }catch(error){this.#release();throw error}
    return this
  }
  dispose(){
    this.#release();this.#c=this.#ir=this.#inputs=this.#output=null
  }
}

// Project a roomResponse model into a finite, decorrelated stereo response.
export function* roomImpulse(c,model,{seed=42,maxFrames=Number.MAX_SAFE_INTEGER,bytes=8*MiB}={}){
  const sr=c.sampleRate,n=Math.min(maxFrames,Math.ceil(sr*model.duration));
  if(!Number.isSafeInteger(maxFrames)||maxFrames<1||!Number.isFinite(model.predelay)||model.predelay<0||
    model.rt60?.length!==3||!model.rt60.every(t=>Number.isFinite(t)&&t>=0)||
    !Array.isArray(model.taps)||!model.taps.every(p=>Number.isFinite(p.delay+p.gain+p.pan)))
    throw RangeError('Invalid room model or frame limit');
  const ir=stereo(c,n,seed,bytes);
  const start=Math.round(sr*model.predelay),next=random(seed);
  const [lf,mf,hf]=model.rt60.map(t=>Math.exp(-Math.log(1000)/(sr*t)));
  const a=1-Math.exp(-TAU*410/sr),b=1-Math.exp(-TAU*3100/sr),scale=9/Math.sqrt(sr);
  for(let ch=0;ch<2;ch++){
    const x=ir.getChannelData(ch),side=ch?1:-1;
    for(const tap of model.taps){
      const offset=Math.round((tap.delay+.00035*(1-side*tap.pan))*sr);
      if(offset>=0&&offset<n)x[offset]+=1.32*tap.gain*(1+.46*side*tap.pan)
    }
    // A dense diffuse return follows the six directional wall taps.
    // Upper bands fall away first. Taper the finite end of the response.
    let lo=0,mid=0,l=1,m=1,r=1;
    for(let i=start;i<n;i++){
      const v=2*next()-1;
      lo+=a*(v-lo);mid+=b*(v-mid);
      const envelope=Math.min(1,(i-start)/(.026*sr),(n-i-1)/(.12*sr));
      x[i]+=scale*envelope*(l*lo+.48*m*(mid-lo)+.15*r*(v-mid));
      l*=lf;m*=mf;r*=hf;
      if(!(i%2048))yield
    }
  }
  return ir
}

// Shape an energy-matched stereo tail independently of a geometry model.
export function* diffuseImpulse(c,{seconds=2,seed=42,level=.87,predelay=.032,taps=[],stereoDelay=.005,bytes=8*MiB}={}){
  const sr=c.sampleRate,n=round(sr*seconds),rng=random(seed);
  if(!Number.isFinite(level+predelay+stereoDelay)||level<0||predelay<0||stereoDelay<0||
     !Array.isArray(taps)||!taps.every(p=>p?.length===2&&Number.isFinite(p[0]+p[1])&&p[0]>=0))
    throw RangeError('Invalid diffuse response');
  const b=stereo(c,n,seed,bytes);
  for(let ch=0;ch<2;ch++){
    const x=b.getChannelData(ch);
    let sum=0,low=0,mid=0;
    for(let i=round(predelay*sr);i<n;i++){
      const t=i/n,v=rng()*2-1;
      mid+=min(.96,14600/sr)*(v-mid);low+=min(.79,3700/sr)*(mid-low);
      x[i]=(low+.61*(mid-low)*exp(-5*t))*smooth(.011,.102,t)*exp(-4.83*t);
      sum+=x[i]*x[i];
      if((i&2047)===2047)yield
    }
    const gain=level/Math.sqrt(max(.01,sum));
    for(let i=0;i<n;i++){x[i]*=gain;if((i&8191)===8191)yield}
    for(const [time,amount] of taps){
      const offset=round(sr*(time+ch*stereoDelay));
      if(offset<n)x[offset]+=amount
    }
  }
  return b
}
