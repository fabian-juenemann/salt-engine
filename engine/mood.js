import { Color, Vector3 } from 'three';
import { syncThreeLights } from './light-rig.js';
import { LOOKS } from './looks.js';
import { NEUTRAL_LIGHT } from './light-studio.js';
import { yawForSun } from './weather.js';

// Moves the whole picture from one light mood to another: sun, sky, clouds,
// fog, hemisphere light, bloom, exposure, colour grade and vignette together.
//
//   rig.mood.to('golden-hour', 6);
//   rig.mood.to({ hour: 21, fogDensity: 0.006, bloom: 0.3 }, 3);
//   rig.mood.to({ look: 'midnight-cyan', cloud: 0.6 }, 8);
//
// The goal is applied once, read back and then approached from the old state,
// so the end of a blend is exactly what applyLook() would have set.

const WEATHER = ['cloud', 'wind', 'rain', 'snow', 'cover', 'wet'];
const LENS = ['bloom', 'threshold', 'exposure', 'contrast', 'saturation', 'warmth', 'vignette'];
const PLAIN = ['haze', 'sunScale', 'hemiScale', 'fogDensity', ...WEATHER, ...LENS];
const KEYS = new Set([
  'look', 'hour', 'yaw', 'sunSide', 'fogColor', 'groundColor', 'studio', 'lightOverride', ...PLAIN
]);
// Only these change the Three.js lights of a scene that drives its lights itself.
const LIT = ['look', 'hour', 'yaw', 'sunSide', 'cloud', 'sunScale', 'hemiScale', 'groundColor', 'studio', 'lightOverride'];
const TAU = Math.PI * 2;

const lerp = (a, b, t) => t === 1 ? b : a + (b - a) * t;
const turn = (a, b) => {
  const d = (b - a) % TAU;
  return d > Math.PI ? d - TAU : d < -Math.PI ? d + TAU : d;
};

export class Mood {
  constructor(stage, {
    rig = null, weather = null, lens = null, fog = null, hemi = null, sun = null,
    cameraAzimuth = 0, fogScale = 1, look = null, autoLights = () => true, mirrors = null
  } = {}) {
    if (typeof stage?.use !== 'function') throw TypeError('Mood expects a Stage');
    Object.assign(this, { stage, rig, weather, lens, fog, hemi, sun, cameraAzimuth, fogScale, mirrors });
    this._look = look;
    this._auto = autoLights;
    this._plan = null;
    this._skies = new Set();
    this._seen = [];
    this._cut = true;
    this._at = this._length = 0;
    this._color = new Color();
    this._proxy = {
      sun: { position: new Vector3(), color: new Color(), intensity: 0 },
      hemi: { color: new Color(), groundColor: new Color(), intensity: 0 }
    };
    this._direction = new Vector3();
    this.sunScale = 0.9;
    this.hemiScale = 0.75;
    /** Name of the look this mood ends in, or "custom". */
    this.name = null;
    /** Resolves with true at the end of a blend, or false when another one replaced it. */
    this.finished = Promise.resolve(true);
    // Before the light rig, so weather and grade are read in the same frame.
    this._off = stage.use((s, dt) => this._step(dt));
  }

  get active() { return this._plan !== null; }
  /** 0 at the start of a blend, 1 when nothing is moving. */
  get progress() { return this._plan && this._length ? this._at / this._length : 1; }

