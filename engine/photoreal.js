// photoreal: one call from a canvas to a calibrated photoreal30 scene (Salt 2.0 M5, LLM control).
// Salt's own code.
//
//   const rig = await createPhotorealStage(canvas, { scenario: 'golden', subject: hero });
//   scene.add(hero); rig.applyPhotoreal();
//   await rig.setScenario('rain');
//   const audit = await rig.auditPhotoreal();
//
// A scenario is a frozen preset: the HDRI of the environment light (CC0 Poly Haven, photoreal-<name>.hdr),
// the SkyLUT turbidity and Mie density, the cloud deck, the look, the exposure keys (meter key,
// compensation over the look and the EV100 of the real scene) and the M2 to M4 parts of the pipeline.
// The heavy modules (staging, cloud layer, audit) load on first use, so importing this module through
// photoreal30 costs nothing at runtime.
import { createPhotorealPipeline } from './photoreal-m2.js';
import { EnvLight } from './env-light.js';

export { createPhotorealPipeline } from './photoreal-m2.js';

const deepFreeze = o => {
  for (const v of Object.values(o)) if (v && typeof v === 'object' && !Object.isFrozen(v)) deepFreeze(v);
  return Object.freeze(o);
};

// Every scenario runs the split sun shadows, the visibility buffer, the indirect light, TAAU, the ARM hook
// and the actor shading. Outdoor daylight adds foliage light, impostors and the automatic colour bounce.
const CORE = /* @__PURE__ */ Object.freeze({ shadows: {}, vis: {}, taau: {}, armHook: true, actorShading: true, glow: false, ssr: false });
const DAYLIGHT = /* @__PURE__ */ Object.freeze({ foliageLight: true, impostors: true, autoBounce: true });

/**
 * The seven scenarios. exposure: ev100 is the EV100 of the real scene (for photometric rigs and the
 * report), compensation the stops over the look exposure, key the meter's middle grey, maxEV the
 * largest brightening the meter may apply (night keeps its darkness). The engine caps lamp airlight at
 * 8 lamps and the colour bounce at 4 sources: night and interior use those caps.
 */
export const PHOTOREAL_SCENARIOS = /* @__PURE__ */ deepFreeze({
  day: {
    hdri: 'photoreal-day.hdr', look: 'bleached-noon', air: false, background: 'sky',
    sky: { turbidity: 2.8, mie: 0.9 }, clouds: { cover: 0.35, base: 240 },
    exposure: { ev100: 15, compensation: 0, key: 0.18, maxEV: 3 },
    parts: { ...CORE, ...DAYLIGHT }
  },
  golden: {
    hdri: 'photoreal-golden.hdr', look: 'golden-hour', air: false, background: 'sky',
    sky: { turbidity: 3.6, mie: 1.3 }, clouds: { cover: 0.42, base: 220 },
    exposure: { ev100: 10, compensation: 0.15, key: 0.16, maxEV: 3 },
    parts: { ...CORE, ...DAYLIGHT, glow: true }
  },
  overcast: {
    hdri: 'photoreal-overcast.hdr', look: 'overcast-studio', air: false, background: 'sky',
    sky: { turbidity: 5.0, mie: 1.6 }, clouds: { cover: 0.78, base: 180 },
    exposure: { ev100: 12, compensation: 0.25, key: 0.18, maxEV: 3 },
    parts: { ...CORE, ...DAYLIGHT }
  },
  rain: {
    hdri: 'photoreal-rain.hdr', look: 'overcast-studio', air: 'haze', background: 'sky',
    sky: { turbidity: 5.8, mie: 2.0 }, clouds: { cover: 0.88, base: 160 },
    exposure: { ev100: 11, compensation: -0.25, key: 0.14, maxEV: 2 },
    parts: {
      ...CORE, autoBounce: true, ssr: { quality: 'high' },
      rainFilm: { wetness: 0.72, puddles: 0.48, rings: 0.55, streaks: 0.45 }, lampAirlight: { capacity: 8 }
    }
  },
  interior: {
    hdri: 'photoreal-interior.hdr', look: 'overcast-studio', air: false, background: 'hdri',
    sky: false, clouds: false,
    exposure: { ev100: 7, compensation: 0.4, key: 0.18, maxEV: 3 },
    parts: { ...CORE, ssr: { quality: 'medium' }, probes: { slots: 4, tile: 128 }, autoBounce: { capacity: 4, power: 1.15 } }
  },
  night: {
    hdri: 'photoreal-night.hdr', look: 'midnight-cyan', air: 'haze', background: 'sky',
    sky: { turbidity: 2.2, mie: 0.8, rayleigh: 0.6, sunIntensity: 0.25, sunDisc: 0 }, clouds: false,
    exposure: { ev100: 4, compensation: -1, key: 0.09, maxEV: 1 },
    parts: {
      ...CORE, glow: true, ssr: { quality: 'high' }, lampAirlight: { capacity: 8 },
      probes: { slots: 4, tile: 128 }, autoBounce: { capacity: 4, power: 1.25 }
    }
  },
  studio: {
    hdri: 'photoreal-studio.hdr', look: 'overcast-studio', air: false, background: 'hdri',
    sky: false, clouds: false,
    exposure: { ev100: 9, compensation: 0, key: 0.18, maxEV: 3 },
    parts: { ...CORE, autoBounce: true }
  }
});

