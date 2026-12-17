import type { Stage } from './runtime.js';

/**
 * performance: 60 frames. Resolution gives way first (down to 0.62), then effects.
 * cinema: 60 frames or a steady 30. Then rays, AO and mirrors give way. Resolution is last and stays at 0.85 or above.
 * cinema30: always a steady 30 frames, with 33.3 ms for a sharp picture.
 * eco: only on request. No post-processing pass, 30 frames, at most 0.8 of the size.
 *
 * Every frame is shown equally long. Displays with 60, 90, 120 or 240 Hz give exactly 30 frames. Other fast
 * displays use the next steady rate above it: 37.5 frames with 26.7 ms at 75 Hz, 36 with 27.8 ms at 144 Hz.
 * stage.report().targetFps contains the real rate.
 */
export type LegacyRenderModeName = 'performance' | 'cinema' | 'cinema30' | 'eco';
/**
 * photoreal30 (Salt 2.0 frame core): a steady 30 frames from ceil(hz / 30.5) refreshes (30.0 at 60 and
 * 120 Hz, 28.8 at 144 Hz), internal scale 0.67 to 0.85 (0.83 nominal) moved by a GPU-p90 governor inside
 * targets allocated once (subrect), a depth prepass with EQUAL shading and at most 14 texture units
 * per material. Needs a LensPass on the Stage; parts it cannot take are listed in report().photoreal.
 * Set it before rig.warmup(): it adds the prepass and subrect programs.
 */
export type PhotorealModeName = 'photoreal30';
/**
 * The render mode names a program types. The four legacy names by default, so code written against
 * 1.5.1 keeps its exact union. Importing photoreal30.js (or its types) adds 'photoreal30' here by
 * module augmentation: from then on set(), mode() and every reported name include it.
 */
export interface RenderModeNames {
  performance: true;
  cinema: true;
  cinema30: true;
  eco: true;
}
export type RenderModeName = keyof RenderModeNames & string;

export interface RenderModePlan {
  readonly fps: number;
  /** May change between fps and a steady 30. */
  readonly steady: boolean;
  /** Scale that is kept as long as an effect can still give way. */
  readonly minScale: number;
  /** Lowest scale after every effect has given way. */
  readonly lastScale: number;
  readonly maxScale: number;
  /** Follow the physical pixels of the display, within maxPixels of the Stage. */
  readonly dense: boolean;
  /** False removes the post-processing pass. */
  readonly post: boolean;
  readonly effectsFirst: boolean;
  /** Factors for the refresh rate and the size of reflections. */
  readonly mirrorRate: number;
  readonly mirrorResolution: number;
}

/** Plan of photoreal30: a RenderModePlan with the frame core settings. */
export interface PhotorealModePlan extends RenderModePlan {
  readonly photoreal: true;
  /** Scale the mode starts at. */
  readonly nominal: number;
  /** Frame interval of ceil(hz / 30.5) refreshes instead of the nearest steady rate. */
  readonly divisor: boolean;
  /** Targets at maxScale once, the scale moves a viewport (stage.setSubrect()). */
  readonly subrect: boolean;
  /** Depth prepass with EQUAL shading (lens.setPrepass()). */
  readonly prepass: boolean;
  /** claimUnits() caps materials at 14 texture units (setStrictUnits()). */
  readonly strictUnits: boolean;
  /** Pixel budget of the allocated subrect ceiling. */
  readonly maxPixels: number;
}

export const RENDER_MODES: Readonly<Record<LegacyRenderModeName, RenderModePlan>>;
/** Modes of the Salt 2.0 frame core, kept apart from RENDER_MODES. */
export const PHOTOREAL_MODES: Readonly<Record<PhotorealModeName, PhotorealModePlan>>;
/** The plan of a mode name: null for 'default', undefined for an unknown name. */
export function modePlan(name: 'default'): null;
export function modePlan(name: PhotorealModeName): PhotorealModePlan;
export function modePlan(name: LegacyRenderModeName): RenderModePlan;
export function modePlan(name: string): RenderModePlan | null | undefined;
/**
 * Effects give way in this order: rays, ao, mirrors. Own effects follow. createStageRig() registers all three;
 * ao fades the AO and contact shadows of the lens, and an own rig.modes.effect('ao', set) replaces it. A custom
 * Stage registers what it has under these names: new RenderModes(stage).effect('mirrors', set).
 */
