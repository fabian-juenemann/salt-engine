import type {Object3D,Vector3} from 'three';
import type {Mixer,Voice,SoundPosition} from './audio.js';
import type {AcousticScene} from './acoustics.js';
import type {Emitter,Transfer,TransferOptions} from './soundscape.js';
import type {RoomReverb} from './room.js';
import type {Portal} from './portal.js';
import type {WeatherFronts} from './fronts.js';

export type SpeakerProfile='natural'|'car'|'handheld'|'loudspeaker';
export interface PropagationSource {
  speaker?:SpeakerProfile;
  /** Range in metres before projection and wind. */
  reach?:number;
  /** 0 for soft delivery, 0.5 for ordinary, 1 for projected. */
  projection?:number;
  /** 0 for exposed, 1 for sheltered at the source. */
  sourceShelter?:number;
  /** One-way acoustic link with the listener near entry and source near exit. */
  passage?:Pick<Portal,'entry'|'exit'|'enabled'|'disposed'>;
}
export interface PropagationAir {
  /** Signed normalized world flow pointing downwind. */
  windX?:number;
  windZ?:number;
  shelter?:number;
  underwater?:number;
}
export interface PropagationProfile extends Transfer {
  speaker:SpeakerProfile;
  /** Direct distance within one world, or the two legs of a disjoint passage. */
  distance:number;
  /** Projected, distance-weighted wind in [-1,1]. */
  wind:number;
  reach:number;
  /** Uncapped travel time in seconds. */
  travel:number;
}
export function propagationProfile(listener:SoundPosition,source:SoundPosition,
  options?:TransferOptions & PropagationSource & PropagationAir):PropagationProfile;
export interface PropagationOptions {
  acoustics?:Pick<AcousticScene,'trace'|'closed'>|null;
  reverb?:Pick<RoomReverb,'enter'>|null;
  /** Read local wind at the ear and shelter at each source. The host updates the grid. */
  fronts?:Pick<WeatherFronts,'sample'>|null;
  /** Includes delay tails. Default 8. */
  maxEmitters?:number;
  /** Maximum geometry queries in one update including subsequent emits. Default 2. */
  maxProbes?:number;
  /** Profile refresh interval in seconds. Default 0.08. */
  interval?:number;
  /** Travel time cap in seconds per voice. Default 0.16. */
  maxDelay?:number;
  /** Aggregate nominal stereo float delay payload, default 512 KiB. */
  delayBytes?:number;
  /** Disable if another controller calls mixer.update() after this one. */
  syncMixer?:boolean;
}
export interface PropagationFrame extends PropagationAir {
  listener?:Object3D|null;
  /** Prepared RoomReverb name, or null for dry. */
  room?:string|null;
  transition?:number;
}
export interface PropagationReport {
  running:boolean;
  voices:number;
  tails:number;
  nodes:number;
  delayBytes:number;
  delayLimit:number;
  limited:number;
  /** Emitters waiting for a first geometry trace, initially muffled. */
  pending:number;
  probes:number;
  queries:number;
  culled:number;
  rejected:number;
  room?:string|null;
}
export class SoundPropagation {
  constructor(mixer:Mixer,options?:PropagationOptions);
  readonly mixer:Mixer;
  readonly closed:boolean;
  readonly running:boolean;
  readonly delayLimit:number;
  readonly maxEmitters:number;
  readonly maxProbes:number;
  start():Promise<boolean>;
  emit(key:string,options:Emitter & PropagationSource):Voice|null;
  project(voice:Voice,amount:number):boolean;
  update(dt:number,frame?:PropagationFrame):this;
  inspect(voice:Voice):null|(PropagationProfile & {delay:number;level:number;position:Vector3});
  report():PropagationReport;
  stop():this;
  dispose():void;
}
