import {clamp,lerp,random,smooth,TAU} from './math.js';

const sr=16000;
function valid(n,min,max){
  if(!(Number.isFinite(n)&&n>=min&&n<=max))throw RangeError('Invalid traffic audio parameter');
  return n
}

// Two layers per car. The motor follows firing rate and load. Tread and
// displaced water follow road speed, independently of gear changes.
export function trafficVoiceProfile({speed=0,approach=0,distance=0,wet=0,puddles=0,load=0,
  braking=false,follow=false,cover=0,sourceCover=0,range=82}={},out={}){
  valid(speed,0,1000);valid(approach,-10000,10000);valid(distance,0,Infinity);
  valid(wet,0,1);valid(puddles,0,1);valid(load,0,1);
  valid(cover,0,1);valid(sourceCover,0,1);valid(range,.1,10000);
  const v=Math.min(70,speed),motion=smooth(.12,12,v),rpmLoad=braking?0:load;
  const gear=1+.56*smooth(4.5,5.6,v)+.61*smooth(9.1,10.5,v)+.82*smooth(15,18,v)+1.2*smooth(25,29,v);
  const rpm=Math.min(5250,755+198*v/gear+240*rpmLoad);
  const doppler=follow?1:343/(343-clamp(approach,-90,90));
  const barrier=Math.abs(cover-sourceCover);
  const reach=follow?1:(1-smooth(.52*range,range,distance))/(1+.075*Math.max(0,distance-2));
  const volume=reach*(1-.66*barrier);
  const spray=motion*(.72*wet+.28*puddles)*(1-.72*sourceCover);
  out.rpm=rpm;out.doppler=doppler;
  out.motorRate=doppler*rpm/1200;
  out.tireRate=doppler*(.67+.55*motion);
  out.motor=volume*(.115+.225*motion+.065*rpmLoad)*(braking?.68:1)*(follow?1.16:1);
  out.tire=volume*(.154*motion+.40*spray)*(follow?.87:1);
  out.spray=spray;
  out.tireLowpass=2350+4950*spray;
  out.lowpass=lerp(follow?5400:7400,1180,barrier);
  return out
}

