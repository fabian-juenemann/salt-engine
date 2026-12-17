// Voyage, original score for a continuous change of scale. All sound comes
// from the seeded modal banks, filtered air and contact models below.
// References for technique only, no imported source, samples or melodies:
// https://github.com/Tonejs/Tone.js/blob/dev/Tone/effect/Reverb.ts (MIT)
// https://github.com/KilledByAPixel/ZzFX/blob/master/ZzFX.js (MIT)
// https://www.w3.org/TR/webaudio/#dom-audioparam-cancelandholdattime
import {Mixer} from '../engine/audio.js';
import {BufferTrack} from '../engine/buffer-track.js';
import {audioTargets} from '../engine/audio-controls.js';
import {prepareAudio} from '../engine/audio-preparation.js';
import {ImpulseReturn,addPartial as partial,modulateLoop,filteredNoise,diffuseImpulse} from '../engine/audio-buffers.js';
import {clamp,lerp,random,smooth,TAU} from '../engine/math.js';

const marks=[0,10,27,38,50,64,79,94,110];
const {sin,cos,exp,min,max,round}=Math;
const hz=midi=>440*2**((midi-69)/12);
const unit=n=>Number.isFinite(n)?clamp(n):0;

// Slightly different vibrato, bow pressure and breath on the two sides.
// Interpolate the slow gesture, keeping its first and last phase identical.
function* breathe(x,sr,ch,choir){
  const delay=a=>sr*(.00093*sin(3*a+.18*ch)+.00021*sin((choir?21:24)*a+1.29*ch)
    +.000081*sin((choir?18:26)*a-.77*ch));
  const pressure=a=>.946+.151*cos(2*a+.41*ch)+.073*sin(5*a+.6*ch);
  yield* modulateLoop(x,delay,pressure)
}
function* held(c,choir,lean){
  const sr=lean?12000:16000,root=choir?50:38,cycles=choir?631:397;
  const n=round(cycles*sr/hz(root)),b=c.createBuffer(2,n,sr);
  const spectrum=choir?
    [[1,.406],[2,.235],[3,.218],[4,.081],[5,.094],[6,.04],[7,.041],[8,.026],[10,.013]]:
    [[1,.527],[2,.25],[3,.159],[4,.093],[5,.056],[6,.031],[8,.021],[9,.017],[12,.01]];
  for(let ch=0;ch<2;ch++){
    const x=b.getChannelData(ch),side=2*ch-1;
    for(const [h,power] of spectrum){
      const step=TAU/n,phase=.33+h*h*.471;
      yield* partial(x,h*cycles*step,power,phase+side*.053*h);
      // The centre survives mono playback. Higher strings spread further.
      if(h<=3||!lean&&h<=5){
        yield* partial(x,(h*cycles+side*h)*step,power*(choir?.28:.12),.3+phase);
        if(choir)yield* partial(x,(h*cycles-side*(h+1))*step,power*.17,1.66-phase)
      }
    }
    yield* breathe(x,sr,ch,choir)
  }
  return b
}

// A glazed tine, a muted wooden hammer and a casting with a prominent
// minor third. The same bell, transposed, becomes a bicycle at the Gate.
function* struck(c,key,lean){
  const bell=key==='bell',felt=key==='felt',sr=lean?16000:22050;
  const root=bell?69:felt?62:74,seconds=bell?5.3:felt?4.7:4.15;
  const b=c.createBuffer(1,round(sr*seconds),sr),x=b.getChannelData(0);
  const modes=bell?[
    [.502,.256,1.67],[1,.43,1.95],[1.194,.127,1.22],[1.512,.175,.99],
    [2.002,.263,.93],[2.017,.09,.75],[2.56,.141,.56],[3.82,.077,.41],[4.29,.039,.19]
  ]:felt?[
    [1,.439,1.57],[1.0021,.171,1.69],[2.001,.262,.89],[1.998,.094,.72],
    [3.004,.173,.63],[4.011,.104,.39],[5.024,.074,.24],[6.033,.053,.155],
    [7.066,.032,.118],[8.102,.021,.132],[9.147,.017,.077]
  ]:[
    [1,.47,1.52],[1.003,.17,1.33],[2,.151,1.06],[2.996,.088,.77],
    [4.024,.036,.26],[5.711,.052,.21],[6.23,.019,.18],[7.49,.018,.091]
  ];
  for(const [ratio,power,life] of modes){
    yield* partial(x,TAU*hz(root)*ratio/sr,power,.41*ratio,1/(life*sr))
  }
  if(felt)yield* partial(x,TAU*112/sr,.213,.24,1/(.045*sr));
  const rng=random(886+root);
  let low=0;
  for(let i=0;i<x.length;i++){
    const t=i/sr;
    if(t<.074){
      low+=.35*(rng()*2-1-low);
      x[i]+=low*(felt?.322:.05)*exp(-t*87)
    }
    x[i]*=smooth(0,felt?.008:.0034,t)*smooth(0,.29,seconds-t);
    if((i&4095)===4095)yield
  }
  return b
}

