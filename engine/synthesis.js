// Tone rendering adapted and changed from Frank Force's ZzFX.js, MIT.
// Copyright (c) 2019 Frank Force. https://github.com/KilledByAPixel/ZzFX
// Named envelopes, seeded modulation and a bounded echo. The caller owns playback.
import {TAU,MiB,random} from './math.js';

function range(n,min=0,max=1){
  if(!Number.isFinite(n)||n<min||n>max)throw RangeError('Sound parameter out of range');
  return n
}
function integer(n,min,max){
  if(!Number.isSafeInteger(n))throw RangeError('Expected an integer sound parameter');
  return range(n,min,max)
}
const pole=(hz,rate)=>-Math.expm1(-TAU*hz/rate);

// ZzFX buildSamples adapted to a sine or triangle, Hz endpoints and seconds.
function tone({frequency=440,endFrequency=frequency,wave='sine',attack=.006,decay=.07,
  sustain=.045,sustainLevel=.34,release=.24,jitter=0,echo=0},rate){
  const hz=range(frequency,12,rate*.45),end=range(endFrequency,12,rate*.45);
  if(wave!=='sine'&&wave!=='triangle')throw RangeError('Unknown waveform');
  const a=Math.max(9,Math.ceil(range(attack,0,3)*rate)),d=Math.max(9,Math.round(range(decay,0,3)*rate));
  const s=a+d+Math.round(range(sustain,0,6)*rate),total=s+Math.ceil(range(release,.002,4)*rate);
  const delay=Math.round(range(echo,0,1)*rate);
  range(jitter);const hold=range(sustainLevel);
  return {length:total+delay,draw([out],rand){
    let phase=0;
    for(let i=0;i<total;i++){
      const env=i<a?i/a:i<a+d?1-(1-hold)*(i-a)/d:i<s?hold:hold*(total-1-i)/(total-s);
      const sample=wave==='sine'?Math.sin(TAU*phase):1-4*Math.abs(phase-Math.round(phase));
      out[i]=.62*sample*env;
      const f=hz+(end-hz)*i/total;
      phase+=Math.min(.48,f/rate*(1+jitter*(2*rand()-1)))
    }
    if(delay)for(let i=delay;i<out.length;i++){
      out[i]+=out[i-delay]*.36*Math.min(1,(out.length-1-i)/delay)
    }
  }}
}

// Fundamental Hz, decay seconds, friction and modal frequency ratios.
const bodies={
  wood:[370,.30,.23,[1,1.63,2.77,4.14]],
  glass:[1220,1.40,.07,[1,2.09,2.93,4.22]],
  metal:[590,1.22,.13,[1,1.42,2.91,4.60]],
  stone:[760,.18,.47,[1,1.36,1.92,3.54]],
  cloth:[190,.21,.94,[1,1.64]]
};
function ring(out,rate,at,hz,seconds,modes,amount,attack){
  const n=Math.min(out.length-at,Math.ceil(rate*seconds));
  for(let mode=0;mode<modes.length;mode++){
    const f=hz*modes[mode];
    if(f>rate*.45)continue;
    const w=TAU*f/rate,c=2*Math.cos(w);
    const fall=Math.exp(-(6.9+mode*3)/n),rise=Math.max(2,rate*attack);
    let value=0,previous=-Math.sin(w),amp=amount/(1+mode*1.35);
    // A two-sample oscillator avoids a trigonometric call per sample and mode.
    for(let i=0;i<n;i++){
      out[at+i]+=value*amp*Math.min(1,i/rise);
      const next=c*value-previous;previous=value;value=next;amp*=fall
    }
  }
}
function contact({material='wood',size=1,strength=.65},rate){
  if(!Object.hasOwn(bodies,material))throw RangeError('Unknown contact material');
  const [hz,time,friction,modes]=bodies[material];
  const seconds=time*Math.sqrt(range(size,.5,2)),length=Math.ceil(seconds*rate);
  const gain=.64*range(strength);
  return {length,draw([out],rand){
    const freq=hz/size*(.97+.06*rand());
    ring(out,rate,0,freq,seconds,modes,gain*(1-friction),.00055);
    const soft=material==='cloth',speed=pole(soft?1800:2200+3600*strength,rate);
    const fade=Math.exp(-6.9/(rate*(soft?seconds:.048)));
    let low=0,g=friction*gain;
    for(let i=0;i<length;i++){
      low+=(rand()*2-1-low)*speed;
      out[i]+=low*g*Math.min(1,i/(rate*(soft?.016:.00055)));g*=fade
    }
  }}
}
function cue({notes=[60,64,67,72],bpm=108,beats=.5,voice='pluck'},rate){
  if(!Array.isArray(notes)||notes.length<1||notes.length>24)throw RangeError('Expected 1 to 24 cue steps');
  const events=[];
  for(let i=0;i<notes.length;i++)if(notes[i]!==null){
    const chord=Array.isArray(notes[i])?notes[i]:[notes[i]];
    if(!chord.length||chord.length>4)throw RangeError('Expected 1 to 4 chord tones');
    for(const n of chord){
      const hz=440*2**((integer(n,24,108)-69)/12);
      if(hz>rate*.45)throw RangeError('Cue note exceeds available bandwidth');
      events.push({i,hz,gain:.38/Math.sqrt(chord.length)})
    }
  }
  if(voice!=='bell'&&voice!=='pluck')throw RangeError('Unknown cue voice');
  const step=rate*60*range(beats,.125,4)/range(bpm,36,240);
  const bell=voice==='bell',seconds=bell?1.5:1.04,modes=bell?[1,2.01,2.77,4.12]:[1,2.002,3.01,4.02];
  return {length:Math.ceil((notes.length-1)*step+seconds*rate),draw([out]){
    for(const {i,hz,gain} of events)ring(out,rate,Math.round(i*step),hz,seconds,modes,gain,bell?.009:.004)
  }}
}

