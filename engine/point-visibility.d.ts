import type { Points } from 'three';

export interface PointVisibilityOptions {
  /** Signed words per vertex. XYZ start at offset zero. Default 3. */
  stride?: number;
  /** Local distance per signed word. Use extent / 32767 for normalised shorts. Default 1. */
  scale?: number;
  /** Upper bound on every rendered point diameter, in render-target pixels. At least one. */
  maxDiameterPx: number;
  /** Optional soft time budget per task in milliseconds. Zero (default) builds synchronously.
   * A positive value defers preparation. The original draw is retained until completion. */
  sliceMs?: number;
}

export interface PointVisibility {
  /** True only while a complete grid is available. */
  readonly ready: boolean;
  /** Grid, preparation and plane bytes, excluding the geometry and Three.js objects. */
  readonly byteLength: number;
  /** Restore the previous callbacks. Also called when the geometry is disposed. */
  dispose(): void;
}

/**
 * Suppress a wholly invisible draw of static signed-short Points.
 * Pass the position attribute's original array. Local centres must follow
 * the declared scale without shader displacement. Changing the position
 * attribute or signalling a buffer update disables culling.
 */
export declare function attachPointVisibility(points: Points, coords: Int16Array,
  options: PointVisibilityOptions): PointVisibility;
