import type { DataTexture, Vector4 } from 'three';

export interface RippleFieldOptions {
  /** Square grid resolution, 8 to 1024. */
  size?: number;
  span?: number;
  center?: readonly [x: number, z: number];
  hz?: number;
  /** The squared ratio of speed to (hz times cell width) must stay below 0.5. */
  speed?: number;
  damping?: number;
  range?: number;
  heightRange?: number;
  /** Add packed wave height and curvature to the two slope channels. */
  displacement?: boolean;
  /** Maximum simulation steps per update. */
  limit?: number;
}
export class RippleField {
  constructor(options?: RippleFieldOptions);
  readonly size: number;
  readonly span: number;
  readonly step: number;
  readonly limit: number;
  readonly cell: number;
  readonly factor: number;
  readonly range: number;
  readonly heightRange: number;
  readonly map: Vector4;
  /** Buffers swap after a simulation step. Read the current property after update. */
  readonly height: Float32Array;
  readonly previous: Float32Array;
  readonly drag: Float32Array;
  readonly channels: 2 | 4;
  readonly data: Uint8Array;
  readonly texture: DataTexture;
  readonly uploads: number;
  readonly ticks: number;
  /** Cumulative seconds discarded when the step cap was exceeded. */
  readonly lost: number;
  readonly awake: boolean;
  readonly queued: boolean;
  readonly bytes: number;
  reset(): this;
  /** Add a signed height impulse to the current step, also changing velocity.
   * Radius defaults to 0.14 and strength to 0.008. False if no interior cell changed. */
  impact(x: number, z: number, radius?: number, strength?: number): boolean;
  /** Shift the surface by a signed centre height while preserving its existing velocity.
   * Radius defaults to 0.14 and metres to 0.008. False if no interior cell changed. */
  displace(x: number, z: number, radius?: number, metres?: number): boolean;
  /** Advance by seconds. Returns the number of completed solver steps. */
  update(dt: number): number;
  dispose(): void;
}
