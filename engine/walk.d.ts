import type { Camera, Vector3 } from 'three';
import type { Input } from './input.js';

export type WalkId = string | number;
export interface WalkPoint { x: number; y?: number; z: number }
export type WalkVertex = Readonly<{ x: number; y: number; z: number }> | readonly [number, number, number];
export interface WalkBox { min: WalkVertex; max: WalkVertex }
export interface WalkWorldOptions {
  /** A finite floor height. Return null from a sampler for forbidden terrain. */
  ground?: number | ((x: number, z: number) => number | null);
  surface?: WalkId;
}
export class WalkWorld {
  constructor(options?: WalkWorldOptions);
  readonly size: number;
  readonly ground: NonNullable<WalkWorldOptions['ground']>;
  readonly surface: WalkId;
  /** Insert or replace a copied world-space box. A Three.js Box3 also fits. */
  block(id: WalkId, bounds: WalkBox, surface?: WalkId): this;
  remove(id: WalkId): boolean;
  clear(): void;
}
export interface WalkOptions {
  world?: WalkWorld;
  /** Capsule base on the vertical axis. Omit y to start on the sampled terrain. */
  feet?: WalkPoint;
  yaw?: number;
  pitch?: number;
  radius?: number;
  height?: number;
  eyeHeight?: number;
  speed?: number;
  runSpeed?: number;
  /** Exponential response and braking rates in reciprocal seconds. */
  response?: number;
  braking?: number;
  stepHeight?: number;
  /** Maximum uphill angle in radians on sampled terrain. */
  maxSlope?: number;
  gravity?: number;
  /** Zero by default. */
  jumpHeight?: number;
  /** Radians per CSS pixel. */
  sensitivity?: number;
  /** Radians per second for keyboard and stick. */
  turnSpeed?: number;
  pitchLimit?: number;
  invertY?: boolean;
  stepLength?: number;
  bob?: number;
  lean?: number;
  reducedMotion?: boolean;
  onStep?: (surface: WalkId, side: 'left' | 'right', walk: Walk) => void;
}
export type WalkInput = Pick<Input, 'axis' | 'down' | 'pressed' | 'paused'> & {
  readonly delta: Readonly<{ x: number; y: number }>;
};
export interface WalkBlocker {
  readonly id: WalkId | null;
  readonly surface: WalkId | null;
  readonly normal: Readonly<{ x: number; z: number }>;
  readonly reason: 'wall' | 'slope' | 'ceiling' | 'void' | 'occupied' | 'terrain';
}
export class Walk {
  constructor(camera: Camera, options?: WalkOptions);
  readonly camera: Camera;
  readonly world: WalkWorld;
  readonly radius: number;
  readonly height: number;
  readonly eyeHeight: number;
  /** Borrowed world state. Use teleport to change the pose. */
  readonly feet: Readonly<Vector3>;
  readonly velocity: Readonly<Vector3>;
  readonly yaw: number;
  readonly pitch: number;
  readonly grounded: boolean;
  readonly surface: WalkId | null;
  readonly steps: number;
  readonly travelled: number;
  readonly droppedTime: number;
  readonly blocked: boolean;
  /** Details of the collider or terrain boundary that blocked movement on this frame, or null. */
  readonly blocker: WalkBlocker | null;
  readonly stuck: boolean;
  readonly paused: boolean;
  readonly disposed: boolean;
  reducedMotion: boolean;
  onStep?: WalkOptions['onStep'];
  teleport(feet: WalkPoint, yaw?: number, pitch?: number): boolean;
  /** Preserve stride and turn momentum into the new yaw for equal-scale upright worlds. */
  handoff(from: Walk, feet: WalkPoint, yaw?: number, pitch?: number): boolean;
  /** Read an externally posed camera. Reject occupied destinations. */
  sync(): boolean;
  stop(): this;
  pause(flag?: boolean): this;
  update(input: WalkInput, dt: number): this;
  dispose(): void;
}
