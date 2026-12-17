import {SpatialInstrument} from '../engine/spatial-instrument.js';
import {stringBuffer} from '../engine/string-voice.js';

export const names=['C4','D4','E4','G4','A4','C5','D5','E5'];
export const ratios=[0,2,4,7,9,12,14,16].map(n=>2**(n/12)),base=440*2**(-9/12);

// Original score. An eight-beat rising phrase hands off to the other side.
// Pitches on the lower soundboard are offsets from C3. Play the small
// answers halfway between strokes, with space after the last cadence.
export const melody=[
  0,3,5,4,2,3,6,1, 0,4,7,5,3,2,1,3,
  4,5,6,7,5,3,4,2, 1,3,4,6,5,2,1,0
];
const roots=[0,-3,-5,2,-3,4,-5,0];
const replies=new Map([[2,6],[5,4],[7,2],[9,5],[12,4],[15,2],[18,5],[20,6],[22,3],[24,0],[26,5],[28,3]]);
export function answer(beat){return replies.get(beat%melody.length)}

export const hall={size:[9.6,6.8,19.5],listener:[.5,.1,.18],material:'wood',seed:20,
  surfaces:{floor:'tile',front:'curtain',ceiling:'brick',back:'metal'},maxSeconds:2.22};
export const lake={size:[14,8,22],listener:[.5,.08,.23],material:'open',seed:108,
  surfaces:{floor:'tile',left:'wood',right:'wood'},maxSeconds:.68};

// The dry bank stays below one MiB, including the two quiet resonances.
export const pcmCap=1048576;
const common={frequency:base,sampleRate:20000};
export const timbres={
  gut:{...common,brightness:.36,position:.34,detune:3.2,seed:739,friction:.048,seconds:3,decay:2.85},
  silk:{...common,brightness:.63,position:.18,detune:-3.1,seed:214},
  wire:{...common,brightness:.88,position:.095,detune:2.4,seed:785,friction:.14,seconds:2.4,decay:2.15},
  board:{frequency:base/2,brightness:.24,position:.24,detune:3.6,
    friction:.034,seconds:3.45,decay:3.34,sampleRate:16000,seed:229}
};
export const air={kind:'tone',frequency:base/4,wave:'sine',
  attack:.075,decay:.43,sustain:.78,sustainLevel:.45,release:1.55,volume:.64,sampleRate:12000};
export function wireAt(y){return y<.39?'gut':y>.66?'wire':'silk'}
export function wetGain(open){return open?.047:.205}

// Create the context from the opt-in gesture. Direct voices and reflections
// feed the same limiter and the two readouts are measured after compression.
export function soundRig(level,obstruction,outside,binaural){
  const bus=new SpatialInstrument({volume:level,binaural,meters:true,idleAfter:.4,
    maxVoices:10,bytes:pcmCap,obstruction,maxProbes:4,probeInterval:.045,
    rooms:{vault:{...hall,wet:wetGain(false)},lake:{...lake,wet:wetGain(true)}}});
  const space=(open,time)=>bus.enter(open?'lake':'vault',time);
  try{
    bus.register(timbres,{render:stringBuffer}).register({air});
    space(outside,0)
  }catch(error){bus.dispose();throw error}
  const low=[-1.42,.41,-.35],right=[1.42,.41,-.35];
  function bass(beat){
    const bar=(beat>>2)%roots.length,position=bar&1?right:low,pitch=2**(roots[bar]/12);
    bus.play('board',{group:'score',position,pitch,volume:.3,priority:.2,refDistance:1.84});
    bus.play('air',{group:'score',pitch,volume:.21,priority:.1})
  }
  function play(i,position,y,late,isAnswer=false){
    return bus.play(wireAt(y),{pitch:ratios[i],position,late,refDistance:1.55,rolloff:.72,
      group:isAnswer?'score':'sfx',priority:isAnswer?.38:1,
      volume:isAnswer?.31:.67+.26*y,occlusion:obstruction(null,position)})
  }
  return {bus,play,bass,space}
}