  /**
   * Blend to a look or to a set of values over real seconds. Values that are not
   * named stay as they are. Options:
   *   path             hour runs 'shortest' (default), 'forward' or 'backward'
   *   preserveWeather  leave hour, clouds and sun alone
   *   lights           also move the Three.js lights when syncLights is off
   */
  to(target, seconds = 2, { path = 'shortest', preserveWeather = false, lights = true } = {}) {
    if (!(seconds >= 0 && Number.isFinite(seconds))) throw RangeError('Mood seconds must be zero or more');
    if (!['shortest', 'forward', 'backward'].includes(path)) throw RangeError(`Unknown hour path "${path}"`);
    const spec = typeof target === 'string' ? { look: target } : target;
    check(spec);
    const rig = this._rig(), environment = rig.environment;
    const from = this.capture();
    const lit = lights && LIT.some(key => key in spec) ? this._lights() : null;
    this._end(false);
    const held = environment?.paused;
    if (environment) environment.paused = true;
    let goal;
    try {
      if (spec.look !== undefined) this._look(spec.look, { preserveWeather });
      goal = this._patch(spec.look !== undefined ? this.capture() : clone(from), spec);
      this.name = spec.look !== undefined && Object.keys(spec).length === 1 ? spec.look : 'custom';
      this._plan = {
        from, goal, weather: !preserveWeather, path,
        hours: paceHours(from.hour, hoursBetween(from.hour, goal.hour, path)), yaw: turn(from.yaw, goal.yaw),
        lights: lit
      };
      // A scene that drives its own lights gets them back as they were.
      if (this.hemi && !this._auto()) this.hemi.groundColor.copy(from.groundColor);
      this._at = 0;
      this._length = seconds;
      this._write(seconds ? 0 : 1);
    } catch (error) {
      this._plan = null;
      this._restore(from);
      throw error;
    } finally {
      if (environment) environment.paused = held;
    }
    this.finished = new Promise(resolve => { this._resolve = resolve; });
    this._cut ||= !seconds;
    this.stage.request?.();
    return this;
  }

  /** Stop a running blend where it is now. */
  stop() {
    if (this._plan) {
      const at = this.capture();
      this._end(false);
      this._restore(at);
    }
    return this;
  }

  // applyLook() and setSunSide() set values directly. They end a running blend
  // or take the sun out of it.
  _direct(name) {
    this.name = name;
    this._cut = true;
  }

  _releaseSun() {
    if (this._plan) this._plan.weather = false;
    this._cut = true;
  }

  /** Jump to the end of a running blend. */
  finish() {
    if (this._plan) this._at = this._length;
    return this;
  }

  /**
   * For scenes with their own sky dome. The function receives the live light
   * after every change: { sun, energy, zenith, horizon, ground, air, fog, hour,
   * cloud, day, exposure, progress }. The colors are shared, so copy them.
   * Pass the dome as well and the reflections show it instead of Salt's sky.
   */
  onSky(fn, { dome } = {}) {
    if (typeof fn !== 'function') throw TypeError('onSky() expects a function');
    const entry = { fn };
    this._skies.add(entry);
    this._cut = true;
    if (dome !== undefined) {
      const { environment } = this._rig();
      if (environment) {
        fn(this._info());
        environment.sky = dome;
      }
    }
    return () => this._skies.delete(entry);
  }

  /** All values of the current picture, as a set that to() accepts. */
  capture() {
    const rig = this._rig(), { weather, lens, fog, hemi } = this, plan = this._plan;
    // Read what was authored, not the values after the light protection.
    rig.control?.beginFrame();
    const state = weather?.state, look = rig._saltLookLights;
    const out = {
      hour: state?.hour ?? 12, yaw: weather?.yaw ?? 0, haze: weather?.haze ?? 0,
      sunScale: this.sunScale, hemiScale: this.hemiScale,
      fogColor: (fog?.color ?? this._color.set(0)).clone(), fogDensity: (fog?.density ?? 0) / this.fogScale,
      groundColor: (plan ? plan.ground : hemi?.groundColor ?? this._color.set(0)).clone(),
      studio: rig.studio?.capture() ?? { ...NEUTRAL_LIGHT }, lightOverride: look ? { ...look } : null,
      bloom: lens?.bloom ?? 0, threshold: lens?.threshold ?? 1, exposure: lens?.exposure ?? 1,
      contrast: lens?.grade?.x ?? 1, saturation: lens?.grade?.y ?? 1,
      warmth: lens?.grade?.z ?? 0, vignette: lens?.grade?.w ?? 0
    };
    for (const name of WEATHER) out[name] = state?.[name] ?? 0;
    return out;
  }

