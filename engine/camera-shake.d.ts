import type {Camera,Vector3} from 'three';

export interface CameraShakeOptions {
  /** Maximum translational displacement in world units at trauma = 1. Default 0.28. */
  maxOffset?: number;
  /** Maximum roll angle in degrees at trauma = 1. Default 2.4. */
  maxRoll?: number;
  /** Linear trauma decay per second. Default 2.6. */
  decay?: number;
  /** Oscillation speed in rad/s. Default 28. */
  frequency?: number;
  seed?: number;
}
/** Universal trauma-based impact shake for any Three.js camera, CameraTrack or orbit controller. */
export class CameraShake {
  constructor(options?: CameraShakeOptions);
  maxOffset: number;
  maxRoll: number;
  decay: number;
  frequency: number;
  seed: number;
  level: number;
  time: number;
  readonly active: boolean;
  readonly offset: Vector3;
  readonly roll: number;
  /** Add an impact impulse in [0, 1]. */
  impact(strength?: number): this;
  /** Alias for impact(strength). */
  kick(strength?: number): this;
  add(strength?: number): this;
  /** Set trauma directly in [0, 1]. */
  trauma(amount: number): this;
  /** Undo the previous frame's shake on stateful cameras that read back camera.position/quaternion. */
  restore<T extends Camera>(camera: T): T;
  /** Apply damped shake offset & roll after the camera controller updates for this frame. */
  apply<T extends Camera>(camera: T, dt?: number): T;
  cut(): this;
  reset(): this;
}
export {};