export const EFFECT_ORDER: readonly ['rays', 'ao', 'mirrors'];

/**
 * Why the budget moved.
 * request: the app chose a mode. gpu-budget, cpu-budget, late-frames: the graphics processor, the script or
 * late frames needed more than the frame time. trial: cinema at 30 tries 60 again. trial-failed: the trial did not
 * hold. headroom: enough time was free to return a step. calm: the lowest resolution was not needed for a while.
 */
export type BudgetReason = 'request' | 'gpu-budget' | 'cpu-budget' | 'late-frames' | 'trial' | 'trial-failed' | 'headroom' | 'calm';

/** One step of the budget, also stage.report().downshifts. */
export interface BudgetEvent {
  /** stage.time in seconds. */
  time: number;
  /**
   * fps: frame rate (from and to in frames). effect: one effect (from and to: 1 on, 0 off). resolution: lowest scale.
   * mode: set(). A photoreal30 ladder slot step is an effect named 'ladder:<slot>' whose from and to
   * run from 1 (top step) to 0 (bottom step).
   */
  kind: 'fps' | 'effect' | 'resolution' | 'mode';
  direction: 'down' | 'up';
  from: number;
  to: number;
  /** Name of the effect for kind 'effect' ('ladder:<slot>' for a ladder slot), otherwise null. */
  effect: string | null;
  reason: BudgetReason;
  mode: RenderModeName | 'default';
  requestedMode: RenderModeName | 'default';
  /** Frames per second the mode aims for after this step. */
  modeFps: number;
  /** Real pace in frames per second after this step, 0 for the rate of the display. */
  targetFps: number;
  scale: number;
  /** Effects that are faded out after this step. */
  effects: string[];
}

/** Trials of cinema at 30 frames: a short return to 60 after a pause that doubles after each failed trial. */
export interface RenderModesTrial {
  /** A trial at 60 frames runs now. */
  active: boolean;
  /** Failed trials in a row. */
  failures: number;
  /** Calm milliseconds at 30 frames before the next trial. */
  cooldownMs: number;
}
/** Sharpening for an image that was rendered at this share of the output size. 0 at full size. */
export function upscaleSharpness(ratio: number): number;

export interface RenderModesOptions {
  mode?: RenderModeName | 'default' | null;
  /** Physical pixels per CSS pixel. Default window.devicePixelRatio. */
  density?: () => number;
}

export interface RenderModeEffect {
  /** Faded out, or on the way there. */
  dropped: boolean;
  /** 1 is full, 0 is off. */
  readonly amount: number;
  /** Measured time of the effect in milliseconds, 0 when unknown. */
  readonly cost: number;
}

export interface RenderModesReport {
  mode: RenderModeName | 'default';
  requestedMode: RenderModeName | 'default';
  fps: number;
  reason: BudgetReason | null;
  trial: RenderModesTrial;
  scale: number;
  minScale: number;
  maxScale: number;
  dropped: string[];
  /** Only while photoreal30 runs. */
  photoreal?: RenderModesPhotorealReport;
}

export interface RenderModesPhotorealReport {
  /** The Stage renders into a subrect of targets allocated at the ceiling. */
  subrect: boolean;
  /** The lens draws a depth prepass. */
  prepass: boolean;
  /** Why a part is missing, for example 'subrect: no LensPass on the Stage'. Empty when all are on. */
  reasons: string[];
  governor: { scale: number; p90: number; clock: string; hz: number; divisor: number; fps: number };
  /** Ladder slots in registration order with their current step. */
  ladder: Array<{ name: string; step: number; value: unknown }>;
}

