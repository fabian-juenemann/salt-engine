import {Mixer} from './audio.js';
import {Haptics} from './haptics.js';
import {soundInfo,synthesize} from './synthesis.js';
import {clamp,random} from './math.js';

const surfaces=['stone','wood','metal','glass','cloth'];
const kinds=['impact','scrape','roll'];
const grainPitch=[.9,.78,1.08,1.16,.66];
const stride=11;
let serial=0;

function tangent(x,y,z,n){
  const axial=x*n.x+y*n.y+z*n.z;
  return Math.sqrt(Math.max(0,x*x+y*y+z*z-axial*axial))
}

// Velocities and contact offsets are in world coordinates. At a rolling
// contact, the rotational tangential component cancels the translational one.
export function contactMotion(c,out={}){
  const a=c.bi,b=c.bj,n=c.ni,r=c.ri,s=c.rj,wa=a.angularVelocity,wb=b.angularVelocity;
  const x=a.velocity.x-b.velocity.x,y=a.velocity.y-b.velocity.y,z=a.velocity.z-b.velocity.z;
  const u=wa.y*r.z-wa.z*r.y-wb.y*s.z+wb.z*s.y;
  const v=wa.z*r.x-wa.x*r.z-wb.z*s.x+wb.x*s.z;
  const w=wa.x*r.y-wa.y*r.x-wb.x*s.y+wb.y*s.x;
  out.normal=(x+u)*n.x+(y+v)*n.y+(z+w)*n.z;
  out.slide=tangent(x+u,y+v,z+w,n);
  out.roll=Math.max(0,(tangent(x,y,z,n)+tangent(u,v,w,n)-out.slide)*.5);
  return out
}
function bounded(x,max){return Number.isSafeInteger(x)&&x>=0&&x<=max}
function unit(x){return Number.isFinite(x)&&x>=0&&x<=1}
function surfaceIndex(name){return typeof name==='string'?surfaces.indexOf(name.toLowerCase()):-1}
function surfaceOf(shape,body){
  const i=surfaceIndex(shape?.material?.name);
  return i>=0?i:surfaceIndex(body.material?.name)
}
function stats(){
  return {received:0,rejected:0,merged:0,dropped:0,inspected:0,scans:0,impacts:0,scrapes:0,rolls:0,
    played:0,suppressed:0,replayed:0,hapticFrames:0,errors:0}
}

