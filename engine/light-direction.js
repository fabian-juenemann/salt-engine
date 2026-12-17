import {lightSettings} from './light-studio.js';

export const INTENTS = Object.freeze([
  'natural', 'desert', 'moonlit', 'moonless', 'blue-hour',
  'practical', 'golden', 'storm', 'product', 'silhouette',
]);

export const INTENT_ALIASES = Object.freeze({
  dusk: 'blue-hour',
  twilight: 'blue-hour',
  sunset: 'golden',
  sunrise: 'golden',
  dawn: 'golden',
  night: 'moonlit',
  midnight: 'moonless',
  dark: 'moonless',
  noon: 'natural',
  day: 'natural',
  daylight: 'natural',
  midday: 'natural',
  sunny: 'natural',
  bleached: 'desert',
  bright: 'desert',
  sunlit: 'desert',
  arid: 'desert',
  overcast: 'storm',
  cloudy: 'storm',
  foggy: 'storm',
  moody: 'blue-hour',
  dramatic: 'golden',
  rain: 'storm',
  rainy: 'storm',
  studio: 'product',
  indoor: 'practical',
  interior: 'practical',
  warm: 'golden',
  backlit: 'silhouette',
  backlight: 'silhouette',
});

export const INTENT_ALSO_TRY = Object.freeze({
  dusk: ['golden'],
  twilight: ['golden'],
  sunset: ['blue-hour'],
  night: ['moonless'],
  dark: ['moonlit'],
});

export function resolveIntent(name) {
  if (typeof name !== 'string') return null;
  const raw = name.trim().toLowerCase();
  if (Object.hasOwn(SPECS, raw)) return { intent: raw, alias: null };
  if (Object.hasOwn(INTENT_ALIASES, raw)) {
    const used = INTENT_ALIASES[raw];
    const alsoTry = INTENT_ALSO_TRY[raw];
    return {
      intent: used,
      alias: { asked: name.trim(), used, ...(alsoTry ? { alsoTry } : {}) }
    };
  }
  return null;
}

const clamp = (v, lo = 0, hi = 1) => (v < lo ? lo : v > hi ? hi : v);
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };
const num = (v, fallback) => (typeof v === 'number' && Number.isFinite(v) ? v : fallback);
const round4 = v => Math.round(v * 1e4) / 1e4;
const toLin = v => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
const evRatio = (a, b) => Math.log2(Math.max(a, 1e-5) / Math.max(b, 1e-5));
const move = (cur, d, lo, hi, cap) => round4(cur + clamp(clamp(cur + d, lo, hi) - cur, -cap, cap));
const aim = (v, [lo, hi]) => {
  const m = (lo + hi) * 0.5;
  return v < lo ? lo + (m - lo) * 0.35 : v > hi ? hi - (hi - m) * 0.35 : v;
};

// [weight, minScale, lowIssue, highIssue] for normalized goal scoring.
const META = {
  p10: [1.0, 0.025, 'shadows-deep', 'shadows-lifted'],
  p50: [2.0, 0.03, 'too-dark', 'too-bright'],
  p90: [1.2, 0.05, 'midtones-dim', 'midtones-bright'],
  p99: [1.0, 0.06, 'highlights-dull', 'highlights-hot'],
  black: [1.4, 0.03, 'shadows-washed', 'shadows-crushed'],
  white: [1.6, 0.015, 'highlights-dull', 'highlights-clipped'],
  contrastEV: [1.8, 0.5, 'subject-dark', 'subject-bright'],
  saturation: [0.7, 0.08, 'undersaturated', 'oversaturated'],
};
const GOAL_KEYS = Object.keys(META);
const G = (p10, p50, p90, p99, black, white, contrastEV, saturation) =>
  ({ p10, p50, p90, p99, black, white, contrastEV, saturation });

// Calibrated to engine sRGB quantiles: night .03/.09/.26, urban .10/.34/.57, dusk .30, day .50.
const REGIMES = {
  ruralNight: G([0, 0.03], [0.016, 0.055], [0.05, 0.15], [0.15, 0.40], [0.05, 0.55], [0, 0.01], [-0.4, 1.4], [0.05, 0.48]),
  urbanNight: G([0.005, 0.07], [0.06, 0.16], [0.22, 0.46], [0.40, 0.76], [0.01, 0.30], [0, 0.02], [-0.3, 1.8], [0.10, 0.68]),
  dusk: G([0.02, 0.16], [0.20, 0.40], [0.46, 0.74], [0.64, 0.94], [0, 0.14], [0, 0.02], [-0.3, 1.5], [0.14, 0.68]),
  day: G([0.05, 0.30], [0.38, 0.62], [0.66, 0.90], [0.80, 0.99], [0, 0.06], [0, 0.03], [-0.4, 1.4], [0.12, 0.65]),
};

