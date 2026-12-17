import {AudioStartup} from '../engine/audio-preparation.js';
import {filteredNoise,addDrop} from '../engine/audio-buffers.js';
import {AudioCadence,audioPoint,AudioBed,AudioReflection} from '../engine/audio-controls.js';
import {TrafficSound} from '../engine/traffic-sound.js';
import {clamp,random,smooth,TAU} from '../engine/math.js';

const bridge=x=>smooth(65,71,Math.abs(x));
const interval=1/25;

// Recirculate each noise period through broad bands, then scatter stereo
// drops or low ripples around the loop point. The generator exposes small
// work units, so a first sound gesture need not stall a rendered frame.
function* atmosphere(ctx,kind){
  const wind=kind==='wind',rain=kind==='rain',channels=wind||rain?2:1;
  const rate=rain?16000:12000,n=Math.round((wind?2.23:rain?2.08:2.51)*rate);
  const buffer=ctx.createBuffer(channels,n,rate),rng=random(wind?221:rain?512:341);
  for(let ch=0;ch<channels;ch++){
    const a=buffer.getChannelData(ch);
    let g=1,slope=0;
    const tide=i=>.85+.22*Math.sin(TAU*i/n+.8*ch)+.13*Math.sin(3*TAU*i/n-.37*ch);
    yield* filteredNoise(a,rng,[.032,.158,.49,.86],(i,v,low,body,mid,top)=>{
      if(!(i%128)){g=tide(i);slope=(tide(i+128)-g)/128}
      const bass=body-low,air=top-mid;
      const sample=wind?g*(.73*bass+.158*g*(mid-body)+.03*air):
        rain?.134*bass+.098*(mid-body)+.201*air+.06*v:
          g*(.49*bass+.21*(mid-body)+.05*air);
      g+=slope;
      return sample
    });
    if(wind)continue;
    const count=rain?142:47,drop={attack:.115,drift:rain?.08:.54,tone:.67,grain:.72,rng};
    for(let j=0;j<count;j++){
      const at=Math.floor(rng()*n),len=Math.floor((rain?.012:.035)*rate*(1+rng()));
      const hz=rain?740+2500*rng():240+520*rng();
      const amp=(rain?.16:.22)*(.17+.83*rng()**2);
      addDrop(a,at,rate,hz,amp,len/rate,drop);
      if(!(j%4))yield
    }
  }
  return buffer
}

// One planted heel, a quieter forefoot, then the short spray of a wet sole.
// The dock cable has two unevenly spaced strains at the same mooring.
function* detail(ctx,kind){
  const sr=16000,rope=kind==='rope',wet=kind==='wet',randomValue=random(1700+kind.length);
  const buffer=ctx.createBuffer(1,rope?11920:3552,sr),out=buffer.getChannelData(0);
  let low=0,grit=0,air=0,q=0;
  for(let i=0;i<out.length;i++){
    const t=i/sr,n=randomValue()*2-1;
    low+=.061*(n-low);grit+=.27*(n-grit);air+=.82*(n-air);
    if(rope){
      const swing=Math.sin(t*13.4);
      const envelope=Math.max(0,1-Math.abs(t-.22)/.22)+.73*Math.max(0,1-Math.abs(t-.55)/.18);
      q+=TAU/sr*(205+48*swing+38*low+7*Math.sin(t*148));
      out[i]=envelope*envelope*(.115*Math.sin(q)+.051*Math.sin(q*2.08)+.19*grit)
    }else{
      const a=Math.min(1,t*500)*Math.exp(-34*t),u=Math.max(0,t-.063);
      const b=Math.min(1,u*190)*Math.exp(-36*u);
      const water=wet?.37*(a+b*.74)*(air-grit):0;
      out[i]=a*(.31*Math.sin(TAU*t*(121-153*t))+.27*low+.23*grit)+b*(.28*grit+.18*low)+water
    }
    out[i]*=Math.min(1,(out.length-1-i)/120);
    if(!(i%1024))yield
  }
  return buffer
}
function* prepare(mixer){
  for(const key of ['wind','water','rain','dry','wet','rope']){
    const make=key==='wind'||key==='water'||key==='rain'?atmosphere:detail;
    mixer.add(key,yield* make(mixer.context,key))
  }
}
function bed(mixer,key,position){
  return new AudioBed(mixer,key,{group:'quay',priority:3,occlusion:0,
    position,refDistance:6,rolloff:.48,probe:false})
}

