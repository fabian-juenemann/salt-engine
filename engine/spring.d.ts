import type { Vector3 } from 'three';

export interface SpringOptions {
  /** Natural frequency in Hz (default 3.0; 1.5 = cinematic/heavy, 6.0 = snappy UI). */
  freq?: number;
  /** Damping ratio (<1 bouncy overshoot, 1 critically damped, >1 viscous). Default 0.72. */
  damping?: number;
  /** Initial response (0 = smooth, 1 = immediate, negative = anticipation pull-back). Default 0. */
  response?: number;
}

export function damp(current: number, target: number, halfLife?: number, dt?: number): number;
export function dampAngle(current: number, target: number, halfLife?: number, dt?: number): number;

export class Spring {
  value: number;
  target: number;
  velocity: number;
  freq: number;
  damping: number;
  response: number;
  constructor(initial?: number, options?: SpringOptions);
  set(value: number, resetVelocity?: boolean): this;
  impulse(velDelta: number): this;
  step(dt: number, target?: number): number;
  readonly settled: boolean;
}

export class Spring3 {
  readonly x: Spring;
  readonly y: Spring;
  readonly z: Spring;
  readonly value: Vector3;
  constructor(initial?: Vector3 | readonly [number, number, number] | null, options?: SpringOptions);
  set(v: Vector3 | readonly [number, number, number], resetVelocity?: boolean): this;
  impulse(v: Vector3 | readonly [number, number, number]): this;
  step(dt: number, target?: Vector3 | readonly [number, number, number]): Vector3;
  readonly settled: boolean;
}
