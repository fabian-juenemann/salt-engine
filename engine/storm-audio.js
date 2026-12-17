// Portable procedural WebAudio storm engine (wind, rain, rumble, fractal spatial thunder).

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const num = (v, fb) => (Number.isFinite(v) ? v : fb);
const LOG_FAR = Math.log1p(9000 / 350);

function makeRng(seed) {
  let s = (seed >>> 0) || 1;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function makeShaper(ctx, fn, oversample = 'none') {
  if (!ctx.createWaveShaper) return ctx.createGain();
  const n = 257, curve = new Float32Array(n), sh = ctx.createWaveShaper();
  for (let i = 0; i < n; i++) curve[i] = fn((i / (n - 1)) * 2 - 1);
  sh.curve = curve;
  sh.oversample = oversample;
  return sh;
}

function buildNoiseBuffers(ctx, rand) {
  const sr = ctx.sampleRate || 48000;
  const len = Math.min(Math.round(sr * 2.0), 96000);
  const fade = Math.min(2048, len >> 3);
  const pink = ctx.createBuffer(1, len, sr);
  const brown = ctx.createBuffer(1, len, sr);
  const crisp = ctx.createBuffer(1, len, sr);
  const pd = pink.getChannelData(0), bd = brown.getChannelData(0), cd = crisp.getChannelData(0);
  let b0 = 0, b1 = 0, b2 = 0, br = 0, dc = 0, pw = 0;
  for (let i = 0; i < len + fade; i++) {
    const w = rand() * 2 - 1;
    b0 = 0.99765 * b0 + w * 0.099046;
    b1 = 0.96300 * b1 + w * 0.2965164;
    b2 = 0.57000 * b2 + w * 1.0526913;
    const p = clamp((b0 + b1 + b2 + w * 0.1848) * 0.14, -1, 1);
    br = (br + w * 0.06) * 0.992;
    dc = dc * 0.9975 + br * 0.0025;
    const r = clamp((br - dc) * 1.9, -1, 1);
    // High-crest impulsive noise for lightning cracks and raindrop spray.
    const c = clamp((w - 0.65 * pw) * 0.48 + w * w * w * 0.68, -1, 1);
    pw = w;
    if (i < len) {
      pd[i] = p; bd[i] = r; cd[i] = c;
    } else {
      const k = i - len, a = k / fade;
      pd[k] = pd[k] * a + p * (1 - a);
      bd[k] = bd[k] * a + r * (1 - a);
      cd[k] = cd[k] * a + c * (1 - a);
    }
  }
  return { pink, brown, crisp };
}

export class StormAudio {
  constructor(context, { seed = 1, output = context?.destination, volume = 0.55 } = {}) {
    this._ctx = context;
    this._out = output || context?.destination || null;
    this._vol = clamp(num(volume, 0.55), 0, 1);
    this._rand = makeRng(seed);
    this._started = false;
    this._disposed = false;
    this._nodes = [];
    this._srcs = [];
    this._voices = [];
    this._vIdx = 0;
    this._lastCtrl = -1;
    this._lastHit = -1;
    this._gustPhase = this._rand() * 6.2832;
    this._prevId = -1;
    // Pending strike arrivals: [arrivalTime, distance, pan, intensity] x 40.
    this._queue = new Float64Array(40 * 4);
    this._pending = 0;
  }

  _add(n) { this._nodes.push(n); return n; }
  _gain(v = 0) { const g = this._add(this._ctx.createGain()); g.gain.value = v; return g; }
  _filt(type, freq, q = 0.7) {
    const f = this._add(this._ctx.createBiquadFilter());
    f.type = type; f.frequency.value = clamp(freq, 20, this._nyq); f.Q.value = q;
    return f;
  }
  _pan(v = 0) {
    const n = this._ctx.createStereoPanner ? this._ctx.createStereoPanner() : this._ctx.createGain();
    if (n.pan) n.pan.value = v;
    return this._add(n);
  }
  _loop(buf, rate, now) {
    const s = this._add(this._ctx.createBufferSource());
    s.buffer = buf; s.loop = true; s.playbackRate.value = rate;
    s.start(now, this._rand() * buf.duration);
    this._srcs.push(s);
    return s;
  }

  start() {
    if (this._started || this._disposed || !this._ctx || !this._out) return;
    const c = this._ctx, now = c.currentTime;
    this._nyq = Math.min(18000, (c.sampleRate || 48000) * 0.45);
    const { pink, brown, crisp } = buildNoiseBuffers(c, this._rand);

    // Master bus: subsonic trim, DRC peak restraint, soft clip ceiling, opt-in fade.
    const mix = this._gain(1);
    const hp = this._filt('highpass', 36, 0.7);
    const comp = this._add(c.createDynamicsCompressor ? c.createDynamicsCompressor() : c.createGain());
    if (comp.threshold) {
      comp.threshold.value = -14; comp.knee.value = 14; comp.ratio.value = 8;
      comp.attack.value = 0.003; comp.release.value = 0.24;
    }
    const lim = this._add(makeShaper(c, (x) => Math.tanh(x * 1.15) / 1.15, '2x'));
    this._master = this._gain(0);
    this._master.gain.setValueAtTime(0, now);
    this._master.gain.setTargetAtTime(this._vol, now, 0.14);
    mix.connect(hp); hp.connect(comp); comp.connect(lim); lim.connect(this._master); this._master.connect(this._out);

    // Psychoacoustic bass bus: tight fundamental plus 2nd/3rd harmonics for small speakers.
    const subBus = this._gain(1);
    const subLp = this._filt('lowpass', 115, 0.75);
    const subClean = this._gain(0.72);
    const harmSh = this._add(makeShaper(c, (x) => Math.tanh(2.8 * x + 0.55 * x * x)));
    const harmBp = this._filt('bandpass', 165, 0.72);
    const harmGain = this._gain(0.5);
    subBus.connect(subLp); subLp.connect(subClean); subClean.connect(mix);
    subBus.connect(harmSh); harmSh.connect(harmBp); harmBp.connect(harmGain); harmGain.connect(mix);

    // Thunder bus with cross-fed stereo terrain echo (damped highs, bounded loop gain).
    const thunderBus = this._gain(1);
    thunderBus.connect(mix);
    if (c.createDelay) {
      const eIn = this._gain(0.36);
      const dL = this._add(c.createDelay(1)), dR = this._add(c.createDelay(1));
      dL.delayTime.value = 0.29; dR.delayTime.value = 0.47;
      const lpL = this._filt('lowpass', 620, 0.7), lpR = this._filt('lowpass', 480, 0.7);
      const pL = this._pan(-0.72), pR = this._pan(0.72);
      const fbLR = this._gain(0.34), fbRL = this._gain(0.3);
      thunderBus.connect(eIn);
      eIn.connect(dL); dL.connect(lpL); lpL.connect(pL); pL.connect(mix);
      eIn.connect(dR); dR.connect(lpR); lpR.connect(pR); pR.connect(mix);
      lpL.connect(fbLR); fbLR.connect(dR); lpR.connect(fbRL); fbRL.connect(dL);
    }

    // Continuous ambient rumble, wind body, gust whistle, and rain sheet/spray.
    this._rFilt = this._filt('lowpass', 85, 0.85);
    this._rGain = this._gain(0);
    this._loop(brown, 0.58, now).connect(this._rFilt);
    this._rFilt.connect(this._rGain); this._rGain.connect(subBus);

    this._wFilt = this._filt('bandpass', 180, 0.9);
    this._wGain = this._gain(0);
    this._wPan = this._pan(0);
    this._loop(pink, 0.86, now).connect(this._wFilt);
    this._wFilt.connect(this._wGain); this._wGain.connect(this._wPan); this._wPan.connect(mix);

    this._gFilt = this._filt('bandpass', 360, 3.0);
    this._gGain = this._gain(0);
    this._gPan = this._pan(0);
    this._loop(pink, 1.12, now).connect(this._gFilt);
    this._gFilt.connect(this._gGain); this._gGain.connect(this._gPan); this._gPan.connect(mix);

    this._pHp = this._filt('highpass', 650, 0.7);
    this._pLp = this._filt('lowpass', 2800, 0.7);
    this._pGain = this._gain(0);
    this._pPan = this._pan(0);
    this._loop(pink, 1.0, now).connect(this._pHp);
    this._pHp.connect(this._pLp); this._pLp.connect(this._pGain); this._pGain.connect(this._pPan); this._pPan.connect(mix);

    this._sFilt = this._filt('bandpass', 4800, 0.9);
    this._sGain = this._gain(0);
    this._loop(crisp, 1.04, now).connect(this._sFilt);
    this._sFilt.connect(this._sGain); this._sGain.connect(this._pPan);

    // Fixed 4-voice thunder pool (directional HF crack + fractal body + rolling sub).
    for (let i = 0; i < 4; i++) {
      const crackSrc = this._loop(crisp, 0.95, now);
      const crackBp = this._filt('bandpass', 1800, 0.7);
      const crackEnv = this._gain(0);
      const bodySrc = this._loop(pink, 0.88, now);
      const bodyLp = this._filt('lowpass', 240, 1.05);
      const bodyEnv = this._gain(0);
      const pan = this._pan(0);
      const subSrc = this._loop(brown, 0.52, now);
      const subEnv = this._gain(0);
      crackSrc.connect(crackBp); crackBp.connect(crackEnv); crackEnv.connect(pan);
      bodySrc.connect(bodyLp); bodyLp.connect(bodyEnv); bodyEnv.connect(pan);
      pan.connect(thunderBus);
      subSrc.connect(subEnv); subEnv.connect(subBus);
      this._voices.push({ crackSrc, crackBp, crackEnv, bodySrc, bodyLp, bodyEnv, pan, subSrc, subEnv });
    }
    this._started = true;
  }

  setVolume(volume) {
    this._vol = clamp(num(volume, this._vol), 0, 1);
    if (this._started && this._master && this._ctx) {
      this._master.gain.setTargetAtTime(this._vol, this._ctx.currentTime, 0.06);
    }
  }

  update(state) {
    if (!this._started || this._disposed || !state) return;
    const now = this._ctx.currentTime, queue = this._queue;
    if (this._lastCtrl >= 0 && now < this._lastCtrl) this._lastCtrl = now;
    const dt = this._lastCtrl < 0 ? 0.05 : now - this._lastCtrl;
    const wx = num(state.windX, 0), wz = num(state.windZ, 0);
    const level = clamp(num(state.intensity, 1), 0, 1);
    const id = state.strike;

    if(this._ctx.state!=='running'&&typeof this._ctx.startRendering!=='function'){
      this._pending=0;this._prevId=id;this._lastCtrl=now;return
    }
    if(id<0||id<this._prevId||dt>1.5||level===0)this._pending=0;
    if (Number.isFinite(id)) {
      if (id >= 0 && id !== this._prevId && level > 0.01 && this._pending < 40) {
        const sx = num(state.strikeX, 0), sz = num(state.strikeZ, 0);
        const dist = Math.max(1, num(state.distance, Math.hypot(sx, sz) || 900));
        const delay = Math.max(0, num(state.thunderDelay, dist / 343));
        const age = Math.max(0, num(state.age, 0));
        const arrive = now + delay - age;
        if (now - arrive < 0.22) {
          const off = this._pending++ * 4;
          queue[off] = arrive;
          queue[off + 1] = dist;
          queue[off + 2] = clamp(sx / dist, -0.92, 0.92);
          queue[off + 3] = level;
        }
      }
      this._prevId = id;
    }

    // Schedule on the audio clock before the arrival. A coarse wind-control
    // tick must not quantize lightning delays or reorder overlapping echoes.
    if(this._pending){
      const horizon=now+clamp(dt*1.5+.02,.035,.18);
      while(this._pending){
        let off=0;
        for(let i=4;i<this._pending*4;i+=4)if(queue[i]<queue[off])off=i;
        if(queue[off]>horizon)break;
        const at=Math.max(now,queue[off]);
        if(now-queue[off]<.22 && at-this._lastHit>.07){
          this._triggerThunder(at,queue[off+1],queue[off+2],queue[off+3]);
          this._lastHit=at
        }
        const last=--this._pending*4;
        if(off!==last)queue.copyWithin(off,last,last+4)
      }
    }
    if (dt < 0.04) return;
    this._lastCtrl = now;

    const step = clamp(dt, 0.04, 0.25), speed = Math.hypot(wx, wz), windN = clamp(speed / 28, 0, 1);
    const gustIn = clamp(num(state.gust, 0), 0, 1), rumble = clamp(num(state.rumble, 0), 0, 1);
    const pRaw = num(state.pressure, 1013.25);
    const storm = pRaw > 2 ? clamp((1013.25 - pRaw) / 34, 0, 1) : clamp(1 - pRaw, 0, 1);

    this._gustPhase = (this._gustPhase + step * (0.4 + windN * 1.5)) % 628.3185;
    const wave = 0.5 + 0.3 * Math.sin(this._gustPhase) + 0.2 * Math.sin(this._gustPhase * 1.618 + 1.1);
    const gust = clamp(gustIn + windN * (0.2 + 0.45 * wave), 0, 1);
    const rain = clamp(num(state.rain,(storm * 0.72 + windN * 0.28 + gust * 0.22) * level), 0, 1);
    const wPan = clamp(wx / (speed + 6), -0.65, 0.65);
    const gPan = clamp(-wPan * 0.5 + 0.25 * Math.sin(this._gustPhase * 0.7), -0.75, 0.75);

    this._wFilt.frequency.setTargetAtTime(clamp(130 + windN * 360 + gust * 280, 60, this._nyq), now, 0.14);
    this._wFilt.Q.setTargetAtTime(0.85 + gust * 0.9, now, 0.16);
    this._wGain.gain.setTargetAtTime((windN * 0.28 + gust * 0.11) * (0.85 + storm * 0.25), now, 0.14);
    if (this._wPan.pan) this._wPan.pan.setTargetAtTime(wPan, now, 0.18);

    this._gFilt.frequency.setTargetAtTime(clamp(260 + windN * 420 + gust * 520, 120, this._nyq), now, 0.11);
    this._gFilt.Q.setTargetAtTime(2.6 + gust * 3.8, now, 0.15);
    this._gGain.gain.setTargetAtTime(gust * gust * (0.04 + windN * 0.16), now, 0.12);
    if (this._gPan.pan) this._gPan.pan.setTargetAtTime(gPan, now, 0.18);

    this._pLp.frequency.setTargetAtTime(clamp(1800 + rain * 2600 + gust * 900, 900, this._nyq), now, 0.18);
    this._pGain.gain.setTargetAtTime(rain * rain * 0.14, now, 0.18);
    if (this._pPan.pan) this._pPan.pan.setTargetAtTime(-wPan * 0.25, now, 0.22);
    this._sFilt.frequency.setTargetAtTime(clamp(4000 + rain * 1600 + gust * 900, 2200, this._nyq), now, 0.16);
    this._sGain.gain.setTargetAtTime(rain * (0.015 + gust * 0.032), now, 0.16);

    this._rFilt.frequency.setTargetAtTime(clamp(55 + rumble * 75 + storm * 25, 40, this._nyq), now, 0.22);
    this._rGain.gain.setTargetAtTime(clamp(rumble * 0.30 + storm * 0.06 * level, 0, 0.38), now, 0.24);
  }

  _triggerThunder(t, dist, pan, level = 1) {
    const v = this._voices[this._vIdx];
    this._vIdx = (this._vIdx + 1) % this._voices.length;
    const r = this._rand;
    // Perceptual distance curve gives clear near/mid/far separation from 100 m to 10+ km.
    const distN = clamp(Math.log1p(dist / 350) / LOG_FAR, 0, 1), near = 1 - distN;
    const amp = clamp(1 / (1 + Math.pow(dist / 1100, 0.78)), 0.16, 1) * clamp(level, 0.2, 1);
    const atk = 0.003 + distN * distN * 0.24, t1 = t + atk;

    v.crackSrc.playbackRate.setValueAtTime(0.85 + r() * 0.35, t);
    v.bodySrc.playbackRate.setValueAtTime(0.72 + r() * 0.34, t);
    v.subSrc.playbackRate.setValueAtTime(0.42 + r() * 0.22, t);
    if (v.pan.pan) v.pan.pan.setTargetAtTime(clamp(pan * (0.42 + 0.58 * near), -0.92, 0.92), t, 0.015);

    // Directionally localized HF whip-crack (absorbed cubically with distance).
    const cf = v.crackBp.frequency, cg = v.crackEnv.gain;
    const crackPeak = amp * near * near * (0.30 + 0.62 * near);
    cf.cancelScheduledValues(t);
    cf.setValueAtTime(clamp(320 + near * near * 3400 + r() * 400, 180, this._nyq), t);
    cf.setTargetAtTime(clamp(220 + near * 950, 160, this._nyq), t1 + 0.03, 0.18 + distN * 0.2);
    cg.cancelScheduledValues(t);
    cg.setValueAtTime(clamp(cg.value, 0, 1), t);
    cg.linearRampToValueAtTime(crackPeak, t1);
    let cEnd = t1 + 0.024 + distN * 0.045;
    cg.linearRampToValueAtTime(crackPeak * 0.16, cEnd);

    // Body shock and fractal sub-claps arriving from irregular lightning channel branches.
    const bf = v.bodyLp.frequency, bg = v.bodyEnv.gain;
    bf.cancelScheduledValues(t);
    bf.setValueAtTime(clamp(bf.value, 80, this._nyq), t);
    bf.linearRampToValueAtTime(clamp(300 + near * 3200, 120, this._nyq), t1);
    bg.cancelScheduledValues(t);
    bg.setValueAtTime(clamp(bg.value, 0, 1), t);
    bg.linearRampToValueAtTime(amp * (0.48 + near * 0.42), t1);

    let cur = t1 + 0.035 + distN * 0.06;
    const count = 4 + ((r() * 3) | 0), baseGap = 0.075 + distN * 0.13;
    for (let i = 0; i < count; i++) {
      const gap = baseGap * Math.pow(1.32, i) * (0.65 + r() * 0.7);
      const dipT = cur + gap * 0.55, hitT = cur + gap;
      const dec = Math.pow(0.73, i), subHit = amp * dec * (0.42 + r() * 0.36);
      bg.linearRampToValueAtTime(subHit * (0.32 + distN * 0.28), dipT);
      bg.linearRampToValueAtTime(subHit, hitT);
      bf.linearRampToValueAtTime(clamp((150 + near * 1600) * dec + 110, 95, this._nyq), hitT);
      if (i < 3 && crackPeak > 0.03 && dipT > cEnd + 0.004) {
        const cHit = crackPeak * Math.pow(0.46, i + 1) * (0.55 + r() * 0.7);
        cg.linearRampToValueAtTime(cHit * 0.15, dipT);
        cg.linearRampToValueAtTime(cHit, hitT);
        cEnd = hitT + 0.028 + distN * 0.035;
        cg.linearRampToValueAtTime(cHit * 0.12, cEnd);
      }
      cur = hitT;
    }
    cg.setTargetAtTime(0, Math.max(cur, cEnd) + 0.02, 0.08 + distN * 0.12);
    bf.setTargetAtTime(95 + r() * 55, cur + 0.12, 0.75 + distN * 0.6);
    bg.setTargetAtTime(0, cur + 0.08, 0.85 + distN * 1.15);

    // Long rolling deep rumble feeding both fundamental and small-speaker harmonics.
    const sg = v.subEnv.gain, sPeak = amp * (0.78 + near * 0.22);
    const sAtk = t + 0.016 + distN * 0.28;
    const sMid = sAtk + 0.55 + r() * 0.55 + distN * 0.5;
    const sRoll = sMid + 0.85 + r() * 0.75 + distN * 0.7;
    sg.cancelScheduledValues(t);
    sg.setValueAtTime(clamp(sg.value, 0, 1), t);
    sg.linearRampToValueAtTime(sPeak, sAtk);
    sg.linearRampToValueAtTime(sPeak * (0.58 + r() * 0.22), sMid);
    sg.linearRampToValueAtTime(sPeak * (0.42 + r() * 0.24), sRoll);
    sg.setTargetAtTime(0, sRoll, 1.15 + distN * 1.45 + r() * 0.35);
  }

  stop() {
    if (!this._started) return;
    this._started = false;
    this._pending = 0;
    this._lastCtrl = -1;
    this._lastHit = -1;
    this._prevId = -1;
    this._vIdx = 0;
    if (this._master && this._ctx) {
      try {
        const now = this._ctx.currentTime;
        this._master.gain.cancelScheduledValues(now);
        this._master.gain.setValueAtTime(0, now);
      } catch {}
    }
    for (let i = 0; i < this._srcs.length; i++) { try { this._srcs[i].stop(); } catch {} }
    for (let i = 0; i < this._nodes.length; i++) { try { this._nodes[i].disconnect(); } catch {} }
    this._srcs.length = this._nodes.length = this._voices.length = 0;
    this._master = null;
  }

  dispose() {
    if (this._disposed) return;
    this.stop();
    this._disposed = true;
    this._out = null;
    this._ctx = null;
  }
}
