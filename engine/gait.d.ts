import type {Bone,Object3D,Quaternion,Vector3} from 'three';

/** Write a point on the path centreline and return the yaw in radians from +Z. */
export type GaitPath = (distance: number, out: Vector3) => number;
export interface GaitOptions {
  /** Canonical joint to rig name. The optional mixamorig prefix is stripped on the rig. */
  names?: Readonly<Record<string,string>>;
  /** Outward foot angle in radians, from -0.2 to 0.45. Defaults to 0.066. */
  splay?: number;
  /** Curl named fingers when available. Set false for a separate gesture track. */
  fingers?: boolean;
}
export interface GaitSample {
  /** Absolute cycles, wrapped to [0,1). Left heel at 0, right at 0.5. */
  phase?: number;
  /** Current centreline distance. Advance by stride * weight per full cycle. */
  distance?: number;
  /** Walk at 0, run at 1. */
  run?: number;
  /** Distance per cycle in actor units. Defaults to 1.21404 walking, 1.886 running. */
  stride?: number;
  /** Motion amplitude in [0,1]. Zero plants both feet. Use travel for ramps. */
  weight?: number;
  /** Seconds for subtle breathing at rest. Defaults to zero. */
  idle?: number;
  path?: GaitPath;
  /** Curvature in radians per actor unit. Overrides path-based lean. */
  turn?: number;
}
export interface GaitTravel {
  /** Total steps including the final gather. Integer, at least two. */
  steps: number;
  /** Elapsed seconds. Values outside the clip clamp to its endpoints. */
  time?: number;
  /** Total seconds. Defaults to 0.6 per walking step and 0.368 per running step. */
  duration?: number;
  /** Initial distance on the path. Defaults to zero. */
  start?: number;
  /** Total distance including acceleration and braking. */
  distance?: number;
  /** Walk at 0, run at 1. */
  run?: number;
  path?: GaitPath;
}
export interface GaitLeg {
  /** Left is +1, right is -1. */
  readonly sign: 1 | -1;
  readonly foot: Bone;
  readonly length: number;
  readonly phase: number;
  readonly contact: 0 | 1;
  /** Centre of the flat support pose on the ground, before foot roll. */
  readonly ground: Vector3;
  /** Desired foot-bone position and orientation in actor space. */
  readonly ankle: Vector3;
  readonly orientation: Quaternion;
  readonly yaw: number;
  readonly pitch: number;
  /** Flexion of the knee in radians. */
  readonly bend: number;
  readonly reachable: boolean;
  /** Residual length from an unreachable ankle target, in actor units. */
  readonly error: number;
}
export class Gait {
  /** Bind before animating. Feet face +Z on a horizontal floor at local Y = 0. */
  constructor(root: Object3D, options?: GaitOptions);
  readonly legs: readonly [GaitLeg,GaitLeg];
  readonly phase: number;
  /** Last heel strike index, 0 left or 1 right. */
  readonly hit: 0 | 1;
  readonly stance: number;
  readonly weight: number;
  readonly run: number;
  readonly stride: number;
  readonly distance: number;
  /** Root placement for the caller. The solver only writes local poses. */
  readonly origin: Vector3;
  readonly heading: number;
  readonly turn: number;
  readonly look: number;
  readonly hipHeight: number;
  /** Mean leg length relative to 0.79 actor units. */
  readonly scale: number;
  /** Last travel clip length in seconds. Zero after sample. */
  readonly duration: number;
  sample(options?: GaitSample): this;
  travel(options: GaitTravel): this;
  /** Reset the joints controlled by the solver to the captured reference. */
  restore(): this;
}
