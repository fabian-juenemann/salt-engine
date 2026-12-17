import type { Object3D, Vector3 } from 'three';
import type { StageRigHandle, StageScale, StageRigOptions, StageAirOption } from './staging.js';
import type { LensOptions } from './lens.js';
import type { EnvLight } from './env-light.js';
import type { SkyLUTOptions } from './sky-lut.js';
import type { CloudLayer } from './cloud-layer.js';
import type { PhotorealM2Pipeline, PhotorealPipelineOptions } from './photoreal-m2.js';
import type { PhotorealAuditOptions, PhotorealAuditResult, ClayAuditOptions, ClayAuditResult } from './photoreal-audit.js';

export { createPhotorealPipeline } from './photoreal-m2.js';

export type PhotorealScenarioName = 'day' | 'golden' | 'overcast' | 'rain' | 'interior' | 'night' | 'studio';
/**
 * photoreal30 always presents at a steady 30 fps; the budget only moves the GPU work per frame.
 * '30fps': scale 0.83 in [0.67, 0.85], the calibrated range. '60fps': scale 0.75 in [0.67, 0.75],
 * headroom on a 60 Hz panel (the cadence stays 30 fps). 'quality': scale 1.0 in [0.67, 1.0].
 */
export type PhotorealBudget = '30fps' | '60fps' | 'quality';

/** Exposure keys of a scenario. */
export interface PhotorealExposureKeys {
  /** EV100 of the real scene (report and photometric rigs). */
  ev100: number;
  /** Stops over the look exposure. */
  compensation: number;
  /** Middle grey of the meter (0.18 neutral; night 0.09 keeps the dark). */
  key: number;
  /** Largest brightening of the meter in stops. */
  maxEV: number;
}

export interface PhotorealScenarioPreset {
  readonly hdri: string;
  readonly look: string;
  /** 'haze' builds the rig with the lens atmosphere (lamp airlight); false without. */
  readonly air: false | 'haze';
  /** 'hdri' shows the HDRI behind the scene, 'sky' the SkyLUT or cloud sky. */
  readonly background: 'sky' | 'hdri';
  readonly sky: Readonly<SkyLUTOptions> | false;
  readonly clouds: Readonly<{ cover: number; base: number }> | false;
  readonly exposure: Readonly<PhotorealExposureKeys>;
  readonly parts: Readonly<PhotorealPipelineOptions>;
}

export const PHOTOREAL_SCENARIOS: Readonly<Record<PhotorealScenarioName, PhotorealScenarioPreset>>;
export const PHOTOREAL_SCENARIO_NAMES: readonly PhotorealScenarioName[];
export const PHOTOREAL_BUDGETS: Readonly<Record<PhotorealBudget, Readonly<{ scale: number; drs: readonly [number, number] }>>>;

/** The frozen preset of a scenario; a RangeError listing the scenarios for an unknown name. */
export function getScenarioPreset(name: PhotorealScenarioName | string): PhotorealScenarioPreset;

