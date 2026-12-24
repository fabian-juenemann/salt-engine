import type { ShaderMaterial, WebGLRenderTarget } from 'three';
import type { LensPass } from './lens.js';
import type { Stage } from './runtime.js';

type StillStage = Pick<Stage, 'renderer' | 'pass' | 'dimensions' | 'output' | 'requests' | 'remaining' | 'frame' | 'lost' | 'disposed'> & {
  request(frames?: number): unknown;
  draw(dt?: number, actualMs?: number): void;
};

/** Frames per picture unless the application asks for another number: 13. */
export const STILL_SAMPLES: 13;

/** Offsets in pixels as x, y pairs, from the centre of the pixel. The first is the centre itself. Default 13. */
export function stillPattern(samples?: 5 | 9 | 13 | 17): Float64Array;

/**
 * Lets a view at rest settle into the mean of a few frames, each shifted by a fraction of a pixel.
 * Use stage.own(new StillImage(stage)) and call update() at the end of the Stage step.
 */
export class StillImage {
  /** Throws when the LensPass already has one. */
  constructor(stage: StillStage, options?: { lens?: LensPass; samples?: 5 | 9 | 13 | 17 });
  readonly stage: StillStage;
  readonly lens: LensPass;
  readonly samples: number;
  /** Frames in the picture on the canvas: 0 for a live picture. Hold the time of the scene while this is not 0. */
  readonly count: number;
  /** The one extra buffer, or null. It exists only while a picture settles. */
  readonly target: WebGLRenderTarget | null;
  readonly disposed: boolean;
  /** False without a colour buffer of half floats. The picture then stays live. */
  readonly supported: boolean;
  readonly settling: boolean;
  readonly settled: boolean;
  /** Bytes of the extra buffer: 0 at rest and in motion. */
  readonly bytes: number;
  /**
   * Call once per frame in the Stage step, after the camera is set and with stage.continuous false at rest.
   * rest: nothing moves, loads or fades. Returns true while the picture needs frames after this one. The Stage draws
   * them. A stage.request() in between shows the live picture and starts again.
   */
  update(rest: boolean): boolean;
  /**
   * Draw a finished picture at once, for a saved image. The Stage step and stage.tasks are left out, so draw one
   * frame before this one. Returns false when the canvas shows a live picture.
   */
  take(): boolean;
  /**
   * Compile the programs ahead. final: a material that takes the place of lens.final at times.
   * Without KHR_parallel_shader_compile nothing settles before this. Resolves to false when it failed.
   */
  prepare(final?: ShaderMaterial): Promise<boolean>;
  /** Back to live pictures from the next frame on. */
  cancel(): void;
  dispose(): void;
}
