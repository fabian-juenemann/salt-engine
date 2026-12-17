import type {OrthographicCamera, PerspectiveCamera, Sphere} from 'three';
import type {Actor, PlayOptions} from './models.js';

export interface AnimationLODOptions {
  /** Projected motion-sphere diameter as a fraction of viewport height. Default 0.3. */
  full?: number;
  /** Threshold for medium detail. Default 0.08. */
  mid?: number;
  /** Requested evaluation rates while visible. Defaults are 30 and 12 Hz. */
  midHz?: number;
  farHz?: number;
  /** Maximum scheduled pose evaluations per update. Default Infinity. */
  maxUpdates?: number;
  /** Interpolate between sampled poses. Default true. */
  smooth?: boolean;
}

export interface AnimationTrack {
  /** Scheduler owns actor.root.visible. Use enabled to hide the whole actor. */
  enabled: boolean;
  readonly level: 'full' | 'mid' | 'far' | 'off';
  /** Seconds of animation time deferred since this actor was last sampled. */
  readonly pending: number;
  /** Immediately advance to the scheduler clock before editing or reading an exact pose. */
  sync(): this;
  /** Synchronize before changing clip or starting a crossfade. */
  play(clip: string | number, options?: PlayOptions): this;
  /** Detach without disposing the caller-owned actor. */
  dispose(): void;
}

export interface AnimationStats {
  full: number;
  mid: number;
  far: number;
  culled: number;
  updated: number;
  deferred: number;
  interpolated: number;
  /** Raw byte count of the allocated pose sample buffers. */
  poseBytes: number;
}

export class AnimationLOD {
  constructor(options?: AnimationLODOptions);
  readonly size: number;
  readonly stats: Readonly<AnimationStats>;
  /** A conservative actor-root-local sphere for the entire animated silhouette. */
  add(actor: Actor, bounds: Sphere, options?: {smooth?: boolean}): AnimationTrack;
  /** Step once per frame after moving roots and the camera. Stats are reused. */
  update(dt: number, camera: PerspectiveCamera | OrthographicCamera): Readonly<AnimationStats>;
  /** Detach all tracks, leaving actors alive. */
  dispose(): void;
}
