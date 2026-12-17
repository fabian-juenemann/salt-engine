import type { ColorRepresentation, FogExp2 } from 'three';
import type { LightPatch } from './light-studio.js';

export type LookPresetName =
  | 'bleached-noon'
  | 'golden-hour'
  | 'overcast-studio'
  | 'sodium-industrial'
  | 'midnight-cyan'
  | 'monochrome-ink';

/** Alias for LookPresetName. */
export type LookName = LookPresetName;

/** Lamp light that replaces a weak sun and sky at night. */
export interface LookLights {
  readonly sunColor?: ColorRepresentation;
  readonly minSunIntensity?: number;
  readonly hemiSkyColor?: ColorRepresentation;
  readonly minHemiIntensity?: number;
  readonly groundColor?: ColorRepresentation;
}

export interface LookPreset {
  readonly name: string;
  readonly intent: string;
  readonly hour: number;
  readonly cloud: number;
  readonly haze: number;
  readonly sunSide: string;
  readonly sunScale: number;
  readonly hemiScale: number;
  readonly groundColor: number;
  readonly fogColor: number;
  readonly fogDensity: number;
  readonly bloom: number;
  readonly threshold: number;
  readonly exposure: number;
  readonly contrast: number;
  readonly saturation: number;
  readonly warmth: number;
  readonly vignette: number;
  readonly studioPatch: LightPatch | null;
  readonly lightOverride?: LookLights | null;
  readonly description: string;
}

export const LOOKS: Readonly<Record<LookPresetName, LookPreset>>;
export const LOOK_NAMES: readonly LookPresetName[];

/**
 * Apply an art-directed look + lighting preset coherently across LensPass (sets lens.grade Vector4 directly),
 * FogExp2, HemisphereLight, WeatherCycle and directLighting rig in one call.
 * Note: updates weather.keys[0] and pins weather time to 0 unless preserveWeather: true is passed.
 */
export function applyLook(
  name: LookPresetName | string,
  targets?: {
    rig?: {
      transition?: (intent: string, seconds?: number) => unknown;
      setWeatherTime?: (sec: number | null) => unknown;
      studio?: { set?: (patch: Record<string, number>) => unknown };
    } | null;
    lens?: Record<string, unknown> | null;
    fog?: FogExp2 | null;
    hemi?: { groundColor?: { isColor?: boolean; set(c: number): unknown } } | null;
    weather?: { yaw: number; haze: number; keys?: { hour: number; cloud: number }[]; sample(sec: number): unknown } | null;
    cameraAzimuth?: number;
    /** When true, applies grading/fog/intent without overwriting weather.keys[0] or pinning weather time. Default false. */
    preserveWeather?: boolean;
  }
): LookPreset & { key: string; yaw: number };
export {};
