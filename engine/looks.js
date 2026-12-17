import { yawForSun } from './weather.base.js';

export const LOOKS = Object.freeze({
  'bleached-noon': {
    name: 'Bleached Noon',
    intent: 'desert',
    hour: 13.6,
    cloud: 0.0,
    haze: 0.0020,
    sunSide: 'side-left',
    sunScale: 1.08,
    hemiScale: 0.42,
    groundColor: 0xc2b299,
    fogColor: 0xe6ddc8,
    fogDensity: 0.0018,
    bloom: 0.14,
    threshold: 0.98,
    exposure: 0.90,
    contrast: 1.18,
    saturation: 0.78,
    warmth: 0.16,
    vignette: 0.12,
    studioPatch: null,
    lightOverride: null,
    description: 'Sun-baked architectural daylight calibrated with crisp raking side-light and deep shadow modeling so pale concrete and sand stay rich instead of white-on-white.'
  },
  'golden-hour': {
    name: 'Golden Hour',
    intent: 'golden',
    hour: 17.7,
    cloud: 0.20,
    haze: 0.0040,
    sunSide: 'side-left',
    sunScale: 0.96,
    hemiScale: 0.72,
    groundColor: 0x9b7756,
    fogColor: 0xe6be96,
    fogDensity: 0.0024,
    bloom: 0.22,
    threshold: 0.90,
    exposure: 1.02,
    contrast: 1.08,
    saturation: 1.12,
    warmth: 0.22,
    vignette: 0.18,
    studioPatch: null,
    description: 'Low raking amber sunlight, long sculptural shadows and warm atmospheric horizon.'
  },
  'overcast-studio': {
    name: 'Overcast Studio',
    intent: 'storm',
    hour: 14.5,
    cloud: 0.82,
    haze: 0.0042,
    sunSide: 'front-left',
    sunScale: 0.58,
    hemiScale: 0.94,
    groundColor: 0xa2a8ae,
    fogColor: 0xc9d0d6,
    fogDensity: 0.0028,
    bloom: 0.12,
    threshold: 0.95,
    exposure: 1.04,
    contrast: 0.98,
    saturation: 0.86,
    warmth: -0.06,
    vignette: 0.12,
    studioPatch: null,
    description: 'Soft diffused architectural daylight with cool slate sky and calm tonal balance.'
  },
  'sodium-industrial': {
    name: 'Sodium Industrial',
    intent: 'practical',
    hour: 20.4,
    cloud: 0.28,
    haze: 0.0044,
    sunSide: 'side-right',
    sunScale: 1.15,
    hemiScale: 0.92,
    groundColor: 0x7d4c22,
    fogColor: 0x3f2918,
    fogDensity: 0.0032,
    bloom: 0.30,
    threshold: 0.82,
    exposure: 1.38,
    contrast: 1.18,
    saturation: 1.14,
    warmth: 0.38,
    vignette: 0.22,
    studioPatch: { keyEV: 0.95, skyEV: 0.55, groundEV: 0.75 },
    lightOverride: { sunColor: 0xffa038, minSunIntensity: 2.35, hemiSkyColor: 0x6e4a2a, minHemiIntensity: 0.58 },
    description: 'Nocturnal industrial yard bathed in warm sodium-vapor amber key light and deep sculptural shadows (readable without manual lamps).'
  },
  'midnight-cyan': {
    name: 'Midnight Cyan',
    intent: 'moonlit',
    hour: 22.8,
    cloud: 0.10,
    haze: 0.0032,
    sunSide: 'front-right',
    sunScale: 1.45,
    hemiScale: 1.45,
    groundColor: 0x2c5278,
    fogColor: 0x16293f,
    fogDensity: 0.0028,
    bloom: 0.28,
    threshold: 0.82,
    exposure: 1.55,
    contrast: 1.14,
    saturation: 1.15,
    warmth: -0.32,
    vignette: 0.22,
    studioPatch: { keyEV: 1.1, skyEV: 1.0, groundEV: 0.95 },
    description: 'Luminous nocturnal cyan moonlight calibrated so silhouettes, concrete texture and emissive accents stay clearly legible.'
  },
  'monochrome-ink': {
    name: 'Monochrome Ink',
    intent: 'product',
    hour: 15.2,
    cloud: 0.22,
    haze: 0.0028,
    sunSide: 'side-left',
    sunScale: 0.92,
    hemiScale: 0.64,
    groundColor: 0xaaaaaa,
    fogColor: 0xd8d8d8,
    fogDensity: 0.0022,
    bloom: 0.14,
    threshold: 0.94,
    exposure: 0.98,
    contrast: 1.28,
    saturation: 0.0,
    warmth: 0.0,
    vignette: 0.22,
    studioPatch: null,
    description: 'True zero-saturation high-contrast graphic editorial grayscale emphasizing silhouette, shadow geometry and typography.'
  }
});