// A single contact or a wrapped grain in a continuous stereo loop.
function grain(channels,rate,rand,at,drop,amp,pitch=1){
  const count=Math.floor(rate*(drop?.045+.073*rand():.015+.052*rand()));
  const fall=Math.exp(-8/count),pan=rand(),left=Math.sqrt(1-pan),right=Math.sqrt(pan);
  const hz=pitch*((drop?610:1450)+(drop?1100:1380)*rand()),speed=pole(drop?2200:3900,rate);
  const [a,b]=channels;
  let phase=0,low=0;
  for(let i=0;i<count;i++){
    low+=speed*(2*rand()-1-low);
    const wave=low*(drop?.78:1)+Math.sin(phase)*(drop?.26:.12);
    const v=amp*wave*Math.min(1,i/(rate*(drop?.0011:.00042)),(count-i-1)/8);
    phase+=TAU*hz/rate*(drop?1+.72*i/count:1-.53*i/count);
    const j=(i+at)%a.length;
    if(b){a[j]+=v*left;b[j]+=v*right}else a[j]+=v;
    amp*=fall
  }
}
function ember({strength=.65},rate){
  const gain=range(strength);
  return {length:Math.ceil(.16*rate),draw(channels,rand){
    grain(channels,rate,rand,0,false,gain);
    grain(channels,rate,rand,Math.floor((.023+.060*rand())*rate),false,gain*.46)
  }}
}
function splash({strength=.65},rate){
  const gain=range(strength),length=Math.ceil(rate*.54);
  return {length,draw(channels,rand){
    const out=channels[0],poleA=pole(450,rate),poleB=pole(2700,rate);
    let wave=0,spray=0;
    for(let i=0;i<length;i++){
      const t=i/rate,x=2*rand()-1;
      wave+=poleA*(x-wave);spray+=poleB*(x-spray);
      out[i]=gain*Math.min(1,t/.015)*(wave*Math.exp(-12*t)+.64*(spray-wave)*Math.exp(-20*t))
    }
    for(let i=0;i<16;i++){
      const t=rand()**2;
      grain(channels,rate,rand,Math.floor(t*.39*rate),true,gain*(.59-.44*t),.46+.47*rand())
    }
  }}
}
function ambience({kind,seconds=4,density=.5},rate){
  const length=Math.ceil(range(seconds,.5,12)*rate),wind=kind==='wind',rain=kind==='rain',water=kind==='water';
  range(density);
  return {length,loop:true,draw(channels,rand){
    const [left,right]=channels;
    for(let i=0;i<length;i++){
      const common=.70*(rand()-.5);
      left[i]=common+1.30*(rand()-.5);right[i]=common+1.30*(rand()-.5)
    }
    const a=pole(38,rate),b=pole(210,rate),c=pole(1100,rate),d=pole(4200,rate);
    const gain=(.54+.72*density)*Math.sqrt(rate/24000);
    const start=TAU*rand(),swell=TAU*rand();
    for(let ch=0;ch<2;ch++){
      const data=channels[ch];
      let bass=0,body=0,mid=0,air=0;
      // Prime the filters from the end of the same circular noise field.
      for(let i=-Math.floor(rate*.12);i<length;i++){
        const x=data[i<0?length+i:i];
        bass+=a*(x-bass);body+=b*(x-body);mid+=c*(x-mid);air+=d*(x-air);
        if(i<0)continue;
        const t=TAU*i/length,drift=.74+.17*Math.sin(t+start+ch*.36)+.09*Math.sin(t*3+swell);
        const low=body-bass,high=air-mid;
        const sample=wind?low*1.18+(mid-body)*.24*drift+high*.039*drift:
          rain?low*.34+(mid-body)*.18+high*.21+(x-air)*.052:
          water?low*.58+(mid-body)*.20+high*.066:
            low*.74+(mid-body)*.12+high*.054;
        data[i]=gain*sample*(wind?drift*drift:.79+.21*drift)
      }
    }
    if(wind)return;
    const count=Math.round(seconds*density*(rain?96:water?22:32));
    for(let i=0;i<count;i++){
      const at=Math.floor(rand()*length),gain=(rain?.36:.70)*(.16+.84*rand()**3);
      grain(channels,rate,rand,at,rain||water,gain,water?.46:1);
      if(kind==='fire'&&rand()<.46)grain(channels,rate,rand,at+Math.round(.023*rate),false,gain*.47)
    }
  }}
}

