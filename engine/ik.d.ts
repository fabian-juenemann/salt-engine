import type {Object3D, Quaternion, Vector3} from 'three';

export interface LimbPlantOptions {
  /** Preferred bend direction in the upper joint parent's local space. */
  pole?: Vector3;
  /** Tip-local axis to align to a contact normal. Defaults to +Y. */
  up?: Vector3;
  /** Fade in and out in seconds. Zero gives immediate contact. Defaults to 0.12. */
  fade?: number;
}
export interface LimbContact {
  /** World position. Defaults to the current tip. */
  point?: Vector3;
  /** World rotation before normal alignment. Defaults to the current tip. */
  rotation?: Quaternion;
  /** World surface normal. */
  normal?: Vector3;
  /** World distance along normal at capture. Requires normal if nonzero. */
  offset?: number;
  /** Independent moving object. The initial world pose is stored relative to it. */
  anchor?: Object3D;
}

export class LimbPlant {
  constructor(upper: Object3D, lower: Object3D, tip: Object3D, options?: LimbPlantOptions);
  /** Includes both contact and fade-out. */
  readonly active: boolean;
  readonly weight: number;
  /** Geometric reach at full weight on the last solve, null outside a solve. */
  readonly reachable: boolean | null;
  /** Capture once on contact. Values are copied. */
  lock(contact?: LimbContact): this;
  /** Begin releasing on the next update. */
  release(): this;
  /** Restore the last animated local joint rotations before updating any mixer. */
  restore(): this;
  /** Apply after animation, root motion and prop updates. Delta in seconds. */
  update(dt: number): this;
  /** Restore the underlying pose and drop the contact immediately. */
  dispose(): void;
}
