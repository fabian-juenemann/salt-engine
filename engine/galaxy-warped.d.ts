import type { Camera, Group, PerspectiveCamera, WebGLRenderer } from 'three';
import type { Galaxy, GalaxyOptions, GalaxyReport } from './galaxy.js';

export type { GalaxySample } from './galaxy.js';
export { buildStellarDisc } from './galaxy-volume.js';
export type { StellarDisc, StellarDiscOptions } from './galaxy-volume.js';

export const GALAXY_RENDERER_REVISION: 1;
/** Normalised radius where the outer warp begins. The default 0.60 is about 9.2 kpc. */
export const DEFAULT_WARP_ONSET: number;

/** Vertical displacement in galactic radii at a point in the local XZ plane. */
export function warpHeight(x: number, z: number, onset?: number): number;

export interface WarpedGalaxyOptions extends GalaxyOptions {
  /** Normalised radius in [0, 0.9]. Defaults to DEFAULT_WARP_ONSET. */
  warpOnset?: number;
}

export interface WarpedGalaxyReport extends GalaxyReport {
  /** Allocated integration target dimensions in pixels. Both are zero without a target. */
  width: number;
  height: number;
  /** True when the projected galaxy lies outside the view. */
  culled: boolean;
  /** Estimated draws for the visible layers including any integration pass. */
  draws: number;
  /** Fraction of the image covered by the visible volume rectangle, excluding guard texels. */
  areaFraction: number;
  /** Base integration budgets. Grazing angles and early termination affect the actual step count. */
  minSamples: number;
  maxSamples: number;
  /** Consecutive comparisons with unchanged camera and volume inputs. */
  stillFrames: number;
  reused: boolean;
  marched: boolean;
}

export interface WarpedGalaxy extends Galaxy {
  /** Alias for root. */
  readonly group: Group;
  /** The last preparation used an existing image. */
  readonly reused: boolean;
  /** The volume inputs matched the previous view. */
  readonly resting: boolean;
  /** Integration ran in the target or was left to the main pass. */
  readonly marched: boolean;
  /**
   * Call after sample with the full output dimensions in pixels.
   * Scale ranges from 0.25 to 1 and defaults to 0.625.
   * Set reuse to false to measure repeated draws and crop to false for an uncropped reference.
   * Returns true when the main pass will display a prepared image.
   */
  prepare(renderer: WebGLRenderer, camera: PerspectiveCamera, width: number, height: number,
    scale?: number, reuse?: boolean, crop?: boolean): boolean;
  report(): WarpedGalaxyReport;
  /** Optional compatibility hook. The built-in renderer uses sample and prepare. */
  update?(time: number, camera: Camera, renderer?: WebGLRenderer, ...args: unknown[]): void;
  [key: string]: unknown;
}

/** One local radius represents 50,000 light years. */
export function buildGalaxy(options?: WarpedGalaxyOptions): WarpedGalaxy;
