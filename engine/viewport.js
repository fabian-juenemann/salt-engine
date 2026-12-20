// Universal resolution, aspect-ratio, and HiDPI viewport helpers for Salt Engine.
// Keeps framing consistent from 9:19.5 mobile portrait and 4:3 tablets to 16:9 4K
// and 32:9 super-ultrawides, while protecting integrated GPUs from unbounded fillrate.

import { clamp } from './math.js';

const DEG2RAD = Math.PI / 180;
const RAD2DEG = 180 / Math.PI;

/**
 * Compute an aspect-aware vertical FOV (in degrees) using a Hor+ / soft Vert+ curve:
 * - Wider than `refAspect` (e.g. 21:9, 32:9): keeps `baseFovDeg` (Hor+, extra peripheral view).
 * - Narrower than `refAspect` (e.g. 4:3, 3:2, square, portrait): smoothly expands vertical FOV
 *   so horizontal framing of hero subjects stays intact without clipping left/right edges.
 */
export function fitVerticalFov(baseFovDeg, aspect, {
  refAspect = 16 / 9,
  narrowWeight = 0.88,
  minFov = 28,
  maxFov = 86
} = {}) {
  const base = Number.isFinite(baseFovDeg) ? baseFovDeg : 48;
  const a = Number.isFinite(aspect) && aspect > 0.1 ? aspect : refAspect;
  if (a >= refAspect) return clamp(base, minFov, maxFov);
  const halfRad = base * 0.5 * DEG2RAD;
  const expanded = 2 * Math.atan(Math.tan(halfRad) * (refAspect / a)) * RAD2DEG;
  const blended = base + (expanded - base) * clamp(narrowWeight, 0, 1);
  return clamp(blended, minFov, maxFov);
}

/**
 * Recommend a crisp, fillrate-safe pixel budget for any CSS viewport and display DPR.
 * Intended for Stage + adaptive subrect scaling on laptops, 4K monitors, and ultrawides.
 */
export function computePixelBudget(cssWidth, cssHeight, dpr = 1, {
  lean = false,
  profileMaxPixels = 2_073_600,
  desktopCeiling = 3_686_400,
  leanCeiling = 1_555_200,
  maxDpr = 2
} = {}) {
  const w = Math.max(1, Number(cssWidth) || 1280);
  const h = Math.max(1, Number(cssHeight) || 720);
  const safeDpr = clamp(Number(dpr) || 1, 1, maxDpr);
  const rawPixels = w * safeDpr * h * safeDpr;
  const ceiling = lean ? leanCeiling : Math.max(profileMaxPixels, desktopCeiling);
  const maxPixels = Math.round(Math.min(ceiling, Math.max(921_600, rawPixels)));
  const limit = Math.min(1, Math.sqrt(maxPixels / Math.max(1, rawPixels)));
  const even = (v) => Math.max(2, 2 * Math.round(v / 2));
  const aspect = w / h;
  return {
    dpr: safeDpr,
    aspect,
    maxPixels: ceiling,
    targetPixels: maxPixels,
    outWidth: even(w * safeDpr * limit),
    outHeight: even(h * safeDpr * limit),
    isPortrait: aspect < 0.92,
    isNarrow: w < 900,
    isUltrawide: aspect >= 2.0,
    isHighRes: rawPixels >= 3_686_400
  };
}

/**
 * Watch for live `window.devicePixelRatio` changes (e.g. moving a window between a 1080p
 * display and a 4K/Retina laptop panel, or changing browser zoom / OS display scaling).
 * Returns an unsubscribe function.
 */
export function watchDevicePixelRatio(win, onChange) {
  if (!win || typeof win.matchMedia !== 'function' || typeof onChange !== 'function') {
    return () => {};
  }
  let mql = null;
  let stopped = false;
  let last = Number(win.devicePixelRatio) || 1;
  const cleanup = () => {
    if (!mql) return;
    try {
      if (typeof mql.removeEventListener === 'function') mql.removeEventListener('change', handle);
      else mql.removeListener?.(handle);
    } catch {}
    mql = null;
  };
  const arm = () => {
    cleanup();
    if (stopped) return;
    try {
      mql = win.matchMedia(`(resolution: ${last}dppx)`);
      if (typeof mql.addEventListener === 'function') mql.addEventListener('change', handle, { once: true });
      else mql.addListener?.(handle);
    } catch {
      mql = null;
    }
  };
  const handle = () => {
    if (stopped) return;
    // Keep the old ratio until the comparison. The callback may unsubscribe,
    // so arm the next query before handing control back to the caller.
    const previous = last;
    last = Number(win.devicePixelRatio) || 1;
    arm();
    if (last !== previous) onChange(last);
  };
  arm();
  return () => { stopped = true; cleanup(); };
}
