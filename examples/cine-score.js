import {synthesize,soundInfo} from '../engine/synthesis.js';
import {TAU} from '../engine/math.js';
import {registerSounds} from '../engine/audio-preparation.js';

const sampleRate=16000;
/** @type {import('../engine/synthesis.js').CueRecipe} */
const music={kind:'cue',sampleRate,notes:[[57,64],76,81,null,79,76,[64,69]],bpm:88,beats:.5,voice:'bell',volume:.96};
const duration=soundInfo(music).duration;
export function carillon(at,pitch,volume){
  return {at,sound:'chime',duration:duration/pitch,options:{pitch,volume,priority:2}}
}

// A pair of alternating wooden detents, an overtone and a soft fifth.
// Whole periods inside the loop prevent a click. This bed follows the
// local time envelope while the Director keeps the tune on film time.
function escapement(ctx){
  const n=sampleRate*2.5;
  const audio=ctx.createBuffer(1,n,sampleRate);
  const out=audio.getChannelData(0);
  for(let i=0;i<n;i++){
    const t=TAU*i/n;
    out[i]=(.069+.023*Math.sin(t))*Math.sin(275*t)+.049*Math.sin(412*t)+.029*Math.sin(551*t)
  }
  for(let i=0;i<4;i++){
    const tap=synthesize(ctx,{kind:'contact',material:'wood',strength:.8,seed:55+i,
      size:i%2?.54:.73,sampleRate,volume:.77}).getChannelData(0);
    const start=i*n/4;
    for(let j=0;j<tap.length;j++){
      out[start+j]+=tap[j];
      out[start+530+j]+=.34*tap[j]
    }
  }
  return audio
}

// Built once in the consent gesture. The six retained buffers total less
// than one MiB, including the two stereo air effects.
export function score(ctx,mix){
  registerSounds(mix,{
    wind:{kind:'wind',seconds:2.3,volume:.9,density:.84},
    brake:{kind:'contact',material:'metal',size:1.3,volume:.86,strength:.64},
    contact:{kind:'contact',material:'stone',size:1.86,volume:.84,strength:.95},
    chime:music
  },{defaults:{sampleRate}});
  mix.add('clock',escapement(ctx));
  const pulse=synthesize(ctx,{kind:'wind',sampleRate,seconds:1.35,density:1,volume:1,seed:75});
  for(let i=0;i<pulse.numberOfChannels;i++){
    const data=pulse.getChannelData(i);
    for(let j=0;j<data.length;j++)data[j]*=Math.sin(Math.PI*j/data.length)
  }
  mix.add('pressure',pulse).environment(.29,0)
}