// Circular filters keep the loop seam continuous. Four broad bands leave
// space around the melody. The wind has no repeating pitched component.
function* air(c,key,lean){
  const heat=key==='heat',street=key==='street',sr=lean?12000:16000;
  const n=round(sr*(heat?4.61:street?5.74:3.71)),b=c.createBuffer(2,n,sr);
  const rng=random(heat?744:street?941:137);
  for(let ch=0;ch<2;ch++){
    const x=b.getChannelData(ch);
    let motion=1;
    const s=16000/sr;
    yield* filteredNoise(x,rng,[.009*s,.039*s,.131*s,.42*s],(i,v,floor,bass,body,soft)=>{
      if(!(i&63)){
        const a=i*TAU/n;
        motion=.9+.118*sin(2*a+.41*ch)+.109*cos(3*a-.34*ch)+.048*sin(7*a+.3)
      }
      const low=bass-floor,mid=body-bass,high=soft-body;
      return motion*(heat?2.45*low+.87*mid+.19*high:
        street?1.13*low+.57*mid+.209*high+.027*(v-soft):
        .36*low+.43*mid+.42*high+.081*(v-soft))
    },1536);
    if(street){
      // A slow rolling wheel and the changing hum heard from the pavement.
      yield* partial(x,TAU*round(82.31*n/sr)/n,.031,.75*ch);
      yield* partial(x,TAU*round(163.9*n/sr)/n,.019,.92*ch)
    }
  }
  return b
}

// Short, non-looping scenes. A soft double pulse is heard at two scales.
// A foot placement has three grains at successively shorter intervals.
function* contact(c,key){
  const durations={pulse:1.04,foot:.104,probe:.204,roll:2.79,wing:1.56};
  const sr=22050,n=round(sr*durations[key]);
  const b=c.createBuffer(1,n,sr),x=b.getChannelData(0),rng=random(n);
  let a=0,low=0,mid=0,pawl=0;
  for(let i=0;i<n;i++){
    const t=i/sr,s=i/n,v=rng()*2-1;
    low+=.077*(v-low);mid+=.46*(v-mid);
    if(key==='pulse'){
      for(let j=0;j<2;j++){
        const dt=j*.222;
        const u=t-dt;
        if(u<0||u>.67)continue;
        const h=dt?93:64;
        const phase=TAU*(h*u+1.23*(1-exp(-49*u)));
        x[i]+=(dt?.43:.69)*smooth(0,.021,u)*exp(-u*(dt?19:10))*
          (sin(phase)+.36*sin(phase*1.94)+.29*low)
      }
    }else if(key==='roll'){
      // Ratchet spacing and pitch slacken as a freewheel passes the listener.
      const close=1/(1+26*(s-.49)**2);
      pawl+=(52-24*s+1.2*sin(31*s))/sr;
      const tap=exp(-26*(pawl%1));
      a+=TAU/sr*(687-67*s+8*sin(43*s));
      const rim=TAU*t*(114-11*s);
      x[i]=close*(.35*low+.106*mid+tap*(.32*(v-low)+.112*sin(a))+
        .091*sin(rim)+.042*sin(2.03*rim))
    }else if(key==='wing'){
      const u=t<.51?t:t<.92?t-.51:t-.92;
      const length=t<.51?.224:t<.92?.152:.33;
      const q=clamp(u/length);
      a+=TAU/sr*((t<.51?1460:t<.92?1780:1260)+574*sin(3.9*q)+46*sin(31*q));
      x[i]=q<1?sin(Math.PI*q)**2*(.49*sin(a)+.11*sin(2.01*a)+.073*mid):0
    }else if(key==='probe'){
      a+=TAU/sr*(2160-1140*s+37*sin(s*18));
      const touch=sin(Math.PI*s)**2;
      x[i]=touch*(.076*sin(a)+.27*(mid-low)+.19*low)+.78*mid*exp(-136*t)
    }else{
      const u=t-.021,w=t-.035;
      const tap=exp(-168*t)+.64*(u>0?exp(-202*u):0)+.33*(w>0?exp(-235*w):0);
      x[i]=tap*(.77*mid+.24*(v-mid)+.17*sin(TAU*t*1260))+
        .21*sin(TAU*t*522)*exp(-87*t)
    }
    x[i]*=smooth(0,key==='foot'?.0012:.004,t)*smooth(0,min(.046,.18*durations[key]),(n-1-i)/sr);
    if((i&2047)===2047)yield
  }
  return b
}

