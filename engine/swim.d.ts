import type { Camera } from 'three';
import { Walk, type WalkOptions } from './walk.js';

export interface SwimBounds {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}
export type SwimMode = 'dry' | 'wade' | 'float' | 'swim' | 'dive';
export type SwimLevel = number | ((x: number, z: number) => number | null);
export interface SwimOptions extends WalkOptions {
  /** World Y, optionally sampled at the capsule axis. Return null for dry land. */
  level?: SwimLevel;
  /** Inclusive XZ water mask. Add solids to WalkWorld for physical walls. */
  bounds?: SwimBounds;
  /** Eye clearance above calm water, in meters. */
  floatEye?: number;
  /** Desired eye height above the feet on a full dive, limited by capsule clearance. */
  diveEye?: number;
  /** Full horizontal, descending and passive rising speeds in meters per second. */
  swimSpeed?: number;
  diveSpeed?: number;
  riseSpeed?: number;
  /** Runs once after an eye crossing, with hysteresis. Pose changes seed silently. */
  onCross?: (underwater: boolean, swim: Swim) => void;
}
export class Swim extends Walk {
  constructor(camera: Camera, options?: SwimOptions);
  readonly mode: SwimMode;
  /** Current sampled surface Y, or null outside the water field. */
  readonly level: number | null;
  /** Fraction of capsule height below the water, clamped to [0, 1]. */
  readonly immersion: number;
  /** Signed surface Y minus camera Y. Positive below water, null outside the field. */
  readonly eyeDepth: number | null;
  readonly underwater: boolean;
  onCross?: SwimOptions['onCross'];
}
