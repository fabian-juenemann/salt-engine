// Procedural WebAudio marine tug: diesel chug, prop cavitation, hull slap and roll.

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const num = (v, fb) => (Number.isFinite(v) ? v : fb);
const EMPTY = Object.freeze({});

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
  const drive = 1.6, norm = Math.tanh(drive);
  // Soft odd saturation caps peaks below 0.95 and adds warm low-mid weight.
  for (let i = 0; i < n; i++) curve[i] = (Math.tanh(((i / (n - 1)) * 2 - 1) * drive) / norm) * 0.95;
  sh.curve = curve;
  sh.oversample = 'none';
  return sh;
}

function buildBuffers(ctx, rand) {
  const sr = ctx.sampleRate || 48000;
  // Total sample memory capped at 71,680 floats (280 KiB < 300 KiB) at any sample rate.
  const dLen = clamp(Math.round(sr * 0.47), 1024, 22528), dFade = Math.min(1024, dLen >> 3);
  const hLen = clamp(Math.round(sr * 0.56), 1024, 24576), hFade = Math.min(1536, hLen >> 3);
  const sLen = clamp(Math.round(sr * 0.56), 1024, 24576), sFade = Math.min(1536, sLen >> 3);
  const diesel = ctx.createBuffer(1, dLen, sr);
  const hull = ctx.createBuffer(1, hLen, sr);
  const spray = ctx.createBuffer(1, sLen, sr);
  const dd = diesel.getChannelData(0), hd = hull.getChannelData(0), sd = spray.getChannelData(0);

  // 8 uneven noise-excited combustion pulses (no oscillator drone or tonal buzz).
  const pulses = 8, cyW = new Float32Array(pulses);
  for (let k = 0; k < pulses; k++) cyW[k] = 0.84 + 0.28 * rand() + ((k & 3) === 0 ? 0.08 : 0);
  let br = 0, dc = 0, b0 = 0, b1 = 0, pw = 0;
  for (let i = 0; i < dLen + dFade; i++) {
    const w = rand() * 2 - 1;
    br = (br + w * 0.09) * 0.982; dc = dc * 0.995 + br * 0.005;
    b0 = 0.985 * b0 + w * 0.14; b1 = 0.86 * b1 + w * 0.34;
    const pos = ((i % dLen) / dLen) * pulses;
    const p = pos + 0.035 * Math.sin(pos * 1.5707963) + 0.02 * Math.sin(pos * 3.1415927 + 0.7);
    const k = ((Math.floor(p) % pulses) + pulses) % pulses, u = p - Math.floor(p);
    const eBody = (1 - Math.exp(-u * 26)) * Math.exp(-u * 4.8);
    const eKnock = (1 - Math.exp(-u * 45)) * Math.exp(-u * 18);
    const cw = cyW[k], lowN = br - dc, midN = b0 + b1, hiN = w - 0.5 * pw;
    pw = w;
    const v = Math.tanh((0.22 + 1.55 * cw * eBody) * lowN * 1.85 + cw * eBody * midN * 0.6 + cw * eKnock * (midN * 0.48 + hiN * 0.42));
    if (i < dLen) dd[i] = v;
    else { const j = i - dLen, m = j / dFade; dd[j] = dd[j] * m + v * (1 - m); }
  }

  // Deep hull-water body noise and aerated spray with cavitation micro-bubble crackle.
  br = dc = b0 = b1 = pw = 0;
  let sp0 = 0, spw = 0, pop = 0;
  const maxLen = Math.max(hLen + hFade, sLen + sFade);
  for (let i = 0; i < maxLen; i++) {
    if (i < hLen + hFade) {
      const w = rand() * 2 - 1;
      br = (br + w * 0.075) * 0.988; dc = dc * 0.996 + br * 0.004;
      b0 = 0.994 * b0 + w * 0.095; b1 = 0.935 * b1 + w * 0.25;
      const v = clamp((br - dc) * 1.9 + (b0 + b1) * 0.34, -1, 1);
      if (i < hLen) hd[i] = v;
      else { const j = i - hLen, m = j / hFade; hd[j] = hd[j] * m + v * (1 - m); }
    }
    if (i < sLen + sFade) {
      const w = rand() * 2 - 1;
      sp0 = 0.988 * sp0 + w * 0.12;
      pop = pop * 0.68 + (rand() < 0.018 ? (rand() * 2 - 1) * 0.85 : 0);
      const v = clamp((w - 0.55 * spw) * 0.44 + sp0 * 0.28 + pop * 0.58 + w * w * w * 0.22, -1, 1);
      spw = w;
      if (i < sLen) sd[i] = v;
      else { const j = i - sLen, m = j / sFade; sd[j] = sd[j] * m + v * (1 - m); }
    }
  }
  return { diesel, hull, spray, dieselScale: (1 / 30) / (pulses / (dLen / sr)) };
}