// The three-note question D, A, E leaves a suspended second. The first
// major third is saved for the galactic turn. At the end the same gesture
// descends to D in the short spaces between the ant's steps.
function compile(times,lean){
  const events=[];
  function at(t){
    let k=0;
    while(k<7&&t>=marks[k+1])k++;
    return lerp(times[k],times[k+1],clamp((t-marks[k])/(marks[k+1]-marks[k])))
  }
  function cue(key,t,len,pitch,level,pan,attack,release,bus,loop=false){
    const start=at(t),duration=at(t+len)-start;
    if(duration<=0)return;
    const a=clamp(attack/len,.0001,.87),b=max(a,1-clamp(release/len,.0001,.97));
    events.push({key,start,duration,pitch,gain:level,bus,loop,pan,shape:[a,b],
      offset:loop?((t+.39)*.837+pitch*1.711)%3.29:0})
  }
  function bass(t,len,note,gain,rise,tail){
    cue('bow',t,len,hz(note)/hz(38),gain,0,rise,tail,'music',true)
  }
  function strings(t,len,notes,gain,rise,tail){
    let i=0;
    for(const n of notes){
      if(lean&&i===3)break;
      const pan=[-.24,.26,-.37,.39][i];
      cue('choir',t+i*.096,len-i*.096,hz(n)/hz(50),gain*(.97-.108*i),pan,rise,tail,'music',true);
      i++
    }
  }
  function tine(t,n,gain,pan=0,len=4.2){
    cue('wire',t,len,hz(n)/hz(74),gain*1.17,pan,.009,len*.52,'music')
  }
  function wood(t,n,gain,pan=0,len=4.6){
    cue('felt',t,len,hz(n)/hz(62),gain*1.32,pan,.006,len*.5,'music')
  }
  /** @param {number|[number,number]} pan */
  function air(t,len,gain,pitch,rise,tail,pan=0,key='haze'){
    cue(key,t,len,pitch,gain,pan,rise,tail,'air',true)
  }
  function beat(t,gain,pitch){
    cue('pulse',t,1.04/pitch,pitch,gain,0,.012,.34,'touch')
  }
  function street(t,len,key,gain,pitch,pan){
    cue(key,t,len,pitch,gain,pan,.007,min(len*.42,.63),'city')
  }

  // Empty space. Place each attack between two breaths.
  air(0,5.8,.097,.58,1.05,3,[-.21,.31]);
  bass(.19,10.6,38,.103,4.1,3.8);
  strings(1.48,9.3,[45,52],.055,3.7,3.8);
  tine(1.19,74,.089,-.35);
  tine(4.41,69,.071,.3);
  tine(7.23,76,.093,-.07);
  air(6.6,5.06,.144,.92,3.34,1.61,[.31,-.23]);

  // The Milky Way opens out, widening the register below the question.
  bass(8.9,10.2,35,.159,2.4,4);
  strings(9.07,9.86,[50,57,64,66],.106,2.72,4.28);
  wood(11.04,62,.123,-.15);
  wood(13.71,57,.114,.11);
  wood(15.27,64,.126,.05);
  bass(15.3,9.18,31,.167,3.3,3.1);
  strings(15.84,8.64,[47,54,62,69],.094,3,3.18);
  tine(17.92,78,.087,.32);
  wood(18.14,66,.11,-.16);
  air(17.9,6.42,.101,.71,2.63,3.54,[-.16,.19]);
  tine(21.86,76,.078,-.23);
  bass(21.34,6.8,33,.141,2.28,3.29);
  strings(21.64,6.56,[52,59,61],.082,1.87,3.76);
  tine(23.62,73,.071,.15);
  air(23.57,4.12,.154,1.36,2.91,1.17,[.55,-.56]);

  // A low pulse in the planetary dark, then a short withdrawal of air.
  beat(27.29,.19,.68);
  bass(27.21,10.87,28,.181,2.41,3.35);
  strings(28.44,9.12,[47,54,57],.075,3.71,2.52);
  wood(29.08,64,.104,.21);
  wood(32.83,59,.093,-.19);
  air(30.87,3.13,.089,1.26,1.37,1.68,[-.47,.49]);
  tine(35.11,78,.075,.27);
  beat(35.66,.141,.87);
  air(34.56,6,.232,.67,4.67,1.24,[-.09,.21],'heat');

  // Star grazing. Weight arrives before the upper chord. At the limb
  // let the entire spectrum fall away for a moment before the blue Earth.
  bass(36.53,7.87,33,.201,3.3,2.33);
  strings(37.51,7.56,[45,52,59,62],.126,2.67,3.2);
  air(37.47,6.13,.218,1.25,4.48,1.54,[.51,-.47]);
  beat(39.58,.294,.73);
  wood(40.03,57,.143,-.05);
  bass(40.94,8.01,26,.238,2.53,3.49);
  bass(41.16,7.28,38,.145,3.31,2.9);
  strings(41.21,7.94,[50,57,64,66],.142,3.52,3.42);
  if(!lean)strings(42.4,5.73,[69,81],.051,2.38,2.72);
  air(40.16,8.84,.39,.81,4.59,3.74,0,'heat');
  air(42.54,5.68,.189,.89,2.6,2.83,[-.36,.41]);
  tine(43.93,76,.126,.22);
  beat(44.51,.302,.62);
  tine(45.41,78,.081,-.22,3.19);

  // The distant instrument becomes a felt hammer in a smaller room.
  wood(49.83,62,.171,-.08);
  bass(50.18,9.68,31,.137,2.54,4.1);
  strings(50.47,9.31,[47,54,57],.094,2.19,3.47);
  wood(52.57,57,.123,.16);
  wood(54.18,64,.151,-.12);
  tine(55.84,81,.046,.33);
  bass(56.24,7.76,30,.138,2.69,3.62);
  strings(56.54,7.8,[45,50,57,64],.083,2.49,3.36);
  wood(56.75,66,.144,.08);
  wood(59.61,62,.109,-.13);
  tine(61.27,76,.064,.23);
  air(59.97,9.34,.192,.73,4.49,4.13,[-.35,.27]);

  // Cloud passage, ragged little gusts, then the first terrestrial sounds.
  bass(62.14,8.45,35,.112,2.47,3.48);
  strings(62.91,8.36,[47,54,62],.073,3.2,3.67);
  air(63.49,5.12,.213,1.14,2.14,2.65,[.58,-.38]);
  air(66.87,6.72,.171,.56,2.28,4.23,[-.33,.16],'heat');
  wood(67.59,57,.124,.12);
  wood(70.01,59,.109,-.16);
  strings(69.54,9.27,[43,50,59],.074,2.98,4.12);
  air(70.85,8.51,.137,.97,2.97,4.13,[.08,-.41]);
  street(73.49,1.8,'wing',.058,.93,[.41,.2]);
  wood(74.34,64,.101,.08);
  wood(77.39,62,.094,-.13);

  // A bell across the square answers the bicycle. Keep pauses between
  // moving sources so the air around the buildings remains intelligible.
  cue('street',74.52,10.81,1,.203,[-.27,.05],4.79,4.12,'city',true);
  street(77.29,3.54,'roll',.216,.76,[.53,-.42]);
  street(79.53,5.91,'bell',.154,hz(62)/hz(69),-.27);
  strings(78.71,11.28,[38,45,54],.053,4.7,5.43);
  street(81.67,2.76,'roll',.414,1.01,[-.76,.71]);
  street(82.57,1.24,'bell',.086,2.73,-.23);
  street(82.83,1.06,'bell',.063,2.75,.13);
  cue('street',82.61,14.01,.86,.209,[.13,-.11],4.47,6.24,'city',true);
  street(84.63,5.74,'bell',.111,hz(57)/hz(69),-.27);
  street(86.7,1.47,'wing',.066,1.11,[.41,.31]);
  air(85.09,6.1,.081,.67,2.4,3.38,[.39,-.14]);
  street(89.14,3.54,'roll',.204,.79,[.64,-.62]);
  wood(90.78,62,.093,.05);
  cue('street',91.14,15.92,.67,.156,0,3.25,7.1,'city',true);

  // Macro. Alternating tripod contacts scatter across the stereo field.
  // Stop, reach, listen and move again. No metronome under the last note.
  const rng=random(1151);
  for(const [a,b,x,y] of [[95.03,97.61,-.43,-.24],[98.63,101.33,-.24,.09],
    [102.81,103.66,.09,.16],[104.92,106.27,.16,.28],[107.36,108.18,.28,.34]]){
    let sign=1;
    for(let t=a;t<b;t+=.138+.127*rng()){
      const q=(t-a)/(b-a);
      const volume=(.22+.14*rng())*lerp(.59,1,smooth(95,99,t));
      cue('foot',t,.11,.82+.42*rng(),volume,lerp(x,y,q)+.076*sign,.001,.038,'touch');
      sign=-sign
    }
  }
  for(const [t,p,level] of [[97.83,-.25,.176],[98.06,-.31,.11],[101.78,.11,.162],
    [102.49,.18,.107],[104.09,.23,.19],[106.63,.32,.117]]){
    cue('probe',t,.238,.74+.49*rng(),level,p,.002,.058,'touch')
  }
  strings(94.71,11.57,[50,57],.039,4.17,5.76);
  beat(96.48,.142,1.22);beat(98.74,.191,1.16);
  beat(100.42,.178,1.21);beat(102.26,.144,1.19);beat(104.83,.109,1.23);
  tine(96.57,74,.067,-.12);
  wood(99.53,69,.086,.16,3.46);
  tine(102.58,76,.077,.19);
  wood(105.41,62,.12,-.06,4.47);
  tine(106.39,74,.057,.05,3.42);
  return events.sort((a,b)=>a.start-b.start)
}