export const LOOK_NAMES = Object.freeze(Object.keys(LOOKS));

/**
 * Apply an art-directed look + lighting preset coherently across LensPass (including lens.grade Vector4!),
 * FogExp2, HemisphereLight, WeatherCycle and directLighting rig in one call.
 * Pass preserveWeather: true to keep custom multi-key WeatherCycle schedules untouched.
 */
export function applyLook(name, {
  rig = null,
  lens = null,
  fog = null,
  weather = null,
  hemi = null,
  cameraAzimuth = 0,
  preserveWeather = false
} = {}) {
  const key = String(name ?? 'bleached-noon').trim().toLowerCase();
  const preset = LOOKS[key];
  if (!preset) {
    throw RangeError(`Unknown look preset "${name}". Allowed: ${LOOK_NAMES.join(', ')}`);
  }
  const yaw = yawForSun({ cameraAzimuth, side: preset.sunSide, hour: preset.hour });

  if (weather && !preserveWeather) {
    weather.yaw = yaw;
    if (Array.isArray(weather.keys) && weather.keys.length) {
      weather.keys[0].hour = preset.hour;
      weather.keys[0].cloud = preset.cloud;
    }
    weather.haze = preset.haze;
    weather.sample(0);
  }
  if (rig) {
    if (typeof rig.transition === 'function') rig.transition(preset.intent, 0);
    // Keep LightStudio's post-grade factors neutral so lens.grade carries the exact preset contrast/saturation/warmth cleanly!
    if (rig.studio && typeof rig.studio.set === 'function') {
      rig.studio.set({ contrast: 1, saturation: 1, warmth: 0, ...(preset.studioPatch ?? {}) });
    }
    rig._saltLookLights = preset.lightOverride ?? null;
    if (rig.light) rig.light._saltLookLights = preset.lightOverride ?? null;
    if (!preserveWeather && typeof rig.setWeatherTime === 'function') rig.setWeatherTime(0);
  }
  if (lens) {
    if (lens.bloom !== undefined) lens.bloom = preset.bloom;
    // Brightness at which bloom starts. LensPass keeps it in its shader uniform.
    if (lens.threshold !== undefined) lens.threshold = preset.threshold;
    else if (lens.uniforms?.knee) lens.uniforms.knee.value = preset.threshold;
    if (lens.exposure !== undefined) lens.exposure = preset.exposure;
    // LensPass stores (contrast, saturation, warmth, vignette) on its Vector4 `lens.grade`!
    if (lens.grade && typeof lens.grade.set === 'function') {
      lens.grade.set(preset.contrast, preset.saturation, preset.warmth, preset.vignette);
    } else {
      if (lens.contrast !== undefined) lens.contrast = preset.contrast;
      if (lens.saturation !== undefined) lens.saturation = preset.saturation;
      if (lens.warmth !== undefined) lens.warmth = preset.warmth;
      if (lens.vignette !== undefined) lens.vignette = preset.vignette;
    }
  }
  if (fog) {
    if (fog.color?.isColor) {
      fog.color.set(preset.fogColor);
      // Tag art-directed look fog color so syncThreeLights preserves it instead of overwriting with raw sky-blue air!
      fog._saltLookFogColor = typeof fog.color.clone === 'function'
        ? fog.color.clone()
        : { r: fog.color.r ?? 0, g: fog.color.g ?? 0, b: fog.color.b ?? 0 };
    }
    if (typeof fog.density === 'number') fog.density = preset.fogDensity;
  }
  if (hemi?.groundColor?.isColor && preset.groundColor !== undefined) {
    hemi.groundColor.set(preset.groundColor);
  }
  return { key, ...preset, yaw };
}