function plan(recipe){
  const sampleRate=integer(recipe.sampleRate??24000,8000,96000);
  const seed=integer(recipe.seed??42,-2147483648,4294967295),volume=range(recipe.volume??.65);
  let recipeFn;
  switch(recipe.kind){
    case 'tone':recipeFn=tone;break;
    case 'contact':recipeFn=contact;break;
    case 'cue':recipeFn=cue;break;
    case 'ember':recipeFn=ember;break;
    case 'splash':recipeFn=splash;break;
    case 'rain':case 'wind':case 'fire':case 'water':recipeFn=ambience;break;
    default:throw RangeError('Unknown sound kind')
  }
  const {length,loop=false,draw}=recipeFn(recipe,sampleRate);
  const numberOfChannels=loop?2:1,bytes=length*numberOfChannels*4;
  if(length>12*sampleRate||bytes>range(recipe.bytes??8*MiB,1,16*MiB))throw RangeError('Sound exceeds duration or PCM budget');
  return {seed,volume,draw,info:{length,sampleRate,numberOfChannels,bytes,duration:length/sampleRate,loop}}
}
export function soundInfo(recipe){return plan(recipe).info}

export function synthesize(context,recipe){
  const p=plan(recipe),{length,sampleRate,numberOfChannels}=p.info;
  const buffer=context.createBuffer(numberOfChannels,length,sampleRate);
  const channels=Array.from({length:numberOfChannels},(_,i)=>buffer.getChannelData(i));
  fill(p,channels);return buffer
}
export function renderSound(recipe){
  const p=plan(recipe),{length,numberOfChannels}=p.info;
  const channels=Array.from({length:numberOfChannels},()=>new Float32Array(length));
  fill(p,channels);return {...p.info,channels}
}
function fill({draw,seed,volume,info:{length,loop}},channels){
  if(!volume)return;
  draw(channels,random(seed));
  let peak=0;
  for(const a of channels){
    if(!loop){
      a[0]=a[length-1]=0;
      for(let i=1;i<Math.min(32,length);i++)a[length-1-i]*=i/32
    }
    for(let i=0;i<length;i++)peak=Math.max(peak,Math.abs(a[i]))
  }
  const gain=volume*.88/Math.max(.88,peak);
  for(const a of channels)for(let i=0;i<length;i++)a[i]*=gain;
}
