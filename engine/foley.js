// Zero-latency offline procedural WebAudio industrial foley & percussion synthesizer.
// Works standalone or routed through Salt's Mixer (respecting mixer.muted & master volume).

function createNoiseBuffer(ctx, seconds = 2) {
  const len = Math.max(1, Math.floor(ctx.sampleRate * seconds));
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const data = buf.getChannelData(0);
  let seed = 918273;
  for (let i = 0; i < len; i++) {
    seed = (seed * 16807) % 2147483647;
    data[i] = ((seed - 1) / 2147483646) * 2 - 1;
  }
  return buf;
}

const DEFAULT_PATTERN = Object.freeze(['piston', null, 'latch', 'anvil', 'piston', 'steam', 'latch', 'concrete']);

/**
 * Procedural offline WebAudio mechanical foley & industrial machine percussion rig.
 * Zero audio files required - couples directly to GrabRig detents/velocity, Director cues & WorldWarp.
 */
export class IndustrialFoley {
  constructor({ mixer = null, context = null, volume = 0.7 } = {}) {
    this.mixer = mixer;
    this._externalCtx = context ?? mixer?.context ?? null;
    this._ctx = this._externalCtx;
    this._ownsCtx = false;
    this._master = null;
    this._noise = null;
    this._pinkNoise = null;
    this._scrape = null;
    this._amb = new Map();
    this._rng = 1337;
    this._volume = Math.max(0, Math.min(2, volume));
    this._muted = false;
    this._paused = false;
    this._beatTimer = null;
    this._beatStep = 0;
    this._beatIntensity = 0.55;
    this._pendingHits = 0;
    this._gestureAttached = false;
    this._onGesture = () => {
      if (this._disposed || this.paused) return;
      if (this._ctx && this._ctx.state === 'suspended') {
        try { this._ctx.resume?.().catch(() => {}); } catch {}
      }
    };
    this._disposed = false;
  }

  get paused() { return this._paused || !!this.mixer?.paused; }
  setPaused(flag) {
    this._paused = !!flag;
    if (this._paused && this._scrape && this._ctx) {
      this._scrape.gain.gain.setTargetAtTime(0, this._ctx.currentTime, 0.03);
    }
    if (this._paused && this._ctx) {
      for (const a of this._amb.values()) a.gain.gain.setTargetAtTime(0, this._ctx.currentTime, 0.05);
    }
    this._syncGain();
    return this;
  }

  get volume() { return this._volume; }
  set volume(v) {
    this._volume = Math.max(0, Math.min(2, Number(v) || 0));
    this._syncGain();
  }

  get muted() { return this._muted || !!this.mixer?.muted; }
  set muted(flag) {
    this._muted = !!flag;
    this._syncGain();
  }

  _syncGain() {
    if (!this._master || !this._ctx) return;
    const target = (this.muted || this.paused) ? 0 : this._volume;
    this._master.gain.setTargetAtTime(target, this._ctx.currentTime, 0.02);
  }