// Opt-in observers. They never own the physics clock, create an audio
// context at import, or start a loop that survives a resting contact.
export class ImpactSounds{
  constructor(physics,{mixer,soundscape,haptics,replay,driveMixer=!mixer,surface,onEvent,
    threshold=.8,radius=.55,interval=.08,maxHits=3,maxVoices=12,maxContacts=48,history=256,seed=52,
    material='stone',volume=.32,roughness=.6,resonance=.55}={}){
    if(!physics?.impactHandlers||!physics.solved||replay&&replay.wall?.physics!==physics)
      throw TypeError('Expected physics and a matching recording');
    if(soundscape&&(!mixer||typeof soundscape.emit!=='function'||soundscape.mixer&&soundscape.mixer!==mixer))
      throw TypeError('Expected the Soundscape mixer');
    if(surface!=null&&typeof surface!=='function'||onEvent!=null&&typeof onEvent!=='function')
      throw TypeError('Invalid contact observer');
    if(!bounded(maxHits,32)||!maxHits||!bounded(maxVoices,64)||!maxVoices||
      !bounded(maxContacts,4096)||!bounded(history,65536)||!Number.isSafeInteger(seed)||
      !Number.isFinite(interval)||interval<=0||!Number.isFinite(radius)||radius<0||
      !Number.isFinite(threshold)||threshold<0)throw RangeError('Invalid contact sound limits');
    this.physics=physics;this.mixer=mixer;this.soundscape=soundscape;this.replay=replay;
    this.haptics=haptics;this.driveMixer=driveMixer;this.surface=surface;this.onEvent=onEvent;
    this.threshold=threshold;this.radius=radius;this.interval=interval;
    this.maxHits=maxHits;this.maxVoices=maxVoices;this.maxContacts=maxContacts;
    this._ownMixer=!mixer;this._ownHaptics=!haptics;this._seed=seed;
    this._capacity=replay?history:0;this._keys=new Map();this._voices=new Map();
    this._prefix='impact-'+(++serial)+'-';this._pending=[];this._motion={};
    this._token=0;this.running=this.vibrating=this.paused=this.closed=false;
    this._ended=v=>this._voices.delete(v);
    this._receive=(speed,a,b,c,cluster)=>this._hit(speed,a,b,c,cluster);
    this._step=(dt,t)=>this._solve(t);
    this.set({material,volume,roughness,resonance});this.reset()
  }
  set({material=this.material,volume=this.volume,roughness=this.roughness,resonance=this.resonance}={}){
    if(!surfaces.includes(material)||![volume,roughness,resonance].every(unit))
      throw RangeError('Invalid contact sound controls');
    this.material=material;this.volume=volume;this.roughness=roughness;this.resonance=resonance;
    if(!volume)this._silence();
    this._listen();return this
  }
  _listen(){
    const enabled=!this.closed&&!this.paused&&(this.running&&this.volume>0||this.vibrating);
    const p=this.physics;
    if(enabled){
      p.impactHandlers.add(this._receive);p.solved.add(this._step)
    }else{
      p.impactHandlers.delete(this._receive);p.solved.delete(this._step);this._used=0
    }
  }
  _prepare(){
    const m=this.mixer,missing=[];
    let bytes=0;
    for(let i=0;i<surfaces.length;i++){
      const key=this._prefix+i;
      if(m.has(key)){
        if(!this._keys.has(key))throw Error('Contact key in use');
        continue
      }
      const recipe={kind:'contact',material:surfaces[i],sampleRate:16000,volume:.76,
        seed:(this._seed+i)|0,strength:.86,size:i===4?1.8:1.16};
      const n=soundInfo(recipe).bytes;
      bytes+=n;missing.push({key,recipe,n})
    }
    const bank=m.report();
    if(bytes>bank.limit-bank.used)throw RangeError('Insufficient free contact PCM budget');
    for(const {key,recipe,n} of missing){
      m.add(key,synthesize(m.context,recipe));this._keys.set(key,n)
    }
    if(this._capacity&&!this._history)this._history=new Float64Array(stride*this._capacity)
  }
  async start(){
    if(this.closed||this.paused)return false;
    if(!this.running&&!this.mixer?.context?.startRendering&&globalThis.navigator?.userActivation?.isActive===false)return false;
    const token=++this._token;
    try{
      const m=this.mixer??=new Mixer({bytes:384*1024,maxVoices:this.maxVoices});
      if(!await m.unlock()||this.closed||token!==this._token||this.paused){
        if(token===this._token)this.stop();
        return false
      }
      this._prepare();
      if(!this.running){this._used=0;this._span=this.replay?.span.id}
      this.running=true;this._listen();return true
    }catch{
      if(token===this._token){this._stats.errors++;this.stop()}
      return false
    }
  }
  _silence(){
    for(const v of this._voices.keys())v.stop();
    this._voices.clear()
  }
  stop(){
    this._token++;this.running=false;this._listen();this._silence();
    this._camera=this._scale=undefined;
    if(this._ownMixer){this.mixer?.dispose();this.mixer=undefined}
    else if(!this.mixer.closed)for(const key of this._keys.keys())this.mixer.unload(key);
    this._keys.clear();return this
  }
  vibration(flag,event){
    if(flag){
      if(this.closed||this.paused)return false;
      const h=this.haptics??=new Haptics({gain:.45,surfaces:{
        glass:{strong:.28,weak:.85,duration:25},cloth:{strong:.11,weak:.14,duration:14}
      }});
      const previous=h.enabled;
      this.vibrating=h.enable(event);
      if(!previous)this._enabledHere=this.vibrating
    }else{
      if(this.vibrating){
        if(this._enabledHere)this.haptics.disable();
        else this.haptics.stop()
      }
      this._enabledHere=this.vibrating=this._pulse=false
    }
    this._listen();return this.vibrating
  }
  _quiet(){
    this._silence();
    if(this.vibrating)this.haptics.stop();
    this._pulse=false;this._used=0
  }
  pause(flag=true){
    if(this.closed||flag===this.paused)return this;
    this.paused=flag;
    if(flag)this._quiet();
    if(this._ownMixer)this.mixer?.pause(flag);
    this._span=this.replay?.span.id;this._listen();return this
  }
  reset(){
    this._quiet();this._stats=stats();this._random=random(this._seed);
    this._cursor=this._count=this._head=0;this._nextHit=this._nextMotion=0;
    this._take=this.replay?.take;this._span=this.replay?.span.id;this._watching=false;
    return this
  }
  _material(a,b,c){
    const custom=this.surface?.(a,b,c);
    let i=surfaces.indexOf(custom);
    if(i<0){
      const x=surfaceOf(c.si,a),y=surfaceOf(c.sj,b);
      i=(!b.invMass&&y>=0||x<0)?y:x
    }
    return i<0?surfaces.indexOf(this.material):i
  }
  _begin(){
    const t=this.replay;
    if(this._watching){this._quiet();this._watching=false}
    if(t&&this._take!==t.take){
      this._take=t.take;this._count=this._head=this._used=this._cursor=0;
      this._nextHit=this._nextMotion=0;this._random=random(this._seed)
    }
  }
  _recordable(a,b){
    // Independent bodies may keep moving long after the recorded wall
    // settles. Their clock is no longer represented in this pose track.
    const t=this.replay;
    return !!this._history&&t.recording&&(t.wall.live.has(a)||t.wall.live.has(b))
  }
  _hit(speed,a,b,c,cluster){
    if(this.replay?.replaying)return;
    this._begin();
    const s=this._stats;
    s.received++;
    const invMass=a.invMass+b.invMass;
    if(!(speed>=this.threshold&&invMass>0)){s.rejected++;return}
    const x=cluster?.x??a.position.x+c.ri.x;
    const y=cluster?.y??a.position.y+c.ri.y;
    const z=cluster?.z??a.position.z+c.ri.z;
    // Square root of twice the normal kinetic energy at reduced mass.
    // Capping mass keeps a large compound from monopolizing all voices.
    const mass=clamp(1/invMass,.08,16),score=speed*Math.sqrt(mass);
    const list=this._pending;
    let slot,weak=0;
    for(let i=0;i<this._used;i++){
      const e=list[i];
      if((x-e.x)**2+(y-e.y)**2+(z-e.z)**2<=this.radius**2){
        s.merged++;if(e.score>=score)return;
        slot=e;break
      }
      if(e.score<list[weak].score)weak=i
    }
    if(!slot){
      if(this._used<this.maxHits)slot=list[this._used++]??={};
      else{
        s.dropped++;slot=list[weak];if(slot.score>=score)return
      }
    }
    slot.x=x;slot.y=y;slot.z=z;slot.speed=speed;slot.mass=mass;
    slot.material=this._material(a,b,c);slot.score=score;slot.record=this._recordable(a,b)
  }
  _solve(t){
    if(this.replay?.replaying)return;
    this._begin();
    const audio=this.running&&this.volume>0&&!this.mixer.closed&&!this.mixer.muted&&!this.mixer.paused;
    if(!audio&&!this.vibrating){this._used=0;return}
    const time=this.replay?.recording?Math.max(0,t-this.replay.timeOrigin):t;
    if(this._used&&(t+1e-9>=this._nextHit||!this.physics.active.size)){
      this._nextHit=t+this.interval;
      // Deliver the loudest first so it survives a saturated mixer.
      while(this._used){
        const list=this._pending;
        let best=0;
        for(let i=1;i<this._used;i++)if(list[i].score>list[best].score)best=i;
        const hit=list[best];list[best]=list[--this._used];list[this._used]=hit;
        if(this.vibrating&&this.haptics.impact(hit.speed,surfaces[hit.material]))this._pulse=true;
        this._stats.impacts++;
        if(audio){
          const level=1-Math.exp(-hit.score/5.4);
          const pitch=clamp((1.05-.105*Math.log2(hit.mass))*(1+(this._random()-.5)*.24*this.roughness),.55,1.55);
          this._emit(time,0,hit.material,hit.x,hit.y,hit.z,hit.speed,level,pitch,
            .038+.8*this.resonance**2,.52*(1-this.roughness),hit.record)
        }
      }
    }
    if(audio&&this.maxContacts&&t+1e-9>=this._nextMotion&&this.physics.active.size)this._scan(t,time)
  }
  _scan(t,time){
    const contacts=this.physics.world.contacts,n=contacts.length,limit=Math.min(n,this.maxContacts);
    if(!limit)return;
    const m=this._motion,s=this._stats;
    s.scans++;s.inspected+=limit;
    this._nextMotion=t+.05;
    let best,weight=0,speed,kind;
    for(let i=0;i<limit;i++){
      if(this._cursor>=n)this._cursor=0;
      const c=contacts[this._cursor++],a=c.bi,b=c.bj;
      if(!c.enabled||c.multiplier<=0||a.isTrigger||b.isTrigger)continue;
      contactMotion(c,m);
      if(Math.abs(m.normal)>.65)continue;
      const rolling=m.roll>m.slide,travel=rolling?m.roll:m.slide;
      if(travel<(rolling?.28:.18))continue;
      // A face can produce four solver constraints with almost the entire
      // normal response on one corner. Ignore negligible residual impulses.
      const pressure=c.multiplier*(a.invMass+b.invMass);
      if(pressure<.02)continue;
      const score=travel*clamp(Math.sqrt(pressure/9.81));
      if(score>weight){weight=score;speed=travel;kind=rolling?2:1;best=c}
    }
    if(!best)return;
    const a=best.bi,b=best.bj,p=a.previousPosition,r=best.ri,i=this._material(a,b,best);
    const rough=this.roughness,fast=clamp(speed/4),scrape=kind===1;
    const pitch=(scrape?grainPitch[i]*(.67+.55*fast+.43*rough):.29+.18*fast)*(1+.18*(this._random()-.5));
    const level=(1-Math.exp(-weight/1.7))*(.15+.68*rough)*(scrape?1:.52);
    this._nextMotion=t+.11-.04*fast-.022*rough;
    if(scrape)s.scrapes++;else s.rolls++;
    this._emit(time,kind,i,p.x+r.x,p.y+r.y,p.z+r.z,speed,level,pitch,scrape?.14:.082,.72*(1-rough),this._recordable(a,b))
  }
  _emit(time,kind,material,x,y,z,speed,level,pitch,duration,occlusion,record,rate=0){
    const s=this._stats,m=this.mixer,scene=this.soundscape;
    let available=1.25;
    for(const [v,volume] of this._voices){
      if(v.active)available-=volume;
      else this._voices.delete(v)
    }
    if(this.volume>0)level=Math.min(level,available/(this.volume*.65));
    const gain=this.volume*level*.65;
    if(gain<.001||this._voices.size>=this.maxVoices||!m||m.closed||m.muted||m.paused||
        scene&&(!scene.running||scene.closed)){s.suppressed++;return}
    const key=this._prefix+(kind===1?4:material),speedScale=rate?clamp(rate,.35,2.5):1;
    const options={position:{x,y,z},group:'world',material:surfaces[material],volume:gain,pitch:pitch*speedScale,
      occlusion,priority:kind===0?1:0,refDistance:3.5,rolloff:.6,onEnded:this._ended};
    let voice;
    try{
      // Reapply the listener and current time scale before the first
      // attack after silence. No idle mixer update or camera copy.
      if(this.driveMixer&&!this._voices.size&&this._scale!=null)m.update(this._camera,this._scale);
      voice=scene?scene.emit(key,options):m.play(key,options);
      if(!voice){s.suppressed++;return}
      voice.stop(duration/speedScale)
    }catch{voice?.stop();s.errors++;return}
    this._voices.set(voice,gain);s.played++;
    if(rate)s.replayed++;
    else if(record){
      const h=this._history,j=(this._head+this._count)%this._capacity*stride;
      h[j]=time;h[j+1]=kind;h[j+2]=material;h[j+3]=x;h[j+4]=y;h[j+5]=z;
      h[j+6]=speed;h[j+7]=level;h[j+8]=pitch;h[j+9]=duration;h[j+10]=occlusion;
      if(this._count===this._capacity)this._head=(this._head+1)%this._capacity;
      else this._count++
    }
    this.onEvent?.({time,kind:kinds[kind],material:surfaces[material],x,y,z,speed,level,
      volume:gain,pitch:options.pitch,duration:duration/speedScale,occlusion,replay:!!rate})
  }
  _cross({from,to,rate}){
    if(rate<=0){this._silence();return}
    if(!this.running||!this._count)return;
    const h=this._history,after=Math.max(from,to-.15)+1e-9;
    let lo=0,hi=this._count;
    while(lo<hi){
      const mid=(lo+hi)>>1;
      if(h[(this._head+mid)%this._capacity*stride]<=after)lo=mid+1;else hi=mid
    }
    let left=this.maxHits*2+2;
    for(let i=lo;i<this._count&&left>0;i++,left--){
      const j=(this._head+i)%this._capacity*stride;
      if(h[j]>to+1e-9)break;
      this._emit(h[j],h[j+1],h[j+2],h[j+3],h[j+4],h[j+5],h[j+6],h[j+7],h[j+8],h[j+9],h[j+10],false,rate)
    }
  }
  update(camera,scale=1){
    if(this.closed||this.paused||!this.running&&!this.vibrating)return this;
    if(!Number.isFinite(scale)||scale<0)throw RangeError('Expected a nonnegative sound scale');
    if(this.running&&this.driveMixer){this._camera=camera;this._scale=scale}
    const t=this.replay;
    if(t?.replaying){
      if(this._take!==t.take)this._begin();
      if(!this._watching){this._quiet();this._watching=true}
      if(this._span!==t.span.id){
        this._span=t.span.id;
        if(scale)this._cross(t.span)
      }
    }else{
      this._begin();
      if(!this.physics.active.size)this._used=0;
      if(this._pulse){
        this._pulse=false;
        if(this.haptics.frame())this._stats.hapticFrames++
      }
    }
    if(this._voices.size){
      if(!scale)this._silence();
      else if(this.driveMixer)this.mixer.update(camera,scale)
    }
    return this
  }
  report(){
    let pcmBytes=0,voices=0;
    for(const [key,n] of this._keys)if(this.mixer.has(key))pcmBytes+=n;
    for(const v of this._voices.keys())if(v.active)voices++;
    return {...this._stats,running:this.running,vibrating:this.vibrating,paused:this.paused,voices,
      pcmBytes,historyBytes:this._history?.byteLength??0,events:this._count}
  }
  dispose(){
    if(this.closed)return;
    this.closed=true;this.stop();this.vibration(false);
    if(this._ownHaptics)this.haptics?.dispose();
    this._history=null;this._pending.length=this._count=0
  }
}