// A four-stroke pulse train with integer engine orders and a quiet belt
// component. The noise filters wrap by priming from the previous period.
function buffers(c,seed){
  const n=sr,rand=random(seed),motor=c.createBuffer(1,n,sr),tire=c.createBuffer(1,n,sr);
  const a=motor.getChannelData(0),b=tire.getChannelData(0);
  for(let i=0;i<n;i++)b[i]=rand()*2-1;
  let bass=0,road=0,texture=0;
  const wave=new Float32Array(800);
  for(let i=0;i<wave.length;i++){
    const q=TAU*i/800;
    wave[i]=.092*Math.sin(q*2)+.18*Math.sin(q*4-.44)+.113*Math.sin(q*6+1.06)+
      .073*Math.sin(q*9+1.7)+.043*Math.sin(q*12)+.017*Math.sin(q*21+.9)
  }
  for(let i=-800;i<n;i++){
    const noise=b[i<0?n+i:i];
    bass+=.042*(noise-bass);road+=.27*(noise-road);texture+=.86*(noise-texture);
    if(i<0)continue;
    const pulse=wave[i%800];
    a[i]=pulse*(.91+.45*bass)+.093*(road-bass);
    b[i]=.32*(road-bass)+.24*(texture-road)+.08*(noise-texture)
  }
  return {motor,tire,bytes:8*n}
}
function move(p,v,t,seconds){
  if(!seconds)p.setValueAtTime(v,t);
  else p.setTargetAtTime(v,t,seconds)
}
// Keep a car's timbre across reacquisition in another slot. A small,
// stable tuning variation prevents phase locking between similar cars.
const variants=[.947,1.04,.883];
function tuning(id){
  let k=0;
  if(typeof id==='number')k=Math.abs(id|0);
  else for(let i=0;i<id.length;i++)k=(Math.imul(k,31)+id.charCodeAt(i))>>>0;
  return variants[k%3]+(Math.imul(k,2654435761)>>>0)*(.028/4294967296)
}
function updateSlot(s,pose,data,t,first){
  if(first)s.variant=tuning(pose.id);
  const out=trafficVoiceProfile(data,s.profile),rate=out.motorRate*s.variant;
  let changes=0;
  if(first||Math.abs(rate-s.rate)>.001){
    move(s.motor.playbackRate,rate,t,first?0:.043);s.rate=rate;changes++
  }
  if(first||Math.abs(out.tireRate-s.spin)>.002){
    move(s.tire.playbackRate,out.tireRate,t,first?0:.035);s.spin=out.tireRate;changes++
  }
  if(first||Math.abs(out.motor-s.level)>.001||!out.motor&&s.level){
    move(s.engine.gain,out.motor,t,.045);s.level=out.motor;changes++
  }
  if(first||Math.abs(out.tire-s.noise)>.001||!out.tire&&s.noise){
    move(s.road.gain,out.tire,t,.05);s.noise=out.tire;changes++
  }
  const cutoff=Math.min(s.ceiling,out.lowpass);
  const tread=Math.min(s.ceiling,out.tireLowpass);
  if(first||Math.abs(tread-s.tread)>30){
    move(s.spray.frequency,tread,t,first?0:.08);s.tread=tread;changes++
  }
  if(first||Math.abs(cutoff-s.cutoff)>28){
    move(s.filter.frequency,cutoff,t,first?0:.08);s.cutoff=cutoff;changes++
  }
  // With constant listener and stationary cars no automation is scheduled.
  const pan=s.panner,x=pose.x,y=pose.y,z=pose.z;
  if(first||x!==s.x||z!==s.z||y!==s.y){
    if(pan.positionX){
      move(pan.positionX,x,t,first?0:.019);move(pan.positionY,y,t,first?0:.019);move(pan.positionZ,z,t,first?0:.019)
    }else pan.setPosition(x,y,z);
    s.x=x;s.y=y;s.z=z;changes++
  }
  s.id=pose.id;s.speed=pose.speed;s.fading=0;s.distance=data.distance;s.approach=data.approach;
  return changes
}
function makeSlot(c,bank,dest,i){
  const s={id:null,fading:0,profile:{},ceiling:c.sampleRate*.46};
  const motor=s.motor=c.createBufferSource(),tire=s.tire=c.createBufferSource();
  const a=s.engine=c.createGain(),b=s.road=c.createGain();
  const f=s.filter=c.createBiquadFilter(),g=s.spray=c.createBiquadFilter(),pan=s.panner=c.createPanner();
  a.gain.value=b.gain.value=0;
  motor.buffer=bank.motor;tire.buffer=bank.tire;motor.loop=tire.loop=true;
  f.type=g.type='lowpass';f.Q.value=g.Q.value=-3;pan.panningModel='equalpower';pan.rolloffFactor=0;
  motor.connect(a).connect(f);tire.connect(b).connect(g).connect(f);f.connect(pan).connect(dest);
  s.nodes=[motor,tire,a,b,f,g,pan];
  try{motor.start(0,(i*.231)%1);tire.start(0,(i*.417)%1)}
  catch(e){release(s);throw e}
  return s
}
function release(s){
  for(const src of [s.motor,s.tire]){
    try{src.stop()}catch{/* A source may not have started. */}
  }
  for(const n of s.nodes)n.disconnect()
}
function listener(camera,out){
  if(!camera?.isObject3D)throw TypeError('Expected listener camera');
  camera.updateWorldMatrix(true,false);
  const m=camera.matrixWorld.elements;
  out.x=m[12];out.y=m[13];out.z=m[14]
}

