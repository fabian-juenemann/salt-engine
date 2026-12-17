import {clamp,lerp,random,smooth,TAU} from './math.js';
import {roadSurfaces} from './road-surface.js';

// Timbre only. RoadSurface owns material physics, including blended edges.
const colourBySurface={asphalt:1,concrete:1.19,cobble:.63,paint:1.08,steel:1.49,
  gravel:.98,dirt:.78,grass:.67,leaves:1.23,mud:.46,sand:.59,snow:.42,ice:1.28};
const finite=(v,d=0)=>Number.isFinite(v)?v:d;
const banks=new WeakMap();

// A full four-stroke cycle takes two crank revolutions. Two phase-locked
// spectra at the same cycle frequency let torque change the timbre, while
// small variations between the four firings retain half-order components.
function wave(c,loaded){
  const real=new Float32Array(97),imag=new Float32Array(97);
  const amplitude=loaded?[1,.92,1.05,.96]:[1,.76,1.08,.88];
  for(let n=2;n<97;n++){
    const order=n/4;
    const fall=loaded?Math.exp(-order*.154)*(.54+Math.min(order,4)*.36):
      Math.exp(-order*.40)*(.68+1.07*Math.exp(-((order-2)**2)/.36));
    for(let i=0;i<4;i++){
      const phase=TAU*(i*.25+(i===1?.002:i===2?-.0013:0))*n+order*(loaded?.71:.37);
      const a=amplitude[i]*fall;
      real[n]+=a*Math.cos(phase);imag[n]-=a*Math.sin(phase)
    }
  }
  return c.createPeriodicWave(real,imag)
}
function bank(c){
  let b=banks.get(c);
  if(b){b.users++;return b}
  const rng=random(3287),noise=c.createBuffer(1,23219,16000),stones=c.createBuffer(1,13513,12000);
  const drift=c.createBuffer(1,1024,8000);
  const a=noise.getChannelData(0),d=drift.getChannelData(0),r=stones.getChannelData(0);
  for(let i=0;i<a.length;i++)a[i]=2*rng()-1;
  for(let i=0;i<d.length;i++){
    const p=i*TAU/d.length;
    d[i]=4*Math.sin(5*p)+5*Math.sin(13*p+.73)+2.4*Math.cos(26*p)+1.2*Math.sin(61*p)
  }
  // Prime the two filters from the end of the sequence before wrapping.
  let low=0,mid=0,grain=0;
  for(let i=-640;i<r.length;i++){
    const x=a[i<0?i+r.length:i];
    if(x>.973)grain=x;
    low+=.054*(x-low);mid+=.35*(x-mid);
    if(i>=0)r[i]=1.34*low+.28*(mid-low)+.76*(x-mid)*grain;
    grain*=.905
  }
  // A pair of short body resonances, a delayed linkage click and a fan of
  // displaced water. Reuse the same noise bank without extra random calls.
  const bump=c.createBuffer(1,2512,12000),shift=c.createBuffer(1,1592,12000);
  const splash=c.createBuffer(1,4352,12000);
  const thud=bump.getChannelData(0),bolt=shift.getChannelData(0),fan=splash.getChannelData(0);
  let u=0,v=-Math.sin(TAU*172/12000),h=0,k=-Math.sin(TAU*415/12000);
  const bass=2*Math.cos(TAU*172/12000),click=2*Math.cos(TAU*415/12000);
  let body=1,clack=1,wash=1,spit=0,foam=0;
  for(let i=0;i<fan.length;i++){
    const x=a[i+13513],rise=Math.min(1,i*.14);
    foam+=.25*(x-foam);
    if(i<thud.length){
      const next=bass*u-v;v=u;u=next;
      const snap=click*h-k;k=h;h=snap;
      const edge=body*body;
      thud[i]=rise*body*(.38*u+.17*h*edge+.41*foam*edge);
      body*=.99694;
      if(i<bolt.length){
        if(i===206)clack=.74;
        bolt[i]=clack*(.24*h+.47*(x-foam))*Math.min(1,i*.25);
        clack*=.993
      }
    }
    if(x>.985)spit=.74;
    fan[i]=Math.min(1,i/144)*wash*(.83*foam+(.11+.26*spit)*(x-foam));
    wash*=.99877;spit*=.96
  }
  thud[thud.length-1]=bolt[bolt.length-1]=fan[fan.length-1]=0;
  const bytes=4*(noise.length+stones.length+drift.length+bump.length+shift.length+splash.length);
  b={users:1,noise,stones,drift,bump,shift,splash,bytes,block:wave(c,false),intake:wave(c,true)};
  banks.set(c,b);return b
}