const SPECS = {
  natural: { seed: {}, goals: null },
  desert: {
    // High-albedo noon protection: tames blown-out concrete/sand while keeping crisp raking contrast & subtle dry warmth
    seed: { keyEV: -0.15, skyEV: -0.1, groundEV: 0.1, exposureEV: -0.26, haze: 0.7, warmth: 0.08, saturation: 0.82, contrast: 1.12 },
    goals: G([0.08, 0.32], [0.42, 0.66], [0.70, 0.90], [0.84, 0.97], [0, 0.04], [0, 0.015], [-0.3, 1.3], [0.08, 0.45]),
  },
  moonlit: {
    seed: { keyEV: 0.25, skyEV: -0.15, groundEV: -0.35, haze: 0.9, warmth: -0.35, saturation: 0.82, contrast: 1.04 },
    goals: G([0, 0.03], [0.018, 0.065], [0.055, 0.17], [0.15, 0.42], [0.05, 0.55], [0, 0.01], [0.1, 1.8], [0.05, 0.44]),
  },
  moonless: {
    seed: { keyEV: -1.1, skyEV: -0.45, groundEV: -0.65, exposureEV: -0.3, haze: 0.85, warmth: -0.25, saturation: 0.72, contrast: 1.02 },
    goals: G([0, 0.015], [0.006, 0.032], [0.025, 0.095], [0.08, 0.28], [0.18, 0.78], [0, 0.008], [-0.3, 1.4], [0.03, 0.36]),
  },
  'blue-hour': {
    seed: { keyEV: -0.45, skyEV: 0.35, groundEV: -0.2, exposureEV: -0.1, haze: 1.25, warmth: -0.48, saturation: 1.08, contrast: 1.04 },
    goals: G([0.015, 0.14], [0.14, 0.34], [0.34, 0.66], [0.54, 0.88], [0.01, 0.22], [0, 0.02], [-0.2, 1.5], [0.18, 0.68]),
  },
  practical: {
    seed: { keyEV: -0.2, skyEV: -0.35, groundEV: -0.25, haze: 1.15, warmth: 0.28, saturation: 1.08, contrast: 1.08 },
    goals: G([0.004, 0.07], [0.055, 0.17], [0.20, 0.48], [0.38, 0.82], [0.02, 0.36], [0, 0.025], [0.25, 2.2], [0.14, 0.72]),
  },
  golden: {
    seed: { keyEV: 0.35, skyEV: -0.15, groundEV: 0.05, haze: 1.35, warmth: 0.52, saturation: 1.14, contrast: 1.06 },
    goals: G([0.025, 0.20], [0.24, 0.46], [0.54, 0.86], [0.74, 0.98], [0, 0.12], [0, 0.03], [0, 1.8], [0.20, 0.76]),
  },
  storm: {
    seed: { keyEV: -0.75, skyEV: -0.25, groundEV: -0.35, exposureEV: -0.15, haze: 1.75, warmth: -0.22, saturation: 0.78, contrast: 1.12 },
    goals: G([0.015, 0.14], [0.16, 0.36], [0.38, 0.68], [0.56, 0.88], [0.01, 0.22], [0, 0.015], [-0.3, 1.3], [0.06, 0.44]),
  },
  product: {
    seed: { keyEV: 0.45, skyEV: -0.25, groundEV: 0.15, exposureEV: 0.05, haze: 0.65, warmth: 0.06, saturation: 1.02, contrast: 1.06 },
    goals: G([0.04, 0.26], [0.30, 0.54], [0.62, 0.88], [0.78, 0.97], [0, 0.08], [0, 0.015], [0.55, 2.2], [0.12, 0.64]),
  },
  silhouette: {
    seed: { keyEV: -0.7, skyEV: 0.55, groundEV: -0.85, exposureEV: -0.2, haze: 1.3, warmth: 0.15, saturation: 0.96, contrast: 1.18 },
    goals: G([0.005, 0.12], [0.14, 0.44], [0.56, 0.92], [0.74, 0.99], [0.02, 0.48], [0, 0.06], [-2.8, -0.7], [0.08, 0.68]),
  },
};

function lerpGoals(a, b, t) {
  const out = {};
  for (const k of GOAL_KEYS) {
    out[k] = [round4(a[k][0] + (b[k][0] - a[k][0]) * t), round4(a[k][1] + (b[k][1] - a[k][1]) * t)];
  }
  return out;
}

