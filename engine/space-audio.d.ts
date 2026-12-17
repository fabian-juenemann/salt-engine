import type {Mixer} from './audio.js';
import type {SoundLibrary} from './sound-library.js';

export type SpacePosition = readonly [x:number,y:number,z:number];
export class SoundOrbit {
  constructor(options?:{angle?:number;speed?:number;interval?:number;maxStep?:number});
  /** Degrees from front toward the right. */
  angle:number;
  reset(now:number):this;
  /** Absolute audio-clock seconds. True when the placement is due. */
  advance(now:number):boolean;
  /** Borrowed until the next call. */
  position(distance:number,height?:number):SpacePosition;
}
export interface SpaceMix {
  /** Direct signal from music and the shared input. */
  dry?:number;
  /** Return from the common impulse response. */
  wet?:number;
  /** Overall output gain. */
  volume?:number;
  /** Gain of music alone, ahead of the common input. */
  music?:number;
}
export interface SpaceAudioOptions extends SpaceMix {
  destination?:AudioNode;
  /** Per response. Defaults to 2 MiB of decoded Float32 PCM and 6 seconds. */
  maxImpulseBytes?:number;
  maxImpulseSeconds?:number;
  /** Release exclusively borrowed catalog impulses at the end of their fade. */
  transientImpulses?:boolean;
  onError?:(error:Error,key:string)=>void;
}
export interface SpaceTransition {
  /** Audio-clock fade duration in seconds, 0 to 30. */
  seconds?:number;
  /** Cancels a pending change. Does not stop playback after the promise resolves. */
  signal?:AbortSignal;
}
export interface SpaceStreamOptions extends SpaceTransition {
  loop?:boolean;
  offset?:number;
  /** Per-track gain before the separate music control. */
  volume?:number;
  /** World position in metres. Null bypasses spatialization for native stereo. */
  position?:SpacePosition|null;
  /** Emitter half-width along world X, in metres. Zero selects one point source. */
  width?:number;
}
export interface SpaceAudioReport extends Required<SpaceMix> {
  ready:boolean;
  loading:boolean;
  paused:boolean;
  ended:boolean;
  impulse:string|null;
  tailImpulse:string|null;
  impulseBytes:number;
  strikeBytes:number;
  convolvers:number;
  track:string|null;
  mediaTime:number|null;
  duration:number|null;
  progress:number;
  streams:number;
  position:SpacePosition|null;
}
export class SpaceAudio {
  constructor(host:SoundLibrary|Mixer|AudioContext|OfflineAudioContext,options?:SpaceAudioOptions);
  readonly context:AudioContext|OfflineAudioContext|null;
  /** Output destination for a Score or external nodes. Exists only after successful unlock. */
  readonly input:GainNode|null;
  readonly ready:boolean;
  unlock():Promise<boolean>;
  mix(values:SpaceMix,seconds?:number):this;
  room(value:string|AudioBuffer|null,options?:SpaceTransition):Promise<this>;
  /** One short PCM accent. Replaces the previous strike and leaves music running. */
  strike(buffer:AudioBuffer,options?:{position?:SpacePosition|null;onEnded?:()=>void}):this;
  stopStrike():this;
  stream(value:string|HTMLMediaElement,options?:SpaceStreamOptions):Promise<this>;
  place(position:SpacePosition,seconds?:number):this;
  /** Place the stream behind the current AudioListener. Call after each listener update. */
  behind(distance?:number,seconds?:number):this;
  seek(time:number):this;
  /** Pause or resume the current media element only. */
  pause(flag?:boolean):Promise<this>;
  /** Fade out music. The room remains available to other sources. */
  stop(seconds?:number):this;
  report():SpaceAudioReport;
  /** Leaves the supplied host, external sources and destination open. */
  dispose():void;
}