export class HullAudio {
  constructor(context, { volume = 0.3, output = context?.destination, seed = 1 } = {}) {
    this._ctx = context;
    this._out = output || context?.destination || null;
    this._muted = false;
    this._vol = clamp(num(volume, 0.3), 0, 1);
    this._offline = Boolean(context && ((typeof OfflineAudioContext === 'function' && context instanceof OfflineAudioContext) || typeof context.startRendering === 'function'));
    this._rand = makeRng(seed);
    this._p0 = this._rand() * 6.2832; this._p1 = this._rand() * 6.2832; this._p2 = this._rand() * 6.2832;
    this._started = false; this._disposed = false;
    this._nodes = []; this._srcs = []; this._g = null;
    this._nyq = 18000; this._dieselScale = 1 / 510;
    this._prevSec = null; this._prevSlam = 0; this._prevRoll = 0;
    this._prevPort = 0; this._prevStbd = 0; this._prevAsym = 0;
    this._slamHit = 0; this._slapEnv = 0; this._rollRate = 0;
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
    s.start(now, this._rand() * buf.duration * 0.98);
    this._srcs.push(s);
    return s;
  }
  _ramp(p, v, at, tau = 0.05) { if (p && Number.isFinite(v)) p.setTargetAtTime(v, at, tau > 0.002 ? tau : 0.002); }

  start() {
    if (this._started || this._disposed || !this._ctx || !this._out) return;
    const c = this._ctx, now = c.currentTime || 0;
    this._nyq = Math.min(18000, (c.sampleRate || 48000) * 0.45);
    const { diesel, hull, spray, dieselScale } = buildBuffers(c, this._rand);
    this._dieselScale = dieselScale;

    const mix = this._gain(1), hp = this._filt('highpass', 34, 0.7), distLp = this._filt('lowpass', 8800, 0.7);
    const comp = this._add(c.createDynamicsCompressor ? c.createDynamicsCompressor() : c.createGain());
    if (comp.threshold) {
      comp.threshold.value = -14; comp.knee.value = 16;
      comp.ratio.value = 4.5; comp.attack.value = 0.008; comp.release.value = 0.16;
    }
    const lim = this._add(makeLimiter(c));
    const pan = this._add(c.createStereoPanner ? c.createStereoPanner() : c.createGain());
    const master = this._gain(0);
    mix.connect(hp); hp.connect(distLp); distLp.connect(comp); comp.connect(pan); pan.connect(lim); lim.connect(master); master.connect(this._out);
    master.gain.setValueAtTime(0, now);
    master.gain.setTargetAtTime(this._muted ? 0 : this._vol, now, 0.06);

    const dieselSrc = this._loop(diesel, clamp(510 * dieselScale, 0.35, 2.5), now);
    const exhLp = this._filt('lowpass', 210, 1.15), exhGain = this._gain(0.18);
    const mechBp = this._filt('bandpass', 720, 0.9), mechGain = this._gain(0.04);
    dieselSrc.connect(exhLp); exhLp.connect(exhGain); exhGain.connect(mix);
    dieselSrc.connect(mechBp); mechBp.connect(mechGain); mechGain.connect(mix);

    const hullSrc = this._loop(hull, 0.58, now);
    const slamBp = this._filt('bandpass', 120, 1.3), slamGain = this._gain(0);
    const rollBp = this._filt('bandpass', 175, 1.85), rollGain = this._gain(0.02);
    hullSrc.connect(slamBp); slamBp.connect(slamGain); slamGain.connect(mix);
    hullSrc.connect(rollBp); rollBp.connect(rollGain); rollGain.connect(mix);

    const propSrc = this._loop(hull, 0.82, now);
    const propBp = this._filt('bandpass', 260, 0.9), propGain = this._gain(0.02);
    propSrc.connect(propBp); propBp.connect(propGain); propGain.connect(mix);

    const cavSrc = this._loop(spray, 0.9, now);
    const cavBp = this._filt('bandpass', 2400, 0.72), cavGain = this._gain(0);
    cavSrc.connect(cavBp); cavBp.connect(cavGain); cavGain.connect(mix);

    const wakeSrc = this._loop(spray, 0.74, now);
    const wakeBp = this._filt('bandpass', 1200, 0.65), wakeGain = this._gain(0.01);
    wakeSrc.connect(wakeBp); wakeBp.connect(wakeGain); wakeGain.connect(mix);

    this._g = {
      master, pan, distLp, dieselSrc, exhLp, exhGain, mechBp, mechGain,
      hullSrc, slamBp, slamGain, rollBp, rollGain, propSrc, propBp, propGain,
      cavSrc, cavBp, cavGain, wakeSrc, wakeBp, wakeGain
    };
    this._started = true;
  }