function resolveGoals(intent, scene) {
  if (intent !== 'natural') return lerpGoals(SPECS[intent].goals, SPECS[intent].goals, 0);
  const day = clamp(num(scene?.day, 1));
  const city = clamp(num(scene?.city, 0));
  const moon = clamp(num(scene?.moon, 0.72));
  const rural = moon < 0.72 ? lerpGoals(SPECS.moonless.goals, REGIMES.ruralNight, moon / 0.72) : REGIMES.ruralNight;
  const night = lerpGoals(rural, REGIMES.urbanNight, city);
  return day <= 0.3
    ? lerpGoals(night, REGIMES.dusk, smooth(0.04, 0.3, day))
    : lerpGoals(REGIMES.dusk, REGIMES.day, smooth(0.3, 0.72, day));
}

function readContrastEV(m) {
  if (typeof m.contrastEV === 'number' && Number.isFinite(m.contrastEV)) return m.contrastEV;
  const s = m.subject, b = m.background;
  if (s && b && s.samples !== 0 && b.samples !== 0 && Number.isFinite(s.linearMean) && Number.isFinite(b.linearMean)) {
    return Math.log2(Math.max(s.linearMean, 1e-6) / Math.max(b.linearMean, 1e-6));
  }
  return null;
}

function evaluate(metrics, goals) {
  const frame = metrics.frame;
  if (!frame || typeof frame !== 'object' || frame.samples === 0) {
    return { issues: ['no-samples'], loss: null, accepted: false, err: null, vals: null };
  }
  const vals = {
    p10: frame.p10, p50: frame.p50, p90: frame.p90, p99: frame.p99,
    black: frame.black, white: frame.white, saturation: frame.saturation, contrastEV: readContrastEV(metrics),
  };
  const issues = [], err = {};
  let wSum = 0, wTotal = 0;
  for (const k of GOAL_KEYS) {
    const v = vals[k];
    if (typeof v !== 'number' || !Number.isFinite(v)) continue;
    const [lo, hi] = goals[k], [w, minScale, lowMsg, highMsg] = META[k];
    const scale = Math.max(hi - lo, minScale);
    let e = 0;
    if (v < lo) { e = (v - lo) / scale; issues.push(lowMsg); }
    else if (v > hi) { e = (v - hi) / scale; issues.push(highMsg); }
    err[k] = e; wSum += w * Math.abs(e); wTotal += w;
  }
  if (wTotal === 0) return { issues: ['no-samples'], loss: null, accepted: false, err: null, vals: null };
  return { issues, loss: wSum / wTotal, accepted: issues.length === 0, err, vals };
}

function correct(base, vals, goals, err, scene, intent) {
  let dExp = 0, dKey = 0, dSky = 0, dGnd = 0, dHaze = 0, dSat = 0, dCon = 0;
  const warn = Array.isArray(scene?.warnings) ? scene.warnings : null;
  const hasW = k => !!warn && warn.includes(k);
  const night = (typeof scene?.day === 'number' && Number.isFinite(scene.day) && scene.day < 0.12)
    || intent === 'moonlit' || intent === 'moonless' || intent === 'practical';

  if (err.p50) {
    const step = clamp(evRatio(toLin(aim(vals.p50, goals.p50)), toLin(vals.p50)) * 0.42, -0.45, 0.45);
    if ((err.white > 0 || err.p99 > 0) && step > 0) {
      dGnd += step * 0.45; dSky += step * 0.25; dCon -= Math.min(0.06, step * 0.12);
    } else if ((err.black > 0 || err.p10 < 0) && step < 0) {
      dKey += step * 0.6; dCon += Math.max(-0.06, step * 0.12);
    } else {
      dExp += step * 0.65; dKey += step * 0.25; dSky += step * 0.15;
    }
  }
  if (err.white > 0) {
    const cut = clamp(err.white * 0.22, 0.08, 0.42);
    dExp -= cut * 0.55; dKey -= cut * 0.65; dCon -= Math.min(0.05, cut * 0.12);
  }
  if (err.p99) {
    const step = clamp(evRatio(toLin(aim(vals.p99, goals.p99)), toLin(vals.p99)) * 0.28, -0.35, 0.30);
    if (step < 0 || !err.white) dKey += step * 0.7;
    if (step < 0) dExp += step * 0.25;
    else if (!err.white) dCon += Math.min(0.04, step * 0.08);
  }
  if (err.p90 && !err.p50) {
    const step = clamp(evRatio(toLin(aim(vals.p90, goals.p90)), toLin(vals.p90)) * 0.28, -0.30, 0.30);
    dKey += step * 0.55; dCon += clamp(step * 0.12, -0.05, 0.05);
  }
  if (err.black > 0 || err.p10 < 0) {
    const lift = clamp(Math.max(err.black || 0, -(err.p10 || 0)) * 0.24, 0.06, 0.35);
    dGnd += lift * 0.7; dSky += lift * 0.35; dCon -= Math.min(0.06, lift * 0.15);
  } else if (err.black < 0 || err.p10 > 0) {
    const drop = clamp(Math.max(-(err.black || 0), err.p10 || 0) * 0.24, 0.06, 0.35);
    dGnd -= drop * 0.65; dSky -= drop * 0.35; dHaze -= Math.min(0.18, drop * 0.45); dCon += Math.min(0.05, drop * 0.14);
  }
  if (err.contrastEV) {
    const step = clamp((aim(vals.contrastEV, goals.contrastEV) - vals.contrastEV) * 0.35, -0.45, 0.45);
    dKey += step * 0.65; dSky -= step * 0.55;
    if (step < 0) dGnd += step * 0.35;
    else dHaze -= Math.min(0.15, step * 0.25);
  }
  if (err.saturation) {
    dSat = clamp((aim(vals.saturation, goals.saturation) - vals.saturation) / Math.max(vals.saturation, 0.12) * 0.35, -0.18, 0.18);
  }
  if ((scene?.limited || hasW('exposure-high')) && dExp > 0) { dKey += dExp * 0.5; dExp = 0; }
  if (hasW('key-high') && dKey > 0) dKey = 0;
  if (hasW('sky-high') && dSky > 0) dSky = 0;
  if (hasW('ground-high') && dGnd > 0) dGnd = 0;

  return lightSettings({
    keyEV: move(base.keyEV, dKey, -2.4, night ? 1.0 : 2.0, 0.5),
    skyEV: move(base.skyEV, dSky, -2.2, night ? 0.7 : 1.8, 0.5),
    groundEV: move(base.groundEV, dGnd, -2.2, night ? 0.6 : 1.6, 0.5),
    exposureEV: move(base.exposureEV, dExp, -1.8, night ? 0.45 : 1.4, 0.5),
    haze: move(base.haze, dHaze, 0.35, 3.0, 0.25),
    warmth: base.warmth,
    saturation: move(base.saturation, dSat, 0.55, 1.55, 0.18),
    contrast: move(base.contrast, dCon, night ? 0.86 : 0.82, night ? 1.16 : 1.32, 0.08),
  });
}

