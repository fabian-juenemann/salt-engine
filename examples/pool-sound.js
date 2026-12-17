import {AudioStartup,yieldAudioTask} from '../engine/audio-preparation.js';
import {AudioCadence,audioTargets,fadeVoice,audioPoint} from '../engine/audio-controls.js';
import {roomResponse} from '../engine/room.js';
import {ImpulseReturn,roomImpulse,filteredNoise,addDrop as bubble} from '../engine/audio-buffers.js';
import {soundProfile} from '../engine/soundscape.js';
import {clamp,random,smooth,TAU} from '../engine/math.js';
import {room,shoulder,crown} from './bath-layout.js';

const unit=x=>Number.isFinite(x)?clamp(x):0;
/** @type {[number,number,number][]} */
const outlets=[[3.72,.03,-1.48],[-4.04,.02,3.8],[3.85,.02,6.42],[-3.97,.02,-5.43]];

// The arched section has the area of a rectangle plus half an ellipse.
// Use its equivalent height and one representative ear near the stairs.
function* impulse(c){
  const h=shoulder-.25+(crown-shoulder)*Math.PI/4;
  const model=roomResponse({size:[room[2]-room[0],h,room[3]-room[1]],listener:[.36,.19,.74],
    material:'tile',surfaces:{front:'glass',back:'brick',ceiling:[.12,.21,.33],
      left:[.10,.17,.28],right:[.10,.17,.28]},maxSeconds:1.42});
  return yield* roomImpulse(c,model,{seed:3519,maxFrames:76800})
}

