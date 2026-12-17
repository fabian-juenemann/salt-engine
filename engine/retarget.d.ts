import type {Object3D,Quaternion,Skeleton,Vector3} from 'three';

/** A Three.js Skeleton, a SkinnedMesh, or a scene node containing named bones. */
export type RetargetRig = Object3D | Skeleton;
export interface RetargetOptions {
  /** Target motion root. Defaults to Hips, then a single top-level bone. */
  hip?: string;
  /** Target name to source name. Omitted entries match by name. Null excludes a joint. */
  names?: Readonly<Record<string,string|null>>;
  /** Aim each target bone at the matched direct child in the source stance.
   * For example, { LeftArm: 'LeftForeArm' }. Preserves the target's segment lengths. */
  directions?: Readonly<Record<string,string>>;
  /** Source rig axes to target rig axes. Scene placement is independent. */
  alignment?: Quaternion;
  /** Scales reference-relative hip motion per target axis. Each component in [0,1]. */
  hipInfluence?: Vector3;
  /** Non-negative motion multiplier. Default 1. Mutually exclusive with scaleFrom. */
  scale?: number;
  /** Target bone used for the target/source hip-distance ratio in reference poses. */
  scaleFrom?: string;
  /** Maximum automatic pelvis adjustment in world units. Default 0. */
  maxShift?: number;
  /** Bounded correction iterations, 1 to 64. Default 16. */
  iterations?: number;
  /** World-unit convergence threshold. Default 1e-6. */
  tolerance?: number;
}
export interface RetargetContactOptions {
  /** Contact marker in the local coordinates of the named target bone. */
  offset?: Vector3;
  /** Bend direction in the upper joint parent's local coordinates. */
  pole?: Vector3;
  /** Local contact axis for surface alignment. Default +Y. */
  up?: Vector3;
  /** Fade in and out in seconds. Default 0. */
  fade?: number;
}
export interface RetargetGoal {
  /** World-space marker position. Default is its current location. */
  point?: Vector3;
  /** Desired world-space tip rotation. Defaults to the current rotation for limbs.
   * A hip contact without rotation or normal preserves the animated hip rotation. */
  rotation?: Quaternion;
  /** World-space surface direction to align the local up axis with. */
  normal?: Vector3;
  /** Independent moving prop or platform. Captures world inputs relative to it. */
  anchor?: Object3D | null;
}
export interface RetargetContact {
  readonly locked: boolean;
  readonly active: boolean;
  readonly weight: number;
  /** Geometric reach at full weight on the last solve. Null while inactive. */
  readonly reachable: boolean | null;
  /** Actual marker residual in world units after blending. */
  readonly error: number;
  /** Actual orientation residual in radians after blending. */
  readonly angleError: number;
  lock(goal?: RetargetGoal): this;
  release(): this;
}
export interface RetargetStats {
  /** Contacts with nonzero weight. */
  readonly active: number;
  readonly unreachable: number;
  readonly maxError: number;
  readonly maxAngle: number;
  /** Candidate pelvis displacements tested in the last solve. */
  readonly candidates: number;
  /** Iterative compromise steps after direct geometric checks. */
  readonly iterations: number;
  /** World displacement from the transferred hip position, including a seat lock. */
  readonly shift: Vector3;
  /** Cumulative written poses since reset. */
  readonly applied: number;
  /** Cumulative updates skipped with unchanged inputs and target since reset. */
  readonly cacheHits: number;
}

export class PoseRetargeter {
  /** Capture the current reference pose on both rigs before animating. */
  constructor(source: RetargetRig, target: RetargetRig, options?: RetargetOptions);
  readonly scale: number;
  readonly mapped: readonly string[];
  readonly stats: RetargetStats;
  /** Register once per target tip or hip. Retrieve an existing controller without options. */
  contact(name: string, options?: RetargetContactOptions): RetargetContact;
  /** Call after source animation. Returns false on an unchanged, cached pose.
   * A cut resolves fades immediately and forces a fresh solve. */
  update(dt?: number, options?: {cut?: boolean}): boolean;
  /** Clear all locks, reset counters and restore the target reference pose. */
  reset(): this;
  /** Restore target, release references. Both rigs remain caller-owned. */
  dispose(): void;
}
