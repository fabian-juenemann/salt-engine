import type { Stage } from './runtime.js';
import type { Picture } from './picture-distance.js';
export interface ReferenceImageOptions {
  /** Samples in every pixel. Default 256. */
  samples?: number;
  /** Whole pixels the picture moves between samples, taken back in the mean. Averages noise that is fixed to the screen. Default 3. */
  spread?: number;
}
export interface TakeOptions {
  /** Runs after every `block` samples. Await a fence or an animation frame here. */
  each?(done: number): unknown;
  block?: number;
  /** First sample and the one after the last, for two halves. */
  from?: number;
  to?: number;
  /** Runs before every sample is drawn and before its shift, so it may move the camera or put another one in place. */
  before?(index: number): void;
}
/** Offsets in pixels as x, y pairs with a mean of zero. */
export function sampleOffsets(count: number): Float64Array;
export class ReferenceImage {
  constructor(stage: Stage, options?: ReferenceImageOptions);
  readonly samples: number;
  readonly spread: number;
  readonly disposed: boolean;
  /**
   * The view as it stands, in linear light. Hold the loop of the Stage first: stage.hold().
   * Everything in the picture has to follow camera.projectionMatrix. A shader with rays of its own comes out smeared.
   * Rejects when the canvas changes its size, when dispose() runs meanwhile, or while another capture of the Stage runs.
   */
  take(options?: TakeOptions): Promise<Picture>;
  dispose(): void;
}
