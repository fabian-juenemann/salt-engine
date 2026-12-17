import type {Object3D,Vector3} from 'three';
import type {Mixer,PlayOptions,Voice,SoundPosition} from './audio.js';
import type {AcousticScene,AcousticTrace} from './acoustics.js';

export type SoundSurface='tile'|'stone'|'wood'|'metal'|'glass'|'cloth';
export interface SoundWeather {
  rain?:number;
  wind?:number;
  /** 0 for exposed sky, 1 for full shelter. */
  shelter?:number;
  /** Standing water, independent of listener depth. */
  water?:number;
  /** Fraction of submersion at the listener's ears. */
  underwater?:number;
  material?:SoundSurface;
}
export interface SoundProfile {
  rain:number; wind:number; water:number;
  occlusion:number; weatherOcclusion:number;
  wet:number; contact:Exclude<SoundSurface,'tile'>; pitch:number; step:number; splash:number;
}
export function soundProfile(conditions?:SoundWeather,out?:SoundProfile):SoundProfile;

export interface Portal {
  position:SoundPosition;
  /** Openness from zero to one. */
  open?:number;
}
export interface SoundPath {
  /** World direction, or local -Z of an Object3D. */
  direction?:SoundPosition;
  directivity?:number;
  /** Acoustic barrier material. */
  material?:SoundSurface;
  occlusion?:number;
  portal?:Portal;
}
export interface TransferOptions extends SoundPath {
  trace?:Pick<AcousticTrace,'obstruction'|'via'>;
  underwater?:number;
}
export interface Transfer {
  position:Vector3;
  distance:number;
  path:number;
  gain:number;
  occlusion:number;
}
/** Optional reusable output, with a mutable position distinct from all inputs. */
export function soundTransfer(listener:SoundPosition,source:SoundPosition,options?:TransferOptions,
  out?:Partial<Transfer>):Transfer;

export interface SoundscapeOptions {
  id?:string;
  seed?:number;
  material?:SoundSurface;
  /** Meters traveled between footfalls. */
  stride?:number;
  acoustics?:Pick<AcousticScene,'trace'|'closed'> | null;
  maxEmitters?:number;
  maxProbes?:number;
  probeInterval?:number;
}
export interface SoundFrame extends SoundWeather {
  listener?:Object3D|null;
  /** Distance in meters since the previous update. Omit for manual footsteps. */
  distance?:number;
}
export interface Splash {
  position?:SoundPosition;
  strength?:number;
}
export interface Footstep extends Splash {material?:SoundSurface}
export interface Emitter extends Omit<PlayOptions,'position'|'probe'|'occlusion'>,SoundPath {
  position:SoundPosition;
}
export interface SoundscapeReport {
  running:boolean;
  voices:number;
  emitters:number;
  probes:number;
  steps:number;
  splashes:number;
  profile:SoundProfile;
}
export class Soundscape {
  constructor(mixer:Mixer,options?:SoundscapeOptions);
  readonly running:boolean;
  readonly closed:boolean;
  prepare():this;
  /** Invoke only in the user's sound activation gesture. */
  start():Promise<boolean>;
  update(dt:number,frame?:SoundFrame):this;
  step(options?:Footstep):Voice|null;
  splash(options?:Splash):Voice|null;
  emit(key:string,options:Emitter):Voice|null;
  /** Crossfade an already registered ambient asset. Pass null to fade it out. */
  bed(key:string|null,seconds?:number,volume?:number):Voice|null;
  stop(seconds?:number):this;
  report():SoundscapeReport;
  dispose():void;
}
