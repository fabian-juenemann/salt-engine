import type {Object3D} from 'three';
import type {Body} from 'cannon-es';
import type {Physics,PhysicsVector} from './physics.js';

export type RagdollPart = 'hips'|'chest'|'head'|
  `${'left'|'right'}${'Arm'|'ForeArm'|'Hand'|'Thigh'|'Shin'|'Foot'}`;
export type RagdollBone = 'Hips'|'Chest'|'Neck'|'Head'|
  `${'Left'|'Right'}${'Arm'|'ForeArm'|'Hand'|'UpLeg'|'Leg'|'Foot'|'ToeBase'}`;
export type RagdollState = 'animated'|'dynamic'|'sleeping'|'blending'|'disposed';

export interface RagdollOptions {
  /** The caller advances a shared world once per frame. Default is private 120 Hz physics. */
  physics?:Physics;
  /** Total mass in kg, default 72. */
  mass?:number;
  /** Height of an owned +Y plane, or null. Private default 0, shared default null. */
  ground?:number|null;
  /** Role to unique bone name. Chest defaults to Chest or Spine1. ToeBase is optional. */
  names?:Partial<Record<RagdollBone,string>>;
  group?:number;
  mask?:number;
  /** Required quiet time in seconds, default 0.5. */
  sleepAfter?:number;
  /** Maximum linear speed for sleep in m/s, default 0.12. */
  sleepSpeed?:number;
  /** Speed cap per body in m/s, default 18. */
  maxSpeed?:number;
  /** Angular speed cap per body in rad/s, default 32. */
  maxSpin?:number;
}

export interface RagdollActivation {
  /** Scale the last sampled motion by 0 to 1, default 1. */
  inherit?:number;
  /** Additional world velocity of the pelvis in m/s. */
  velocity?:PhysicsVector;
  /** Additional rigid rotation about the pelvis in world rad/s. */
  angularVelocity?:PhysicsVector;
  /** Optional world impulse in N s. */
  impulse?:PhysicsVector;
  /** Impulse target, default chest. */
  part?:RagdollPart;
  /** World vector relative to the target centre of mass in metres. */
  offset?:PhysicsVector;
}

export interface RagdollJointReport {
  /** Degrees in flexion, twist, lateral order or shoulder swing and twist. */
  angles:number[];
  /** A lower and upper limit in degrees for each angle. */
  bounds:number[];
  /** Largest angle beyond an allowed limit, degrees. */
  error:number;
  /** Distance between the two solved joint anchors, metres. */
  gap:number;
}

export interface RagdollReport {
  state:RagdollState;
  weight:number;
  bodies:number;
  mass:number;
  contacts:number;
  supported:boolean;
  ticks:number;
  speed:number;
  spin:number;
  maxError:number;
  maxGap:number;
  joints:Partial<Record<Exclude<RagdollPart,'hips'>,RagdollJointReport>>;
}

/** Bind in a neutral, uniformly scaled pose. Units are metres and seconds. */
export class Ragdoll {
  constructor(root:Object3D,options?:RagdollOptions);
  readonly root:Object3D;
  readonly mass:number;
  readonly ownsPhysics:boolean;
  readonly physics:Physics;
  readonly ground:Body|null;
  /** Populated while physical. The doll owns these bodies and their constraints. */
  readonly bodies:ReadonlyMap<RagdollPart,Body>;
  readonly state:RagdollState;
  readonly physical:boolean;
  readonly sleeping:boolean;
  readonly disposed:boolean;
  /** Contribution of the frozen or physical pose, from 0 to 1. */
  readonly weight:number;
  /** Transfer the current animated pose and sampled motion to physics. */
  activate(options?:RagdollActivation):this;
  /** Apply a world-space impulse in N s at a world-space offset from a body centre. */
  impulse(part:RagdollPart,impulse:PhysicsVector,offset?:PhysicsVector):this;
  /** Wake the complete island. */
  wake():this;
  /** Read interpolated physics into the skeleton without stepping. */
  sync(alpha?:number):this;
  /** Restore the previous unmixed clip pose before animation and IK. */
  restore():this;
  /** Sample animation, advance private physics or read the caller's shared step. */
  update(dt:number):this;
  /** Release physics and start a pose blend. Zero is equivalent to reset(). */
  recover(seconds?:number):this;
  /** Immediately return control to the last unmixed animation pose. */
  reset():this;
  /** Allocates a diagnostic snapshot. Keep out of the hot path. */
  report():RagdollReport;
  dispose():void;
}
