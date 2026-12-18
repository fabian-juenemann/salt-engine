import type {Object3D,Vector3} from 'three';

export type SoundPosition = Object3D | {x:number; y:number; z:number} | readonly [number,number,number];
export type EndReason = 'ended' | 'stopped' | 'stolen' | 'error' | 'disposed';

export interface VoiceVisemes {
  aa:number; E:number; I:number; O:number; U:number;
  PP:number; FF:number; SS:number; sil:number; level:number;
}

export interface Voice {
  readonly key:string;
  readonly group:string;
  readonly active:boolean;
  readonly started:boolean;
  readonly stopping:boolean;
  readonly streaming:boolean;
  /** True while queued waiting for mixer.load(key) to finish. */
  readonly pendingLoad:boolean;
  /** Acoustic propagation delay in seconds (when soundSpeed > 0). */
  readonly delay:number;
  /** Current playback seconds for live streams only. */
  readonly mediaTime:number|null;
  readonly speech:boolean;
  readonly priority:number;
  readonly occlusion?:number;
  /** Live 0..1 amplitude envelope for lip-sync (person.speak(voice)). */
  level():number;
  /** Live spectral formant viseme weights ({ aa, E, I, O, U, PP, FF, SS, sil, level }) for expressive lip-sync. */
  visemes():VoiceVisemes;
  fade(volume:number,seconds?:number):this;
  /** Convenience alias for fade(volume, seconds ?? 0.05). */
  setVolume(volume:number,seconds?:number):this;
  /** Bind this voice directly to a makePerson() or actor lip-sync target. */
  speak(person:{speak(source:Voice):unknown} | null):this;
  occlude(amount:number,seconds?:number):this;
  stop(seconds?:number):void;
}

export interface PlayOptions {
  group?:string;
  volume?:number;
  pitch?:number;
  offset?:number;
  loop?:boolean;
  fade?:number;
  speech?:boolean;
  priority?:number;
  position?:SoundPosition;
  refDistance?:number;
  rolloff?:number;
  /** Speed of sound in m/s (e.g. 343) for physical arrival delay on positional voices. */
  soundSpeed?:number;
  /** Enable distance-based high-frequency air absorption on positional voices. */
  airAbsorption?:boolean;
  /** Also activates a stereo low-pass when position is omitted. */
  occlusion?:number;
  /** Set false if another controller manages the spatial path and filter. */
  probe?:boolean;
  /** Automatically bind lip-sync on a makePerson() or actor with a .speak(voice) method. */
  speaker?:{speak(source:Voice):unknown};
  onEnded?:(voice:Voice,reason:EndReason)=>void;
}

export interface MixerOptions {
  context?:AudioContext | OfflineAudioContext;
  output?:AudioNode;
  /** Decoded PCM cache budget in bytes. Default 256 MiB (~12+ min of 44.1kHz stereo audio); raise or use mixer.stream() for massive libraries. */
  bytes?:number;
  /** Max single encoded audio file size in bytes for load(). Default 24 MiB. */
  fileBytes?:number;
  parallel?:number;
  maxPending?:number;
  maxVoices?:number;
  maxStreams?:number;
  volume?:number;
  scaledGroups?:Iterable<string>;
  wetGroups?:Iterable<string>;
  duck?:number;
  attack?:number;
  hold?:number;
  release?:number;
  /** Enable built-in true-peak look-ahead limiter on master output (default true). */
  limiter?:boolean;
  /** Limiter ceiling in dBTP (default -1). */
  limiterCeiling?:number;
  /** Look-ahead window in seconds (default 0.005). */
  limiterLookahead?:number;
  /** Limiter release time in seconds (default 0.06). */
  limiterRelease?:number;
  /** Optional per-clip loudness trims in dB (clamped to [-24, +24] dB). */
  voiceTrims?:Record<string,number> | ReadonlyMap<string,number>;
  /** Return 0 for clear or 1 for fully obstructed. Vectors are borrowed for this call. */
  obstruction?:(listener:Vector3,source:Vector3,voice:Voice)=>number | void;
  maxProbes?:number;
  probeInterval?:number;
  onError?:(error:unknown,key?:string)=>void;
}

export interface MixerReport {
  voices:number;
  streams:number;
  speaking:number;
  probes:number;
  used:number;
  limit:number;
  evictions:number;
  assets:number;
  loading:number;
  pending:number;
  inserts:number;
  masterDisconnected:boolean;
  limiter:{ceilingDb:number; workletActive:boolean} | null;
}

export const TRUE_PEAK_LIMITER_PRESET:Readonly<{
  thresholdDb:number;kneeDb:number;ratio:number;attack:number;release:number;makeupDb:number;
}>;

export class Mixer {
  constructor(options?:MixerOptions);
  readonly context:AudioContext | OfflineAudioContext;
  readonly master:GainNode;
  /** Post-limiter master output node (tap here for true output metering). */
  readonly output:GainNode;
  readonly limiter:Readonly<{enabled:boolean;ceilingDb:number;ceiling:number;lookahead:number;release:number;workletActive:boolean}>;
  readonly paused:boolean;
  readonly muted:boolean;
  readonly closed:boolean;
  readonly scale:number;
  /** Listen for activation gestures on target, or pass null to detach. */
  arm(target?:EventTarget | null):this;
  unlock():Promise<boolean>;
  pause(flag?:boolean):this;
  mute(flag?:boolean,seconds?:number):this;
  volume(value:number,seconds?:number):this;
  load(key:string,url:string | URL,options?:{signal?:AbortSignal}):Promise<AudioBuffer>;
  add(key:string,buffer:AudioBuffer):this;
  stream(key:string,url:string | URL):this;
  has(key:string):boolean;
  unload(key:string):this;
  bus(group:string):GainNode;
  fade(group:string,level:number,seconds?:number):this;
  /** Register per-clip loudness trims in dB (clamped to [-24, +24] dB). */
  setVoiceTrims(trims:Record<string,number> | ReadonlyMap<string,number> | null):this;
  /** Return the registered loudness trim in dB for `key` (0 if unset). */
  getVoiceTrim(key:string):number;
  /** Smoothly duck music ahead of an incoming speech cue; releases after `hold` if speech does not start. */
  preDuck(seconds?:number,options?:{level?:number;hold?:number}):this;
  environment(wet:number,seconds?:number):this;
  play(key:string,options?:PlayOptions):Voice | null;
  crossfade(key:string,seconds?:number,options?:Omit<PlayOptions,'fade'>):Voice | null;
  restart(key:string,options?:PlayOptions):Voice | null;
  stopGroup(group:string,seconds?:number):this;
  stopAll():this;
  update(camera?:Object3D | null,soundScale?:number):this;
  /** Splice an AudioNode or { input, output } effect pair cleanly before the built-in true-peak limiter and output tap. */
  insert(nodeOrPair:AudioNode | {input:AudioNode; output:AudioNode},outputNode?:AudioNode):{remove():boolean};
  /** Wire automatic raycast wall/door acoustic occlusion onto spatial voices. */
  setOcclusionMeshes(meshes:Object3D | readonly Object3D[] | null,options?:{maxOcclusion?:number;probeInterval?:number}):this;
  report():MixerReport;
  dispose():void;
}