  _ensureContext() {
    if (this._disposed) return null;
    if (!this._ctx) {
      const ctx = this._externalCtx ?? this.mixer?.context;
      if (ctx) {
        this._ctx = ctx;
      } else {
        const AC = globalThis.AudioContext ?? globalThis.webkitAudioContext;
        if (!AC) return null;
        this._ctx = new AC();
        this._ownsCtx = true;
        if (!this._gestureAttached && typeof globalThis.window?.addEventListener === 'function') {
          this._gestureAttached = true;
          for (const ev of ['pointerdown', 'mousedown', 'keydown', 'touchstart', 'click']) {
            globalThis.window.addEventListener(ev, this._onGesture, true);
          }
        }
      }
    }
    const isOffline = typeof OfflineAudioContext !== 'undefined' && this._ctx instanceof OfflineAudioContext;
    if (!isOffline && this._ctx.state === 'suspended') {
      try { this._resumePromise = this._ctx.resume?.(); } catch { /* awaits user gesture */ }
    }
    if (!this._master) {
      this._master = this._ctx.createGain();
      this._master.gain.value = this.muted ? 0 : this._volume;
      const dest = this.mixer?.bus?.('sfx') ?? this.mixer?.master ?? this.mixer?.input ?? this._ctx.destination;
      this._master.connect(dest);
    }
    if (!this._noise) {
      this._noise = createNoiseBuffer(this._ctx, 2.0);
      // Generate pink-filtered noise buffer once for organic wind, rain, ocean, and fire beds.
      const len = this._noise.length;
      const pink = this._ctx.createBuffer(1, len, this._ctx.sampleRate);
      const src = this._noise.getChannelData(0);
      const dst = pink.getChannelData(0);
      let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
      for (let i = 0; i < len; i++) {
        const w = src[i];
        b0 = 0.99886 * b0 + w * 0.0555179;
        b1 = 0.99332 * b1 + w * 0.0750759;
        b2 = 0.96900 * b2 + w * 0.1538520;
        b3 = 0.86650 * b3 + w * 0.3104856;
        b4 = 0.55000 * b4 + w * 0.5329522;
        b5 = -0.7616 * b5 - w * 0.0168980;
        dst[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362) * 0.11;
        b6 = w * 0.115926;
      }
      this._pinkNoise = pink;
    }
    this._syncGain();
    return this._ctx;
  }

  /**
   * Trigger a crisp zero-latency procedural mechanical hit:
   * 'anvil' | 'piston' | 'concrete' | 'latch' | 'hydraulic' | 'steam' | 'sub'
   */
  hit(kind = 'latch', intensity = 0.8, { pitch = 1.0 } = {}) {
    const ctx = this._ensureContext();
    if (!ctx || this.muted || this.paused) return this;
    const isOffline = typeof OfflineAudioContext !== 'undefined' && ctx instanceof OfflineAudioContext;
    if (!isOffline && ctx.state === 'suspended') {
      // Firefox resumes AudioContext asynchronously even inside a user click: fire cleanly once running!
      if (this._pendingHits < 3 && this._resumePromise && typeof this._resumePromise.then === 'function') {
        this._pendingHits++;
        this._resumePromise.then(() => {
          this._pendingHits = Math.max(0, this._pendingHits - 1);
          if (!this._disposed && !this.muted && !this.paused && ctx.state === 'running') {
            this._fireHit(ctx, kind, intensity, pitch);
          }
        }, () => { this._pendingHits = Math.max(0, this._pendingHits - 1); });
      }
      return this;
    }
    return this._fireHit(ctx, kind, intensity, pitch);
  }