  setMuted(mute){
    if(this._disposed||this._muted===!!mute)return;
    this._muted=!!mute;
    if(!this._started)return;
    const gain=this._g.master.gain,t=this._ctx.currentTime;
    gain.cancelScheduledValues(t);
    gain.setTargetAtTime(this._muted?0:this._vol,t,.012)
  }

  update(seconds, state = EMPTY) {
    if (!this._started || this._disposed || !this._ctx || !this._g) return;
    const c = this._ctx, g = this._g, nyq = this._nyq;
    const t = num(seconds, c.currentTime || 0);
    const at = this._offline ? Math.max(c.currentTime || 0, Math.max(0, t)) : (c.currentTime || 0);
    if(state.muted!==undefined)this.setMuted(state.muted);
    const spd = Math.abs(num(state.speed, 0)), slam = clamp(num(state.slam, 0), 0, 1);
    const port = clamp(num(state.port, 0), 0, 1), stbd = clamp(num(state.starboard, 0), 0, 1);
    const panIn = clamp(num(state.pan, 0), -1, 1), dist = Math.max(0, num(state.distance, 30));
    const rpm = Math.max(0, num(state.rpm, 510)), roll = clamp(num(state.roll, 0), -1.2, 1.2);
    const pitch = clamp(num(state.pitch, 0), -1, 1), heave = num(state.heave, 0), vY = clamp(num(state.vY, 0), -12, 12);
    const asym = port - stbd;

    if (this._prevSec === null) {
      this._slamHit = slam * 0.7; this._slapEnv = Math.max(port, stbd) * 0.25; this._rollRate = 0;
    } else {
      const dt = t - this._prevSec;
      if (dt > 1e-4 && dt < 1.5) {
        const sRise = Math.max(0, slam - this._prevSlam);
        const wRise = Math.max(0, port - this._prevPort) + Math.max(0, stbd - this._prevStbd);
        const downHit = Math.max(0, -vY - 0.6) * 0.08 * (0.3 + slam);
        this._slamHit = Math.max(this._slamHit * Math.exp(-dt * 6.5), clamp(sRise * 2.5 + slam * 0.35 + downHit, 0, 1));
        this._slapEnv = Math.max(this._slapEnv * Math.exp(-dt * 5.2), clamp(wRise * 1.65 + slam * 0.5, 0, 1));
        const rawR = Math.abs(roll - this._prevRoll) / dt + (Math.abs(asym - this._prevAsym) / dt) * 0.3;
        this._rollRate += (clamp(rawR, 0, 2.5) - this._rollRate) * (1 - Math.exp(-dt * 6));
      } else if (dt < 0 || dt >= 1.5) {
        this._slamHit *= 0.3; this._slapEnv *= 0.3; this._rollRate *= 0.3;
      }
    }
    this._prevSec = t; this._prevSlam = slam; this._prevRoll = roll;
    this._prevPort = port; this._prevStbd = stbd; this._prevAsym = asym;

    const att = 1 / (1 + Math.pow(dist / 36, 1.15)), near = 1 / (1 + dist / 24), hfKeep = 1 / (1 + dist / 65);
    const spdN = clamp(spd / 10, 0, 1.8), engOn = clamp(rpm / 120, 0, 1);
    const rpmN = clamp(rpm / 510, 0, 3.2), rpmDrive = clamp((rpm - 420) / 700, 0, 1.8);
    // Bow-up wave climb lugs diesel load; stern lift aerates and cavitates the prop.
    const climb = clamp(-pitch * 1.6, 0, 1), vent = clamp(pitch * 1.85 + Math.max(0, heave) * 0.12, 0, 1);
    const slip = clamp(rpmDrive - spdN * 0.45, 0, 1.4);
    const load = clamp(rpmDrive * 0.55 + spdN * 0.3 + slip * 0.35 + climb * 0.35 + this._slamHit * 0.3, 0, 1.6);

    const m1 = Math.sin(t * 1.37 + this._p0), m2 = Math.sin(t * 2.93 + this._p1), m3 = Math.sin(t * 4.71 + this._p2);
    const turb = 0.86 + 0.09 * m1 + 0.05 * m2, churn = 0.84 + 0.1 * m2 + 0.06 * m3;

    this._ramp(g.dieselSrc.playbackRate, clamp(rpm * this._dieselScale * (1 - 0.03 * climb + 0.04 * vent + 0.008 * m1), 0.32, 3), at, 0.055);
    this._ramp(g.exhLp.frequency, clamp(128 + 155 * Math.min(rpmN, 2.2) + 85 * load, 85, nyq), at, 0.05);
    this._ramp(g.exhGain.gain, engOn * att * (0.36 + 0.28 * load) * turb, at, 0.05);
    this._ramp(g.mechBp.frequency, clamp(540 + 360 * Math.min(rpmN, 2.4) + 140 * load, 320, nyq * 0.7), at, 0.05);
    this._ramp(g.mechGain.gain, engOn * att * (0.2 + 0.8 * hfKeep) * (0.09 + 0.14 * load), at, 0.05);

    const propE = clamp(spdN * 0.4 + engOn * (rpmDrive * 0.55 + slip * 0.35 + spdN * 0.25), 0, 1.5);
    const cavE = clamp((rpmDrive * 0.55 + spdN * 0.35 + slip * 0.7) * (0.75 + 0.85 * vent), 0, 1.8) * engOn;
    this._ramp(g.propSrc.playbackRate, clamp(0.75 + 0.42 * spdN + 0.24 * rpmDrive + 0.05 * m2, 0.5, 1.9), at, 0.06);
    this._ramp(g.propBp.frequency, clamp(210 + 180 * spdN + 120 * slip, 140, nyq * 0.6), at, 0.05);
    this._ramp(g.propGain.gain, att * propE * churn * 0.34, at, 0.05);
    this._ramp(g.cavSrc.playbackRate, clamp(0.82 + 0.35 * rpmDrive + 0.22 * spdN + 0.12 * vent, 0.55, 1.9), at, 0.05);
    this._ramp(g.cavBp.frequency, clamp(1950 + 1350 * clamp(slip + vent * 0.5, 0, 1.6) + 320 * m3, 900, nyq * 0.8), at, 0.045);
    this._ramp(g.cavGain.gain, att * (0.2 + 0.8 * hfKeep) * cavE * churn * 0.24, at, 0.045);

    const wake = 0.5 * (port + stbd), slamE = clamp(this._slamHit * 0.85 + slam * 0.45 + this._slapEnv * 0.22, 0, 1.35);
    const rollE = clamp(Math.abs(roll) * 0.85 + this._rollRate * 0.42 + Math.abs(asym) * 0.55, 0, 1.3);
    this._ramp(g.hullSrc.playbackRate, clamp(0.56 + 0.24 * spdN + 0.14 * slamE + 0.04 * m1, 0.42, 1.35), at, 0.05);
    this._ramp(g.slamBp.frequency, clamp(155 - 55 * this._slamHit + 45 * this._slapEnv, 68, nyq * 0.5), at, 0.025);
    this._ramp(g.slamGain.gain, att * (0.35 + 0.65 * near) * slamE * 0.68, at, slamE > 0.25 ? 0.015 : 0.06);
    this._ramp(g.rollBp.frequency, clamp(150 + 95 * rollE + 35 * Math.sin(t * 0.89 + this._p2), 95, nyq * 0.5), at, 0.06);
    this._ramp(g.rollGain.gain, att * (0.3 + 0.7 * near) * (0.04 + 0.34 * rollE + 0.12 * wake) * turb, at, 0.055);

    const splash = clamp(wake * (0.45 + 0.55 * spdN) + spdN * 0.28 + this._slapEnv * 0.45 + this._slamHit * 0.55, 0, 1.5);
    this._ramp(g.wakeSrc.playbackRate, clamp(0.68 + 0.34 * spdN + 0.18 * splash, 0.48, 1.65), at, 0.05);
    this._ramp(g.wakeBp.frequency, clamp(820 + 980 * hfKeep * (0.55 + 0.45 * splash) + 220 * m2, 420, nyq * 0.75), at, 0.045);
    this._ramp(g.wakeGain.gain, att * (0.2 + 0.8 * hfKeep) * splash * 0.32, at, 0.04);

    this._ramp(g.distLp.frequency, clamp(1350 + 11800 * hfKeep, 850, nyq), at, 0.06);
    if (g.pan.pan) {
      const sideBias = clamp((stbd - port) * 0.14 * near, -0.18, 0.18);
      this._ramp(g.pan.pan, clamp(panIn * (0.25 + 0.75 * (dist / (dist + 12))) + sideBias, -0.94, 0.94), at, 0.04);
    }
  }

  stop() {
    if (!this._started) return;
    this._started = false; this._prevSec = null;
    this._slamHit = this._slapEnv = this._rollRate = 0;
    if (this._g && this._ctx) {
      try {
        const now = this._ctx.currentTime || 0;
        this._g.master.gain.cancelScheduledValues(now);
        this._g.master.gain.setValueAtTime(0, now);
        this._g.master.gain.value = 0;
      } catch {}
    }
    for (let i = 0; i < this._srcs.length; i++) {
      try { this._srcs[i].stop(); } catch {}
      try { this._srcs[i].buffer = null; } catch {}
    }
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