  _rig() {
    if (!this.rig) throw Error('Mood needs the light rig of its stage');
    return this.rig;
  }

  _patch(goal, spec) {
    for (const key of PLAIN) if (spec[key] !== undefined) goal[key] = spec[key];
    if (spec.hour !== undefined) goal.hour = ((spec.hour % 24) + 24) % 24;
    if (spec.yaw !== undefined) goal.yaw = spec.yaw;
    else if (spec.sunSide !== undefined) {
      goal.yaw = yawForSun({ cameraAzimuth: this.cameraAzimuth, side: spec.sunSide, hour: goal.hour });
    }
    if (spec.fogColor !== undefined) goal.fogColor = new Color(spec.fogColor);
    if (spec.groundColor !== undefined) goal.groundColor = new Color(spec.groundColor);
    if (spec.studio) goal.studio = { ...goal.studio, ...spec.studio };
    if (spec.lightOverride !== undefined) goal.lightOverride = spec.lightOverride ? { ...spec.lightOverride } : null;
    return goal;
  }

  _restore(state) {
    this._plan = { from: state, goal: state, weather: true, hours: () => 0, yaw: 0, lights: null };
    this._write(1);
    this._plan = null;
  }

  _write(x) {
    const plan = this._plan, { from, goal } = plan, t = x * x * (3 - 2 * x);
    const rig = this._rig(), { weather, lens } = this;
    rig.control?.beginFrame();
    if (weather && plan.weather) {
      const key = weather.keys[0];
      key.hour = t === 1 ? goal.hour : ((from.hour + plan.hours(t)) % 24 + 24) % 24;
      for (const name of WEATHER) key[name] = lerp(from[name], goal[name], t);
      weather.yaw = t === 1 ? goal.yaw : from.yaw + plan.yaw * t;
      weather.haze = lerp(from.haze, goal.haze, t);
      if (rig.weatherTime !== 0) rig.setWeatherTime(0);
      else weather.sample(0);
    }
    if (rig.studio) {
      if (t === 1) rig.studio.set(goal.studio);
      else rig.studio.blend(from.studio, goal.studio, t);
    }
    this.sunScale = lerp(from.sunScale, goal.sunScale, t);
    this.hemiScale = lerp(from.hemiScale, goal.hemiScale, t);
    if (lens) {
      lens.bloom = lerp(from.bloom, goal.bloom, t);
      lens.threshold = lerp(from.threshold, goal.threshold, t);
      lens.exposure = lerp(from.exposure, goal.exposure, t);
      lens.grade?.set(lerp(from.contrast, goal.contrast, t), lerp(from.saturation, goal.saturation, t),
        lerp(from.warmth, goal.warmth, t), lerp(from.vignette, goal.vignette, t));
    }
    const color = this._color.copy(from.fogColor).lerp(goal.fogColor, t), { fog } = this;
    if (fog) {
      fog.color.copy(color);
      fog._saltLookFogColor = (fog._saltLookFogColor?.isColor ? fog._saltLookFogColor : new Color()).copy(color);
      if (typeof fog.density === 'number') fog.density = lerp(from.fogDensity, goal.fogDensity, t) * this.fogScale;
    }
    // A fog that replaced the one of the rig keeps its range and takes the color.
    const own = this.stage.scene?.fog;
    if (own && own !== fog) own.color?.copy(color);
    const ground = plan.ground ??= new Color();
    ground.copy(from.groundColor).lerp(goal.groundColor, t);
    if (this.hemi && this._auto()) this.hemi.groundColor.copy(ground);
    const override = t === 1 ? goal.lightOverride : blendOverride(from, goal, t, ground);
    rig._saltLookLights = override;
    if (rig.light) rig.light._saltLookLights = override;
  }