export interface LadderSlotOptions<T = unknown> {
  /** From best to cheapest, at least two. */
  steps: readonly T[];
  /** Receives one entry of steps. */
  set: (step: T) => void;
}

export interface LadderSlot<T = unknown> {
  readonly name: string;
  /** Index into steps, 0 is the best. */
  readonly step: number;
  readonly value: T;
  /** Unregisters the slot and restores steps[0]. False when it was already removed. */
  remove(): boolean;
}

/** Drives frame rate, resolution and effects of a Stage. createStageRig() creates one as rig.modes. */
export class RenderModes {
  constructor(stage: Stage, options?: RenderModesOptions);
  readonly stage: Stage;
  readonly name: RenderModeName | 'default';
  /** The name of the last set() call. */
  readonly requested: RenderModeName | 'default';
  /** Frames per second the mode aims for now. */
  readonly fps: number;
  /** Why the mode runs at fps now, null at its planned rate. */
  readonly reason: BudgetReason | null;
  /** Recent budget steps, oldest first, at most 32. */
  readonly downshifts: readonly BudgetEvent[];
  /**
   * The pass the modes manage: stage.pass with post-processing, the lens eco mode parked (stage.pass
   * is null there). The Stage draws the overlays of a parked lens after its scene.
   */
  readonly lens: NonNullable<Stage['pass']> | null;
  readonly trial: RenderModesTrial;
  readonly dropped: string[];
  /** Why photoreal30 runs without subrect or prepass, [] when complete, null outside photoreal30. */
  readonly photorealReasons: string[] | null;
  /**
   * A rung of the photoreal30 degradation ladder below the resolution governor. When the governor
   * sits at its minimum scale and the GPU p90 stays over its high mark for two windows, the first
   * slot that is not at its last step steps down; a p90 under the low mark for three windows steps
   * the last lowered slot back up. Leaving photoreal30 and dispose() restore steps[0].
   */
  ladderSlot<T>(name: string, options: LadderSlotOptions<T>): LadderSlot<T>;
  readonly effects: ReadonlyMap<string, RenderModeEffect>;
  /** Resolves when the shaders of the chosen mode are ready. */
  readonly ready: Promise<void>;
  /** 'default' restores the settings from before the first mode. */
  set(name: RenderModeName | 'default'): this;
  /**
   * Narrow or widen the scale range of the current mode: { min, max, nominal = max }, all in
   * [0.25, 1]. The budget, the photoreal30 governor and the subrect follow at once; null gives the
   * plan's own range back. set() of another mode drops it.
   */
  setScaleRange(range: { min: number; max: number; nominal?: number } | null): this;
  /** The scale range in use, null without a mode. */
  readonly scaleRange: { min: number; max: number; nominal: number } | null;
  /**
   * Register something a mode may fade out. set() receives 1 for full and 0 for off.
   * mode() runs when another mode is chosen. Returns a function that removes the effect.
   */
  effect(name: string, set: (amount: number) => void, options?: { mode?: ((plan: RenderModePlan) => void) | null }): () => boolean;
  /** Same as stage.onBudget(): called on every step down or recovery and on set(). */
  onBudget(listener: (event: BudgetEvent) => void): () => boolean;
  /** Runs once per drawn frame, as a Stage task. */
  update(stage?: Stage, dt?: number): void;
  /**
   * Feed one frame in milliseconds. A Stage does this by itself. Use 0 for a missing graphics time.
   * photoreal30 only counts frames for its ladder slots: its pacing30 governor owns the load.
   */
  sample(frameMs: number, gpuMs?: number, cpuMs?: number): void;
  report(): RenderModesReport;
  /**
   * Restores the settings from before the first mode, also the post-processing pass, at once (no
   * deferred switch outlives the modes). On a disposed Stage it disposes a lens that eco mode parked,
   * because no Stage holds it any more, and releases its hold on the strict unit cap.
   */
  dispose(): void;
}