// Construct the PCM once, in small units. The voices use start(when, offset)
// because they have to land on the audio clock between two rendered frames.
// Salt owns the group routing, master fade, mute and context unlock.
function* orchestra(c,lean,clips){
  for(const key of ['bow','choir'])clips.set(key,yield* held(c,key==='choir',lean));
  for(const key of ['wire','felt','bell'])clips.set(key,yield* struck(c,key,lean));
  for(const key of ['haze','heat','street'])clips.set(key,yield* air(c,key,lean));
  for(const key of ['pulse','foot','probe','roll','wing'])clips.set(key,yield* contact(c,key));
  return yield* diffuseImpulse(c,{seconds:lean?.94:2.46,seed:19371,
    taps:[[.038,.226],[.069,-.186],[.115,.141],[.171,.091]]})
}
function tone(c,kind,hz){
  const f=c.createBiquadFilter();
  f.type=kind;f.frequency.value=hz;f.Q.value=-.9;
  return f
}
function output(c){
  const comp=c.createDynamicsCompressor(),gate=c.createGain();
  comp.threshold.value=-14;comp.knee.value=9;comp.ratio.value=3.35;
  comp.attack.value=.012;comp.release.value=.28;
  gate.gain.value=0;
  comp.connect(gate).connect(c.destination);
  return {comp,gate}
}
function connect(m,ir){
  const c=m.context,music=m.bus('music'),city=tone(c,'lowpass',5000);
  const air=tone(c,'highpass',34),facade=c.createGain();
  facade.gain.value=.29;city.connect(facade);
  const hall=new ImpulseReturn(c,ir,[music,facade],m.bus('space'));
  city.connect(m.bus('city'));air.connect(m.bus('air'));
  return {music,city,air,hall,facade,touch:m.bus('touch')}
}
function positions(times){
  if(!times||times.length!==marks.length||times[0]!==0)throw RangeError('Expected eight timed chapters starting at zero');
  const copy=Array.from(times);
  for(let i=1;i<copy.length;i++){
    if(!Number.isFinite(copy[i])||copy[i]<=copy[i-1])throw RangeError('Chapter times must increase')
  }
  return copy
}
function balance(frame,times,time,w){
  let k=0;
  while(k<7&&time>=times[k+1])k++;
  let sum=0;
  for(let i=0;i<8;i++){
    const v=unit(frame.weights?.[i]);
    sum+=v;w[i]=v
  }
  if(sum>0){
    for(let i=0;i<8;i++)w[i]/=sum
  }else{
    w[k]=1;
    for(let j=max(1,k);j<=min(7,k+1);j++){
      const span=min(2.6,.18*(times[j]-times[j-1]),.18*(times[j+1]-times[j]));
      if(Math.abs(time-times[j])>=span)continue;
      w[j]=smooth(times[j]-span,times[j]+span,time);w[j-1]=1-w[j]
    }
  }
  return k
}
function levels(rig,initial){
  const {mix,graph,target,reducedMotion:quiet,weights:w}=rig;
  const space=w[0]+w[1]+w[2]+w[3];
  const open=space+.6*w[4]+.35*w[5];
  const street=w[6]+.38*w[5],tiny=w[7];
  const fade=initial?0:.118;
  target(mix.bus('space').gain,.113+.34*open+.086*street,fade);
  target(graph.music.gain,(.98+.09*w[4]-.11*tiny)*(quiet?.88:1),fade);
  target(mix.bus('air').gain,(.85+.22*w[3]+.25*w[5])*(quiet?.55:1),fade);
  target(mix.bus('city').gain,.41+.56*street-.19*tiny,fade);
  target(graph.city.frequency,min(rig.mix.context.sampleRate*.48,484+4890*street+1510*w[5]),fade);
  target(graph.touch.gain,(.84+.23*tiny)*(quiet?.58:1),fade)
}

