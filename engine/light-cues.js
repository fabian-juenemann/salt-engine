// Deterministic cinematic lighting cue timeline over LightStudio parameters.
import { lightSettings, NEUTRAL_LIGHT } from './light-studio.js';

const MAX_CUES = 4096, KEYS = Object.freeze(Object.keys(NEUTRAL_LIGHT)), STRIDE = KEYS.length;
const NEUTRAL = Float64Array.from(KEYS, k => NEUTRAL_LIGHT[k]);
const EASE = Object.freeze(Object.assign(Object.create(null), { linear: 0, smooth: 1, cinema: 2, hold: 3 }));
const isPlain = v => !!v && typeof v === 'object' && !Array.isArray(v) &&
  (Object.getPrototypeOf(v) === Object.prototype || Object.getPrototypeOf(v) === null);
function checkTime(v, label) {
  if (typeof v !== 'number') throw TypeError('Expected number for ' + label);
  if (!Number.isFinite(v)) throw RangeError('Bad ' + label);
}
function search(at, lo, hi, t) {
  while (lo < hi) { const m = (lo + hi + 1) >>> 1; if (at[m] <= t) lo = m; else hi = m - 1; }
  return lo;
}
function write(out, src, off) {
  for (let i = 0; i < STRIDE; i++) out[KEYS[i]] = src[off + i];
  return out;
}

export class LightCues {
  #at; #val; #ease; #hint = 0; #scratch = lightSettings();
  constructor(keys = []) {
    if (!Array.isArray(keys)) throw TypeError('Expected cue array');
    const n = keys.length; if (n > MAX_CUES) throw RangeError('Too many cues');
    const at = new Float64Array(n), val = new Float64Array(n * STRIDE), ease = new Uint8Array(n), carry = lightSettings();
    let baseEase = EASE.cinema, prev = -1;
    for (let i = 0; i < n; i++) {
      const c = keys[i];
      if (!isPlain(c) || Object.getOwnPropertySymbols(c).length) throw TypeError('Expected plain cue');
      checkTime(Object.hasOwn(c, 'at') ? c.at : undefined, 'at');
      const t = c.at === 0 ? 0 : c.at; if (t < 0 || t <= prev) throw RangeError('Cue times must strictly increase');
      const hasCut = Object.hasOwn(c, 'cut') && c.cut !== undefined;
      if (hasCut && typeof c.cut !== 'boolean') throw TypeError('Expected boolean for cut');
      let e = null;
      if (Object.hasOwn(c, 'ease') && c.ease !== undefined) {
        if (typeof c.ease !== 'string') throw TypeError('Expected string for ease');
        if (!Object.hasOwn(EASE, c.ease)) throw RangeError('Unknown ease ' + c.ease);
        e = EASE[c.ease];
      }
      if (i === 0 && e !== null) baseEase = e;
      const patch = Object.create(null);
      for (const k in c) if (Object.hasOwn(c, k) && k !== 'at' && k !== 'cut' && k !== 'ease') patch[k] = c[k];
      lightSettings(patch); Object.assign(carry, patch);
      at[i] = prev = t; ease[i] = hasCut && c.cut ? EASE.hold : (e ?? baseEase);
      for (let p = 0, off = i * STRIDE; p < STRIDE; p++) val[off + p] = carry[KEYS[p]];
    }
    this.#at = at; this.#val = val; this.#ease = ease; Object.freeze(this);
  }
  get length() { return this.#at.length; }
  get duration() { const n = this.#at.length; return n ? this.#at[n - 1] : 0; }
  sample(seconds, out) {
    checkTime(seconds, 'seconds');
    if (out === undefined) out = { ...NEUTRAL_LIGHT }; else if (!isPlain(out)) throw TypeError('Expected output object');
    const at = this.#at, val = this.#val, last = at.length - 1;
    if (last <= 0 || seconds <= at[0]) return write(out, last < 0 ? NEUTRAL : val, 0);
    if (seconds >= at[last]) return write(out, val, last * STRIDE);
    // O(1) playback cursor, O(log N) seek, exact boundary and hold anti-pop.
    let i = this.#hint;
    if (seconds >= at[i]) {
      if (seconds >= at[i + 1]) i = seconds < at[i + 2] ? i + 1 : search(at, i + 2, last - 1, seconds);
    } else i = seconds >= at[i - 1] ? i - 1 : search(at, 0, i - 2, seconds);
    this.#hint = i;
    const e = this.#ease[i + 1], a = i * STRIDE, b = a + STRIDE;
    if (e === EASE.hold) return write(out, val, a);
    const t = (seconds - at[i]) / (at[i + 1] - at[i]);
    const u = t <= 0 ? 0 : t >= 1 ? 1 :
      e === 0 ? t : e === 1 ? t * t * (3 - 2 * t) : t * t * t * (t * (t * 6 - 15) + 10);
    if (u <= 0) return write(out, val, a); if (u >= 1) return write(out, val, b);
    for (let k = 0; k < STRIDE; k++) { const x = val[a + k], y = val[b + k]; out[KEYS[k]] = x === y ? x : x + (y - x) * u; }
    return out;
  }
  apply(studio, seconds) {
    if (!studio || typeof studio.set !== 'function') throw TypeError('Expected LightStudio');
    studio.set(this.sample(seconds, this.#scratch)); return this;
  }
}