export class TrafficSound{
  constructor(mixer,{slots=3,interval=1/24,range=82,group='road',cover=null,volume=.84,
    seed=1701,syncMixer=true}={}){
    if(!mixer?.context||mixer.closed)throw TypeError('Expected live Mixer');
    if(!Number.isInteger(slots)||slots<1||slots>8)throw RangeError('Expected 1 to 8 vehicle slots');
    if(cover!==null&&typeof cover!=='function')throw TypeError('Expected shelter function');
    this.mixer=mixer;this.limit=slots;this.interval=valid(interval,0,1);
    this.range=valid(range,.1,10000);this.volume=valid(volume,0,2);this.group=group;
    this.seed=seed;this.cover=cover;this.syncMixer=syncMixer;
    this.best=new Array(slots);this.scores=new Float64Array(slots);
    this.slots=[];this.ear={};this.pose={};this.data={};this.previous={};
    this.running=this.closed=false;
    this.delta=this.elapsed=this.ticks=this.changes=this.read=this.assignments=this.bytes=0
  }
  // The host unlocks the existing Mixer in its own user gesture.
  start(){
    if(this.closed||this.mixer.closed)throw Error('Traffic sound disposed');
    if(this.running)return this;
    const c=this.mixer.context;
    try{
      const bank=buffers(c,this.seed);this.bytes=bank.bytes;
      this.dest=c.createGain();this.dest.gain.value=this.volume;this.dest.connect(this.mixer.bus(this.group));
      for(let i=0;i<this.limit;i++)this.slots.push(makeSlot(c,bank,this.dest,i));
      this.running=true;this.reset();return this
    }catch(error){this.stop();throw error}
  }
  reset(){
    this.previous.ready=false;this.elapsed=this.delta=0;return this
  }
  select(traffic,hero){
    // Traffic.view already selected and sorted the visible candidates.
    // Keep an incumbent within about 12% of the challenger's distance.
    const best=this.best,scores=this.scores,k=this.limit,slots=this.slots;
    scores.fill(0);best.fill(null);this.read=0;
    for(let i=0;i<traffic.activeCount;i++){
      const p=traffic.at(i);if(!p)break;
      this.read++;
      const focus=hero===p.id;
      if(p.range>this.range&&!focus)continue;
      let rank=focus?Infinity:(1+Math.min(16,p.speed)*.035)/(25+p.range*p.range);
      for(let j=0;j<k;j++)if(p.id===slots[j].id){rank*=1.26;break}
      if(rank<=scores[k-1])continue;
      let at=k-1;
      while(at&&rank>scores[at-1]){
        best[at]=best[at-1];scores[at]=scores[at-1];at--
      }
      best[at]=p;scores[at]=rank
    }
  }
  assign(s,p,first,dt,t){
    const out=this.pose,a=this.data,ear=this.ear;
    const centre=p.length*.54;
    out.x=p.x+p.dx*centre;out.y=p.y+p.dy*centre+.56;out.z=p.z+p.dz*centre;
    out.id=p.id;out.speed=p.speed;
    const x=out.x-ear.x,y=out.y-ear.y,z=out.z-ear.z,d=Math.sqrt(x*x+y*y+z*z);
    a.speed=p.speed;a.distance=d;a.braking=p.braking;a.follow=p.id===this.hero;
    a.load=first||dt<.005?0:clamp((p.speed-s.speed)/(dt*3));
    a.sourceCover=this.cover?this.cover(out.x,out.y,out.z):0;
    a.approach=d>.001?((ear.vx-p.dx*p.speed)*x+(ear.vy-p.dy*p.speed)*y+(ear.vz-p.dz*p.speed)*z)/d:0;
    this.changes+=updateSlot(s,out,a,t,first);
    if(first)this.assignments++
  }
  update(dt,{camera,traffic,hero=null,wet=0,puddles=0}){
    if(!this.running)return this;
    if(this.mixer.closed){this.dispose();return this}
    if(this.mixer.paused)return this.reset();
    valid(dt,0,Infinity);
    this.delta+=dt;this.elapsed+=dt;
    const previous=this.previous,cut=!previous.ready||hero!==this.hero;
    if(!cut&&this.delta+1e-8<this.interval)return this;
    const elapsed=this.elapsed;this.elapsed=0;
    this.delta=!cut&&this.interval?Math.max(0,this.delta-this.interval*Math.floor((this.delta+1e-8)/this.interval)):0;
    const c=this.mixer.context,t=c.currentTime,ear=this.ear,a=this.data;
    listener(camera,ear);
    let vx=0,vy=0,vz=0;
    if(!cut&&elapsed>.003&&elapsed<.25){
      vx=(ear.x-previous.x)/elapsed;vy=(ear.y-previous.y)/elapsed;vz=(ear.z-previous.z)/elapsed;
      if(vx*vx+vy*vy+vz*vz>38*38)vx=vy=vz=0
    }
    ear.vx=vx;ear.vy=vy;ear.vz=vz;
    previous.x=ear.x;previous.y=ear.y;previous.z=ear.z;previous.ready=true;
    a.range=this.range;a.wet=clamp(wet);a.puddles=clamp(puddles);
    a.cover=this.cover?this.cover(ear.x,ear.y,ear.z):0;
    this.hero=hero;this.ticks++;this.select(traffic,hero);
    const best=this.best,slots=this.slots;
    for(let i=0;i<slots.length;i++){
      const s=slots[i];if(s.id===null)continue;
      let j=0;while(j<best.length&&best[j]?.id!==s.id)j++;
      if(j<best.length){
        this.assign(s,best[j],false,elapsed,t);best[j]=null
      }else if(!s.fading){
        move(s.engine.gain,0,t,.011);move(s.road.gain,0,t,.011);
        s.level=s.noise=0;s.fading=t+.055;this.changes+=2
      }else if(t>=s.fading){s.id=null;s.fading=0}
    }
    let i=0;
    for(let j=0;j<best.length;j++)if(best[j]){
      while(i<slots.length&&slots[i].id!==null)i++;
      if(i===slots.length)break;
      this.assign(slots[i++],best[j],true,elapsed,t)
    }
    best.fill(null);
    if(this.syncMixer)this.mixer.update(camera);
    return this
  }
  report(){
    return {running:this.running,voices:this.slots.length*2,pcmBytes:this.bytes,ticks:this.ticks,
      assignments:this.assignments,changes:this.changes,examined:this.read,
      cars:this.slots.filter(s=>s.id!==null&&!s.fading).map(s=>({id:s.id,distance:s.distance,
        approach:s.approach,actualMotorRate:s.rate,...s.profile}))}
  }
  stop(){
    for(const s of this.slots)release(s);
    this.slots.length=0;this.bytes=0;this.running=false;
    this.dest?.disconnect();this.dest=null;this.best.fill(null);return this
  }
  dispose(){
    if(this.closed)return;
    this.stop();this.closed=true;this.cover=null
  }
}
