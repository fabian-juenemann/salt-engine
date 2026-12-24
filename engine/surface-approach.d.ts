import type { Material } from 'three';

export interface SurfaceApproach {
  /** Zoom at which the way down begins. */
  readonly from: number;
  /** Closest distance from the centre, in radii. */
  readonly closest: number;
  readonly closestZoom: number;
  /** False where the framed view is already as close as the closest point. */
  readonly open: boolean;
  /** State the body before the other calls of a frame. `radii` can only raise the closest point. */
  set(radius: number, distance: number, radii?: number): this;
  /** Distance from the centre, for any zoom at or below `from`. */
  distance(zoom: number): number;
  /** The zoom that belongs to a distance. */
  zoomAt(distance: number): number;
  /** Share of the opening height that is left, 1 to nearly 0. */
  pace(zoom: number): number;
  /** 0 in the framed view, 1 at the closest point. */
  progress(zoom: number): number;
  /** Write the setting of `fadeNearCamera`. `begin` (0.60) and `end` (0.35) are shares of the height. Keep `camera.near` below `end`. */
  fade<T extends { x: number; y: number }>(zoom: number, out: T, options?: { begin?: number; end?: number }): T;
}
export function createSurfaceApproach(options?: { from?: number; closest?: number }): SurfaceApproach;

/** Fade a material where it comes close to the camera. Changes its fragment shader once. A later call can link another setting. */
export function fadeNearCamera<T extends Material>(material: T, setting: { value: { x: number; y: number } }): T;