export interface PhotorealStageOptions {
  scenario?: PhotorealScenarioName;
  scale?: StageScale;
  /** The object the meter weights (hero, actor). */
  subject?: Object3D | Vector3 | null;
  budget?: PhotorealBudget;
  /** Folder of photoreal-<scenario>.hdr (default '/salt-media/hdri'). */
  hdriBaseUrl?: string;
  /** A shared EnvLight (not disposed), false for no HDRI, null to load the scenario's HDRI. */
  env?: EnvLight | false | null;
  /** Loads the HDRI bytes yourself (for example from a cache): returns a URL, an ArrayBuffer or a Uint8Array. */
  fetchEnv?: (file: string, scenario: PhotorealScenarioName) => Promise<string | URL | ArrayBuffer | Uint8Array> | string | URL | ArrayBuffer | Uint8Array;
  /** Internal render scale in [0.25, 1] (default from the budget); the governor range widens to include it. */
  renderScale?: number;
  /** Exposure keys over the scenario's. */
  exposure?: Partial<PhotorealExposureKeys>;
  /** A look name over the scenario's, or false to keep the current look. */
  look?: string | false;
  /** SkyLUT options over the scenario's, or false for no sky. */
  sky?: SkyLUTOptions | false;
  /**
   * The rig's air. Default: a haze Atmosphere that the scenarios with air turn on (density 0.014) and the
   * others leave inactive, so the lamp airlight works after every switch. false: no atmosphere.
   */
  air?: StageAirOption;
  /** LensPass options merged over { autoExposure: true }. */
  lens?: LensOptions;
  /** More createStageRig options. */
  rig?: Partial<StageRigOptions>;
  clouds?: { cover?: number; base?: number; depth?: number; seed?: number } | false;
  shadows?: PhotorealPipelineOptions['shadows'];
  vis?: PhotorealPipelineOptions['vis'];
  ssr?: PhotorealPipelineOptions['ssr'];
  taau?: PhotorealPipelineOptions['taau'];
  probes?: PhotorealPipelineOptions['probes'];
  armHook?: PhotorealPipelineOptions['armHook'];
  decals?: PhotorealPipelineOptions['decals'];
  rainFilm?: PhotorealPipelineOptions['rainFilm'];
  snow?: PhotorealPipelineOptions['snow'];
  lampAirlight?: PhotorealPipelineOptions['lampAirlight'];
  autoBounce?: PhotorealPipelineOptions['autoBounce'];
  actorShading?: PhotorealPipelineOptions['actorShading'];
  foliageLight?: PhotorealPipelineOptions['foliageLight'];
  impostors?: PhotorealPipelineOptions['impostors'];
  glow?: PhotorealPipelineOptions['glow'];
  output?: PhotorealPipelineOptions['output'];
  water?: PhotorealPipelineOptions['water'];
}

/** What setScenario() may change; the stage-level options are fixed at creation (a TypeError names them). */
export type PhotorealScenarioOverrides = Pick<PhotorealStageOptions,
  'exposure' | 'look' | 'sky' | 'subject' | 'clouds' | 'shadows' | 'vis' | 'ssr' | 'taau' | 'probes' | 'armHook' |
  'decals' | 'rainFilm' | 'snow' | 'lampAirlight' | 'autoBounce' | 'actorShading' | 'foliageLight' | 'impostors' |
  'glow' | 'output' | 'water'>;

export interface PhotorealStageRig extends StageRigHandle {
  readonly scenario: PhotorealScenarioName;
  readonly preset: PhotorealScenarioPreset;
  readonly pipeline: PhotorealM2Pipeline | null;
  readonly env: EnvLight | null;
  readonly clouds: CloudLayer | null;
  /** HDRI load failures and pipeline reasons, oldest first. */
  readonly reasons: string[];
  readonly budget: { name: PhotorealBudget; requested: number; scale: number; drs: [number, number] };
  /** Switch the scenario live; the HDRI loads once and is cached (a failed load is tried again). */
  setScenario(next: PhotorealScenarioName, overrides?: PhotorealScenarioOverrides): Promise<PhotorealStageRig>;
  /** Hook the pipeline into every material below root (default the scene). */
  applyPhotoreal(root?: Object3D): PhotorealStageRig;
  auditPhotoreal(options?: PhotorealAuditOptions): Promise<PhotorealAuditResult>;
  renderClayAudit(options?: ClayAuditOptions): Promise<ClayAuditResult>;
  /**
   * Gives back the environment, sky, clouds, haze, meter, scale range and pipeline, disposes the owned
   * HDRIs and the stage. rig.stage.dispose() does the same.
   */
  dispose(): void;
}

/** A canvas (or container element) to a calibrated photoreal30 scene in one call. */
export function createPhotorealStage(canvas: HTMLCanvasElement | OffscreenCanvas | HTMLElement | null, options?: PhotorealStageOptions): Promise<PhotorealStageRig>;
