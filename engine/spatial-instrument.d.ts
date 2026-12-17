import type {Mixer,MixerOptions,PlayOptions,Voice} from './audio.js';
import type {RoomRecipe,RoomReverb} from './room.js';
import type {Envelope,BeatEvent,PulseGate,Rhythm} from './rhythm.js';
import type {SoundRecipe} from './synthesis.js';

export interface SpatialInstrumentOptions extends MixerOptions {
  rooms?:Record<string,RoomRecipe & {wet?:number}>;
  roomBytes?:number;
  meters?:boolean;
  binaural?:boolean;
  /** Cap on catch-up in seconds of the original sample, default 0.045. */
  maxLate?:number;
  /** Opt in on an owned context. Extra idle seconds after the last voice and longest impulse. */
  idleAfter?:number;
}
export class SpatialInstrument {
  constructor(options?:SpatialInstrumentOptions);
  readonly context:AudioContext|OfflineAudioContext;
  readonly mixer:Mixer;
  readonly room:RoomReverb|null;
  readonly meters:readonly Envelope[];
  register(recipes:Record<string,SoundRecipe>):this;
  register<T>(recipes:Record<string,T>,options:{render:(context:AudioContext|OfflineAudioContext,recipe:T)=>AudioBuffer}):this;
  prepare(keys?:string|Iterable<string>):this;
  enter(name:string|null,seconds?:number):this;
  headphones(on:boolean):this;
  /** Hold the audio clock across intentional rests in a sequence. */
  running(on:boolean):this;
  play(key:string,options?:PlayOptions & {late?:number}):Voice|null;
  fade(seconds?:number):this;
  clear():this;
  dispose():void;
}
export interface NoteLoopOptions<T> {
  length?:number;bpm?:number;divisions?:number;maxEvents?:number;gate?:PulseGate;
  onBeat?:(event:BeatEvent,note:T|undefined,lateSeconds:number)=>void;
  onStep?:(event:BeatEvent,lateSeconds:number)=>void;
  onPulse?:(event:BeatEvent)=>void;
}
export class NoteLoop<T=unknown>{
  constructor(options?:NoteLoopOptions<T>);
  readonly recording:boolean;
  readonly complete:boolean;
  readonly notes:readonly T[];
  readonly phase:number;
  readonly rhythm:Rhythm;
  bpm:number;
  resetClock():this;
  seek(beat?:number,includeAt?:boolean):this;
  clear():this;
  begin():this;
  record(note:T):boolean;
  advance(dt:number,now?:number,context?:Pick<BaseAudioContext,'currentTime'>):this;
}