  _fireHit(ctx, kind, intensity, pitch) {
    const amp = Math.max(0.01, Math.min(1.5, Number(intensity) || 0.8));
    const p = Math.max(0.25, Math.min(4.0, Number(pitch) || 1.0));
    const now = ctx.currentTime;

    if (kind === 'anvil') {
      const freqs = [520, 811, 1345, 2110];
      for (let i = 0; i < freqs.length; i++) {
        const osc = ctx.createOscillator();
        const g = ctx.createGain();
        osc.type = i % 2 === 0 ? 'triangle' : 'square';
        osc.frequency.setValueAtTime(freqs[i] * p, now);
        osc.frequency.exponentialRampToValueAtTime(freqs[i] * p * 0.96, now + 0.42);
        const peak = (amp * 0.22) / (i + 1);
        g.gain.setValueAtTime(peak, now);
        g.gain.exponentialRampToValueAtTime(0.0005, now + 0.28 + i * 0.08);
        osc.connect(g).connect(this._master);
        osc.start(now);
        osc.stop(now + 0.55);
      }
      return this;
    }

    if (kind === 'piston') {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(145 * p, now);
      osc.frequency.exponentialRampToValueAtTime(34 * p, now + 0.16);
      g.gain.setValueAtTime(amp * 0.72, now);
      g.gain.exponentialRampToValueAtTime(0.0008, now + 0.26);
      osc.connect(g).connect(this._master);
      osc.start(now);
      osc.stop(now + 0.28);

      const n = ctx.createBufferSource();
      n.buffer = this._noise;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(1800 * p, now);
      bp.Q.value = 1.6;
      const ng = ctx.createGain();
      ng.gain.setValueAtTime(amp * 0.28, now);
      ng.gain.exponentialRampToValueAtTime(0.0008, now + 0.14);
      n.connect(bp).connect(ng).connect(this._master);
      n.start(now);
      n.stop(now + 0.16);
      return this;
    }

    if (kind === 'concrete') {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(92 * p, now);
      osc.frequency.exponentialRampToValueAtTime(28 * p, now + 0.22);
      g.gain.setValueAtTime(amp * 0.65, now);
      g.gain.exponentialRampToValueAtTime(0.0008, now + 0.3);
      osc.connect(g).connect(this._master);
      osc.start(now);
      osc.stop(now + 0.32);

      const n = ctx.createBufferSource();
      n.buffer = this._noise;
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(950 * p, now);
      lp.frequency.exponentialRampToValueAtTime(180, now + 0.24);
      const ng = ctx.createGain();
      ng.gain.setValueAtTime(amp * 0.5, now);
      ng.gain.exponentialRampToValueAtTime(0.0008, now + 0.28);
      n.connect(lp).connect(ng).connect(this._master);
      n.start(now);
      n.stop(now + 0.3);
      return this;
    }

    if (kind === 'hydraulic' || kind === 'steam') {
      const dur = kind === 'steam' ? 0.42 : 0.24;
      const n = ctx.createBufferSource();
      n.buffer = this._noise;
      const flt = ctx.createBiquadFilter();
      flt.type = kind === 'steam' ? 'highpass' : 'bandpass';
      flt.frequency.setValueAtTime((kind === 'steam' ? 2400 : 900) * p, now);
      flt.frequency.exponentialRampToValueAtTime((kind === 'steam' ? 1100 : 320) * p, now + dur);
      flt.Q.value = kind === 'steam' ? 0.9 : 3.2;
      const ng = ctx.createGain();
      ng.gain.setValueAtTime(0.001, now);
      ng.gain.linearRampToValueAtTime(amp * 0.36, now + 0.02);
      ng.gain.exponentialRampToValueAtTime(0.0008, now + dur);
      n.connect(flt).connect(ng).connect(this._master);
      n.start(now);
      n.stop(now + dur + 0.02);
      return this;
    }

    if (kind === 'sub') {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(58 * p, now);
      osc.frequency.exponentialRampToValueAtTime(26 * p, now + 0.65);
      g.gain.setValueAtTime(0.001, now);
      g.gain.linearRampToValueAtTime(amp * 0.85, now + 0.025);
      g.gain.exponentialRampToValueAtTime(0.0008, now + 0.75);
      osc.connect(g).connect(this._master);
      osc.start(now);
      osc.stop(now + 0.8);
      return this;
    }

    // Physical modal synthesis hits (tuned partial ratios, zero bleepy square oscillators!)
    if (kind === 'bell' || kind === 'glass' || kind === 'ceramic' || kind === 'wood' || kind === 'stone') {
      const specs = {
        bell:    { f0: 440,  ratios: [1.0, 2.0, 2.4, 3.0, 4.0, 5.43], decays: [2.2, 1.6, 1.3, 0.9, 0.65, 0.42], gains: [0.32, 0.22, 0.18, 0.12, 0.08, 0.05], noiseMs: 0.015, noiseF: 3600 },
        glass:   { f0: 1180, ratios: [1.0, 2.756, 5.404, 8.933],       decays: [1.2, 0.75, 0.42, 0.22],          gains: [0.28, 0.18, 0.10, 0.05],             noiseMs: 0.012, noiseF: 5200 },
        ceramic: { f0: 760,  ratios: [1.0, 1.005, 2.74, 2.755, 5.18],  decays: [0.75, 0.72, 0.36, 0.34, 0.18],   gains: [0.24, 0.22, 0.14, 0.12, 0.06],       noiseMs: 0.018, noiseF: 3200 },
        wood:    { f0: 290,  ratios: [1.0, 2.82, 5.15, 7.6],           decays: [0.16, 0.09, 0.055, 0.03],        gains: [0.42, 0.24, 0.11, 0.05],             noiseMs: 0.028, noiseF: 1450 },
        stone:   { f0: 210,  ratios: [1.0, 2.13, 3.67, 5.82],          decays: [0.12, 0.07, 0.04, 0.025],        gains: [0.36, 0.22, 0.14, 0.08],             noiseMs: 0.035, noiseF: 1100 }
      };
      const sp = specs[kind];
      for (let i = 0; i < sp.ratios.length; i++) {
        const freq = sp.f0 * sp.ratios[i] * p;
        if (freq > ctx.sampleRate * 0.44) continue;
        const osc = ctx.createOscillator();
        const g = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, now);
        g.gain.setValueAtTime(0.0005, now);
        g.gain.linearRampToValueAtTime(amp * sp.gains[i], now + 0.003);
        g.gain.exponentialRampToValueAtTime(0.0004, now + sp.decays[i]);
        osc.connect(g).connect(this._master);
        osc.start(now);
        osc.stop(now + sp.decays[i] + 0.03);
      }
      const n = ctx.createBufferSource();
      n.buffer = this._noise;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass'; bp.frequency.value = sp.noiseF * p; bp.Q.value = 2.0;
      const ng = ctx.createGain();
      ng.gain.setValueAtTime(amp * 0.26, now);
      ng.gain.exponentialRampToValueAtTime(0.0005, now + sp.noiseMs);
      n.connect(bp).connect(ng).connect(this._master);
      n.start(now); n.stop(now + sp.noiseMs + 0.02);
      return this;
    }