export const PHOTOREAL_SCENARIO_NAMES = /* @__PURE__ */ Object.freeze(Object.keys(PHOTOREAL_SCENARIOS));

/**
 * Budgets: the internal render scale and the DRS range of the governor. photoreal30 always presents at a
 * steady 30 fps; the budget only moves the GPU work per frame. '30fps' is the calibrated photoreal30 range.
 * '60fps' caps the scale at 0.75 for headroom on a 60 Hz panel (fewer dropped frames under load, the
 * cadence stays 30 fps). 'quality' lets the governor climb to a full-resolution internal frame.
 */
export const PHOTOREAL_BUDGETS = /* @__PURE__ */ deepFreeze({
  '30fps': { scale: 0.83, drs: [0.67, 0.85] },
  '60fps': { scale: 0.75, drs: [0.67, 0.75] },
  quality: { scale: 1.0, drs: [0.67, 1.0] }
});

// The haze of a scenario with air; the others keep the same Atmosphere at density 0 (inactive), so the
// lens atmosphere and its lamp volumes exist across every scenario switch.
const HAZE_DENSITY = 0.014;

const PART_KEYS = ['shadows', 'vis', 'ssr', 'taau', 'probes', 'clouds', 'armHook', 'decals', 'rainFilm', 'snow',
  'lampAirlight', 'autoBounce', 'actorShading', 'foliageLight', 'impostors', 'glow', 'output', 'water'];
const STAGE_KEYS = /* @__PURE__ */ new Set(['scenario', 'scale', 'subject', 'budget', 'hdriBaseUrl', 'env', 'renderScale', 'exposure',
  'look', 'sky', 'rig', 'air', 'lens', 'fetchEnv', ...PART_KEYS]);
// What setScenario() may change: the stage-level options (scale, budget, env, air, lens, rig) are fixed at creation.
const OVERRIDE_KEYS = /* @__PURE__ */ new Set(['exposure', 'look', 'sky', 'subject', ...PART_KEYS]);
const EXPOSURE_KEYS = /* @__PURE__ */ new Set(['ev100', 'compensation', 'key', 'maxEV']);

/** The preset of a scenario (frozen). Throws a RangeError that lists the scenarios for an unknown name. */
export function getScenarioPreset(name) {
  if (typeof name !== 'string' || !Object.hasOwn(PHOTOREAL_SCENARIOS, name)) {
    throw RangeError(`Unknown photoreal scenario "${String(name)}"; use one of ${PHOTOREAL_SCENARIO_NAMES.join(', ')}`);
  }
  return PHOTOREAL_SCENARIOS[name];
}

// Lighting uniforms a cloud layer writes when it is made; they are given back when it goes.
const LIGHT_KEYS = ['saltSun', 'saltEnergy', 'saltZenith', 'saltHorizon', 'saltAir', 'saltGround', 'saltWind', 'saltCloud'];
function snapshotLight(uniforms) {
  const out = {};
  for (const key of LIGHT_KEYS) {
    const v = uniforms?.[key]?.value;
    if (v !== undefined && v !== null) out[key] = typeof v.clone === 'function' ? v.clone() : v;
  }
  return out;
}
function restoreLight(uniforms, snapshot, keys = LIGHT_KEYS) {
  for (const key of keys) {
    const u = uniforms?.[key];
    if (!u || !(key in snapshot)) continue;
    if (typeof u.value?.copy === 'function') u.value.copy(snapshot[key]);
    else u.value = snapshot[key];
  }
}

