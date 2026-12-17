// Physical camera exposure and white balance for linear cd/m^2 sRGB pipelines.
//
// Scale & calibration (ISO 2720):
// - Reflected meter constant K = 12.5 cd*s/m^2 -> L_avg = (K / 100) * 2^EV100 = 0.125 * 2^EV100.
// - Flat-receptor incident constant C = 250 lx*s -> EV100 = log2((lux * 100) / C) = log2(lux / 2.5).
// - Because K / C = 0.05 corresponds to 0.05 * pi (~15.7%) Lambertian reflectance, an ideal 18%
//   diffuse card under metered lux lands at ~1.146 * middleGray (+0.20 EV).
//
// Signs:
// - Higher aperture (smaller opening), shorter seconds, or lower ISO increases EV100 and darkens.
// - Positive compensation brightens the output by 2^compensation (lowers effective EV100).
// - whiteBalance(kelvin) returns linear sRGB gains that neutralize a scene lit at `kelvin`:
//   < 6500 K cools (boosts B, lowers R), > 6500 K warms (boosts R, lowers B), 6500 K -> [1, 1, 1].
//
// Limitations:
// - Omits lens transmittance/vignetting/flare (unlike SBS 1 / (1.2 * 2^EV100), ~0.79 EV darker
//   than K = 12.5 at middleGray = 0.18), reciprocity failure, and temporal auto-exposure.
// - whiteBalance uses diagonal linear sRGB scaling from the Kang et al. (2002) Planckian locus
//   clamped to [2000, 25000] K (below ~1900 K the locus exits positive sRGB) rather than a full
//   3x3 Bradford chromatic adaptation matrix; very warm values (< 2500 K) produce large B gains.

const REFLECTED_K = 12.5;
const INCIDENT_C = 250;
const LOG2_INCIDENT_SCALE = Math.log2(INCIDENT_C / 100);
const REFERENCE_KELVIN = 6500;
const MIN_KELVIN = 2000;
const MAX_KELVIN = 25000;

function assertFinite(name, value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new RangeError(`${name} must be a finite number`);
  }
}

function assertPositive(name, value) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
    throw new RangeError(`${name} must be a positive finite number`);
  }
}

// Kang et al. (2002) Planckian locus CCT -> CIE 1931 xy -> unit-Y linear sRGB (IEC 61966-2-1).
function planckLinearSrgb(kelvin) {
  const t = 1000 / kelvin;
  const x = kelvin <= 4000
    ? ((-0.2661239 * t - 0.2343589) * t + 0.8776956) * t + 0.179910
    : ((-3.0258469 * t + 2.1070379) * t + 0.2226347) * t + 0.240390;

  let y;
  if (kelvin <= 2222) {
    y = ((-1.1063814 * x - 1.34811020) * x + 2.18555832) * x - 0.20219683;
  } else if (kelvin <= 4000) {
    y = ((-0.9549476 * x - 1.37418593) * x + 2.09137015) * x - 0.16748867;
  } else {
    y = ((3.0817580 * x - 5.87338670) * x + 3.75112997) * x - 0.37001483;
  }

  const X = x / y;
  const Z = (1 - x - y) / y;
  return [
     3.2404542 * X - 1.5371385 - 0.4985314 * Z,
    -0.9692660 * X + 1.8760108 + 0.0415560 * Z,
     0.0556434 * X - 0.2040259 + 1.0572252 * Z,
  ];
}

const REF_RGB = planckLinearSrgb(REFERENCE_KELVIN);

/**
 * Exposure value at ISO 100 from camera aperture (f-number), shutter time (s), and ISO speed.
 * Returns EV100 in stops: log2(N^2 / t * 100 / ISO).
 */
export function ev100({ aperture, seconds, iso = 100 } = {}) {
  assertPositive('aperture', aperture);
  assertPositive('seconds', seconds);
  assertPositive('iso', iso);
  return 2 * Math.log2(aperture) - Math.log2(seconds) - Math.log2(iso / 100);
}

/**
 * Linear exposure multiplier in (cd/m^2)^-1 to scale scene luminance before tone mapping.
 * Maps metered luminance L_avg = 0.125 * 2^(ev - compensation) to `middleGray`.
 */
export function sceneExposure(ev, { middleGray = 0.18, compensation = 0 } = {}) {
  assertFinite('ev', ev);
  assertPositive('middleGray', middleGray);
  assertFinite('compensation', compensation);
  return middleGray * (100 / REFLECTED_K) * (2 ** (compensation - ev));
}

/**
 * Linear exposure multiplier in (cd/m^2)^-1 from incident illuminance in lux (lm/m^2).
 * Derives incident EV100 via ISO 2720 C = 250 lx*s and forwards optional settings to sceneExposure.
 */
export function exposureForLux(lux, options = {}) {
  assertPositive('lux', lux);
  const ev = Math.log2(lux) - LOG2_INCIDENT_SCALE;
  return sceneExposure(ev, options);
}

/**
 * Linear sRGB white balance gain [r, g, b] neutralizing an illuminant at `kelvin` K.
 * Exact [1, 1, 1] at 6500 K; normalized to unit Rec.709 luminance (0.2126R + 0.7152G + 0.0722B = 1).
 */
export function whiteBalance(kelvin) {
  assertPositive('kelvin', kelvin);
  const k = Math.min(MAX_KELVIN, Math.max(MIN_KELVIN, kelvin));
  if (k === REFERENCE_KELVIN) {
    return [1, 1, 1];
  }
  const src = planckLinearSrgb(k);
  const r = REF_RGB[0] / src[0];
  const g = REF_RGB[1] / src[1];
  const b = REF_RGB[2] / src[2];
  const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return [r / lum, g / lum, b / lum];
}
