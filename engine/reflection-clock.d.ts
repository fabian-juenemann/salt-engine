import type { Camera, Scene, WebGLRenderer } from 'three';

/** Cadence preset for planar reflections or cube reflection probes. */
export type ReflectionClockMode = 'planar' | 'probe';

/** Decision code explaining the latest `due()` evaluation in `report().reason`. */
export type ReflectionClockReason =
  | 'cold' | 'invalidated' | 'teleport' | 'idle' | 'cooldown'
  | 'lighting' | 'starvation' | 'motion' | 'budget' | 'cached';

/** Minimal camera pose accepted when a Three.js `Camera` instance is not passed. */
export interface ReflectionCameraPose {
  position?: { readonly x: number; readonly y: number; readonly z: number };
  quaternion?: { readonly x: number; readonly y: number; readonly z: number; readonly w: number };
}

/** Camera argument accepted by `due()`, `mark()`, and `capture()`. */
export type ReflectionCameraInput = Camera | ReflectionCameraPose;

/**
 * Structural contract compatible with `ReflectionProbe` from `engine/reflections.js`.
 * `ReflectionClock.capture()` invokes `probe.capture(renderer, scene, true)` when due.
 */
export interface ReflectionProbeLike {
  readonly count?: number;
  readonly dirty?: boolean;
  capture(renderer: WebGLRenderer, scene: Scene, force?: boolean): boolean;
}

/**
 * Budget snapshot compatible with `LightBudget.report()`.
 * `budgetMS` and `weight` scale update affordability; `version` or `epoch` signals lighting changes.
 */
export interface LightBudgetReportLike {
  budgetMS?: number;
  weight?: number;
  version?: number | string;
  epoch?: number | string;
}

/** `LightBudget`-compatible source whose `report()` provides `{ budgetMS, weight }`. */
export interface LightBudgetSource {
  report(): LightBudgetReportLike;
}

/** Per-frame overrides and motion/lighting inputs passed to `due()`, `mark()`, or `capture()`. */
export interface ReflectionClockState {
  probe?: ReflectionProbeLike | null;
  roughness?: number;
  worldSpeed?: number;
  lightDelta?: number;
  lightVersion?: number | string;
  lightingVersion?: number | string;
  costMS?: number;
}

/**
 * Budget input accepted by `due()`, `mark()`, and `capture()`.
 * Accepts a `LightBudget` object with `report()`, a report snapshot, or a combined report+state object
 * when `state` is omitted.
 */
export type ReflectionBudgetInput =
  | LightBudgetSource
  | (LightBudgetReportLike & ReflectionClockState);

/**
 * Options for `new ReflectionClock(options)`.
 * Defaults follow `mode` (`'probe'` when `probe` is given, otherwise `'planar'`).
 */
export interface ReflectionClockOptions {
  mode?: ReflectionClockMode;
  probe?: ReflectionProbeLike | null;
  minInterval?: number;
  baseInterval?: number;
  maxInterval?: number;
  costMS?: number;
  posThreshold?: number;
  rotThreshold?: number;
  speedThreshold?: number;
  teleportDistance?: number;
  teleportAngle?: number;
  roughness?: number;
  roughnessScale?: number;
  lightThreshold?: number;
  lightJump?: number;
  attackTau?: number;
  releaseTau?: number;
}

/** Read-only telemetry snapshot reused across `report()` calls (no per-frame allocation). */
export interface ReflectionClockReport {
  readonly due: boolean;
  readonly reason: ReflectionClockReason;
  readonly updates: number;
  readonly skipped: number;
  readonly teleports: number;
  readonly starvations: number;
  readonly interval: number;
  readonly hz: number;
  readonly elapsed: number;
  readonly affordability: number;
  readonly budgetMS: number;
  readonly weight: number;
  readonly costMS: number;
  readonly roughness: number;
  readonly worldSpeed: number;
  readonly posDelta: number;
  readonly rotDelta: number;
  readonly dirty: boolean;
  readonly lastUpdate: number | null;
}

/**
 * Adaptive cadence scheduler for planar reflections and `ReflectionProbe` captures.
 * Driven by `LightBudget.report()` (`budgetMS`, `weight`), camera pose/motion, roughness,
 * world speed, and lighting changes without per-frame allocations.
 */
export declare class ReflectionClock {
  mode: ReflectionClockMode;
  probe: ReflectionProbeLike | null;
  minInterval: number;
  baseInterval: number;
  maxInterval: number;
  costMS: number;
  posThreshold: number;
  rotThreshold: number;
  speedThreshold: number;
  teleportDistance: number;
  teleportAngle: number;
  roughness: number;
  roughnessScale: number;
  lightThreshold: number;
  lightJump: number;
  attackTau: number;
  releaseTau: number;

  /** Throws `RangeError` if `mode` is unknown or interval/threshold invariants fail. */
  constructor(options?: ReflectionClockOptions);

  /**
   * Evaluates whether a reflection refresh is due at `timeSeconds`.
   * Pass a `LightBudget` instance (calls `.report()` for `weight` and `budgetMS`) or a report snapshot.
   */
  due(
    timeSeconds: number,
    camera?: ReflectionCameraInput | null,
    budget?: ReflectionBudgetInput | null,
    state?: ReflectionClockState | null
  ): boolean;

  /**
   * Records a completed reflection update and clears accumulated motion/lighting deltas.
   * Passing a positive `number` as `budget` (or `state.costMS`) updates the smoothed `costMS` estimate.
   */
  mark(
    timeSeconds?: number,
    camera?: ReflectionCameraInput | null,
    budget?: ReflectionBudgetInput | number | null,
    state?: ReflectionClockState | null
  ): this;

  /**
   * Runs `due()`, calls `probe.capture(renderer, scene, true)`, and marks completion if capture ran.
   * Resolves `state.probe` before `this.probe`; returns `false` if skipped or capture did not run.
   */
  capture(
    renderer: WebGLRenderer,
    scene: Scene,
    timeSeconds: number,
    camera?: ReflectionCameraInput | null,
    budget?: ReflectionBudgetInput | null,
    state?: ReflectionClockState | null
  ): boolean;

  /** Returns the reused telemetry object updated with the latest clock metrics. */
  report(): ReflectionClockReport;
}