    if (kind === 'doorSlam' || kind === 'thunder' || kind === 'whoosh') {
      const dur = kind === 'thunder' ? 2.4 : kind === 'doorSlam' ? 0.48 : 0.55;
      const n = ctx.createBufferSource();
      n.buffer = this._pinkNoise || this._noise;
      const flt = ctx.createBiquadFilter();
      flt.type = kind === 'whoosh' ? 'bandpass' : 'lowpass';
      if (kind === 'whoosh') {
        flt.frequency.setValueAtTime(220 * p, now);
        flt.frequency.exponentialRampToValueAtTime(1600 * p, now + dur * 0.42);
        flt.frequency.exponentialRampToValueAtTime(240 * p, now + dur);
        flt.Q.value = 1.6;
      } else {
        flt.frequency.setValueAtTime((kind === 'thunder' ? 680 : 920) * p, now);
        flt.frequency.exponentialRampToValueAtTime(kind === 'thunder' ? 85 : 140, now + dur);
      }
      const ng = ctx.createGain();
      ng.gain.setValueAtTime(0.001, now);
      ng.gain.linearRampToValueAtTime(amp * (kind === 'thunder' ? 0.95 : 0.72), now + (kind === 'whoosh' ? dur * 0.35 : 0.015));
      ng.gain.exponentialRampToValueAtTime(0.0006, now + dur);
      n.connect(flt).connect(ng).connect(this._master);
      n.start(now); n.stop(now + dur + 0.05);
      if (kind !== 'whoosh') {
        const sub = ctx.createOscillator();
        const sg = ctx.createGain();
        sub.type = 'sine';
        sub.frequency.setValueAtTime((kind === 'thunder' ? 68 : 96) * p, now);
        sub.frequency.exponentialRampToValueAtTime(24, now + (kind === 'thunder' ? 0.9 : 0.24));
        sg.gain.setValueAtTime(amp * 0.75, now);
        sg.gain.exponentialRampToValueAtTime(0.0006, now + (kind === 'thunder' ? 1.1 : 0.28));
        sub.connect(sg).connect(this._master);
        sub.start(now); sub.stop(now + (kind === 'thunder' ? 1.15 : 0.32));
      }
      return this;
    }