function* bed(c,kind,n,seed){
  const water=kind==='wash',deep=kind==='below',sr=12000,channels=water||deep?2:1;
  const buffer=c.createBuffer(channels,n,sr),rand=random(seed);
  for(let ch=0;ch<channels;ch++){
    const x=buffer.getChannelData(ch);
    yield* filteredNoise(x,rand,[.032,.153,.57],(i,v,low,body,mid)=>
      deep?.88*low+.17*(body-low):water?.44*(body-low)+.14*(mid-body)+.042*(v-mid):
        .36*low+.19*(body-low)+.035*(mid-body),650);
    for(let j=0;j<(water?52:deep?12:0);j++){
      bubble(x,Math.floor(rand()*n),sr,(deep?160:440)*(1+1.6*rand()),.09*rand()**2,deep?.105:.043);
      if(!(j%5))yield
    }
  }
  return buffer
}
function* contact(c,kind){
  const tile=kind==='tile',drop=kind==='drop',sr=16000;
  const b=c.createBuffer(1,tile?3680:drop?3456:8960,sr),x=b.getChannelData(0),rand=random(371);
  let low=0,mid=0;
  for(let i=0;i<x.length;i++){
    const t=i/sr,v=rand()*2-1;
    low+=.095*(v-low);mid+=.64*(v-mid);
    if(tile){
      const heel=Math.min(1,t*620)*Math.exp(-37*t),u=Math.max(0,t-.058);
      const toe=Math.min(1,u*190)*Math.exp(-38*u);
      x[i]=heel*(.26*Math.sin(TAU*t*(142-298*t))+.46*low+.12*mid)+toe*(.21*low+.22*mid)
    }else{
      const env=Math.min(1,t*(drop?950:160))*Math.exp(-(drop?154:11)*t);
      x[i]=env*(drop?.32*mid:.88*low+.4*mid+.06*v)
    }
    x[i]*=Math.min(1,(x.length-i-1)/128);
    if(!(i%1024))yield
  }
  if(drop){
    bubble(x,56,sr,920,.38,.123);bubble(x,1220,sr,1440,.097,.083)
  }else if(!tile){
    for(let i=0;i<34;i++){
      const t=rand()**2;
      bubble(x,Math.floor(t*5830),sr,260+1290*rand(),.175*(1-.79*t)*rand(),.059+.08*rand());
      if(!(i%3))yield
    }
  }
  return b
}
// A handful of irregular bubble resonances for the visible short exhalation.
// Reuse this dry buffer for each plume, with independent pitch and position.
function exhalation(c){
  const sr=12000,b=c.createBuffer(1,5568,sr),x=b.getChannelData(0),rand=random(844);
  for(let i=0;i<28;i++){
    const size=.14+.86*rand(),time=.369*rand()**1.61;
    bubble(x,Math.floor(sr*time),sr,231/size,.032+.13*size,.025+.062*size)
  }
  return b
}
function* prepare(m){
  const c=m.context;
  m.add('air',yield* bed(c,'air',24120,814));
  m.add('wash',yield* bed(c,'wash',31740,815));
  m.add('below',yield* bed(c,'below',25920,816));
  for(const key of ['tile','drop','splash'])m.add(key,yield* contact(c,key));
  m.add('exhale',exhalation(c));
  return yield* impulse(c)
}
// One mixer per hall. A supplied offline context belongs to a signal test.
export class PoolSound{
  constructor(stage,camera,{context=undefined}={}){
    this.stage=stage;this.camera=camera;this.context=context;
    this.startup=this.loading=this.activation=this.fx=this.tone=null;
    this.enabled=this.closed=this.underwater=this.night=this.asyncOutput=false;
    this.paused=!!stage.paused;
    this.rand=random(1771);this.profile=soundProfile({material:'tile',shelter:1});
    this.steps=this.splashes=this.strokes=this.drips=this.exhalations=this.ticks=this.startSliceMs=this.startMs=this.irMs=0;
    this.depth=this.hearing=this.speed=this.travel=0;this.next=.74;
    this.cadence=new AudioCadence(1/30,{carry:false,maxDelta:.32})
  }
  get mix(){return this.startup?.mixer??null}
  get owned(){return this.startup?.silentContext??null}
  get ir(){return this.startup?.value??null}
  get audio(){return this.mix?this:null}
  get running(){return this.enabled}
  get active(){return this.enabled&&!this.paused&&!this.mix?.closed}
  toggle(){
    if(this.enabled&&!this.loading&&!this.mix?.closed){this.stop();return Promise.resolve(false)}
    return this.start()
  }
  start(rapid=true){
    if(this.closed||this.stage.disposed)return Promise.resolve(false);
    if(this.loading)return this.loading;
    if(this.mix?.closed)this.release();
    if(this.enabled)return Promise.resolve(true);
    // Calls made in parallel share one activation. A separate cancellation
    // can finish immediately even if the native output switch hasn't settled.
    const attempt=this.activation={};
    const canceled=new Promise(resolve=>{attempt.cancel=()=>resolve(false)});
    const finish=on=>{
      if(this.activation!==attempt)return false;
      this.activation=this.loading=null;return on
    };
    return this.loading=Promise.race([this.#activate(attempt,rapid),canceled]).then(finish,e=>{finish(false);throw e})
  }
  cancelStart(){
    const attempt=this.activation;
    if(!attempt)return false;
    this.activation=this.loading=null;
    attempt.cancel();this.release();return true
  }
  async #activate(attempt,rapid){
    const began=performance.now();
    const stale=()=>this.activation!==attempt||this.closed||this.stage.disposed;
    try{
      if(!this.mix){
        // Source rates are 12 or 16 kHz. A 24 kHz graph preserves their
        // bands and halves the stereo convolution data versus 48 kHz.
        const startup=this.startup=new AudioStartup({context:this.context,volume:.69,
          bytes:640*1024,maxVoices:8,maxStreams:0,budgetMs:1.55,asyncOutput:rapid,asyncSampleRate:24000});
        await startup.start(prepare);
        if(stale())throw Error('Canceled');
        const m=startup.mixer,c=m.context;
        this.asyncOutput=startup.asyncOutput;
        this.startSliceMs=Math.max(this.startSliceMs,startup.maxSliceMs);
        if(!this.asyncOutput&&!('startRendering' in c)){
          await yieldAudioTask();if(stale())throw Error('Canceled')
        }
        this.target=audioTargets(c);
        const tone=this.tone=c.createBiquadFilter();tone.type='lowpass';tone.Q.value=-3;
        tone.connect(m.master);
        for(const group of ['hall','tiles','return']){
          const input=m.bus(group);input.disconnect(m.master);input.connect(tone)
        }
      }else{
        this.mix.pause(false);
        if(!await this.mix.unlock()||stale())throw Error('Canceled')
      }
      const m=this.mix,c=m.context;
      let start=performance.now();
      // Only local events feed the convolver. The underwater bed bypasses
      // both the hall and the filter on sound travelling through the surface.
      this.fx=new ImpulseReturn(c,this.ir,m.bus('tiles'),m.bus('return'));
      this.irMs=performance.now()-start;
      this.startSliceMs=Math.max(this.startSliceMs,this.irMs);
      if(!('startRendering' in c)&&this.irMs>1.55){
        await yieldAudioTask();if(stale())throw Error('Canceled');
        start=performance.now()
      }
      for(const key of ['air','wash','below']){
        this[key]=m.play(key,{group:key==='below'?'deep':'hall',volume:0,loop:true,priority:3})
      }
      this.enabled=true;this.cadence.reset();this.travel=0;this.next=.74;
      this.paused=this.paused||!!this.stage.paused;
      m.pause(this.paused);m.mute(false,.055);
      this.levels(true);
      if(!this.paused)this.splash(outlets[0],.34);
      this.startSliceMs=Math.max(this.startSliceMs,performance.now()-start);
      this.startMs=performance.now()-began;
      return true
    }catch{
      // Old device and preparation callbacks must never close a newer mixer.
      if(this.activation===attempt)this.release();
      return false
    }
  }
  pause(flag=true){
    this.paused=!!flag;this.travel=0;this.cadence.reset();
    if(this.enabled)this.mix.pause(this.paused);
    return this
  }
  hit(key,position,volume,pitch,priority=1){
    return this.mix.play(key,{position,group:'tiles',volume,pitch,priority,probe:false,
      refDistance:key==='drop'?4.2:2.1,rolloff:.56})
  }
  step(material,feet){
    if(!this.active)return null;
    const wet=this.depth>.055,side=this.steps%2?-1:1;
    const p=audioPoint(feet,this.camera,side*.08,.29);
    p.y=wet?0:p.y+.04;
    const pitch=(material==='tile'?1:.86)+side*.037;
    const v=this.hit(wet?'splash':'tile',p,wet?.24:.43,wet?pitch*1.37:pitch,2);
    if(v)this.steps++;
    return v
  }
  splash(position,strength=.72){
    if(!this.active||!unit(strength))return null;
    const v=this.hit('splash',audioPoint(position),unit(strength)*.66,.82+.39*this.rand(),2);
    if(v)this.splashes++;
    return v
  }
  breathe(position){
    if(!this.active)return null;
    const v=this.mix.play('exhale',{position:audioPoint(position),group:'breath',volume:.33,
      pitch:.83+.31*this.rand(),priority:1,probe:false,refDistance:.56,rolloff:.83});
    if(v)this.exhalations++;
    return v
  }
  levels(first=false){
    const m=this.mix,night=Number(this.night);
    const depth=this.depth,sub=.28*this.hearing+.72*Number(this.underwater);
    const wake=smooth(.08,1.9,this.speed)*depth;
    const p=soundProfile({material:'tile',shelter:1,water:depth,underwater:sub},this.profile);
    const level=(key,value)=>{
      const v=this[key];
      v.volume=fadeVoice(v,first?undefined:v.volume,value)
    };
    level('air',(.205-.104*night)*(1-.91*sub));
    level('wash',(.19+.15*depth+.29*wake)*(1-.86*sub));
    level('below',.032*depth+sub*(.42+.18*wake));
    const wet=(.67+.1*night)*(1-.9*sub);
    if(this.target(m.bus('return').gain,wet,first?0:.056,.004))this.returnLevel=wet;
    const high=Math.min(15400,m.context.sampleRate*.46),hz=high*(515/high)**p.occlusion;
    if(this.target(this.tone.frequency,hz,first?0:.044,15))this.hz=hz;
    m.update(this.camera)
  }
  update(dt,{depth=0,hearing=0,night=false,speed=0,underwater=false}={}){
    if(this.closed)return;
    if(this.enabled&&this.mix.closed){this.release();return}
    const crossing=this.underwater!==!!underwater;
    this.depth=unit(depth);this.hearing=unit(hearing);this.night=!!night;
    this.underwater=!!underwater;this.speed=Number.isFinite(speed)?Math.max(0,speed):0;
    if(!this.active)return;
    if(crossing&&!this.underwater)this.mix.stopGroup('breath');
    const seconds=this.cadence.advance(dt,crossing||!(dt>0));
    if(seconds<0)return;
    this.ticks++;
    this.levels();
    if((this.next-=seconds)<=0){
      const p=outlets[Math.floor(this.rand()*outlets.length)];
      if(this.hit('drop',audioPoint(p),.28+.18*this.rand(),.72+.65*this.rand(),0))this.drips++;
      this.next=.86+this.rand()**2*(this.night?2.54:1.75)
    }
    if(this.depth<.63||this.speed<.17)this.travel=0;
    else if((this.travel+=seconds*this.speed)>=1.06){
      this.travel=0;
      const p=audioPoint(this.camera.position,this.camera,this.strokes%2?-.37:.37,.55);
      p.y=this.underwater?p.y-.1:0;
      if(this.hit('splash',p,.14+.095*smooth(.28,1.6,this.speed),.73+.16*this.rand()))this.strokes++
    }
  }
  report(){
    const bank=this.mix?.report(),irBytes=(this.ir?.length??0)*8;
    return {running:this.enabled,paused:this.paused,voices:bank?.voices??0,
      steps:this.steps,splashes:this.splashes,strokes:this.strokes,drips:this.drips,exhalations:this.exhalations,ticks:this.ticks,
      depth:this.depth,hearing:this.hearing,night:this.night,underwater:this.underwater,
      profile:{...this.profile},bytes:(bank?.used??0)+irBytes,room:{processors:+!!this.fx,
        bytes:irBytes,wet:this.returnLevel??0,hz:this.hz??0,seconds:this.ir?.duration??0},
      startMs:this.startMs,startSliceMs:this.startSliceMs,irMs:this.irMs,asyncOutput:this.asyncOutput}
  }
  stop(){if(!this.cancelStart())this.silence()}
  silence(){
    this.enabled=false;
    const m=this.mix;
    if(m&&!m.closed){
      m.mute(true,0);m.stopAll();m.pause(true);
    }
    this.fx?.dispose();this.fx=this.air=this.wash=this.below=null
  }
  release(){
    this.silence();this.tone?.disconnect();this.startup?.dispose();
    this.startup=this.tone=this.target=null
  }
  dispose(){
    if(this.closed)return;
    this.closed=true;if(!this.cancelStart())this.release();
    this.stage=this.camera=this.context=null
  }
}