function checkRow(row,required){
  if(!row||typeof row!=='object'||Array.isArray(row))throw TypeError('Expected a light region');
  if(row.samples!=null&&(!Number.isSafeInteger(row.samples)||row.samples<0))throw RangeError('Bad sample count');
  let last=0;
  for(const key of ['p05','p10','p50','p90','p95','p99','black','white','saturation','mean','linearMean']){
    const v=row[key];
    if(v===undefined&&(!required||!['p10','p50','p90','p99','black','white','saturation'].includes(key)))continue;
    if(!Number.isFinite(v)||v<0||v>1)throw RangeError('Expected '+key+' in 0..1');
    if(key[0]==='p'){
      if(v<last)throw RangeError('Light percentiles out of order');
      last=v
    }
  }
  if(row.black+row.white>1+1e-8)throw RangeError('Overlapping black and white fractions')
}

export function directLight({ intent = 'natural', scene = null, metrics = null, prior = null } = {}) {
  const resolved = resolveIntent(intent);
  if (!resolved) {
    throw new RangeError('Unknown lighting intent "' + intent + '". Allowed: ' + INTENTS.join(', ') + ' (or aliases like dusk, sunset, dawn, night, noon, overcast).');
  }
  const canonical = resolved.intent;
  if (scene !== null && (typeof scene !== 'object' || Array.isArray(scene))) {
    throw new TypeError('Expected scene object');
  }
  if (metrics !== null && (typeof metrics !== 'object' || Array.isArray(metrics))) {
    throw new TypeError('Expected metrics object');
  }
  if(scene)for(const key of ['day','moon','city']){
    const v=scene[key];
    if(v!=null&&(!Number.isFinite(v)||v<0||v>1))throw RangeError('Invalid '+key)
  }
  if(metrics){
    checkRow(metrics.frame,true);
    for(const k of ['subject','background'])if(metrics[k]!=null)checkRow(metrics[k],false);
    if(metrics.contrastEV!=null&&(!Number.isFinite(metrics.contrastEV)||Math.abs(metrics.contrastEV)>30))
      throw RangeError('Invalid linear contrastEV')
  }
  const goals = resolveGoals(canonical, scene);
  const base = lightSettings(prior ?? SPECS[canonical].seed);
  const extra = resolved.alias ? { alias: resolved.alias } : {};
  if (!metrics) return { intent: canonical, ...extra, settings: base, goals, issues: [], loss: null, accepted: false };
  const res = evaluate(metrics, goals);
  const settings = res.accepted || !res.err ? base : correct(base, res.vals, goals, res.err, scene, canonical);
  return { intent: canonical, ...extra, settings, goals, issues: res.issues, loss: res.loss, accepted: res.accepted };
}
