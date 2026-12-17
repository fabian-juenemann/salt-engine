import type {Object3D} from 'three';
import type {Mixer} from './audio.js';
import type {Traffic,TrafficId} from './traffic.js';

export interface TrafficVoiceInput {
  /** Nonnegative metres per second. */
  speed?:number;
  /** Radial speed toward the listener, in metres per second. */
  approach?:number;
  distance?:number;
  /** Water film and puddle coverage, from 0 to 1. */
  wet?:number;
  puddles?:number;
  /** Positive acceleration as a fraction of full load. */
  load?:number;
  braking?:boolean;
  /** Followed vehicle, centered in a chase view. */
  follow?:boolean;
  /** Covered fractions at the listener and source. */
  cover?:number;
  sourceCover?:number;
  /** Audible radius, 82 metres by default. */
  range?:number;
}
export interface TrafficVoiceProfile {
  rpm:number;
  doppler:number;
  motorRate:number;
  tireRate:number;
  motor:number;
  tire:number;
  spray:number;
  /** Tread band edge before the common occlusion filter, in Hz. */
  tireLowpass:number;
  lowpass:number;
}
export function trafficVoiceProfile(input?:TrafficVoiceInput,out?:Partial<TrafficVoiceProfile>):TrafficVoiceProfile;

export interface TrafficSoundOptions {
  /** Two looping mono sources for each of 1 to 8 cars, default 3. */
  slots?:number;
  /** Minimum update period, in seconds. Zero updates every call. */
  interval?:number;
  /** Audible radius in metres. */
  range?:number;
  group?:string;
  /** Covered fraction between 0 and 1 at the supplied world point. */
  cover?:((x:number,y:number,z:number)=>number)|null;
  volume?:number;
  seed?:number;
  /** Set to false if the host updates the mixer's listener. */
  syncMixer?:boolean;
}
export interface TrafficSoundFrame {
  camera:Object3D;
  /** The game must call traffic.view() before this step. */
  traffic:Pick<Traffic,'activeCount'|'at'>;
  /** ID of the followed vehicle, or null in an independent view. */
  hero?:TrafficId|null;
  wet?:number;
  puddles?:number;
}
export interface TrafficSoundReport {
  running:boolean;
  /** Loop sources connected directly to this module's group. */
  voices:number;
  pcmBytes:number;
  ticks:number;
  assignments:number;
  changes:number;
  examined:number;
  /** actualMotorRate includes the vehicle's tuning and update threshold. */
  cars:Array<TrafficVoiceProfile & {id:TrafficId;distance:number;approach:number;actualMotorRate:number}>;
}
export class TrafficSound {
  constructor(mixer:Mixer,options?:TrafficSoundOptions);
  readonly mixer:Mixer;
  readonly closed:boolean;
  readonly running:boolean;
  /** Prepare the pool after the caller unlocks its mixer. */
  start():this;
  /** Forget observer velocity on a camera cut. Keeps the pool alive. */
  reset():this;
  update(dt:number,frame:TrafficSoundFrame):this;
  report():TrafficSoundReport;
  stop():this;
  dispose():void;
}