    // Default: crisp metallic 'latch' detent tick
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(1180 * p, now);
    osc.frequency.exponentialRampToValueAtTime(280 * p, now + 0.045);
    g.gain.setValueAtTime(amp * 0.38, now);
    g.gain.exponentialRampToValueAtTime(0.0008, now + 0.055);
    osc.connect(g).connect(this._master);
    osc.start(now);
    osc.stop(now + 0.06);
    return this;
  }

  _nextRand() {
    this._rng = (this._rng * 16807) % 2147483647;
    return (this._rng - 1) / 2147483646;
  }

  /**
   * Procedural physical multi-surface footstep ('gravel'|'wood'|'snow'|'grass'|'stone'|'water'|'metal').
   * Seeded grain jitter ensures footsteps never sound robotic.
   */
  footstep(surface = 'stone', intensity = 0.7, { pitch = 1.0 } = {}) {
    const ctx = this._ensureContext();
    if (!ctx || this.muted || this.paused || ctx.state === 'suspended') return this;
    const amp = Math.max(0.02, Math.min(1.5, Number(intensity) || 0.7));
    const jitter = 0.88 + this._nextRand() * 0.24;
    const p = Math.max(0.4, Math.min(2.5, (Number(pitch) || 1) * jitter));
    const now = ctx.currentTime;

    // Heel weight thump
    const thump = ctx.createOscillator();
    const tg = ctx.createGain();
    thump.type = 'sine';
    const thumpF = surface === 'wood' ? 135 : surface === 'metal' ? 220 : surface === 'snow' ? 78 : 105;
    thump.frequency.setValueAtTime(thumpF * p, now);
    thump.frequency.exponentialRampToValueAtTime(34, now + 0.08);
    tg.gain.setValueAtTime(amp * (surface === 'grass' || surface === 'snow' ? 0.22 : 0.36), now);
    tg.gain.exponentialRampToValueAtTime(0.0006, now + 0.095);
    thump.connect(tg).connect(this._master);
    thump.start(now); thump.stop(now + 0.11);

    // Surface texture grains (crunch, splash, brush, hollow knock)
    const grains = surface === 'gravel' ? 5 : surface === 'snow' ? 4 : surface === 'water' ? 3 : 2;
    const freqMap = { gravel: 2400, snow: 1750, grass: 3100, wood: 640, stone: 1350, water: 1200, metal: 2800 };
    const baseF = (freqMap[surface] ?? 1350) * p;
    for (let i = 0; i < grains; i++) {
      const off = i * (surface === 'gravel' ? 0.022 : surface === 'snow' ? 0.032 : 0.018) * (0.75 + this._nextRand() * 0.5);
      const dur = surface === 'water' ? 0.14 : surface === 'snow' ? 0.09 : 0.055;
      const n = ctx.createBufferSource();
      n.buffer = surface === 'snow' || surface === 'grass' ? (this._pinkNoise || this._noise) : this._noise;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(baseF * (0.72 + this._nextRand() * 0.65), now + off);
      if (surface === 'water') bp.frequency.exponentialRampToValueAtTime(baseF * 2.1, now + off + dur);
      bp.Q.value = surface === 'metal' ? 6.5 : surface === 'wood' ? 3.5 : 1.4;
      const ng = ctx.createGain();
      ng.gain.setValueAtTime(0.0008, now + off);
      ng.gain.linearRampToValueAtTime(amp * (0.30 / Math.sqrt(grains)), now + off + 0.008);
      ng.gain.exponentialRampToValueAtTime(0.0005, now + off + dur);
      n.connect(bp).connect(ng).connect(this._master);
      n.start(now + off, this._nextRand() * 1.4, dur + 0.02);
    }
    return this;
  }

  /**
   * Stick-slip organic wooden/iron door creak.
   */
  doorCreak(duration = 0.85, intensity = 0.55) {
    const ctx = this._ensureContext();
    if (!ctx || this.muted || this.paused || ctx.state === 'suspended') return this;
    const dur = Math.max(0.2, Math.min(3.5, Number(duration) || 0.85));
    const amp = Math.max(0.02, Math.min(1.5, Number(intensity) || 0.55));
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    osc.type = 'sawtooth';
    const f0 = 75 + this._nextRand() * 35;
    osc.frequency.setValueAtTime(f0, now);
    osc.frequency.linearRampToValueAtTime(f0 * 1.65, now + dur * 0.45);
    osc.frequency.linearRampToValueAtTime(f0 * 0.82, now + dur);

    const bp1 = ctx.createBiquadFilter();
    bp1.type = 'bandpass'; bp1.frequency.value = 680; bp1.Q.value = 5.5;
    const bp2 = ctx.createBiquadFilter();
    bp2.type = 'bandpass'; bp2.frequency.value = 1420; bp2.Q.value = 4.0;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0008, now);
    g.gain.linearRampToValueAtTime(amp * 0.24, now + dur * 0.15);
    g.gain.linearRampToValueAtTime(amp * 0.16, now + dur * 0.72);
    g.gain.exponentialRampToValueAtTime(0.0005, now + dur);

    osc.connect(bp1).connect(g);
    osc.connect(bp2).connect(g);
    g.connect(this._master);
    osc.start(now); osc.stop(now + dur + 0.04);
    return this;
  }

  /**
   * Drive continuous loop-free organic nature ambience ('rain' | 'wind' | 'ocean' | 'fire') at 0..1 level.
   */
  ambience(kind = 'rain', level = 0.5) {
    const target = Math.max(0, Math.min(1.2, Number(level) || 0));
    const existing = this._amb.get(kind);
    if (target < 0.005 && !existing) return this;
    const ctx = this._ensureContext();
    if (!ctx) return this;

    let entry = existing;
    if (!entry) {
      const src = ctx.createBufferSource();
      src.buffer = kind === 'rain' ? this._noise : (this._pinkNoise || this._noise);
      src.loop = true;
      const flt = ctx.createBiquadFilter();
      const lfo = ctx.createOscillator();
      const lfoGain = ctx.createGain();
      const gain = ctx.createGain();
      gain.gain.value = 0;

      if (kind === 'wind') {
        flt.type = 'bandpass'; flt.frequency.value = 340; flt.Q.value = 2.6;
        lfo.frequency.value = 0.16; lfoGain.gain.value = 180;
        lfo.connect(lfoGain).connect(flt.frequency);
      } else if (kind === 'ocean') {
        flt.type = 'lowpass'; flt.frequency.value = 420; flt.Q.value = 0.8;
        lfo.frequency.value = 0.11; lfoGain.gain.value = 260;
        lfo.connect(lfoGain).connect(flt.frequency);
      } else if (kind === 'fire') {
        flt.type = 'bandpass'; flt.frequency.value = 520; flt.Q.value = 1.1;
        lfo.frequency.value = 2.8; lfoGain.gain.value = 190;
        lfo.connect(lfoGain).connect(flt.frequency);
      } else {
        // 'rain'
        flt.type = 'bandpass'; flt.frequency.value = 1650; flt.Q.value = 0.55;
        lfo.frequency.value = 0.23; lfoGain.gain.value = 240;
        lfo.connect(lfoGain).connect(flt.frequency);
      }

      src.connect(flt).connect(gain).connect(this._master);
      src.start();
      lfo.start();
      entry = { src, flt, lfo, lfoGain, gain };
      this._amb.set(kind, entry);
    }

    const now = ctx.currentTime;
    const scale = kind === 'rain' ? 0.22 : kind === 'fire' ? 0.24 : 0.34;
    // Route mute/pause cleanly through this._master instead of baking 0 into bed gain permanently!
    entry.gain.gain.setTargetAtTime(target * scale, now, 0.12);
    return this;
  }

  /**
   * Drive continuous velocity-coupled mechanical scrape / groan / rumble (intensity in 0..1).
   * Call every frame in stage.start(dt), e.g. foley.scrape(handle.speed, { material: 'steel' }).
   */
  scrape(intensity = 0, { material = 'steel' } = {}) {
    const level = Math.max(0, Math.min(1, Number(intensity) || 0));
    if (level < 0.01 && !this._scrape) return this;
    const ctx = this._ensureContext();
    if (!ctx) return this;

    if (!this._scrape) {
      const src = ctx.createBufferSource();
      src.buffer = this._noise;
      src.loop = true;
      const flt = ctx.createBiquadFilter();
      flt.type = 'bandpass';
      flt.frequency.value = 600;
      flt.Q.value = 3.0;
      const gain = ctx.createGain();
      gain.gain.value = 0;
      src.connect(flt).connect(gain).connect(this._master);
      src.start();
      this._scrape = { src, flt, gain };
    }

    const now = ctx.currentTime;
    const baseFreq = material === 'concrete' ? 210 : material === 'hydraulic' ? 420 : 780;
    const spanFreq = material === 'concrete' ? 420 : material === 'hydraulic' ? 900 : 1900;
    const q = material === 'concrete' ? 1.4 : material === 'hydraulic' ? 4.2 : 3.2;
    this._scrape.flt.Q.setTargetAtTime(q, now, 0.05);
    this._scrape.flt.frequency.setTargetAtTime(baseFreq + level * spanFreq, now, 0.04);
    const targetGain = this.muted || this.paused || ctx.state === 'suspended' ? 0 : level * 0.24;
    this._scrape.gain.gain.setTargetAtTime(targetGain, now, 0.05);
    return this;
  }

  /**
   * Start an industrial machine percussion step sequencer synced to a beat grid.
   * Optional onBeat(stepIndex, voice, intensity) callback lets you pulse 3D lights, pistons or CameraShake in sync!
   */
  startBeat({ bpm = 116, pattern = DEFAULT_PATTERN, intensity = 0.55, onBeat = null } = {}) {
    this.stopBeat();
    const steps = Array.isArray(pattern) && pattern.length ? pattern : DEFAULT_PATTERN;
    this._beatIntensity = Math.max(0, Math.min(1, Number(intensity) || 0.55));
    const stepMs = Math.max(60, Math.round((60000 / Math.max(30, bpm)) / 2)); // eighth notes
    this._beatStep = 0;
    this._beatTimer = setInterval(() => {
      if (this._disposed || this.paused || this._beatIntensity <= 0.01) return;
      const stepIdx = this._beatStep++;
      const voice = steps[stepIdx % steps.length];
      if (voice && !this.muted) this.hit(voice, this._beatIntensity);
      if (typeof onBeat === 'function') onBeat(stepIdx, voice ?? null, this._beatIntensity);
    }, stepMs);
    return this;
  }

  setBeatIntensity(intensity) {
    this._beatIntensity = Math.max(0, Math.min(1, Number(intensity) || 0));
    return this;
  }

  stopBeat() {
    if (this._beatTimer !== null) {
      clearInterval(this._beatTimer);
      this._beatTimer = null;
    }
    return this;
  }

  dispose() {
    if (this._disposed) return;
    this._disposed = true;
    this.stopBeat();
    if (this._scrape) {
      try { this._scrape.src.stop(); } catch { /* already stopped */ }
      try { this._scrape.src.disconnect(); this._scrape.flt.disconnect(); this._scrape.gain.disconnect(); } catch { /* ok */ }
      this._scrape = null;
    }
    for (const a of this._amb.values()) {
      try { a.src.stop(); a.lfo.stop(); } catch {}
      try { a.src.disconnect(); a.flt.disconnect(); a.lfo.disconnect(); a.lfoGain.disconnect(); a.gain.disconnect(); } catch {}
    }
    this._amb.clear();
    if (this._master) {
      try { this._master.disconnect(); } catch { /* ok */ }
      this._master = null;
    }
    if (this._gestureAttached && typeof globalThis.window?.removeEventListener === 'function') {
      this._gestureAttached = false;
      for (const ev of ['pointerdown', 'mousedown', 'keydown', 'touchstart', 'click']) {
        globalThis.window.removeEventListener(ev, this._onGesture, true);
      }
    }
    if (this._ownsCtx && this._ctx) {
      try { this._ctx.close?.(); } catch { /* ok */ }
    }
    this._ctx = null;
  }
}

/** Neutral alias for IndustrialFoley (procedural zero-latency Web Audio foley & beat synthesizer). */
export const FoleySynth = IndustrialFoley;
