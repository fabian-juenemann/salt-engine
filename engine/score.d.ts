import type {SoundRecipe,SoundPCM} from './synthesis.js';
import type {SoundLibrary} from './sound-library.js';

export type ScorePoint=readonly [number,number,number]|Float32Array|Float64Array;
export interface ScoreKey {
  /** Time in local seconds from the beginning of this cue. */
  time:number;
  gain?:number;
  pan?:number;
  /** World position, or world-space offset when following a target. */
  at?:ScorePoint;
}
export type ScoreCue=({sound:string;synth?:never}|{synth:SoundRecipe;sound?:never})&
  ({time?:number;beat?:never}|{beat:number;time?:never})&{
    id?:string;
    /** Maximum length in scene seconds. */
    duration?:number;
    /** Starting point in source seconds. */
    offset?:number;
    /** Source seconds played per scene second, 0.125 to 4. */
    pitch?:number;
    loop?:boolean;
    gain?:number;
    pan?:number;
    fadeIn?:number;
    fadeOut?:number;
    at?:ScorePoint;
    follow?:string;
    refDistance?:number;
    rolloff?:number;
    keys?:readonly ScoreKey[];
  };
export type ScoreSample=AudioBuffer|{sampleRate:number;channels:readonly Float32Array[]};
export interface ScoreOptions {
  bpm?:number;
  duration?:number;
  seed?:number;
  /** Upper bound on unique source PCM bytes, 24 MiB by default. */
  bytes?:number;
  samples?:ReadonlyMap<string,ScoreSample>|Readonly<Record<string,ScoreSample>>;
  /** Pure function of node ID and absolute scene seconds. */
  position?:(id:string,time:number)=>ScorePoint;
  /** Pure function of absolute scene seconds. Default listener at origin, right +X. */
  listener?:(time:number)=>{at:ScorePoint;right?:ScorePoint};
}
export interface ScoreInfo {
  duration:number;
  durationKnown:boolean;
  cues:number;
  /** Unique library references including the sound/ prefix. */
  sounds:string[];
  missing:string[];
  /** Decoded bytes known without loading any missing files. */
  bytes:number;
}
export interface ScoreVoice {
  id:string;
  time:number;
  age:number;
  sourceTime:number;
  gain:number;
  pan:number;
  sound?:string;
  at?:[number,number,number];
  follow?:string;
}
export interface ScoreMix extends SoundPCM {
  channels:[Float32Array,Float32Array];
  numberOfChannels:2;
  loop:false;
  from:number;
  /** Cue ids intersecting the window, including muted cues. */
  active:string[];
  /** Scheduled cue starts inside the window, frames relative to the window. */
  onsets:{id:string;time:number;frame:number}[];
  peak:number;
  rms:number;
  channelRms:[number,number];
  /** Count of values beyond [-1,1] before WAV clamping. */
  clipped:number;
}
export interface ScoreReport extends ScoreInfo{
  time:number;
  rate:number;
  paused:boolean;
  disposed:boolean;
  active:string[];
  queued:number;
  late:number;
  error:string|null;
}
export class ScoreError extends RangeError{
  constructor(path:string,message:string,code?:string);
  readonly path:string;
  readonly code:string;
}
export function validateScore(cues:readonly ScoreCue[],options?:ScoreOptions):ScoreInfo;
export function encodeWav(input:ScoreSample):Uint8Array;
export interface ScorePrepare {
  signal?:AbortSignal;
  /** Simultaneous unique leases, 1 to 16. Defaults to 1. */
  parallel?:number;
  /** Once per newly acquired sound in score order. Borrowed PCM, do not modify or retain. */
  onBuffer?:(id:string,buffer:AudioBuffer)=>void|Promise<void>;
}
export interface ScoreWindow {from?:number;seconds?:number;sampleRate?:number}
export class Score{
  constructor(cues:readonly ScoreCue[],options?:ScoreOptions);
  readonly duration:number;
  readonly time:number;
  readonly rate:number;
  readonly paused:boolean;
  readonly disposed:boolean;
  /** Warm the synthesizers and pin missing samples on an already unlocked library. */
  prepare(library?:Pick<SoundLibrary,'acquire'> & Partial<Pick<SoundLibrary,'estimate'>>,options?:ScorePrepare):Promise<this>;
  sample(time:number):ScoreVoice[];
  mix(options?:ScoreWindow):ScoreMix;
  /** Preserve level until overload, then scale both channels to one 0.99 peak. Metrics are pre-scale. */
  wav(options?:ScoreWindow):{bytes:Uint8Array;peak:number;rms:number;stereo:[number,number];scale:number};
  /** Caller owns the running context. An optional output must belong to it. */
  play(context:AudioContext,options?:{time?:number;rate?:number;output?:AudioNode}):this;
  seek(time:number):this;
  pause(flag?:boolean):this;
  update(time:number,rate?:number):this;
  report():ScoreReport;
  dispose():void;
}
