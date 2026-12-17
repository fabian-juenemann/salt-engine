// Procedural WebAudio vortex engine: funnel roar, ocean spray, fractal whistle, buffeting.

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const num = (v, fb) => (Number.isFinite(v) ? v : fb);

function makeRng(seed) {
  let s = (seed >>> 0) || 1;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function makeLimiter(ctx) {
  if (!ctx.createWaveShaper) return ctx.createGain();
  const n = 257, curve = new Float32Array(n), sh = ctx.createWaveShaper();
  const drive = 1.55, norm = Math.tanh(drive);
  // Soft odd-symmetric saturation limits peaks and adds warmth for small speakers.
  for (let i = 0; i < n; i++) curve[i] = Math.tanh(((i / (n - 1)) * 2 - 1) * drive) / norm;
  sh.curve = curve;
  sh.oversample = 'none';
  return sh;
}

function buildBuffers(ctx, rand) {
  const sr = ctx.sampleRate || 48000;
  const len = Math.min(Math.round(sr * 1.6), 76800), fade = Math.min(2048, len >> 3);
  const roar = ctx.createBuffer(1, len, sr), air = ctx.createBuffer(1, len, sr);
  const rd = roar.getChannelData(0), ad = air.getChannelData(0);
  let br = 0, dc = 0, b0 = 0, b1 = 0, pw = 0;
  for (let i = 0; i < len + fade; i++) {
    const w = rand() * 2 - 1;
    br = (br + w * 0.075) * 0.988;
    dc = dc * 0.996 + br * 0.004;
    b0 = 0.996 * b0 + w * 0.085;
    b1 = 0.945 * b1 + w * 0.24;
    const r = clamp((br - dc) * 1.65 + (b0 + b1) * 0.28, -1, 1);
    const a = clamp((b0 + b1) * 0.22 + (w - 0.55 * pw) * 0.42 + w * w * w * 0.36, -1, 1);
    pw = w;
    if (i < len) { rd[i] = r; ad[i] = a; }
    else {
      const k = i - len, m = k / fade;
      rd[k] = rd[k] * m + r * (1 - m);
      ad[k] = ad[k] * m + a * (1 - m);
    }
  }
  return { roar, air };
}

export class VortexAudio {
  constructor(context, { output = context?.destination, seed = 12, volume = 0.25 } = {}) {
    this._ctx = context;
    this._out = output || context?.destination || null;
    this._vol = clamp(num(volume, 0.25), 0, 1);
    this._rand = makeRng(seed);
    this._p0 = this._rand() * 6.2832; this._p1 = this._rand() * 6.2832;
    this._p2 = this._rand() * 6.2832; this._p3 = this._rand() * 6.2832;
    this._started = false; this._disposed = false;
    this._nodes = []; this._srcs = []; this._g = null;
    this._prevSec = null; this._prevDist = 80; this._vRad = 0;
  }

  _add(n) { this._nodes.push(n); return n; }
  _gain(v = 0) { const g = this._add(this._ctx.createGain()); g.gain.value = v; return g; }
  _filt(type, freq, q = 0.7) {
    const f = this._add(this._ctx.createBiquadFilter());
    f.type = type; f.frequency.value = clamp(freq, 20, this._nyq); f.Q.value = q;
    return f;
  }
  _loop(buf, rate, now) {
    const s = this._add(this._ctx.createBufferSource());
    s.buffer = buf; s.loop = true; s.playbackRate.value = rate;
    s.start(now, this._rand() * buf.duration);
    this._srcs.push(s);
    return s;
  }
  _ramp(p, v, now, tau = 0.05) { if (p && Number.isFinite(v)) p.setTargetAtTime(v, now, tau); }

  start() {
    if (this._started || this._disposed || !this._ctx || !this._out) return;
    const c = this._ctx, now = c.currentTime;
    this._nyq = Math.min(18000, (c.sampleRate || 48000) * 0.45);
    const { roar, air } = buildBuffers(c, this._rand);

    // Master bus: subsonic trim, soft DRC, warm limiter, stereo pan, fade-in.
    const mix = this._gain(1), hp = this._filt('highpass', 48, 0.7);
    const comp = this._add(c.createDynamicsCompressor ? c.createDynamicsCompressor() : c.createGain());
    if (comp.threshold) {
      comp.threshold.value = -16; comp.knee.value = 18;
      comp.ratio.value = 4.5; comp.attack.value = 0.012; comp.release.value = 0.18;
    }
    const lim = this._add(makeLimiter(c));
    const pan = this._add(c.createStereoPanner ? c.createStereoPanner() : c.createGain());
    const master = this._gain(0);
    mix.connect(hp); hp.connect(comp); comp.connect(pan);
    // Pan can sum both input channels onto one ear. Limit that sum.
    pan.connect(lim); lim.connect(master); master.connect(this._out);
    master.gain.setTargetAtTime(this._vol, now, 0.08);

    // Funnel core roar and close-range turbulent buffeting.
    const roarSrc = this._loop(roar, 0.85, now);
    const roarLp = this._filt('lowpass', 260, 0.9), roarGain = this._gain(0);
    roarSrc.connect(roarLp); roarLp.connect(roarGain); roarGain.connect(mix);
    const buffetBp = this._filt('bandpass', 105, 1.35), buffetGain = this._gain(0);
    roarSrc.connect(buffetBp); buffetBp.connect(buffetGain); buffetGain.connect(mix);

    // Ocean/waterspout airborne spray curtain.
    const airSrc = this._loop(air, 1.0, now);
    const sprayHp = this._filt('highpass', 1100, 0.7), sprayLp = this._filt('lowpass', 4200, 0.65);
    const sprayGain = this._gain(0);
    airSrc.connect(sprayHp); sprayHp.connect(sprayLp); sprayLp.connect(sprayGain); sprayGain.connect(mix);

    // Dual-mode fractal wind whistle (Strouhal vortex shedding).
    const whistleSrc = this._loop(air, 1.17, now);
    const whistleA = this._filt('bandpass', 520, 7.5), whistleB = this._filt('bandpass', 880, 9.5);
    const whistleGain = this._gain(0);
    whistleSrc.connect(whistleA); whistleA.connect(whistleGain);
    whistleSrc.connect(whistleB); whistleB.connect(whistleGain);
    whistleGain.connect(mix);

    this._g = {
      master, pan, roarSrc, roarLp, roarGain, buffetBp, buffetGain,
      airSrc, sprayHp, sprayLp, sprayGain, whistleSrc, whistleA, whistleB, whistleGain
    };
    this._started = true;
  }

  update(seconds, { distance = 80, intensity = 1, pan = 0, wet = 1, speed = 36 } = {}) {
    if (!this._started || this._disposed || !this._ctx || !this._g) return;
    const now = this._ctx.currentTime, g = this._g, nyq = this._nyq;
    const t = num(seconds, now), dist = Math.max(0, num(distance, 80));
    const level = clamp(num(intensity, 1), 0, 1), panIn = clamp(num(pan, 0), -1, 1);
    const wetN = clamp(num(wet, 1), 0, 1), spdN = clamp(num(speed, 36) / 36, 0, 2.5);

    // Smoothed radial velocity drives Doppler shift and pass-by pressure surge.
    if (this._prevSec !== null) {
      const dt = t - this._prevSec;
      if (dt > 1e-4 && dt < 1.5) {
        const rawV = clamp((dist - this._prevDist) / dt, -140, 140);
        this._vRad += (rawV - this._vRad) * (1 - Math.exp(-dt * 7));
      } else if (dt < 0 || dt >= 1.5) this._vRad *= 0.25;
    }
    this._prevSec = t; this._prevDist = dist;

    const doppler = clamp(343 / (343 + this._vRad), 0.72, 1.38);
    const att = 1 / (1 + Math.pow(dist / 65, 1.15)), near = 1 / (1 + dist / 35);
    const hfKeep = 1 / (1 + dist / 95), windE = clamp(0.15 + 0.85 * Math.pow(spdN, 0.75), 0.15, 1.65);

    const g1 = Math.sin(t * 0.41 + this._p0), g2 = Math.sin(t * 1.13 + this._p1);
    const g3 = Math.sin(t * 2.87 + this._p2), eddy = Math.sin(t * (5.2 + spdN * 2.4) + this._p3);
    const gust = clamp(0.56 + 0.24 * g1 + 0.14 * g2 + 0.09 * g3, 0.16, 1.25);
    const swirl = 0.84 + 0.16 * Math.sin(t * (1.8 + spdN * 2.1) + this._p1 * 1.7 + 0.7 * g1);
    const passBy = clamp(Math.abs(this._vRad) / 42, 0, 1) * near, spdC = Math.min(spdN, 2);

    this._ramp(g.roarSrc.playbackRate, clamp((0.68 + 0.24 * spdC + 0.08 * g2) * doppler, 0.42, 1.75), now, 0.06);
    this._ramp(g.roarLp.frequency, clamp((135 + (280 + 210 * spdC) * hfKeep * gust) * doppler, 90, nyq), now, 0.05);
    this._ramp(g.roarGain.gain, level * att * (0.58 + 0.34 * gust) * swirl * windE, now, 0.05);

    const bPulse = Math.max(0, 0.35 + 0.48 * g2 + 0.42 * g3 + 0.38 * eddy) * (0.7 + 0.65 * passBy);
    this._ramp(g.buffetBp.frequency, clamp((78 + 72 * near + 35 * Math.max(0, g3)) * doppler, 60, nyq), now, 0.04);
    this._ramp(g.buffetGain.gain, level * near * near * windE * bPulse * 0.52, now, 0.035);

    const sheet = clamp(0.65 + 0.24 * Math.sin(t * 0.67 + this._p2) + 0.18 * g3, 0.25, 1.2);
    this._ramp(g.airSrc.playbackRate, clamp((0.82 + 0.28 * spdC + 0.07 * g1) * doppler, 0.5, 1.85), now, 0.06);
    this._ramp(g.sprayHp.frequency, clamp(850 + 550 * hfKeep + 260 * Math.max(0, g2), 300, nyq * 0.6), now, 0.06);
    this._ramp(g.sprayLp.frequency, clamp((1500 + 6200 * hfKeep * (0.7 + 0.3 * gust)) * doppler, 500, nyq), now, 0.05);
    this._ramp(g.sprayGain.gain, level * wetN * att * (0.22 + 0.78 * hfKeep) * windE * sheet * 0.46, now, 0.05);

    const baseW = (320 + 360 * clamp(spdN, 0.2, 2)) * doppler;
    const wGust = Math.pow(clamp(0.42 + 0.38 * g1 + 0.25 * g2 + 0.18 * g3, 0, 1.25), 1.35);
    this._ramp(g.whistleSrc.playbackRate, clamp((0.95 + 0.22 * spdC) * doppler, 0.55, 1.85), now, 0.06);
    this._ramp(g.whistleA.frequency, clamp(baseW * (0.88 + 0.28 * g1 + 0.14 * g3), 180, nyq * 0.65), now, 0.05);
    this._ramp(g.whistleB.frequency, clamp(baseW * (1.54 + 0.34 * g2 - 0.16 * g3), 260, nyq * 0.75), now, 0.05);
    this._ramp(g.whistleGain.gain, level * att * (0.18 + 0.82 * hfKeep) * windE * wGust * (0.34 + 0.18 * passBy), now, 0.05);

    if (g.pan.pan) this._ramp(g.pan.pan, clamp(panIn * (0.25 + 0.75 * (dist / (dist + 14))), -0.94, 0.94), now, 0.04);
  }

  stop() {
    if (!this._started) return;
    this._started = false; this._prevSec = null; this._vRad = 0;
    if (this._g && this._ctx) {
      try {
        const now = this._ctx.currentTime;
        this._g.master.gain.cancelScheduledValues(now);
        this._g.master.gain.setValueAtTime(0, now);
      } catch {}
    }
    for (let i = 0; i < this._srcs.length; i++) { try { this._srcs[i].stop(); } catch {} }
    for (let i = 0; i < this._nodes.length; i++) { try { this._nodes[i].disconnect(); } catch {} }
    this._srcs.length = this._nodes.length = 0;
    this._g = null;
  }

  dispose() {
    if (this._disposed) return;
    this.stop();
    this._disposed = true; this._out = null; this._ctx = null;
  }
}