const isPlain = v => v !== null && typeof v === 'object' && !Array.isArray(v);

function checkExposure(exposure, where) {
  if (exposure === undefined) return;
  if (!isPlain(exposure)) throw TypeError(`${where}: exposure must be an object of exposure keys`);
  for (const [key, value] of Object.entries(exposure)) {
    if (!EXPOSURE_KEYS.has(key)) throw TypeError(`${where}: unknown exposure key "${key}"`);
    if (!Number.isFinite(value)) throw RangeError(`${where}: exposure.${key} must be a finite number`);
  }
  if (exposure.key !== undefined && !(exposure.key > 0)) throw RangeError(`${where}: exposure.key must be over 0`);
}

// The options shared by createPhotorealStage and setScenario.
function checkShared(options, where) {
  checkExposure(options.exposure, where);
  if (options.look !== undefined && options.look !== false && typeof options.look !== 'string') {
    throw TypeError(`${where}: look must be a look name or false`);
  }
  if (options.sky !== undefined && options.sky !== false && !isPlain(options.sky)) throw TypeError(`${where}: sky must be SkyLUT options or false`);
  if (options.clouds !== undefined && options.clouds !== false && !isPlain(options.clouds)) {
    throw TypeError(`${where}: clouds must be cloud options or false`);
  }
}

function checkOptions(options) {
  if (!isPlain(options)) throw TypeError('createPhotorealStage: expected an options object');
  for (const key of Object.keys(options)) if (!STAGE_KEYS.has(key)) throw TypeError(`createPhotorealStage: unknown option "${key}"`);
  if (options.budget !== undefined && !Object.hasOwn(PHOTOREAL_BUDGETS, options.budget)) {
    throw RangeError(`createPhotorealStage: budget must be one of ${Object.keys(PHOTOREAL_BUDGETS).join(', ')}`);
  }
  // A subrect frame never exceeds its targets: the internal scale is at most 1.
  if (options.renderScale !== undefined && !(Number.isFinite(options.renderScale) && options.renderScale >= 0.25 && options.renderScale <= 1)) {
    throw RangeError('createPhotorealStage: renderScale must be in [0.25, 1]');
  }
  for (const key of ['lens', 'rig']) {
    if (options[key] !== undefined && options[key] !== null && !isPlain(options[key])) throw TypeError(`createPhotorealStage: ${key} must be an options object`);
  }
  if (options.fetchEnv !== undefined && typeof options.fetchEnv !== 'function') throw TypeError('createPhotorealStage: fetchEnv must be a function');
  checkShared(options, 'createPhotorealStage');
}

function checkOverrides(overrides) {
  if (!isPlain(overrides)) throw TypeError('setScenario: overrides must be an object');
  for (const key of Object.keys(overrides)) {
    if (!OVERRIDE_KEYS.has(key)) {
      throw TypeError(`setScenario: unknown or creation-only option "${key}" (use ${[...OVERRIDE_KEYS].join(', ')})`);
    }
  }
  checkShared(overrides, 'setScenario');
}

/**
 * Build a stage rig in photoreal30, load the scenario's HDRI, install the photoreal pipeline and return
 * the rig with setScenario, applyPhotoreal, auditPhotoreal, renderClayAudit and dispose.
 * Part options (shadows, vis, ssr, taau, probes, rainFilm, ...) override the scenario's parts; false
 * turns a part off. env: an EnvLight (shared, not disposed), false (no HDRI: the sky lights the scene),
 * or null (load photoreal-<scenario>.hdr from hdriBaseUrl and own it).
 */