function control(g,p,value,seconds,step=.00045){
  const old=g.targets.get(p);
  if(old!==undefined&&Math.abs(old-value)<=step&&(value!==0||old===0))return;
  if(old===undefined)p.setValueAtTime(value,g.time);
  else p.setTargetAtTime(value,g.time,seconds);
  g.targets.set(p,value);g.owner.stats.changes++
}
function node(g,n){g.nodes.push(n);return n}
function lane(g,waveform,filter,q,pan,offset=0){
  const c=g.context,osc=!waveform?.getChannelData;
  const src=node(g,osc?c.createOscillator():c.createBufferSource());
  if(!osc){src.buffer=waveform;src.loop=true}
  else if(waveform)src.setPeriodicWave(waveform);
  g.sources.push(src);
  const gain=node(g,c.createGain());gain.gain.value=0;
  let tone=null,stereo=null,output=src;
  if(filter){
    tone=node(g,c.createBiquadFilter());tone.type=filter;tone.Q.value=q;
    if(filter==='peaking')tone.gain.value=5;
    output=output.connect(tone)
  }
  output=output.connect(gain);
  if(pan&&c.createStereoPanner){
    stereo=node(g,c.createStereoPanner());output=output.connect(stereo)
  }
  output.connect(g.cabin);
  if(osc)src.start(g.time);
  else src.start(g.time,offset);
  return {src,gain:gain.gain,rate:osc?src.frequency:src.playbackRate,tone,pan:stereo?.pan,osc}
}
function set(g,l,volume,rate,cutoff,pan=0){
  control(g,l.gain,volume,volume>.001?.027:.043);
  if(!volume)return;
  control(g,l.rate,rate,.023,l.osc?.012:.0015);
  if(l.tone)control(g,l.tone.frequency,Math.min(cutoff,g.ceiling),.044,6);
  if(l.pan)control(g,l.pan,pan,.035,.008)
}
function attach(o){
  const c=o.context,b=o.bank??=bank(c);
  const g={owner:o,context:c,ceiling:c.sampleRate*.45,time:c.currentTime,
    targets:new Map(),sources:[],nodes:[],events:new Set()};
  try{
    g.cabin=node(g,c.createBiquadFilter());g.cabin.type='lowpass';g.cabin.Q.value=-3;
    g.main=node(g,c.createGain());g.main.gain.value=0;
    g.cabin.connect(g.main).connect(o.destination);
    g.block=lane(g,b.block);
    g.intake=lane(g,b.intake,'peaking',1);
    g.gear=lane(g,null);
    g.air=lane(g,b.noise,'bandpass',1.45,false,.17);
    // Amplitude modulation ties the noisy intake to the same combustion
    // phase as the block. The modulation follows its own zero-safe envelope.
    const pulse=node(g,c.createGain());pulse.gain.value=0;
    g.block.src.connect(pulse).connect(g.air.gain);g.pulse=pulse.gain;
    g.wind=lane(g,b.noise,'lowpass',-3,false,.45);
    g.tread=lane(g,b.noise,'bandpass',.63,true,.81);
    g.grit=lane(g,b.stones,null,0,true);
    g.spray=lane(g,b.noise,'highpass',-4,true,1.1);
    g.skid=lane(g,b.noise,'bandpass',30,true,1.32);
    if(o.idle)g.idle=lane(g,o.idle);
    const drift=node(g,c.createBufferSource());
    drift.buffer=b.drift;drift.loop=true;drift.playbackRate.value=.036;
    drift.connect(g.block.src.detune);drift.connect(g.intake.src.detune);
    drift.connect(g.skid.tone.detune);g.sources.push(drift);drift.start(g.time);
    g.main.gain.setTargetAtTime(o.volume,g.time,.009);
    return g
  }catch(e){remove(g);throw e}
}
function stop(src,time){try{src.stop(time)}catch{/* setup failed before start */}}
function remove(g){
  if(!g||g.done)return;
  g.done=true;
  for(const src of g.sources){src.onended=null;stop(src,0)}
  for(const e of g.events){stop(e.src,0);release(g,e)}
  for(const n of g.nodes)n.disconnect()
}
function release(g,e){
  g.events.delete(e);e.src.onended=null;e.src.disconnect();e.level.disconnect();e.pan?.disconnect()
}
function strike(g,kind,amount,rate,side){
  if(amount<.015||g.events.size>=(kind==='bump'?2:4))return;
  const c=g.context,o=g.owner,src=c.createBufferSource();
  const level=c.createGain(),pan=c.createStereoPanner?.();
  const event={src,level,pan};g.events.add(event);
  try{
    src.buffer=o.bank[kind];src.playbackRate.value=rate;level.gain.value=amount;
    src.connect(level);
    if(pan){pan.pan.value=side;level.connect(pan).connect(g.cabin)}
    else level.connect(g.cabin);
    src.onended=()=>release(g,event);src.start(g.time);
    if(kind==='bump')o.stats.impacts++;
    else if(kind==='splash')o.stats.splashes++;
    else o.stats.shifts++
  }catch(e){release(g,event);throw e}
}

