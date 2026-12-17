// A score is immutable timing data. Both preview and live playback read
// absolute sample ranges from it. Neither advances the scene simulation.
import {BeatMap} from './rhythm.js';
import {renderSound,soundInfo} from './synthesis.js';

const MiB=1048576,MAX_TIME=86400,MAX_OUT=16*MiB,STEP=128;
const sourceFields={
  contact:'material size strength',tone:'frequency endFrequency wave attack decay sustain sustainLevel release jitter echo',
  cue:'notes bpm beats voice',ember:'strength',splash:'strength',
  rain:'seconds density',wind:'seconds density',fire:'seconds density',water:'seconds density'
};
const point=[0,0,0],right=[1,0,0];
export class ScoreError extends RangeError{
  constructor(path,message,code='SCORE_INPUT'){
    super(path+': '+message);this.name='ScoreError';this.path=path;this.code=code
  }
}
function fail(path,message,code){throw new ScoreError(path,message,code)}
function check(o,fields,path){
  if(!o||typeof o!=='object'||Array.isArray(o)||![null,Object.prototype].includes(Object.getPrototypeOf(o)))
    fail(path,'Expected an object');
  const keys=fields.split(' ');
  for(const key of Object.keys(o))if(!keys.includes(key))
    fail(path+'.'+key.slice(0,100),'Unknown field. Choose '+keys.join(', '))
}
function number(x,path,min=0,max=MAX_TIME,int=false){
  if(!Number.isFinite(x)||x<min||x>max||int&&!Number.isSafeInteger(x))
    fail(path,'Expected '+(int?'an integer':'a number')+' between '+min+' and '+max);
  return x
}
const val=(x,d,...args)=>x===undefined?d:number(x,...args);
function id(s,path){
  if(typeof s!=='string'||s.length>128||!s.trim()||/[\x00-\x1f]/.test(s))
    fail(path,'Expected a non-empty identifier of at most 128 characters');
  return s
}
function vector(v,path){
  if((!Array.isArray(v)&&!ArrayBuffer.isView(v))||v.length!==3||
    !Number.isFinite(v[0])||!Number.isFinite(v[1])||!Number.isFinite(v[2])||
    Math.max(Math.abs(v[0]),Math.abs(v[1]),Math.abs(v[2]))>1e12)fail(path,'Expected [x,y,z] with finite coordinates');
  return v
}
const lookup=(m,key)=>m instanceof Map?m.get(key):m&&Object.hasOwn(m,key)?m[key]:undefined;
const mix=(a,b,q)=>a+(b-a)*q;
function recipe(o,bpm,seed,path){
  const k=o?.kind;
  if(typeof k!=='string'||!Object.hasOwn(sourceFields,k))
    fail(path+'.kind','Expected '+Object.keys(sourceFields).join(', '));
  check(o,'kind sampleRate seed bytes volume '+sourceFields[k],path);
  const r={...o};
  if(r.seed===undefined)r.seed=seed;
  if(k==='cue'&&r.bpm===undefined)r.bpm=bpm;
  for(const [key,n] of Object.entries(r)){
    if(key==='notes'||key==='kind')continue;
    if(['wave','voice','material'].includes(key)){
      if(typeof n!=='string'||n.length>32)fail(path+'.'+key,'Expected a short string')
    }else if(!Number.isFinite(n))fail(path+'.'+key,'Expected a finite number')
  }
  let info;
  try{info=soundInfo(r)}catch(e){fail(path,e.message)}
  if(r.notes)r.notes=r.notes.map(n=>Array.isArray(n)?n.slice():n);
  return {recipe:r,info,key:'synth/'+JSON.stringify(r,Object.keys(r).sort())}
}
function pcm(buffer,path){
  const sampleRate=number(buffer?.sampleRate,path+'.sampleRate',8000,192000,true);
  const raw=typeof buffer.getChannelData==='function';
  if(!raw&&!Array.isArray(buffer.channels))fail(path+'.channels','Expected an array of PCM channels');
  const n=number(raw?buffer.numberOfChannels:buffer.channels?.length,path+'.channels',1,2,true);
  const channels=raw?Array.from({length:n},(_,i)=>buffer.getChannelData(i)):buffer.channels;
  const length=number(channels[0]?.length,path+'.length',1,128*MiB,true);
  for(let i=0;i<n;i++)if(!(channels[i] instanceof Float32Array)||channels[i].length!==length)
    fail(path+'.channels['+i+']','Expected equal-length Float32Array channels');
  return {channels,sampleRate,length,bytes:length*n*4,duration:length/sampleRate}
}
function controls(c,path){
  const keys=c.keys===undefined?[]:c.keys;
  if(!Array.isArray(keys)||keys.length>64)fail(path+'.keys','Expected at most 64 automation keys');
  const curve={gain:[],pan:[],at:[],times:[]};
  let previous=-1;
  for(let i=-1;i<keys.length;i++){
    const k=i===-1?c:keys[i],p=i===-1?path:path+'.keys['+i+']';
    if(i>=0)check(k,'time gain pan at',p);
    const t=i===-1?0:number(k.time,p+'.time');
    if(i>=0){
      if(t<=previous)fail(p+'.time','Use strictly increasing times relative to the cue');
      if(k.gain===undefined&&k.pan===undefined&&k.at===undefined)fail(p,'Set gain, pan or at');
      previous=t;curve.times.push(t)
    }
    if(i<0||k.gain!==undefined)curve.gain.push([t,val(k.gain,1,p+'.gain',0,4)]);
    if(i<0||k.pan!==undefined)curve.pan.push([t,val(k.pan,0,p+'.pan',-1,1)]);
    if(k.at!==undefined)curve.at.push([t,Array.from(vector(k.at,p+'.at'))])
  }
  if(curve.at.length&&curve.at[0][0]>0)curve.at.unshift([0,point]);
  return curve
}
function timing(c,limit,info=c.source.info){
  const length=info?.duration;
  if(length!==undefined&&c.offset>=length)fail(c.path+'.offset','Offset must precede the end at '+length+' s');
  const natural=length===undefined?Infinity:(length-c.offset)/c.pitch;
  const duration=c.request??(c.loop&&limit!==undefined?limit-c.time:natural);
  const end=Math.min(limit??Infinity,c.time+(c.loop?duration:Math.min(duration,natural)));
  if(Number.isFinite(end)&&end>MAX_TIME)fail(c.path+'.duration','Limit playback to one day');
  return end
}
function compile(cues,o){
  if(!Array.isArray(cues)||cues.length>256)fail('$','Expected an array of at most 256 cues');
  const bpm=val(o.bpm,120,'options.bpm',1,1000),beats=new BeatMap({bpm});
  const seed=val(o.seed,42,'options.seed',-2147483648,4294967295,true);
  const maxBytes=val(o.bytes,24*MiB,'options.bytes',0,128*MiB,true);
  const limit=val(o.duration,undefined,'options.duration',1e-6);
  for(const k of ['listener','position'])if(o[k]!==undefined&&typeof o[k]!=='function')fail('options.'+k,'Expected a time sampler');
  const list=[],sources=new Map(),ids=new Set(),sounds=[];
  let total=0,keyCount=0;
  for(let i=0;i<cues.length;i++){
    const c=cues[i],p='$['+i+']';
    check(c,'id time beat sound synth gain pan at follow duration offset pitch loop fadeIn fadeOut refDistance rolloff keys',p);
    const name=c.id===undefined?'cue-'+(i+1):id(c.id,p+'.id');
    if(ids.has(name))fail(p+'.id','Duplicate cue '+name);
    ids.add(name);
    if(c.time!==undefined&&c.beat!==undefined)fail(p+'.beat','Choose time in seconds or beat, not both');
    const t=c.beat===undefined?val(c.time,0,p+'.time'):number(beats.seconds(number(c.beat,p+'.beat',0,1440000)),p+'.beat');
    if(limit!==undefined&&t>=limit)fail(p+(c.beat===undefined?'.time':'.beat'),'Cue must start before the score ends');
    if(c.loop!==undefined&&typeof c.loop!=='boolean')fail(p+'.loop','Expected true or false');
    if((c.sound===undefined)===(c.synth===undefined))fail(p,'Provide exactly one of sound or synth');
    let src;
    if(c.sound!==undefined){
      const key=id(c.sound,p+'.sound').replace(/^sound\//,'');
      if(!/^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/.test(key))fail(p+'.sound','Expected sound/id or an unprefixed id');
      const full='sound/'+key;
      src=sources.get(full);
      if(!src){
        const buffer=lookup(o.samples,full)??lookup(o.samples,key);
        const info=buffer===undefined?null:pcm(buffer,p+'.sound');
        src={key:full,path:p+'.sound',info,buffer};sounds.push(full)
      }
    }else src={...recipe(c.synth,bpm,seed,p+'.synth'),path:p+'.synth'};
    if(!sources.has(src.key)){
      total+=src.info?.bytes??0;
      if(total>maxBytes)fail(src.path,'Source PCM exceeds '+maxBytes+' bytes','SCORE_BUDGET');
      sources.set(src.key,src)
    }else src=sources.get(src.key);
    const curve=controls(c,p);keyCount+=curve.times.length;
    if(keyCount>4096)fail(p+'.keys','At most 4096 automation keys per score','SCORE_BUDGET');
    const request=val(c.duration,undefined,p+'.duration',1e-6);
    if(request!==undefined&&curve.times.at(-1)>request)fail(p+'.keys','Automation extends beyond the requested cue duration');
    const follow=c.follow===undefined?undefined:id(c.follow,p+'.follow');
    const cue={id:name,source:src,time:t,path:p,curve,request,follow,loop:c.loop===true,
      offset:val(c.offset,0,p+'.offset'),pitch:val(c.pitch,1,p+'.pitch',.125,4),
      fadeIn:val(c.fadeIn,0,p+'.fadeIn'),fadeOut:val(c.fadeOut,0,p+'.fadeOut'),
      ref:val(c.refDistance,1,p+'.refDistance',1e-6,1e9),rolloff:val(c.rolloff,1,p+'.rolloff',0,100)};
    cue.end=timing(cue,limit);list.push(cue)
  }
  list.sort((a,b)=>a.time-b.time);
  return {list,sources,sounds,limit,maxBytes,position:o.position,listener:o.listener}
}
function summary(plan){
  const {sources,sounds,list,limit}=plan;
  let bytes=0,duration=limit??0,durationKnown=true;
  const missing=[];
  for(const s of sources.values())if(s.info)bytes+=s.info.bytes;else missing.push(s.key);
  for(const c of list){
    if(Number.isFinite(c.end))duration=Math.max(duration,c.end);
    else durationKnown=false
  }
  return {cues:list.length,sounds:sounds.slice(),missing,bytes,duration,durationKnown}
}
export function validateScore(cues,options={}){return summary(compile(cues,options))}

function value(track,x){
  let a=0,b=track.length;
  while(a+1<b){const m=(a+b)>>1;if(track[m][0]<=x)a=m;else b=m}
  const [start,u]=track[a];
  if(b===track.length)return u;
  const [end,v]=track[b],q=(x-start)/(end-start);
  return typeof u==='number'?mix(u,v,q):[mix(u[0],v[0],q),mix(u[1],v[1],q),mix(u[2],v[2],q)]
}
function state(plan,c,time,clock=time){
  const age=time-c.time;
  let pan=value(c.curve.pan,age),gain=value(c.curve.gain,age),at;
  if(c.follow||c.curve.at.length){
    const shift=c.curve.at.length?value(c.curve.at,age):point;
    const p=c.follow?plan.position?.(c.follow,clock):point;
    if(!p)fail(c.path+'.follow','Missing position for '+c.follow);
    const base=vector(p,c.path+'.follow');
    at=[base[0]+shift[0],base[1]+shift[1],base[2]+shift[2]];
    const listener=plan.listener?.(clock);
    const ear=listener?vector(listener.at,'listener.at'):point;
    const side=listener?.right===undefined?right:vector(listener.right,'listener.right');
    const norm=Math.hypot(...side);
    if(norm<1e-10)fail('listener.right','Use a non-zero direction');
    const x=at[0]-ear[0],y=at[1]-ear[1],z=at[2]-ear[2],d=Math.max(c.ref,Math.hypot(x,y,z));
    // Smooth the panorama through the listener's reference sphere.
    pan=Math.max(-1,Math.min(1,pan+(x*side[0]+y*side[1]+z*side[2])/(norm*d)));
    gain*=c.ref/(c.ref+c.rolloff*(d-c.ref))
  }
  return {gain,pan,at}
}
function envelope(age,left,c){
  const rise=age<c.fadeIn?Math.sin(Math.PI*.5*age/c.fadeIn):1;
  return left<c.fadeOut?rise*Math.sin(Math.PI*.5*left/c.fadeOut):rise
}
// Equal-power mono, stereo balance matrix per Web Audio section 6.3.3.
function weights({pan:p,gain:g},stereo){
  if(stereo&&p===0)return [g,0,0,g];
  if(p===-1)return [g,0,g,0];
  if(p===1)return [0,g,0,g];
  const a=Math.PI*.5*(stereo?(p<0?1+p:p):.5*(1+p)),l=g*Math.cos(a),r=g*Math.sin(a);
  return !stereo?[l,r,0,0]:p<0?[g,0,l,r]:[l,r,0,g]
}

// Bounded polyphase Lanczos filter. Use a straight copy for the common
// equal-rate case. A lower output rate needs a low-pass before decimation.
const PHASES=128;
function kernel(cache,ratio){
  const key=Math.max(1,ratio);
  let table=cache.get(key);
  if(table)return table;
  const half=Math.min(24,Math.ceil(4*key)),width=2*half;
  table=new Float32Array(PHASES*width);
  for(let p=0,k=0;p<PHASES;p++){
    let sum=0;
    for(let i=1-half;i<=half;i++){
      const x=Math.PI*(i-p/PHASES),a=x/key,b=x/half;
      const weight=x===0?1:Math.sin(a)/a*Math.sin(b)/b;
      table[k++]=weight;sum+=weight
    }
    for(let i=k-width;i<k;i++)table[i]/=sum
  }
  // Bound all filter tables together, including scores with many rates.
  while((cache.bytes??0)+table.byteLength>192*1024){
    const first=cache.keys().next().value;
    cache.bytes-=cache.get(first).byteLength;cache.delete(first)
  }
  cache.bytes=(cache.bytes??0)+table.byteLength;cache.set(key,table);return table
}
function ready(s){
  if(!s.info)fail(s.path,'Missing '+s.key+'. Pass samples or await score.prepare(library)','SCORE_SOURCE');
  if(s.lease)try{s.lease.buffer}catch{fail(s.path,'Sound lease expired for '+s.key,'SCORE_SOURCE')}
  if(!s.info.channels?.[0]?.length){
    // Starting another source with a shared AudioBuffer may detach its old views.
    if(s.recipe)s.info=renderSound(s.recipe);
    else s.info=pcm(s.buffer,s.path)
  }
  return s.info
}
function fixedMix(a,b,source,i,stop,w,L,R){
  const ll=w[0],lr=w[1],rl=w[2],rr=w[3],n=a.length;
  if(b)for(;i<stop;i++){
    const l=a[source],r=b[source];
    L[i]+=l*ll+r*rl;R[i]+=l*lr+r*rr;
    if(++source===n)source=0
  }
  else for(;i<stop;i++){
    const x=a[source];L[i]+=x*ll;R[i]+=x*lr;
    if(++source===n)source=0
  }
}
function draw(plan,c,rate,start,end,offset,L,R){
  const info=ready(c.source),[a,b]=info.channels,n=info.length,stereo=!!b;
  const step=info.sampleRate*c.pitch/rate,trim=c.offset*info.sampleRate;
  const table=step===1&&Number.isInteger(trim)?null:kernel(plan.kernels,step);
  const width=table?table.length/PHASES:0;
  const from=Math.max(start,offset),until=Math.min(end,offset+L.length,!c.loop&&!table?start+n-trim:end);
  const times=c.curve.times;
  const moving=!!(times.length||c.follow||c.curve.at.length&&plan.listener);
  const levels=f=>{
    const t=Math.min(c.end,c.time+(f-start)/rate);
    // End keys define automation, but a followed actor may already have
    // left the scene at that exact boundary. Stay inside its lifetime.
    const clock=t<c.end?t:Math.max(c.time,c.end-.5/rate);
    return weights(state(plan,c,t,clock),stereo)
  };
  const fades=c.fadeIn>0||c.fadeOut>0,loop=c.loop;
  let f=from,k=0,lo=start,hi=end,w0=moving?null:(c.matrix??=levels(start)),w1=w0;
  let source=(trim+f-start)%n;
  // Constant spans stay between the two sample-accurate fade boundaries.
  if(!moving&&!table&&(!fades||(from-start)/rate>=c.fadeIn&&(end-until+1)/rate>=c.fadeOut))
    return fixedMix(a,b,source,from-offset,until-offset,w0,L,R);
  while(f<until){
    if(moving){
      // Anchor every interpolation segment to the absolute grid. A window
      // beginning in the middle must produce the exact same PCM as a crop.
      lo=Math.max(start,f-f%STEP);
      hi=Math.min(end,f-f%STEP+STEP);
      while(k<times.length&&start+Math.round(times[k]*rate)<=f)k++;
      if(k)lo=Math.max(lo,start+Math.round(times[k-1]*rate));
      if(k<times.length)hi=Math.min(hi,start+Math.round(times[k]*rate));
      w0=w1??levels(lo);w1=levels(hi)
    }
    const last=Math.min(hi,until),span=hi-lo;
    const ll=w0[0],lr=w0[1],rl=w0[2],rr=w0[3];
    const vll=w1[0]-ll,vlr=w1[1]-lr,vrl=w1[2]-rl,vrr=w1[3]-rr;
    for(;f<last;f++){
      let l,r=0;
      if(!table){
        l=a[source];if(stereo)r=b[source];
        if(++source===n)source=0
      }else{
        const phase=Math.round((trim+(f-start)*step)*PHASES),sample=Math.floor(phase/PHASES);
        const base=(loop?sample%n:sample)+1-width/2;
        let j=(phase&(PHASES-1))*width;
        l=0;
        if(base>=0&&base+width<=n){
          for(let m=base;m<base+width;m++){
            const h=table[j++];l+=a[m]*h;if(stereo)r+=b[m]*h
          }
        }else for(let m=base;m<base+width;m++){
          const h=table[j++];
          let pick=m;
          if(m<0||m>=n){if(!loop)continue;pick=(m%n+n)%n}
          l+=a[pick]*h;if(stereo)r+=b[pick]*h
        }
      }
      const q=moving?(f-lo)/span:0,i=f-offset;
      const amp=fades?envelope((f-start)/rate,(end-f)/rate,c):1;
      L[i]+=amp*(l*(ll+vll*q)+r*(rl+vrl*q));
      R[i]+=amp*(l*(lr+vlr*q)+r*(rr+vrr*q))
    }
  }
}
function render(plan,rate,offset,length,buffer){
  const inspect=!buffer;
  const stop=offset+length,active=inspect?[]:null,onsets=inspect?[]:null;
  // Reject oversized jobs before allocating output or synthesizing sources.
  if(plan.list.length*length>8*MiB){
    let work=0;
    for(const c of plan.list){
      const a=Math.max(Math.round(rate*c.time),offset),b=Math.min(Math.round(rate*c.end),stop);
      work+=Math.max(0,b-a);
      if(work>8*MiB)fail('seconds','Too many overlapping samples. Request a shorter mix','SCORE_BUDGET')
    }
  }
  const L=buffer?buffer.getChannelData(0):new Float32Array(length);
  const R=buffer?buffer.getChannelData(1):new Float32Array(length);
  for(const c of plan.list){
    const start=Math.round(rate*c.time),end=Math.round(rate*c.end);
    if(start>=stop)break;
    if(end<=offset||end===start)continue;
    if(inspect){
      active.push(c.id);
      if(start>=offset)onsets.push({id:c.id,time:c.time,frame:start-offset})
    }
    draw(plan,c,rate,start,end,offset,L,R)
  }
  let peak=0,l2=0,r2=0,clipped=0;
  for(let i=0;i<length;i++){
    const l=L[i],r=R[i];
    if(!Number.isFinite(l)||!Number.isFinite(r))fail('samples','Non-finite PCM value at frame '+(offset+i),'SCORE_SOURCE');
    if(inspect){
      peak=Math.max(peak,Math.abs(l),Math.abs(r));l2+=l*l;r2+=r*r;
      if(Math.abs(l)>1)clipped++;if(Math.abs(r)>1)clipped++
    }
  }
  if(inspect)return {channels:[L,R],sampleRate:rate,length,numberOfChannels:2,loop:false,duration:length/rate,bytes:length*8,
    from:offset/rate,active,onsets,peak,rms:Math.sqrt((l2+r2)/(2*length)),
    channelRms:[Math.sqrt(l2/length),Math.sqrt(r2/length)],clipped}
}
export function encodeWav(input){
  return wav(input,1)
}
function wav(input,scale){
  const {channels,sampleRate,length,bytes}=pcm(input,'pcm'),n=channels.length;
  if(bytes>MAX_OUT)fail('pcm','Encode at most 16 MiB of float PCM per call','SCORE_BUDGET');
  const data=new Uint8Array(44+bytes/2),v=new DataView(data.buffer);
  const word=(i,x)=>v.setUint16(i,x,true),dword=(i,x)=>v.setUint32(i,x,true);
  v.setUint32(0,0x52494646);dword(4,data.length-8);v.setUint32(8,0x57415645);
  v.setUint32(12,0x666d7420);dword(16,16);word(20,1);word(22,n);dword(24,sampleRate);
  dword(28,sampleRate*n*2);word(32,2*n);word(34,16);
  v.setUint32(36,0x64617461);dword(40,data.length-44);
  for(let i=0,p=44;i<length;i++)for(let ch=0;ch<n;ch++,p+=2){
    const x=scale===1?channels[ch][i]:Math.fround(channels[ch][i]*scale);
    if(!Number.isFinite(x))fail('pcm.channels['+ch+']['+i+']','Expected a finite sample');
    v.setInt16(p,Math.round(Math.max(-1,Math.min(1,x))*(x<0?32768:32767)),true)
  }
  return data
}

function stop(node){
  node.onended=null;
  try{node.stop()}catch{}
  node.disconnect()
}
function drain(r,fade){
  const now=r.context.currentTime;
  for(const node of r.nodes){
    // Retain at most the audible buffer while it ramps down. Future
    // buffers have no tail and can be disconnected immediately.
    const [when,end]=r.times.get(node);
    if(fade&&when<now&&now<end&&r.context.state==='running'){
      const gain=r.output.gain,v=gain.value;
      gain.cancelScheduledValues(now);gain.setValueAtTime(v,now);
      const finish=Math.min(end,now+.006);
      gain.linearRampToValueAtTime(0,finish);node.stop(finish)
    }else{stop(node);r.nodes.delete(node)}
  }
  if(!r.nodes.size)r.output.disconnect()
}

export class Score {
  #plan;#loading;#disposed=false;
  #ctx;#out;#live;#tail;#delay;#resumeAt=0;#cursor=0;#rate=1;#late=0;#fault;
  constructor(cues,options={}){
    this.#plan=compile(cues,options);
    this.#plan.kernels=new Map()
  }
  #check(){if(this.#disposed)fail('$','Score was disposed','SCORE_CLOSED')}
  get duration(){
    const plan=this.#plan;
    if(plan.limit!==undefined)return plan.limit;
    let end=0;
    for(const c of plan.list)if(Number.isFinite(c.end)&&c.end>end)end=c.end;
    return end
  }
  get time(){
    const r=this.#live;
    return r&&r.clock!=null?Math.min(r.duration,this.#cursor+Math.max(0,r.context.currentTime-r.clock)*this.#rate):this.#cursor
  }
  get rate(){return this.#rate}
  get paused(){return !this.#live&&!this.#delay}
  get disposed(){return this.#disposed}
  async prepare(library,{signal,parallel=1,onBuffer}={}){
    this.#check();
    if(this.#loading)fail('$','A preparation is already in progress','SCORE_BUSY');
    number(parallel,'parallel',1,16,true);
    if(onBuffer!==undefined&&typeof onBuffer!=='function')fail('onBuffer','Expected a callback');
    signal?.throwIfAborted();
    const plan=this.#plan;
    const {bytes,missing}=summary(plan);
    if(missing.length&&!library?.acquire)fail(plan.sources.get(missing[0]).path,'Supply a SoundLibrary or pass decoded samples','SCORE_SOURCE');
    let estimate=bytes;
    for(const key of missing){
      const src=plan.sources.get(key);
      if(library?.estimate){
        let size;
        try{size=library.estimate(key)}catch(e){fail(src.path,e.message,'SCORE_SOURCE')}
        estimate+=number(size,src.path,0,Number.MAX_SAFE_INTEGER,true);
        if(estimate>plan.maxBytes)fail(src.path,'Estimated PCM exceeds '+plan.maxBytes+' bytes','SCORE_BUDGET')
      }
    }
    const ctl=this.#loading=new AbortController(),cancel=()=>ctl.abort();
    signal?.addEventListener('abort',cancel,{once:true});
    const pending=new Map();
    try{
      // Optional warm-up moves synthesis off the first audible block.
      // Yield between instruments rather than holding a main-thread frame.
      let since=performance.now();
      for(const src of plan.sources.values())if(src.recipe&&!src.info.channels){
        ready(src);
        if(performance.now()-since>4){
          await new Promise(resolve=>setTimeout(resolve,0));ctl.signal.throwIfAborted();since=performance.now()
        }
      }
      let used=bytes,index=0,fault;
      async function load(){
        try{
          while(index<missing.length){
            ctl.signal.throwIfAborted();
            const key=missing[index++],src=plan.sources.get(key);
            let lease;
            try{lease=await library.acquire(key,{signal:ctl.signal})}
            catch(e){
              if(e?.name==='AbortError')throw e;
              fail(src.path,e?.message??String(e),'SCORE_SOURCE')
            }
            // A custom provider may finish after a failed sibling or abort.
            if(ctl.signal.aborted){lease.release();ctl.signal.throwIfAborted()}
            const item={lease};pending.set(src,item);
            item.buffer=lease.buffer;item.info=pcm(item.buffer,src.path);used+=item.info.bytes;
            if(used>plan.maxBytes)fail(src.path,'Decoded PCM exceeds '+plan.maxBytes+' bytes','SCORE_BUDGET')
          }
        }catch(error){
          // Stop siblings before Promise.all settles, even with cached clips.
          fault??=error;ctl.abort();throw fault
        }
      }
      if(missing.length)await Promise.all(Array.from({length:Math.min(parallel,missing.length)},load));
      ctl.signal.throwIfAborted();
      const ends=plan.list.map(c=>timing(c,plan.limit,pending.get(c.source)?.info));
      if(onBuffer)for(const key of missing){
        await onBuffer(key,pending.get(plan.sources.get(key)).buffer);
        ctl.signal.throwIfAborted()
      }
      for(const [src,entry] of pending)Object.assign(src,entry);
      plan.list.forEach((c,i)=>c.end=ends[i]);
      return this
    }catch(error){
      ctl.abort();
      for(const {lease} of pending.values())lease.release();
      throw error
    }finally{
      this.#loading=null;signal?.removeEventListener('abort',cancel)
    }
  }
  sample(time){
    this.#check();number(time,'time');
    const active=[];
    for(const c of this.#plan.list){
      if(c.time>time)break;
      if(c.end<=time)continue;
      const age=time-c.time,raw=c.offset+age*c.pitch;
      const sourceTime=c.loop&&c.source.info?raw%c.source.info.duration:raw;
      const {gain,pan,at}=state(this.#plan,c,time);
      active.push({id:c.id,time:c.time,age,sourceTime,pan,gain:gain*envelope(age,c.end-time,c),
        ...(at&&{at}),...(c.follow&&{follow:c.follow}),...(!c.source.recipe&&{sound:c.source.key})})
    }
    return active
  }
  mix({from=0,seconds=3,sampleRate=24000}={}){
    this.#check();
    number(sampleRate,'sampleRate',8000,96000,true);number(from,'from');number(seconds,'seconds',1e-6);
    const start=Math.round(from*sampleRate),n=Math.round((from+seconds)*sampleRate)-start;
    if(n<1||n*8>MAX_OUT)fail('seconds','Request one sample to 16 MiB of stereo PCM per call','SCORE_BUDGET');
    return render(this.#plan,sampleRate,start,n)
  }
  wav(options){
    const mix=this.mix(options),{peak,rms,channelRms:stereo}=mix;
    const scale=peak>1?.99/peak:1;
    return {bytes:wav(mix,scale),peak,rms,stereo,scale}
  }
  play(context,{time=0,rate=1,output=context?.destination}={}){
    this.#check();number(time,'time');number(rate,'rate',.125,4);
    if(!context||context.state!=='running'||!context.createBufferSource||!output)
      fail('context','Resume the live AudioContext in a user gesture first','SCORE_CONTEXT');
    if(output.context&&output.context!==context)fail('output','Use a node from this AudioContext','SCORE_CONTEXT');
    const {duration,missing}=summary(this.#plan);
    if(missing.length)fail(this.#plan.sources.get(missing[0]).path,'Pass samples or await score.prepare(library)','SCORE_SOURCE');
    this.#halt();this.#ctx=context;this.#out=output;
    this.#cursor=Math.min(time,duration);this.#rate=rate;this.#fault=null;
    if(this.#cursor<duration)this.#begin();
    return this
  }
  #begin(){
    const context=this.#ctx,hz=context.sampleRate;
    number(hz,'context.sampleRate',8000,192000,true);
    const rate=hz/this.#rate,duration=this.duration;
    const first=Math.round(this.#cursor*rate),end=Math.round(duration*rate);
    if(first>=end){this.#cursor=duration;return}
    const output=context.createGain();
    output.gain.value=this.#cursor?0:1;output.connect(this.#out);
    const r=this.#live={context,rate,duration,first,next:first,end,clock:null,output,nodes:new Set(),times:new WeakMap()};
    try{this.#fill(r)}catch(error){this.#halt();throw error}
  }
  #fill(r){
    const {context,rate,first,end,output}=r,hz=context.sampleRate;
    // Three 60 ms blocks give roughly 120 ms of slack. Audio completion
    // replenishes the queue, so no frame loop or polling timer is needed.
    while(r.nodes.size<3&&r.next<end){
      const now=context.currentTime;
      let fade=r.clock==null&&this.#cursor>0;
      if(r.clock!=null&&r.clock+(r.next-first)/hz<now){
        this.#late++;fade=true;
        r.next=Math.min(end,first+Math.ceil((now+.008-r.clock)*hz));
        if(r.next>=end)break
      }
      // Leave gaps to the device clock instead of pumping silent buffers.
      // One final sample signals the end of a score with a silent tail.
      let next=end-1;
      for(const cue of this.#plan.list)if(Math.round(cue.end*rate)>r.next){
        next=Math.round(cue.time*rate);break
      }
      r.next=Math.max(r.next,Math.min(next,end-1));
      const n=Math.min(end-r.next,Math.ceil(hz*.06));
      const buffer=context.createBuffer(2,n,hz);
      render(this.#plan,rate,r.next,n,buffer);
      if(r.clock==null)r.clock=Math.ceil((context.currentTime+.008)*hz)/hz;
      const when=r.clock+(r.next-first)/hz,until=r.clock+(r.next+n-first)/hz;
      if(fade){
        output.gain.setValueAtTime(0,when);
        output.gain.linearRampToValueAtTime(1,Math.min(until,when+.006))
      }
      const node=context.createBufferSource();
      node.buffer=buffer;node.connect(output);
      r.nodes.add(node);r.times.set(node,[when,until]);
      node.onended=()=>{
        node.onended=null;node.disconnect();r.nodes.delete(node);
        if(this.#live===r){
          try{this.#fill(r)}catch(e){this.#fault=e.message;this.pause()}
        }else if(!r.nodes.size){
          output.disconnect();if(this.#tail===r)this.#tail=null
        }
      };
      node.start(when);r.next+=n
    }
    if(!r.nodes.size){this.#cursor=r.duration;this.#live=null;output.disconnect()}
  }
  #halt(){
    clearTimeout(this.#delay);this.#delay=null;
    const r=this.#live;
    if(r){
      this.#live=null;
      drain(r,true);
      if(r.nodes.size){
        if(this.#tail)drain(this.#tail,false);
        this.#tail=r
      }
    }
  }
  seek(time){
    this.#check();number(time,'time');
    const end=this.duration;
    if(this.#delay&&time<end){
      // Update the target without creating and canceling one timer per pointer event.
      this.#cursor=time;this.#resumeAt=performance.now()+32;
      return this
    }
    const resume=!this.paused;
    this.#halt();this.#cursor=Math.min(end,time);
    if(resume&&this.#cursor<end){
      this.#resumeAt=0;
      const begin=()=>{
        const remaining=this.#resumeAt-performance.now();
        if(remaining>0){
          this.#resumeAt=0;this.#delay=setTimeout(begin,Math.ceil(remaining));return
        }
        this.#delay=null;
        if(!this.#disposed&&this.#ctx.state==='running')
          try{this.#begin()}catch(e){this.#fault=e.message}
      };
      this.#delay=setTimeout(begin,32)
    }
    return this
  }
  pause(flag=true){
    this.#check();
    if(flag){
      this.#cursor=this.time;this.#halt()
    }else if(this.paused){
      if(!this.#ctx)fail('context','Call play(context) before resuming','SCORE_CONTEXT');
      this.play(this.#ctx,{time:this.#cursor,rate:this.#rate,output:this.#out})
    }
    return this
  }
  update(time,rate=this.#rate){
    this.#check();number(time,'time');number(rate,'rate',.125,4);
    const change=rate!==this.#rate;this.#rate=rate;
    if(this.paused||this.#delay)this.#cursor=Math.min(this.duration,time);
    else if(change||Math.abs(time-this.time)>.075*rate)this.seek(time);
    return this
  }
  report(){
    const t=this.time;
    return {...summary(this.#plan),time:t,rate:this.#rate,paused:this.paused,disposed:this.#disposed,
      active:this.#plan.list.filter(c=>c.time<=t&&t<c.end).map(c=>c.id),
      queued:this.#live?.nodes.size??0,late:this.#late,error:this.#fault??null}
  }
  dispose(){
    if(this.#disposed)return;
    this.#cursor=0;this.#disposed=true;this.#loading?.abort();
    this.#halt();if(this.#tail)drain(this.#tail,false);
    this.#tail=this.#ctx=this.#out=null;
    const plan=this.#plan;
    for(const s of plan.sources.values())s.lease?.release();
    plan.sources.clear();plan.sounds.length=plan.list.length=0;plan.kernels.clear();
    plan.listener=plan.position=null
  }
}