// Construct without starting a device. Call enable() from the sound button,
// then update({time}) every frame. A chapter index and its local progress
// may supply the clock instead. Weights can follow overlapping visual cuts.
// The optional supplied context, including an offline one, stays caller-owned.
export class VoyageSound{
  constructor({times=marks,lean=false,reducedMotion=undefined,context=undefined,volume=.81}={}){
    this.times=positions(times);
    this.duration=this.times[8];this.lean=!!lean;
    this.reducedMotion=!!(reducedMotion??globalThis.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches);
    this.context=context;this.owns=!context;this.volume=unit(volume);
    this.events=compile(this.times,this.lean);this.clips=new Map();
    /** @type {ReadonlySet<import('../engine/buffer-track.js').BufferTrackVoice>} */
    this.voices=new Set();
    this.time=this.chapter=this.progress=0;this.rate=1;
    this.weights=new Float64Array(8);this.weights[0]=1;
    this.running=this.paused=this.muted=this.closed=false;
    this.startSliceMs=this.startMs=this.bytes=0;
    this.frame={};this.track=this.mix=this.out=this.graph=this.loading=null
  }
  get active(){return this.running&&this.track.active}
  get still(){return this.track?.still??false}
  get ticks(){return this.track?.ticks??0}
  get seeks(){return this.track?.seeks??0}
  get scheduled(){return this.track?.scheduled??0}
  get peakVoices(){return this.track?.peakVoices??0}
  enable(){
    if(this.closed)return Promise.resolve(false);
    if(this.loading)return this.loading;
    if(this.running&&this.mix.closed)this.release();
    if(this.running){
      this.mute(false);
      return this.mix.unlock().catch(()=>false)
    }
    this.muted=false;
    const canceled=new Promise(resolve=>{this.cancel=()=>resolve(false)});
    this.loading=Promise.race([this.open(),canceled]).finally(()=>{this.loading=this.cancel=null});
    return this.loading
  }
  async open(){
    const began=performance.now();
    try{
      // Unlock before any yield so browser activation belongs to the gesture.
      const c=this.context??=new AudioContext({latencyHint:'interactive'});
      const out=this.out=output(c);
      const mix=this.mix=new Mixer({context:c,output:out.comp,volume:this.volume,
        maxStreams:0,bytes:0,scaledGroups:[],wetGroups:[]});
      if(!await mix.unlock()||this.closed){this.release();return false}
      const controller=this.preparing=new AbortController();
      const {value:ir,maxSliceMs}=await prepareAudio(orchestra(c,this.lean,this.clips),
        {budgetMs:2.2,offline:mix.offline,signal:controller.signal});
      this.preparing=null;
      if(this.closed||mix.closed){this.release();return false}
      this.startSliceMs=max(this.startSliceMs,maxSliceMs);
      this.graph=connect(mix,ir);this.target=audioTargets(c,{linear:true});
      this.bytes=ir.length*8;
      for(const b of this.clips.values())this.bytes+=b.length*b.numberOfChannels*4;
      const {music,city,air,touch}=this.graph;
      this.track=new BufferTrack(c,this.events,{
        clips:this.clips,routes:{music,city,air,touch},gate:this.out.gate.gain,duration:this.duration,
        fadeOut:1.14,offlineRelease:1.13,onTick:(_now,initial)=>levels(this,initial),
        onReset:()=>this.graph.hall.reset()
      });
      this.voices=this.track.voices;
      this.running=true;this.startMs=performance.now()-began;
      if(this.muted)mix.mute(true,0);
      this.pump(true);return true
    }catch{
      this.release();return false
    }
  }
  update(input={}){
    if(this.closed)return this;
    const f=typeof input==='number'?{time:input}:input??{};
    const k=f.chapter,old=this.time;
    let t=Number.isFinite(f.time)?f.time:old;
    if(Number.isInteger(k)&&k>=0&&k<8&&Number.isFinite(f.progress))
      t=lerp(this.times[k],this.times[k+1],unit(f.progress));
    this.time=clamp(t,0,this.duration);
    const j=this.chapter=balance(f,this.times,this.time,this.weights);
    this.progress=clamp((this.time-this.times[j])/(this.times[j+1]-this.times[j]));
    if(Number.isFinite(f.rate))this.rate=max(0,f.rate);
    if(f.reducedMotion!=null)this.reducedMotion=!!f.reducedMotion;
    if(f.paused!=null)this.paused=!!f.paused;
    this.pump();
    return this
  }
  seek(time){
    if(this.closed)return this;
    this.track?.cut();
    return this.update(time)
  }
  pause(flag=true){
    if(this.closed||this.paused===!!flag)return this;
    this.paused=!!flag;
    if(this.running){
      this.pump(true)
    }
    return this
  }
  mute(flag=true){
    if(this.closed||this.muted===!!flag)return this;
    this.muted=!!flag;
    if(this.running&&!this.mix.closed){
      this.mix.mute(this.muted,this.muted?.038:.084);
      this.pump(true)
    }
    return this
  }
  pump(force=false){
    if(!this.running)return;
    if(this.mix.closed){this.release();return}
    const f=this.frame;
    f.rate=this.rate;f.paused=this.paused;f.muted=this.muted;
    f.spread=this.reducedMotion?.36:1;f.force=force;
    this.track.update(this.time,f)
  }
  report(){
    return {running:this.running,active:this.active,paused:this.paused,muted:this.muted,closed:this.closed,
      state:this.context?.state??(this.closed?'closed':'idle'),time:this.time,rate:this.rate,
      chapter:this.chapter,progress:this.progress,weights:Array.from(this.weights),
      voices:this.voices.size,peakVoices:this.peakVoices,assets:this.clips.size,bytes:this.bytes,
      ticks:this.ticks,scheduled:this.scheduled,seeks:this.seeks,startMs:this.startMs,startSliceMs:this.startSliceMs}
  }
  release(){
    this.preparing?.abort();this.preparing=null;
    this.running=false;this.track?.dispose();this.track=null;
    this.clips.clear();this.bytes=0;
    this.graph?.hall.dispose();
    if(this.graph)for(const key of ['city','air','facade'])this.graph[key].disconnect();
    this.mix?.dispose();this.out?.comp.disconnect();this.out?.gate.disconnect();
    this.target=this.mix=this.graph=this.out=null;
    if(this.owns&&this.context){
      if(this.context.state!=='closed')this.context.close().catch(()=>{});
      this.context=null
    }
  }
  dispose(){
    if(this.closed)return;
    this.closed=true;this.cancel?.();this.release();this.context=null
  }
}