  _step(dt) {
    if (!this._plan) return;
    this._at = Math.min(this._length, this._at + Math.max(0, dt || 0));
    this._write(this.progress);
    this.mirrors?.()?.wake(0.5);
    this.stage.request?.();
  }

  _end(done) {
    const resolve = this._resolve;
    this._plan = this._resolve = null;
    resolve?.(done);
  }

  // Lights of a scene that drives them itself, read at the start of a blend.
  _lights() {
    const { sun, hemi } = this;
    if (this._auto()) return null;
    const state = {};
    if (sun) {
      const direction = sun.position.clone();
      if (sun.target) direction.sub(sun.target.position);
      state.distance = direction.length() || 60;
      state.sun = { direction: direction.normalize(), color: sun.color.clone(), intensity: sun.intensity };
    }
    if (hemi) state.hemi = { color: hemi.color.clone(), ground: hemi.groundColor.clone(), intensity: hemi.intensity };
    return state;
  }

  /** Runs after the light rig and before the shadows. Called by createStageRig(). */
  sync() {
    const plan = this._plan, done = plan && this._at >= this._length;
    if (plan?.lights && !this._auto()) this._blendLights(plan.lights, done ? 1 : this.progress);
    if (this._skies.size) this._paint();
    this._cut = false;
    if (done) this._end(true);
  }

  _blendLights(old, x) {
    const t = x * x * (3 - 2 * x), { sun, hemi, _proxy: proxy } = this;
    syncThreeLights(this.rig, proxy, { distance: 1, sunScale: this.sunScale, hemiScale: this.hemiScale });
    if (sun && old.sun) {
      const direction = this._direction.copy(old.sun.direction).lerp(proxy.sun.position, t);
      if (direction.lengthSq() < 1e-6) direction.copy(proxy.sun.position);
      sun.position.copy(direction.normalize()).multiplyScalar(old.distance);
      if (sun.target) sun.position.add(sun.target.position);
      sun.color.copy(old.sun.color).lerp(proxy.sun.color, t);
      sun.intensity = lerp(old.sun.intensity, proxy.sun.intensity, t);
    }
    if (hemi && old.hemi) {
      hemi.color.copy(old.hemi.color).lerp(proxy.hemi.color, t);
      hemi.groundColor.copy(old.hemi.ground).lerp(proxy.hemi.groundColor, t);
      hemi.intensity = lerp(old.hemi.intensity, proxy.hemi.intensity, t);
    }
  }

  _info() {
    const { uniforms: u } = this._rig().light, info = this._sky ??= {}, state = this.weather?.state;
    info.sun = u.saltSun.value;
    info.energy = u.saltEnergy.value;
    info.zenith = u.saltZenith.value;
    info.horizon = u.saltHorizon.value;
    info.ground = u.saltGround.value;
    info.air = u.saltAir.value;
    info.fog = this.fog?.color ?? info.air;
    info.hour = state?.hour ?? 12;
    info.cloud = state?.cloud ?? 0;
    info.day = u.saltDay.value;
    info.exposure = u.saltExposure?.value ?? 1;
    info.progress = this.progress;
    return info;
  }

  // Own skies are painted only when the light has changed.
  _paint() {
    const info = this._info(), seen = this._seen;
    let i = 0, changed = this._cut;
    const note = value => {
      if (!(Math.abs(value - seen[i]) <= 1e-5)) { seen[i] = value; changed = true; }
      i++;
    };
    for (const c of [info.energy, info.zenith, info.horizon, info.ground, info.air, info.fog]) { note(c.r); note(c.g); note(c.b); }
    note(info.sun.x); note(info.sun.y); note(info.sun.z);
    note(info.cloud); note(info.exposure);
    if (!changed) return;
    for (const { fn } of this._skies) fn(info);
    const { environment } = this.rig;
    if (environment?.sky) {
      if (this._cut) environment.update(true);
      else environment.invalidate().update();
    }
  }

