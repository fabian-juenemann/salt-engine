// Optional zero-sample adaptive cinema film-score synthesizer for Salt 1.5 (`saltkit-webgl/score`).
// Synthesizes warm detuned CS-80-style analog pads, soft felt piano notes, Karplus-Strong plucked harp/strings,
// and resonant singing bowls - routed cleanly into `mixer.bus('music')` (and optional Dattorro Plate Reverb).

const SCALES = Object.freeze({
  dorian:     [0, 2, 3, 5, 7, 9, 10],
  minor:      [0, 2, 3, 5, 7, 8, 10],
  lydian:     [0, 2, 4, 6, 7, 9, 11],
  major:      [0, 2, 4, 5, 7, 9, 11],
  pentaMinor: [0, 3, 5, 7, 10],
  pentaMajor: [0, 2, 4, 7, 9],
  phrygian:   [0, 1, 3, 5, 7, 8, 10],
  insen:      [0, 1, 5, 7, 10]
});

function midiToHz(midi) {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

/**
 * Pure-WebAudio adaptive film-score synth (0 KB audio downloads).
 * Supports continuous `setTension(0..1)` & `setWarmth(0..1)` morphing alongside direct
 * `playPad()`, `playPiano()`, `playHarp()`, `playBowl()`, and `startPulse()`.
 */
export class CinemaScore {
  constructor(mixerOrContext, {
    root = 50, // D3
    scale = 'dorian',
    volume = 0.55,
    tension = 0.25,
    warmth = 0.7
  } = {}) {
    const isMixer = !!(mixerOrContext && mixerOrContext.context && mixerOrContext.master);
    this.mixer = isMixer ? mixerOrContext : null;
    this.context = isMixer ? mixerOrContext.context : mixerOrContext;
    if (!this.context) throw TypeError('CinemaScore requires a Mixer or AudioContext');

    this.root = Number(root) || 50;
    this.scaleName = Object.hasOwn(SCALES, scale) ? scale : 'dorian';
    this._tension = Math.max(0, Math.min(1, Number(tension) || 0.25));
    this._warmth = Math.max(0, Math.min(1, Number(warmth) || 0.7));
    this._disposed = false;
    this._timer = null;
    this._step = 0;
    this._rng = 4201;

    this.output = this.context.createGain();
    this.output.gain.value = Math.max(0, Math.min(2, Number(volume) || 0.55));
    this.filter = this.context.createBiquadFilter();
    this.filter.type = 'lowpass';
    this.filter.frequency.value = 1200 + this._warmth * 2600;
    this.filter.Q.value = 0.7;
    this.filter.connect(this.output);

    const dest = this.mixer?.bus?.('music') ?? this.mixer?.master ?? this.context.destination;
    this.output.connect(dest);
  }

  _rand() {
    this._rng = (this._rng * 16807) % 2147483647;
    return (this._rng - 1) / 2147483646;
  }

  noteAt(degree, octaveOffset = 0) {
    const sc = SCALES[this.scaleName] ?? SCALES.dorian;
    const len = sc.length;
    const idx = ((degree % len) + len) % len;
    const oct = Math.floor(degree / len) + octaveOffset;
    return this.root + sc[idx] + oct * 12;
  }

  setScale(scale, root = this.root) {
    if (Object.hasOwn(SCALES, scale)) this.scaleName = scale;
    this.root = Number(root) || this.root;
    return this;
  }

  setTension(v) {
    this._tension = Math.max(0, Math.min(1, Number(v) || 0));
    const now = this.context.currentTime;
    this.filter.Q.setTargetAtTime(0.6 + this._tension * 2.2, now, 0.2);
    return this;
  }

  setWarmth(v) {
    this._warmth = Math.max(0, Math.min(1, Number(v) || 0));
    const now = this.context.currentTime;
    this.filter.frequency.setTargetAtTime(900 + this._warmth * 3400, now, 0.2);
    return this;
  }

  setVolume(v, glide = 0.08) {
    this.output.gain.setTargetAtTime(Math.max(0, Math.min(2, Number(v) || 0)), this.context.currentTime, glide);
    return this;
  }

  /** Warm CS-80-style detuned stereo saw/triangle film pad chord. */
  playPad(degrees = [0, 2, 4], { duration = 5.5, velocity = 0.35, octave = 0 } = {}) {
    if (this._disposed) return this;
    const ctx = this.context;
    const now = ctx.currentTime;
    const dur = Math.max(0.4, Number(duration) || 5.5);
    const vel = Math.max(0.01, Math.min(1, Number(velocity) || 0.35));
    const atk = Math.min(dur * 0.38, 1.4);
    const rel = Math.min(dur * 0.45, 2.2);

    const chordGain = ctx.createGain();
    chordGain.gain.setValueAtTime(0.0005, now);
    chordGain.gain.linearRampToValueAtTime(vel / Math.max(1, Math.sqrt(degrees.length)), now + atk);
    chordGain.gain.setValueAtTime(vel / Math.max(1, Math.sqrt(degrees.length)), now + Math.max(atk, dur - rel));
    chordGain.gain.exponentialRampToValueAtTime(0.0004, now + dur);

    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(520 + this._warmth * 1600, now);
    lp.frequency.linearRampToValueAtTime(980 + this._warmth * 2200 + this._tension * 900, now + atk);
    lp.frequency.exponentialRampToValueAtTime(420 + this._warmth * 900, now + dur);
    chordGain.connect(lp).connect(this.filter);

    for (const deg of degrees) {
      const hz = midiToHz(this.noteAt(deg, octave));
      for (const detune of [-7, 7]) {
        const osc = ctx.createOscillator();
        osc.type = detune < 0 ? 'sawtooth' : 'triangle';
        osc.frequency.setValueAtTime(hz, now);
        osc.detune.setValueAtTime(detune + (this._rand() - 0.5) * 3, now);
        osc.connect(chordGain);
        osc.start(now);
        osc.stop(now + dur + 0.08);
      }
    }
    return this;
  }

  /** Intimate felt-piano tone (Hertzian velocity-coupled filter brightness + gentle hammer thump). */
  playPiano(degree = 0, { octave = 1, velocity = 0.55, duration = 2.8 } = {}) {
    if (this._disposed) return this;
    const ctx = this.context;
    const now = ctx.currentTime;
    const hz = midiToHz(this.noteAt(degree, octave));
    const vel = Math.max(0.02, Math.min(1, Number(velocity) || 0.55));
    const dur = Math.max(0.3, Number(duration) || 2.8);

    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(700 + vel * 2400 * (0.4 + 0.6 * this._warmth), now);
    lp.frequency.exponentialRampToValueAtTime(360 + hz * 1.1, now + dur * 0.75);

    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0005, now);
    env.gain.linearRampToValueAtTime(vel * 0.45, now + 0.012);
    env.gain.exponentialRampToValueAtTime(0.0004, now + dur);
    lp.connect(env).connect(this.filter);

    const harmonics = [[1, 1.0, 'triangle'], [2, 0.36, 'sine'], [3, 0.14, 'sine'], [4.01, 0.06, 'sine']];
    for (const [mult, weight, type] of harmonics) {
      if (hz * mult > ctx.sampleRate * 0.44) continue;
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.type = type;
      o.frequency.setValueAtTime(hz * mult, now);
      g.gain.value = weight;
      o.connect(g).connect(lp);
      o.start(now);
      o.stop(now + dur + 0.05);
    }
    return this;
  }

  /** Plucked Karplus-Strong harp/string note synthesized cleanly into a short AudioBuffer. */
  playHarp(degree = 0, { octave = 1, velocity = 0.5, decay = 0.994 } = {}) {
    if (this._disposed) return this;
    const ctx = this.context;
    const hz = Math.max(55, Math.min(3500, midiToHz(this.noteAt(degree, octave))));
    const sr = ctx.sampleRate;
    const period = Math.max(8, Math.round(sr / hz));
    const len = Math.min(sr * 3, Math.floor(sr * 2.2));
    const buf = ctx.createBuffer(1, len, sr);
    const data = buf.getChannelData(0);
    // Warm low-passed noise excitation burst
    let lp = 0;
    for (let i = 0; i < period; i++) {
      const w = (this._rand() * 2 - 1);
      lp = lp * 0.45 + w * 0.55;
      data[i] = lp;
    }
    const d = Math.max(0.95, Math.min(0.9985, Number(decay) || 0.994));
    for (let i = period; i < len; i++) {
      data[i] = 0.5 * (data[i - period] + data[i - period + 1]) * d;
    }
    const src = ctx.createBufferSource();
    src.buffer = buf;
    const g = ctx.createGain();
    g.gain.value = Math.max(0.02, Math.min(1, Number(velocity) || 0.5)) * 0.42;
    src.connect(g).connect(this.filter);
    src.start(ctx.currentTime);
    return this;
  }

  /** Physics-measured split-mode bronze singing bowl (natural rim beating). */
  playBowl(degree = 0, { octave = 1, velocity = 0.45, duration = 5.0 } = {}) {
    if (this._disposed) return this;
    const ctx = this.context;
    const now = ctx.currentTime;
    const hz = midiToHz(this.noteAt(degree, octave));
    const vel = Math.max(0.02, Math.min(1, Number(velocity) || 0.45));
    const dur = Math.max(1.0, Number(duration) || 5.0);
    const modes = [[1.0, 0.35], [1.0038, 0.32], [2.76, 0.14], [2.769, 0.12], [5.40, 0.05]];
    for (const [ratio, w] of modes) {
      if (hz * ratio > ctx.sampleRate * 0.44) continue;
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.type = 'sine';
      o.frequency.setValueAtTime(hz * ratio, now);
      g.gain.setValueAtTime(0.0004, now);
      g.gain.linearRampToValueAtTime(vel * w, now + 0.04);
      g.gain.exponentialRampToValueAtTime(0.0003, now + dur / Math.sqrt(ratio));
      o.connect(g).connect(this.filter);
      o.start(now);
      o.stop(now + dur + 0.08);
    }
    return this;
  }

  /** Start a generative cinema pulse that shifts harmony & density with `tension`. */
  start({ bpm = 68 } = {}) {
    this.stop();
    const safeBpm = Number.isFinite(Number(bpm)) ? Math.max(30, Math.min(240, Number(bpm))) : 68;
    const beatMs = Math.max(200, Math.round(60000 / safeBpm));
    const chords = [[0, 2, 4], [5, 7, 9], [3, 5, 7], [4, 6, 8]];
    this._step = 0;
    const tick = () => {
      if (this._disposed || this.mixer?.paused || this.mixer?.muted) return;
      if (this.ctx && this.ctx.state && this.ctx.state !== 'running') return;
      const step = this._step++;
      const chord = chords[Math.floor(step / 8) % chords.length];
      if (step % 8 === 0) {
        const voiced = this._tension > 0.6 ? [chord[0], chord[1], chord[2], chord[0] + 6] : chord;
        this.playPad(voiced, { duration: (beatMs * 8.5) / 1000, velocity: 0.28 + this._tension * 0.14, octave: 0 });
      }
      if (step % 2 === 0 && this._rand() < 0.45 + this._tension * 0.4) {
        const deg = chord[Math.floor(this._rand() * chord.length)];
        if (this._tension > 0.55) this.playHarp(deg, { octave: 1, velocity: 0.34 + this._tension * 0.22 });
        else this.playPiano(deg, { octave: 1, velocity: 0.32 + this._warmth * 0.2 });
      }
    };
    tick();
    this._timer = setInterval(tick, beatMs);
    return this;
  }

  stop() {
    if (this._timer !== null) {
      clearInterval(this._timer);
      this._timer = null;
    }
    return this;
  }

  dispose() {
    if (this._disposed) return;
    this._disposed = true;
    this.stop();
    try { this.filter.disconnect(); this.output.disconnect(); } catch {}
  }
}

export const SCORE_SCALES = Object.freeze(Object.keys(SCALES));