// Four independent contacts, mixed down to one spatial centre per texture.
// Cache numbers only. Vehicle solvers commonly mutate one pose in place.
function contact(o,g,p,s,dt){
  const wheels=p.wheels,speed=s.speed,moving=smooth(.15,4,speed);
  let roll=0,rollX=0,grit=0,gritX=0,spray=0,sprayX=0,skid=0,skidX=0;
  let rough=0,soft=0,colour=0,water=0,wet=0,load=0,count=0,slip=0;
  let bump=0,bumpX=0,front=false,splash=0,splashX=0;
  const continuous=dt>0&&dt<=.25;
  for(let i=0;i<4;i++){
    const prev=o.contacts[i],w=wheels?.[i];
    if(!w){prev.valid=false;continue}
    const side=i%2?1:-1,force=clamp(finite(w.load,3500),0,40000);
    const down=w.grounded!==false&&force>0,compression=clamp(finite(w.compression),-2,2);
    const depth=clamp(finite(w.water),0,1),film=clamp(finite(w.wetness));
    if(down){
      const base=typeof w.material==='string'&&Object.hasOwn(roadSurfaces,w.material)?
        roadSurfaces[w.material]:roadSurfaces.asphalt;
      const hue=colourBySurface[base.material]??1;
      const r=clamp(finite(w.roughness,base.roughness)),grains=clamp(finite(w.loose,base.loose));
      const squish=clamp(finite(w.softness,base.softness)),grip=Math.sqrt(clamp(finite(w.grip,base.grip)));
      const weight=.25*Math.sqrt(Math.min(2,force/3500));
      const pool=smooth(.0002,.017,depth);
      const slide=clamp(Math.max(finite(w.skid),smooth(.065,.38,Math.abs(finite(w.slip))),
        smooth(.046,.27,Math.abs(finite(w.angle)))));
      const spin=slide*Math.abs(finite(w.omega))*.367,travel=Math.min(80,Math.max(speed,spin));
      const run=smooth(.12,3,travel)*(.18+.82*Math.sqrt(clamp(travel/34)));
      const driven=weight*run;
      const rubber=(1-squish*.72)*(1-grains*.79)*(1-.62*film)*(1-.78*pool)*grip;
      const a=driven*(.65+.65*r+.3*slide)*(1-.57*squish);
      const b=driven*(.73*grains+.55*r*r+.09*squish)*(1+.52*slide);
      const d=driven*(.59*film+.78*pool)*(1-.47*squish);
      const f=weight*slide*smooth(.42,6,travel)*rubber;
      roll+=a;rollX+=side*a;grit+=b;gritX+=side*b;spray+=d;sprayX+=side*d;skid+=f;skidX+=side*f;
      load+=weight;rough+=weight*r;soft+=weight*squish;colour+=weight*hue;
      water=Math.max(water,depth);wet+=weight*film;count++;slip=Math.max(slip,slide);
      if(continuous&&prev.valid){
        const landing=prev.down?0:clamp(.24+Math.abs(finite(p.vy))*.12);
        const stroke=(compression-prev.compression)/Math.max(dt,.004);
        const shock=prev.down?Math.max(smooth(.18,1.15,stroke),.40*smooth(.45,1.8,-stroke),
          .76*smooth(1100,6500,force-prev.force)):landing;
        const seam=prev.down&&prev.surface!==base?moving*Math.abs(prev.rough-r)*.44:0;
        const intensity=Math.max(shock,seam)*Math.min(1,weight*4)*(1-.53*squish);
        if(intensity>.088)bumpX+=side*intensity;
        if(intensity>bump){bump=intensity;front=i<2}
        if(!prev.inPool&&depth>=.0025){
          const hit=moving*(.29+.71*pool)*clamp(speed/13)*Math.min(1,weight*5);
          splash=Math.max(splash,hit);splashX+=side*hit
        }
      }
      prev.surface=base;prev.rough=r
    }
    prev.valid=true;prev.down=down;prev.force=force;prev.compression=compression;
    prev.inPool=down&&(depth>=.0025||prev.inPool&&depth>.0009)
  }
  if(dt<0||dt>.25){o.lastHit=o.lastSplash=-Infinity}
  const index=o.stats.impacts;
  if(bump>.088&&g.time-o.lastHit>.087){
    strike(g,'bump',bump*(s.interior?.41:.34),(.54+(front?.07:0)+index%3*.033),.57*clamp(bumpX/bump,-1,1));
    o.lastHit=g.time
  }
  if(splash>.065&&g.time-o.lastSplash>.165){
    strike(g,'splash',.53*splash,1.14+.24*clamp(speed/30),.72*clamp(splashX/splash,-1,1));
    o.lastSplash=g.time
  }
  const spread=s.interior?.79:.58,norm=load?1/load:0;
  s.grounded=count;s.water=water;s.wetness=wet*norm;s.roughness=rough*norm;s.slip=slip;
  s.road=clamp(roll);s.grit=clamp(grit);s.skid=clamp(skid);s.spray=clamp(spray);
  s.roadPan=roll?spread*rollX/roll:0;s.gritPan=grit?spread*gritX/grit:0;
  s.sprayPan=spray?spread*sprayX/spray:0;s.skidPan=skid?spread*skidX/skid:0;
  const pace=clamp(speed/38),hue=colour*norm;
  set(g,g.tread,.195*s.road,.76+.64*pace,(510+860*pace)*hue,s.roadPan);
  set(g,g.grit,.38*s.grit,(.64+1.18*pace)*(1-.51*soft*norm),0,s.gritPan);
  set(g,g.spray,.132*s.spray,.89+.35*pace,1100+1390*pace,s.sprayPan);
  set(g,g.skid,.98*s.skid,.95+.11*pace,765+245*slip+250*pace+80*(hue-1),s.skidPan);
  s.wind=clamp((speed/36)**1.68);
  set(g,g.wind,.22*s.wind,.94,510+520*pace)
}

