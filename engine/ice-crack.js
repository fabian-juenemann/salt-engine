// Procedural frozen lake ice sound in a single mono AudioBuffer (<120KiB).
// Physics: stick-slip grain micro-creaks, brittle fracture snaps with sub-ice
// thump, Kirchhoff-Love thin-sheet flexural dispersion (high frequencies travel
// faster: f(t) = fEnd + fSpan / (1 + t/tc)^p) with inharmonic plate FM and
// springy shimmers, plus distant windblown snow hiss.
export function iceCrack(context, output = context.destination, { seed = 1, volume = 0.25, thickness = 0.2, pan = 0 } = {}) {
  let rng = ((seed * 2654435761) | 0) || 1;
  const rnd = () => {
    rng = (rng + 0x6d2b79f5) | 0;
    let t = Math.imul(rng ^ (rng >>> 15), 1 | rng);
    return (((t ^= t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const h = Math.min(1, Math.max(0.03, Number.isFinite(thickness) ? thickness : 0.2));
  const vol = Math.min(1,Math.max(0, Number.isFinite(volume) ? volume : 0.25));
  const panVal = Math.min(1, Math.max(-1, Number.isFinite(pan) ? pan : 0));
  const sr = Math.min(Math.max(context.sampleRate || 48000, 8000), 24000);
  const dur = 0.62 + h * 0.34 + rnd() * 0.1, len = Math.min(26000, Math.max(1, (dur * sr) | 0));
  const buf = context.createBuffer(1, len, sr), ch = buf.getChannelData(0);
  const t0 = 0.04 + rnd() * 0.045, scale = 1 / (0.38 + h * 1.15), nyq = sr * 0.45, tau = Math.PI * 2;
  // Stick-slip tension creaking bursts around the primary fracture
  for (let k = 0, slips = 9 + ((rnd() * 5) | 0); k < slips; k++) {
    const dt = k < 5 ? -(0.005 + (4 - k) * 0.007 + rnd() * 0.006) : 0.012 + rnd() * 0.15;
    const i0 = (Math.max(0.002, t0 + dt) * sr) | 0, end = Math.min(len, i0 + ((0.014 * sr) | 0));
    const f0 = Math.min(nyq, (480 + rnd() * 1900) * Math.sqrt(scale)), dec = 190 + rnd() * 260;
    const amp = (k < 5 ? 0.07 + k * 0.025 : 0.06 + rnd() * 0.1) * (0.8 + rnd() * 0.4);
    for (let i = i0, ph = rnd() * tau; i < end; i++) {
      const u = (i - i0) / sr;
      ph += (tau * f0 * (1 - 0.35 * Math.min(1, u * 70))) / sr;
      ch[i] += amp * Math.exp(-u * dec) * (0.68 * Math.sin(ph) + 0.32 * (rnd() * 2 - 1));
    }
  }
  // Primary brittle fracture snap, branching micro-cracks, and sub-ice thump
  for (let k = 0; k < 4; k++) {
    const i0 = ((k === 0 ? t0 : t0 + 0.012 + rnd() * 0.095) * sr) | 0, end = Math.min(len, i0 + ((0.08 * sr) | 0));
    const amp = k === 0 ? 0.85 : 0.22 + rnd() * 0.28, snapDec = k === 0 ? 520 + rnd() * 220 : 750 + rnd() * 450;
    const bodyF = Math.min(nyq, (145 + rnd() * 45) / (0.35 + h * 0.9)), bodyAmp = k === 0 ? 0.26 * (0.45 + 0.75 * h) : 0;
    for (let i = i0, hp = 0, prev = 0, ph = 0; i < end; i++) {
      const u = (i - i0) / sr, w = rnd() * 2 - 1;
      hp = 0.62 * (hp + w - prev); prev = w;
      let v = amp * Math.exp(-u * snapDec) * hp;
      if (bodyAmp) { ph += (tau * bodyF * (0.65 + 0.35 * Math.exp(-u * 35))) / sr; v += bodyAmp * Math.exp(-u * 38) * Math.sin(ph); }
      ch[i] += v;
    }
  }
  // Flexural dispersive chirps (body waves + springy thin-sheet shimmers)
  for (let k = 0; k < 9; k++) {
    const shim = k >= 4, i0 = ((k === 0 ? t0 : t0 + (shim ? 0.005 + rnd() * 0.18 : 0.014 + rnd() * 0.12)) * sr) | 0;
    const fEnd = shim ? (650 + rnd() * 1350) * Math.sqrt(scale) : (115 + rnd() * 195) * scale;
    const fSpan = shim ? (2100 + rnd() * 3600) * Math.sqrt(scale) : (1750 + rnd() * 2550) * scale;
    const tc = (shim ? 0.008 + rnd() * 0.02 : 0.018 + rnd() * 0.034) * (0.65 + h * 0.65), p = 1.68 + rnd() * 0.52;
    const dec = shim ? 6.5 + rnd() * 8 : (2.7 + rnd() * 3) / (0.65 + h * 0.6), rat = 2.13 + rnd() * 0.69;
    const amp = shim ? (0.045 + rnd() * 0.055) * (1.2 - 0.65 * h) : (k === 0 ? 0.24 : 0.11 + rnd() * 0.09);
    for (let i = i0, ph = rnd() * tau; i < len; i++) {
      const u = (i - i0) / sr, env = amp * (1 - Math.exp(-u * 260)) * Math.exp(-u * dec);
      if (env < 1e-4 && u > 0.02) break;
      const f = Math.min(nyq, fEnd + fSpan / Math.pow(1 + u / tc, p));
      const fm = 0.45 * Math.exp(-u * 9) * Math.max(0, 1 - f / (sr * 0.25));
      ph += (tau * f) / sr;
      ch[i] += env * Math.sin(ph + fm * Math.sin(ph * rat));
    }
  }
  // Distant windblown snow hiss, soft peak saturation, and click-free fades
  const windF = 2.5 + rnd() * 3.5, windPh = rnd() * tau, fadeOut = Math.min(len, (0.03 * sr) | 0);
  for (let i = 0, hp = 0, lp = 0, prev = 0; i < len; i++) {
    const t = i / sr, w = rnd() * 2 - 1;
    hp = 0.72 * (hp + w - prev); prev = w; lp += 0.55 * (hp - lp);
    const hiss = 0.018 * Math.min(1, t / 0.07) * (1 - t / dur) * (0.78 + 0.22 * Math.sin(t * windF + windPh)) * lp;
    ch[i] = Math.tanh((ch[i] + hiss) * 1.15) * Math.min(1, i / 48) * (i > len - fadeOut ? (len - 1 - i) / fadeOut : 1);
  }
  const src = context.createBufferSource(), gain = context.createGain();
  const panner = panVal && typeof context.createStereoPanner === 'function' ? context.createStereoPanner() : null;
  src.buffer = buf; gain.gain.value = vol; src.connect(gain);
  if (panner) { panner.pan.value = panVal; gain.connect(panner); panner.connect(output); } else gain.connect(output);
  let s = src, g = gain, p = panner;
  const dispose = () => {
    if (!s) return;
    const n = s; s = null; n.onended = null;
    try { n.stop(); } catch {}
    try { n.disconnect(); } catch {}
    try { g.disconnect(); } catch {}
    if (p) try { p.disconnect(); } catch {}
    g = p = null;
  };
  dispose.dispose = dispose; src.onended = dispose; src.start();
  return dispose;
}
