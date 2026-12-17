import type { Color, ColorRepresentation, DirectionalLight, FogExp2, HemisphereLight, Object3D, Vector3 } from 'three';
import type { SunLight } from 'three/addons/lights/SunLight.js';
import type { LensPass } from './lens.js';
import type { LightRig } from './light-rig.js';
import type { LightPatch } from './light-studio.js';
import type { LookLights, LookName } from './looks.js';
import type { MirrorScheduler } from './mirrors.js';
import type { Stage } from './runtime.js';
import type { WeatherCycle } from './weather.js';

/** Values of a mood. Everything that is not named stays as it is. Unknown names throw a TypeError. */
export interface MoodSpec {
  /** Start from all values of a look. The other values below then replace single ones. */
  look?: LookName;
  hour?: number;
  /** Direction of the sun in radians. Wins over sunSide. */
  yaw?: number;
  /** Side of the camera the sun comes from, for example 'side-left' or 'backlight'. */
  sunSide?: string;
  haze?: number;
  sunScale?: number;
  hemiScale?: number;
  fogColor?: ColorRepresentation;
  fogDensity?: number;
  groundColor?: ColorRepresentation;
  /** Weather, each 0 to 1. */
  cloud?: number;
  wind?: number;
  rain?: number;
  snow?: number;
  cover?: number;
  wet?: number;
  /** Lens and color grade. */
  bloom?: number;
  threshold?: number;
  exposure?: number;
  contrast?: number;
  saturation?: number;
  warmth?: number;
  vignette?: number;
  /** Exposure and color of sun, sky and ground in LightStudio. */
  studio?: LightPatch;
  /** Lamp light that replaces a weak sun at night, as in the look 'sodium-industrial'. */
  lightOverride?: LookLights | null;
}

export interface MoodToOptions {
  /** Way around the clock. Default 'shortest'. */
  path?: 'shortest' | 'forward' | 'backward';
  /** Leave hour, clouds and sun alone. Default false. */
  preserveWeather?: boolean;
  /** Also move the Three.js lights of a scene that uses syncLights: false. Default true. */
  lights?: boolean;
}

/** Live light of the current frame. Colors and vectors are shared, so copy them. */
export interface MoodSky {
  readonly sun: Vector3;
  readonly energy: Color;
  readonly zenith: Color;
  readonly horizon: Color;
  readonly ground: Color;
  readonly air: Color;
  readonly fog: Color;
  readonly hour: number;
  readonly cloud: number;
  readonly day: number;
  readonly exposure: number;
  readonly progress: number;
}

export interface MoodOptions {
  rig?: LightRig | null;
  weather?: WeatherCycle | null;
  lens?: LensPass | null;
  fog?: FogExp2 | null;
  hemi?: HemisphereLight | null;
  sun?: DirectionalLight | SunLight | null;
  cameraAzimuth?: number;
  fogScale?: number;
  /** Applies a look at once. Needed for moods that name one. */
  look?: ((name: LookName, options?: { preserveWeather?: boolean }) => unknown) | null;
  /** True while the light rig sets the Three.js lights. */
  autoLights?: () => boolean;
  mirrors?: (() => MirrorScheduler | null) | null;
}

export interface MoodReport {
  name: string | null;
  active: boolean;
  progress: number;
  hour: number | null;
  sunScale: number;
  hemiScale: number;
}

/**
 * Moves sun, sky, clouds, fog, bloom, exposure, color grade and vignette together.
 * createStageRig() creates one as rig.mood.
 */
export class Mood {
  constructor(stage: Stage, options?: MoodOptions);
  readonly active: boolean;
  /** 0 at the start of a blend, 1 when nothing is moving. */
  readonly progress: number;
  /** Name of the look this mood ends in, or 'custom'. */
  readonly name: string | null;
  /** True at the end of a blend, false when it was stopped or replaced. */
  readonly finished: Promise<boolean>;
  sunScale: number;
  hemiScale: number;
  /** Blend to a look or to a set of values over real seconds. Default 2. The end equals applyLook(). */
  to(target: LookName | MoodSpec, seconds?: number, options?: MoodToOptions): this;
  /** Stop a running blend where it is now. */
  stop(): this;
  /** Jump to the end of a running blend. */
  finish(): this;
  /**
   * For scenes with their own sky dome. fn runs after every change of the light.
   * Pass the dome as well and the reflections show it instead of Salt's sky.
   */
  onSky(fn: (sky: MoodSky) => void, options?: { dome?: Object3D | null }): () => boolean;
  /** All values of the current picture, as a set that to() accepts. */
  capture(): MoodSpec;
  /** Runs after the light rig in every frame. createStageRig() calls it. */
  sync(): void;
  report(): MoodReport;
  dispose(): void;
}