function engine(o,g,p,s,dt){
  const rpm=clamp(finite(p.rpm),0,12000),rev=clamp(rpm/7200),gear=clamp(Math.trunc(finite(p.gear)),-1,20);
  const pedal=clamp(finite(p.throttle));
  const brake=clamp(Math.max(finite(p.brake),.54*(p.handbrake===true?1:finite(p.handbrake))));
  const motion=smooth(2,13,s.speed),on=smooth(60,460,rpm);
  if(dt>0&&dt<=.25&&gear!==s.gear&&on&&g.time-o.lastShift>.11){
    strike(g,'shift',s.interior?.31:.18,1.3+.23*rev,.08);
    o.lastShift=g.time
  }else if(dt<0||dt>.25)o.lastShift=-Infinity;
  const effort=gear?clamp(finite(p.acceleration)*Math.sign(gear)/6):0;
  const load=clamp(pedal*(gear?.81:.56)+effort*.19-.25*brake);
  const coast=gear?(1-pedal)*motion*clamp(.6+brake):0;
  const cycle=rpm/120,body=g.idle?1-smooth(1000,1830,rpm):0;
  const engaged=g.time-o.lastShift<.066?.48:1;
  s.gear=gear;s.rpm=rpm;s.firingHz=cycle*4;s.load=load;s.coast=coast;
  s.motor=on*((s.interior?.128:.079)+.088*rev+.059*load+.026*coast);
  const push=load*engaged;
  set(g,g.block,s.motor*(1-.46*body),cycle);
  set(g,g.intake,on*(.022+.108*rev+.131*push+.032*coast),cycle,480+180*rev);
  const air=on*(.194+.139*push+.062*rev)*(s.interior?.22:1)*(1-.66*body);
  set(g,g.air,air,.89+.31*rev,590+220*rev+57*push);
  control(g,g.pulse,.73*air,.028);
  set(g,g.gear,gear?on*motion*(gear<0?.038:.003+.008*coast):0,
    Math.min(g.ceiling,57+s.speed*(gear<0?43:24)));
  if(g.idle)set(g,g.idle,.79*body*on,clamp(rpm/o.idleRpm,.7,1.53));
  s.cutoff=Math.min(g.ceiling,s.interior?1170+460*push:10900);
  control(g,g.cabin.frequency,s.cutoff,.048,8)
}

