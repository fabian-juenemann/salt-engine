import type {FixedStep} from './time.js';
import type {RoadSample} from './road-surface.js';

export interface VehicleWheel extends RoadSample {
  /** World wheel centre, m. XZ follow the final chassis after advance returns.
   * Y and road properties come from the latest suspension solve. */
  x:number; y:number; z:number;
  /** Steering (rad), normal load (N), travel from static height (m), unwrapped rotation (rad). */
  grounded:boolean; steer:number; load:number; compression:number; spin:number;
  /** Angular speed (rad/s), signed slip ratio, side angle (rad), skid intensity (0..1). */
  omega:number; slip:number; angle:number; skid:number;
  /** Tangential tyre forces in N and intervention flags for the latest step. */
  longForce:number; sideForce:number; abs:boolean; traction:boolean;
}
export interface VehiclePose {
  /** Simulated seconds and cumulative horizontal path length in metres. */
  time:number; distance:number;
  /** World centre of gravity in metres. +Y up, +Z forward, +X left at yaw 0. */
  x:number; y:number; z:number;
  /** Radians. Apply rotations in YXZ order. Yaw is unwrapped, positive pitch lowers the nose. */
  yaw:number; pitch:number; roll:number;
  /** World velocity (m/s) and angular rates (rad/s). */
  vx:number; vy:number; vz:number; yawRate:number; pitchRate:number; rollRate:number;
  /** Local forward and lateral speeds in m/s, accelerations in m/s squared. */
  speed:number; lateral:number; acceleration:number; cornering:number;
  /** Steering angle (rad), applied pedal fractions, rev/min and gear (-1 or 1..6). */
  steer:number; throttle:number; brake:number; handbrake:number; rpm:number; gear:number;
  /** Front left, front right, rear left and rear right. */
  wheels:[VehicleWheel,VehicleWheel,VehicleWheel,VehicleWheel];
}
export interface VehicleInput {
  /** Pedals 0..1, steer -1..1 with positive left. Hold reverse and use throttle below 0.6 m/s to reverse. */
  throttle?:number; brake?:number; handbrake?:number; steer?:number; reverse?:boolean;
}
/** Reuse out. Supply height and derivatives for the same point as the road material. */
export type VehicleSampler=(x:number,z:number,out:RoadSample)=>RoadSample|void;
/** Changes to revision or wetness wake parked cars on the next fixed step. */
export type VehicleGround=(VehicleSampler | {sample:VehicleSampler}) & {wetness?:number; revision?:number};
export type VehicleDrive='awd'|'rwd'|'fwd';
export type VehicleStep=(car:Vehicle,seconds:number,time:number)=>void;
export interface VehicleOptions {
  ground?:VehicleGround; drive?:VehicleDrive;
  /** Mass in kg. Wheelbase, full track, tyre radius and centre height in m. */
  mass?:number; wheelbase?:number; track?:number; radius?:number; cg?:number;
  /** Static front load share, peak torque (N m), brake factor in g and steering limit (rad). */
  front?:number; torque?:number; brakeForce?:number; steering?:number;
  /** Suspension Hz, damping ratio, one-sided travel in m, tyre grip multiplier, drag in N/(m/s)^2. */
  frequency?:number; damping?:number; travel?:number; grip?:number; drag?:number;
  /** Downforce in N/(m/s)^2, steering falloff with squared speed, gear multiplier and rev/min limit. */
  downforce?:number; steerFalloff?:number; gearing?:number; redline?:number;
  /** ABS and traction default to true. Default 120 Hz, at most 12 steps per advance. */
  abs?:boolean; traction?:boolean; hz?:number; maxSteps?:number; afterStep?:VehicleStep;
}
/** Omit y to settle on the sampled surface. Explicit y is the world centre height, speed is signed m/s. */
export interface VehicleStart {x?:number; z?:number; yaw?:number; speed?:number; y?:number}
export class Vehicle {
  constructor(options?:VehicleOptions);
  readonly mass:number; readonly wheelbase:number; readonly track:number; readonly radius:number;
  readonly cg:number; readonly front:number; readonly drive:VehicleDrive;
  readonly torque:number; readonly brakeForce:number; readonly steering:number; readonly travel:number;
  readonly grip:number; readonly drag:number; readonly downforce:number; readonly steerFalloff:number;
  readonly gearing:number; readonly redline:number; readonly abs:boolean; readonly traction:boolean;
  readonly ground:VehicleGround; readonly clock:FixedStep;
  /** Reused simulation storage. Keep a separate render pose. */
  readonly state:VehiclePose; readonly sleeping:boolean;
  /** After integration, before wheel XZ refresh. Runs once per active fixed step, skipped during sleep. */
  afterStep?:VehicleStep;
  /** Restart motion, suspension history, interpolation and clock. */
  reset(start?:VehicleStart):this;
  /** Force a new solve on the next fixed step after external road edits. */
  wake():this;
  /** Advance seconds and return the interpolation fraction. */
  advance(seconds:number,inputs?:VehicleInput):number;
  /** Reuse a separate pose. Alpha defaults to clock.alpha, 0 is previous and 1 latest. */
  sample<T extends object={}>(out?:T,alpha?:number):T & VehiclePose;
  /** World impulse in N s, applied at a world point or at the centre of gravity. */
  impulse(ix:number,iy:number,iz:number,x?:number,y?:number,z?:number):this;
}