  report() {
    return {
      name: this.name, active: this.active, progress: this.progress,
      hour: this.weather?.state?.hour ?? null, sunScale: this.sunScale, hemiScale: this.hemiScale
    };
  }

  dispose() {
    this._off?.();
    this._end(false);
    this._skies.clear();
  }
}

function clone(state) {
  return {
    ...state, fogColor: state.fogColor.clone(), groundColor: state.groundColor.clone(),
    studio: { ...state.studio }, lightOverride: state.lightOverride && { ...state.lightOverride }
  };
}

function check(spec) {
  if (!spec || typeof spec !== 'object') throw TypeError('Mood expects a look name or an object with values');
  for (const key in spec) {
    if (!KEYS.has(key)) throw TypeError(`Unknown mood value "${key}". Use ${[...KEYS].join(', ')}`);
    if ((PLAIN.includes(key) || key === 'hour' || key === 'yaw') && !Number.isFinite(spec[key])) {
      throw RangeError(`Mood value "${key}" must be a finite number`);
    }
  }
  for (const name of WEATHER) {
    if (spec[name] !== undefined && !(spec[name] >= 0 && spec[name] <= 1)) throw RangeError(`Mood value "${name}" must be 0..1`);
  }
  for (const name of ['haze', 'fogDensity', 'bloom', 'sunScale', 'hemiScale']) {
    if (spec[name] < 0) throw RangeError(`Mood value "${name}" must not be negative`);
  }
  if (spec.exposure !== undefined && !(spec.exposure > 0)) throw RangeError('Mood value "exposure" must be above zero');
  if (spec.look !== undefined && !Object.hasOwn(LOOKS, spec.look)) {
    throw RangeError(`Unknown look "${spec.look}". Use ${Object.keys(LOOKS).join(', ')}`);
  }
}

function hoursBetween(a, b, path) {
  const ahead = ((b - a) % 24 + 24) % 24;
  if (path === 'forward') return ahead;
  if (path === 'backward') return ahead ? ahead - 24 : 0;
  return ahead > 12 ? ahead - 24 : ahead;
}

// Around sunrise and sunset the light changes most within a few minutes. The
// clock runs slower there, so a blend from noon to night shows its sunset.
function paceHours(from, hours) {
  const steps = 64, at = [0];
  const twilight = (h, center) => Math.exp(-(((h - center) / 0.45) ** 2));
  for (let i = 0; i < steps; i++) {
    const h = ((from + hours * (i + 0.5) / steps) % 24 + 24) % 24;
    at.push(at[i] + 1 + 5 * (twilight(h, 5.75) + twilight(h, 18.25)));
  }
  return t => {
    const goal = t * at[steps];
    let i = 1;
    while (i < steps && at[i] < goal) i++;
    return hours * (i - 1 + (goal - at[i - 1]) / (at[i] - at[i - 1])) / steps;
  };
}

// Lamp colors of a look fade in and out, or from one look to the next.
function blendOverride({ lightOverride: a }, { lightOverride: b }, t, groundColor) {
  if (!a && !b) return null;
  const out = { groundColor };
  const part = (color, floor, weight) => {
    const from = a?.[color] === undefined ? 0 : a[weight] ?? 1, to = b?.[color] === undefined ? 0 : b[weight] ?? 1;
    if (!from && !to) return;
    const x = !from ? 1 : !to ? 0 : t;
    out[color] = new Color(from ? a[color] : b[color]).lerp(new Color(to ? b[color] : a[color]), x);
    out[floor] = lerp(from ? a[floor] ?? 0 : b[floor] ?? 0, to ? b[floor] ?? 0 : a[floor] ?? 0, x);
    out[weight] = lerp(from, to, t);
  };
  part('sunColor', 'minSunIntensity', 'sunWeight');
  part('hemiSkyColor', 'minHemiIntensity', 'hemiWeight');
  return out;
}