export class VehicleSound{
  constructor(context,{destination=context?.destination,volume=.7,idle=null,idleRpm=780}={}){
    if(!context?.createPeriodicWave||!destination||destination.context!==context||context.state==='closed')
      throw TypeError('Expected an open audio context and a destination in that context');
    if(!Number.isFinite(volume)||volume<0||volume>1)throw RangeError('Volume must be between 0 and 1');
    if(idle!==null&&(!idle?.getChannelData||!idle.length||!(idle.numberOfChannels>=1&&idle.numberOfChannels<=2)))
      throw TypeError('Expected a decoded mono or stereo idle AudioBuffer');
    if(!Number.isFinite(idleRpm)||idleRpm<300||idleRpm>2500)throw RangeError('Expected idleRpm between 300 and 2500');
    this.context=context;this.destination=destination;this.volume=volume;this.idle=idle;this.idleRpm=idleRpm;
    this.contacts=Array.from({length:4},()=>({valid:false}));
    this.stats={updates:0,changes:0,impacts:0,splashes:0,shifts:0,interior:false,gear:0,rpm:0,
      speed:0,firingHz:0,motor:0,load:0,coast:0,grounded:0,roughness:0,wetness:0,water:0,
      slip:0,road:0,grit:0,skid:0,spray:0,wind:0,roadPan:0,gritPan:0,skidPan:0,sprayPan:0,cutoff:0};
    this.previous=this.lastShift=this.lastHit=this.lastSplash=-Infinity;
    this.paused=this.disposed=false;
    this.graph=this.tail=this.bank=null
  }
  update(pose,options){
    if(this.disposed||this.paused||!this.volume)return this;
    if(!pose||typeof pose!=='object')throw TypeError('Expected a vehicle pose');
    const c=this.context;
    if(c.state==='closed'){this.dispose();return this}
    if(c.state!=='running'&&!c.startRendering){
      this.previous=-Infinity;
      if(this.graph){remove(this.graph);this.graph=null}
      return this
    }
    const g=this.graph??=attach(this),s=this.stats;
    g.time=c.currentTime;
    const time=finite(pose.time,g.time),dt=time-this.previous;
    s.speed=Math.min(120,Math.hypot(finite(pose.speed),finite(pose.lateral)));
    s.interior=!!options?.interior;
    engine(this,g,pose,s,dt);contact(this,g,pose,s,dt);
    this.previous=time;s.updates++;return this
  }
  pause(flag=true){
    if(this.disposed||this.paused===!!flag)return this;
    this.paused=!!flag;this.previous=-Infinity;
    const g=this.graph;
    if(!flag||!g)return this;
    this.graph=null;
    remove(this.tail);this.tail=null;
    if(this.context.state!=='running'){remove(g);return this}
    // End the native sources as well as fading the output. A suspended
    // tab should not carry on filtering silent loops behind the scene.
    const t=this.context.currentTime;
    this.tail=g;
    g.main.gain.setTargetAtTime(0,t,.004);
    g.block.src.onended=()=>{remove(g);if(this.tail===g)this.tail=null};
    for(const src of g.sources)stop(src,t+.028);
    for(const event of g.events)stop(event.src,t+.028);
    return this
  }
  report(){
    let voices=0,nodes=0,events=0;
    for(const g of [this.graph,this.tail])if(g){
      events+=g.events.size;voices+=g.sources.length+g.events.size;
      nodes+=g.nodes.length;
      for(const e of g.events)nodes+=e.pan?3:2
    }
    return {...this.stats,running:!!this.graph,paused:this.paused,disposed:this.disposed,
      voices,nodes,events,pcmBytes:this.bank?.bytes??0,bankUsers:this.bank?.users??0,
      idleBytes:this.idle?4*this.idle.length*this.idle.numberOfChannels:0}
  }
  dispose(){
    if(this.disposed)return;
    this.disposed=true;
    remove(this.graph);remove(this.tail);
    if(this.bank&&!--this.bank.users)banks.delete(this.context);
    this.tail=this.graph=this.bank=this.idle=this.destination=this.context=null
  }
}
