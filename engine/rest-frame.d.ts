import type { Stage } from './runtime.js';

// Independent of the renderer and camera chosen by the application.
type RestStage = Pick<Stage, 'canvas' | 'adaptive' | 'budget' | 'governor' | 'disposed' | 'running'
  | 'paused' | 'hidden' | 'outside' | 'lost' | 'holds'> & {
    request(frames?: number): void;
    quality(scale: number, auto?: boolean): void;
  };

export type RestFrameOptions<T = undefined> = {
  /** Event targets default to the Stage canvas, its document and its window. */
  canvas?: EventTarget | null;
  doc?: Document | null;
  windowRef?: Window | null;
  /** Monotonic milliseconds. Defaults to performance.now(). */
  now?: () => number;
  /** Request a settled view after this many still milliseconds. Default 720. */
  fineMs?: number;
  /** Default 1200, at least fineMs. Set both to 0 for immediate rest with reduced motion. */
  idleMs?: number;
  /** Allow one adaptive increase to the current maximum. Default true. */
  refine?: boolean;
} & (
  | { idleDelay?: never; onIdle?: never }
  | {
      /** Milliseconds to the next callback. Return zero to stop. No callback requests a draw automatically. */
      idleDelay(frame: T | undefined, elapsedMs: number, first: boolean): number;
      /** Receives the latest idle frame, including updates from explicit Stage requests. */
      onIdle(frame: T | undefined): void;
    }
);

export interface RestFrame<T = undefined> {
  readonly idle: boolean;
  readonly fine: boolean;
  /** Call from the Stage step. True allows the application to set stage.continuous to false.
   * Supply a pure viewKey to allow a parked Stage to settle immediately after a focus or page change.
   * It runs only at rest and on return. Include camera, content and any visual transitions.
   * Return undefined to require normal settling. Eligibility is checked on every draw.
   */
  update(eligible: boolean, frame?: T, viewKey?: () => string | number | undefined): boolean;
  /** Restart settling for a programmatic change. Also requests frames if already idle. */
  wake(): void;
  dispose(): void;
}

/** Optional still-view policy. Use stage.own(createRestFrame(stage)) for automatic cleanup. */
export function createRestFrame<T = undefined>(stage: RestStage, options?: RestFrameOptions<T>): RestFrame<T>;