export async function createPhotorealStage(canvas, options = {}) {
  checkOptions(options);
  const o = { scenario: 'day', scale: 'human', subject: null, budget: '30fps', hdriBaseUrl: '/salt-media/hdri', env: null, ...options };
  const first = getScenarioPreset(o.scenario);
  const { createStageRig } = await import('./staging.js');
  // The lamp airlight needs the lens atmosphere, which exists only when the rig is made with air. Without
  // an explicit air option the rig always gets a haze Atmosphere; build() turns its density on and off.
  const ownAir = o.air === undefined;
  const air = ownAir ? { mode: 'haze', density: first.air ? HAZE_DENSITY : 0 } : o.air;
  // If a container element (e.g. <div id="stage">) is passed instead of a <canvas>, mount a canvas that fills it.
  // Not when options.rig.canvas names the canvas already. The canvas stays in the container's flow (100% of its
  // box); absolute positioning only inside a positioned container, where inset:0 cannot escape to the page.
  let targetCanvas = canvas;
  let createdCanvas = null;
  if (!o.rig?.canvas && targetCanvas && typeof targetCanvas.getContext !== 'function' && targetCanvas.nodeType === 1 && typeof targetCanvas.querySelector === 'function') {
    let inner = targetCanvas.querySelector('canvas');
    const doc = targetCanvas.ownerDocument;
    if (!inner && doc?.createElement) {
      inner = doc.createElement('canvas');
      const view = doc.defaultView, position = view?.getComputedStyle ? view.getComputedStyle(targetCanvas).position : targetCanvas.style?.position;
      inner.style.cssText = position && position !== 'static'
        ? 'position:absolute;inset:0;width:100%;height:100%;display:block'
        : 'width:100%;height:100%;display:block';
      targetCanvas.appendChild(inner);
      createdCanvas = inner;
    }
    if (inner) targetCanvas = inner;
  }
  let rig;
  try {
    rig = createStageRig({
      canvas: targetCanvas, scale: o.scale, mode: 'photoreal30', look: o.look === false ? 'overcast-studio' : o.look ?? first.look,
      air, lens: { autoExposure: true, ...(o.lens ?? {}) }, ...(o.rig ?? {})
    });
  } catch (error) {
    createdCanvas?.remove();
    throw error;
  }
  const { stage, scene, lens } = rig;
  const renderer = stage.renderer;
  const reasons = [];
  const envCache = new Map();
  const owned = new Set();
  const meterSettings = lens?.autoExposure?.material?.uniforms?.settings?.value ?? null;
  const restore = {
    environment: scene.environment, background: scene.background,
    paused: rig.environment ? rig.environment.paused : null, skyVisible: rig.sky?.isObject3D ? rig.sky.visible : null,
    meter: meterSettings ? meterSettings.clone() : null, exposure: lens.exposure,
    fog: rig.air?.fog ? rig.air.fog.x : null
  };
  let current = null, preset = null, pipeline = null, clouds = null, cloudTask = null, cloudLight = null, env = null;
  let disposed = false, serial = 0, meter = null;

  // Owned HDRIs load once per scenario: the in-flight promise is shared by concurrent switches, and a
  // failed load is not cached, so the next switch tries again.
  async function loadEnv(name, p) {
    const light = new EnvLight({ renderer });
    owned.add(light);
    try {
      const source = typeof o.fetchEnv === 'function' ? await o.fetchEnv(p.hdri, name) : `${o.hdriBaseUrl}/${p.hdri}`;
      if (!owned.has(light)) return null;
      await light.load(source);
    } catch (error) {
      if (owned.delete(light)) light.dispose();
      if (!disposed) reasons.push(`env ${name}: ${error?.message ?? error}`);
      return null;
    }
    // Disposed while loading: cleanup() already took the light.
    return owned.has(light) ? light : null;
  }
  function envFor(name, p) {
    if (o.env === false) return Promise.resolve(null);
    if (o.env && typeof o.env === 'object') return Promise.resolve(o.env);
    let pending = envCache.get(name);
    if (!pending) {
      pending = loadEnv(name, p);
      envCache.set(name, pending);
      pending.then(light => { if (!light && envCache.get(name) === pending) envCache.delete(name); });
    }
    return pending;
  }

  // The meter ceiling. A LightControl on the stage blends its own ceiling every frame, so it gets the
  // scenario's through setMaxEV() (and its own back on dispose); without one the meter takes it directly.
  function releaseMeter() {
    if (!meter) return;
    const { control, original } = meter;
    meter = null;
    if (!control.disposed && Number.isFinite(original.baseEV)) control.setMaxEV(original.baseEV, original.maxEV);
  }
  function setMeter(keys) {
    if (!meterSettings || !restore.meter) return;
    meterSettings.x = Math.log2(keys.key);
    const top = Math.max(restore.meter.y, Math.min(restore.meter.z, keys.maxEV));
    const lc = stage.lightControl;
    const control = lc && !lc.disposed && typeof lc.setMaxEV === 'function' && lc.lens === lens ? lc : null;
    if (meter && meter.control !== control) releaseMeter();
    if (control) {
      const night = Math.min(top, meter ? meter.original.maxEV : control.maxEV);
      const previous = control.setMaxEV(top, night);
      meter ??= { control, original: previous };
    } else meterSettings.z = top;
  }

  function teardown() {
    cloudTask?.(); cloudTask = null;
    pipeline?.dispose(); pipeline = null;
    clouds?.dispose(); clouds = null;
    if (cloudLight) { restoreLight(rig.lighting?.uniforms, cloudLight); cloudLight = null; }
  }

  async function build(name, overrides) {
    const p = getScenarioPreset(name);
    const want = { ...o, ...overrides };
    const token = ++serial;
    const cloudOptions = want.clouds === undefined ? p.clouds : want.clouds;
    const wantClouds = !!cloudOptions && !!rig.lighting?.uniforms?.saltSun;
    // Every await happens before teardown: a newer switch or a dispose never sees a half-built scenario.
    const [light, cloudModule] = await Promise.all([
      envFor(name, p),
      wantClouds ? import('./cloud-layer.js').catch(error => { reasons.push(`clouds: ${error?.message ?? error}`); return null; }) : null
    ]);
    if (disposed || token !== serial) return false;
    teardown();
    preset = p; current = name; env = light;

    // Look and exposure keys: the look sets the base, the compensation and the meter key follow it.
    const look = want.look === undefined ? p.look : want.look;
    if (look) rig.applyLook(look);
    const keys = { ...p.exposure, ...(want.exposure ?? {}) };
    lens.exposure = (look ? lens.exposure : restore.exposure) * 2 ** keys.compensation;
    setMeter(keys);

    // Haze: the rig's own Atmosphere is on only in the scenarios with air (active false elsewhere).
    if (ownAir && rig.air?.fog) rig.air.fog.x = p.air ? HAZE_DENSITY : 0;

    // Environment: the HDRI lights reflections (PMREM) and the indirect SH9; the rig's own map pauses.
    if (rig.environment) rig.environment.paused = !!light;
    scene.environment = light ? light.texture : restore.environment;
    const background = light && p.background === 'hdri' && light.equirect;
    scene.background = background ? light.equirect : restore.background;
    if (rig.sky?.isObject3D && restore.skyVisible !== null) rig.sky.visible = background ? false : restore.skyVisible;

    // Clouds: the horizon sky and the cloud shadows, lit by the rig's lighting with the look's light locked.
    // volume false: the lens atmosphere slot holds the haze, so the 3D noise of the volumetric deck is not made.
    if (wantClouds && cloudModule) {
      const l = rig.lighting.uniforms;
      try {
        // The layer keeps the rig's sun and look light: its preset is the current sun, its light is locked,
        // and the colours it writes when made are put back (wind and cover stay: they drive the cloud shadows).
        const sun = l.saltSun.value;
        cloudLight = snapshotLight(l);
        const lights = [{ sun: [sun.x, Math.max(0.05, sun.y), sun.z] }];
        clouds = cloudModule.createCloudLayer(scene, rig.lighting, {
          clouds: { ...cloudOptions }, lean: o.budget !== 'quality', lights, volume: false
        });
        clouds.lockLight = true;
        restoreLight(l, cloudLight, ['saltSun', 'saltEnergy', 'saltZenith', 'saltHorizon', 'saltAir', 'saltGround']);
        const layer = clouds;
        cloudTask = stage.use?.((s, dt) => {
          const step = Number.isFinite(dt) ? Math.max(0, dt) : 0;
          layer.update(Number.isFinite(s?.time) ? s.time : 0, step, rig.camera);
        }) ?? null;
      } catch (error) {
        reasons.push(`clouds: ${error?.message ?? error}`);
        clouds?.dispose(); clouds = null;
        if (cloudLight) { restoreLight(l, cloudLight); cloudLight = null; }
      }
    }

    const parts = { ...p.parts };
    for (const key of PART_KEYS) if (want[key] !== undefined && key !== 'clouds') parts[key] = want[key];
    const sky = want.sky !== undefined ? want.sky : p.sky ? { ...p.sky } : false;
    try {
      pipeline = createPhotorealPipeline(rig, {
        ...parts, sky, env: light ?? undefined, clouds: clouds ?? undefined, subject: want.subject ?? null
      });
    } catch (error) {
      teardown();
      throw error;
    }
    for (const reason of pipeline.reasons) reasons.push(`${name}: ${reason}`);
    // A scenario switch is a camera cut: no history, no meter memory of the old light.
    lens.cut?.();
    return true;
  }

  // Everything the photoreal stage changed, given back. Runs before the stage disposes its own parts,
  // also when the caller disposes rig.stage directly.
  function cleanup() {
    if (disposed) return;
    disposed = true;
    serial++;
    try { teardown(); } finally {
      scene.environment = restore.environment;
      scene.background = restore.background;
      if (rig.environment && restore.paused !== null) rig.environment.paused = restore.paused;
      if (rig.sky?.isObject3D && restore.skyVisible !== null) rig.sky.visible = restore.skyVisible;
      try { releaseMeter(); } catch { /* a disposed light control keeps its own */ }
      if (meterSettings && restore.meter) meterSettings.copy(restore.meter);
      if (ownAir && rig.air?.fog && restore.fog !== null) rig.air.fog.x = restore.fog;
      try { rig.modes?.setScaleRange?.(null); } catch { /* the modes left photoreal30 */ }
      for (const light of owned) light.dispose();
      owned.clear();
      envCache.clear();
      env = null;
      if (createdCanvas) { createdCanvas.remove(); createdCanvas = null; }
    }
  }
  const disposeStage = stage.dispose;
  stage.dispose = function disposePhotorealStage(...args) {
    if (!this.disposed) cleanup();
    return disposeStage.apply(this, args);
  };

  // Budget: the internal render scale and the governor range. An explicit renderScale widens the range
  // to include it, so the asked scale really runs.
  const budget = PHOTOREAL_BUDGETS[o.budget];
  const scale = o.renderScale ?? budget.scale;
  const range = { min: Math.min(budget.drs[0], scale), max: Math.max(budget.drs[1], scale), nominal: scale };

  try {
    if (rig.modes?.ready) await rig.modes.ready;
    if (typeof rig.modes?.setScaleRange === 'function') {
      try { rig.modes.setScaleRange(range); } catch (error) { reasons.push(`budget: ${error?.message ?? error}`); }
    }
    stage.quality(scale, true);
    await build(o.scenario, {});
  } catch (error) {
    stage.dispose();
    throw error;
  }

  const audit = () => import('./photoreal-audit.js');
  // Getters stay getters: defineProperties, not Object.assign (which would copy their values once).
  const handle = Object.defineProperties(rig, Object.getOwnPropertyDescriptors({
    /** The current scenario name. */
    get scenario() { return current; },
    /** The frozen preset of the current scenario. */
    get preset() { return preset; },
    /** The photoreal pipeline of the current scenario. */
    get pipeline() { return pipeline; },
    /** The environment light of the current scenario, or null. */
    get env() { return env; },
    get clouds() { return clouds; },
    /** Why parts are missing (HDRI load failures, pipeline reasons), oldest first. */
    get reasons() { return [...reasons]; },
    /** The budget name, the asked render scale, the scale the governor runs and its range. */
    get budget() { return { name: o.budget, requested: scale, scale: stage.budget.scale, drs: [range.min, range.max] }; },
    /**
     * Switch the scenario live: loads (once) and caches its HDRI, rebuilds sky, clouds, SSR, rain film,
     * probes, airlight and exposure, and hooks the scene again. Resolves with the rig; a switch that a
     * newer one overtook leaves the newer scenario in place.
     */
    async setScenario(next, overrides = {}) {
      if (disposed) throw Error('createPhotorealStage: the rig is disposed');
      getScenarioPreset(next);
      checkOverrides(overrides);
      await build(next, { ...overrides });
      return handle;
    },
    /** Hook the photoreal pipeline into every material below root (default the scene). */
    applyPhotoreal(root = scene) {
      if (!pipeline) throw Error('createPhotorealStage: no pipeline');
      pipeline.apply(root);
      return handle;
    },
    /** auditPhotoreal() of this rig. */
    async auditPhotoreal(opts = {}) {
      const { auditPhotoreal } = await audit();
      return auditPhotoreal(handle, opts);
    },
    /** renderClayAuditFrame() of this rig. */
    async renderClayAudit(opts = {}) {
      const { renderClayAuditFrame } = await audit();
      return renderClayAuditFrame(rig, opts);
    },
    /** Gives everything back and disposes the stage (rig.stage.dispose() does the same). */
    dispose() { stage.dispose(); }
  }));
  return handle;
}
