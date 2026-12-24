/** Linear light, three floats per pixel, first row at the top. */
export interface Picture { width: number; height: number; data: Float32Array }
export interface FlipOptions {
  /** Pixels of the display per degree of sight. Default 67, a 4K display of 0.69 m seen from 0.70 m. */
  pixelsPerDegree?: number;
}
export interface StarOptions {
  /** Brightest small lights to look at. Default 400. */
  limit?: number;
  /** Least linear light above the surroundings. Default 0.02. */
  contrast?: number;
}
export interface PooledDistance {
  /** Fourth-power mean of the map: 0 for the same picture. Small clear faults keep their weight. */
  distance: number;
  mean: number;
  /** Weighted median, the single value the FLIP paper recommends. */
  median: number;
  /** Mean of the `spot` highest pixels. */
  worst: number;
  /** Share of the pixels above 0.1. */
  visible: number;
}
export interface SmallLight { x: number; y: number; light: number }
export interface StarComparison {
  count: number;
  /** Lights of the reference with less than half their light in the test picture. */
  lost: number;
  /** Lights of the test picture that the reference does not have. */
  extra: number;
  /** Median light of the test picture over the reference, null without stars. */
  gain: number | null;
  lostAt: SmallLight[];
  extraAt: SmallLight[];
}
export interface PictureDistance extends PooledDistance {
  /** How far the test picture sat to the right and down, in pixels. Taken back before the comparison. */
  shift: { x: number; y: number };
  stars: StarComparison;
  map: Float32Array;
}
export interface PictureDistanceOptions extends FlipOptions {
  spot?: number;
  /** false compares the pictures where they are. Default true. */
  align?: boolean;
  stars?: StarOptions;
}
export interface MotionFrame { sharpness: number; false: number; flicker: number | null }
export interface MotionReport {
  frames: number;
  /** Share of the fine detail of the reference that is in the frames. */
  sharpness: number | null;
  /** Fine detail that the reference does not have, as a share. */
  false: number | null;
  /** Change of the error from frame to frame, in steps of 255. */
  flicker: number | null;
  /** Stars that could be followed. */
  stars: number;
  /** Change of a star's light from frame to frame that the reference does not have. 0.1 is ten percent. */
  shimmer: number | null;
  shimmer95: number | null;
  /** Frames by which the picture trails, null without motion. */
  lag: number | null;
}
export const PIXELS_PER_DEGREE: number;
export function pictureFrom(values: Uint8Array | Uint8ClampedArray | Uint16Array, width: number, height: number, options?: { channels?: 3 | 4; flip?: boolean }): Picture;
export function pictureBytes(picture: Picture): Uint8Array;
export function flipMap(reference: Picture, test: Picture, options?: FlipOptions): Float32Array;
export function poolMap(map: Float32Array, options?: { spot?: number }): PooledDistance;
export function heatMap(map: Float32Array, options?: { full?: number }): Uint8Array;
export function findStars(picture: Picture, options?: StarOptions): SmallLight[];
export function compareStars(reference: Picture, test: Picture, options?: StarOptions): StarComparison;
export function pictureShift(reference: Picture, test: Picture): { x: number; y: number };
export function pictureDistance(reference: Picture, test: Picture, options?: PictureDistanceOptions): PictureDistance;
export class MotionDistance {
  constructor(options?: { stars?: number; contrast?: number });
  readonly frames: MotionFrame[];
  /** Consecutive frames in order, each with the reference of the same moment. */
  add(reference: Picture, test: Picture): MotionFrame;
  read(): MotionReport;
}