// No context, graph, synthesis or polling before the explicit sound action.
// A supplied offline context is for signal tests and stays with the caller.
export class QuaySound{
  constructor({context=undefined}={}){
    this.context=context;this.closed=this.running=this.paused=this.muted=false;
    this.walkSteps=this.nearSteps=this.moorings=this.ticks=this.startSliceMs=0;
    this.cadence=new AudioCadence(interval);
    this.river={x:0,y:-1.22,z:16.5};this.dock={x:4,y:.33,z:17.4};
    this.person={};this.roadFrame={};this.echoLevel=0;this.last=null
  }
  get mix(){return this.startup?.mixer??null}
  enable(){
    if(this.closed)return Promise.resolve(false);
    if(this.running&&this.mix.closed)this.release();
    if(this.running){this.mute(false);return Promise.resolve(true)}
    if(!this.loading){
      this.muted=false;
      this.loading=this.open().finally(()=>{this.loading=null})
    }
    return this.loading
  }
  async open(rapid=true){
    try{
      const startup=this.startup=new AudioStartup({context:this.context,bytes:1024**2,
        maxVoices:7,maxStreams:0,volume:.77,asyncOutput:rapid,budgetMs:1.8});
      await startup.start(prepare);
      if(this.closed)throw Error('Audio disposed');
      this.startSliceMs=Math.max(this.startSliceMs,startup.maxSliceMs);
      const m=startup.mixer,c=m.context,a=performance.now();
      this.road=new TrafficSound(m,{slots:3,interval:0,cover:bridge,syncMixer:false}).start();
      this.wind=bed(m,'wind');this.rain=bed(m,'rain');this.water=bed(m,'water',this.river);
      // One early reflection in both underpasses, no feedback loop.
      this.echo=new AudioReflection(c,m.bus('road'),m.bus('underpass'));
      this.startSliceMs=Math.max(this.startSliceMs,performance.now()-a);
      this.asyncOutput=startup.asyncOutput;this.running=true;this.sync();return true
    }catch{this.release();return false}
  }
  sync(){
    if(!this.running)return;
    if(this.mix.closed){this.release();return}
    const m=this.mix,held=this.paused||this.muted;
    m.mute(this.muted,this.muted?0:.045);
    if(held)m.stopGroup('contacts');
    m.pause(held);this.last=null;this.road.reset()
  }
  mute(flag=true){
    if(!this.closed&&this.muted!==flag){this.muted=flag;this.sync()}
    return this
  }
  pause(flag=true){
    if(!this.closed&&this.paused!==flag){this.paused=flag;this.sync()}
    return this
  }
  foot(point,wet,side,speed,near,camera){
    const level=near?.185:.35+.102*smooth(1.7,3.8,speed);
    const scale=near?1.12:1;
    // Place the heel a half-step ahead to avoid a hard stereo swing.
    const position=audioPoint(point,near?null:camera,side*(near?.12:.08),near?0:.29);
    position.y+=.05;
    const voice=this.mix.play(wet?'wet':'dry',{group:'contacts',position,volume:level,
      pitch:scale*(.89+.099*speed+.048*side),priority:near?1:2,refDistance:1.75,rolloff:.69,probe:false});
    if(voice){if(near)this.nearSteps++;else this.walkSteps++}
  }
  update(dt,{camera,weather,traffic,mode,walk,hero,evening=0,time,people,exposure=1,puddles=0}){
    if(!this.running)return;
    if(this.mix.closed){this.release();return}
    if(this.paused||this.muted)return;
    const cut=this.last!==traffic||mode!==this.mode||this.time>time||dt>.28||!Number.isFinite(dt)||dt<0;
    const span=this.cadence.advance(dt,cut);
    if(span<0)return;
    if(cut)this.road.reset();
    const p=camera.position,cover=bridge(p.x),car=mode==='car',walking=mode==='walk';
    const wet=clamp(weather.wet??0),storm=clamp(weather.rain),wind=clamp(weather.wind);
    const outside=clamp(exposure)*(1-cover);
    const bank=1-smooth(5,37,Math.max(0,14.05-p.z)+Math.max(0,p.y-2)*.44);
    const loss=.52*cover+(car?.12:0);
    this.river.x=clamp(p.x,-72,72);
    this.rain.set(storm*(.072+.388*outside),.64*(1-outside));
    this.wind.set((.113+.43*wind)*(1-.72*cover)*(car?.77:1),loss);
    this.water.set((.08+.31*bank+.073*evening)*(1-.85*cover)*(car?.43:1),loss);
    this.echoLevel=this.echo.set(.28*cover).level;
    const a=this.roadFrame;
    a.traffic=traffic;a.camera=camera;a.hero=car?hero:null;a.wet=wet;a.puddles=puddles;
    this.road.update(span,a);
    if(walking&&!cut&&walk.steps>this.lastStep){
      this.foot(walk.feet,(wet*outside+.35*puddles)>.28,walk.steps%2?1:-1,
        Math.hypot(walk.velocity.x,walk.velocity.z),false,camera)
    }
    this.lastStep=walk?.steps??0;
    const npc=walking&&people?.nearest?.(p.x,p.z,this.person);
    if(npc){
      // Planted heels align with the two baked poses at 1/3 and 5/6.
      const marker=Math.floor((npc.phase-1/3)*2);
      if(!cut&&this.nearId===npc.id&&this.heel!==marker&&!(this.heel===1&&marker===-1)&&npc.speed>.15){
        this.foot(npc,wet>.33,marker?1:-1,npc.speed,true)
      }
      this.nearId=npc.id;this.heel=marker
    }else this.nearId=null;
    const mooring=Math.floor((time+.7)*1.12/TAU);
    if(!cut&&mooring!==this.beat&&!car&&bank>.16&&Math.abs(p.x-4)<33){
      const v=this.mix.play('rope',{group:'contacts',position:this.dock,volume:.22+.1*wind,
        pitch:.93+.08*Math.sin(mooring*2.3),rolloff:.65,refDistance:6,probe:false});
      if(v)this.moorings++
    }
    this.beat=mooring;this.mode=mode;this.last=traffic;this.time=time;this.ticks++;
    this.mix.update(camera)
  }
  report(){
    const bank=this.mix?.report(),r=this.road?.report();
    return {running:this.running,paused:this.paused,muted:this.muted,closed:this.closed,
      state:this.mix?.context.state??(this.closed?'closed':'idle'),ticks:this.ticks,
      voices:(r?.voices??0)+(bank?.voices??0),bytes:(r?.pcmBytes??0)+(bank?.used??0),
      cars:r?.cars.length??0,steps:this.walkSteps,people:this.nearSteps,moorings:this.moorings,
      rain:this.rain?.level??0,wind:this.wind?.level??0,water:this.water?.level??0,
      bridge:this.echoLevel,startSliceMs:this.startSliceMs,asyncOutput:!!this.asyncOutput}
  }
  release(){
    this.running=false;
    this.road?.dispose();this.echo?.dispose();
    this.startup?.dispose();
    this.startup=this.road=this.echo=this.rain=this.wind=this.water=this.last=null;
    this.roadFrame={};this.echoLevel=0
  }
  dispose(){
    if(this.closed)return;
    this.closed=true;this.release();this.context=null
  }
}
