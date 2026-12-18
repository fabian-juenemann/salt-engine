import {
  BoxGeometry, Color, DepthTexture, DirectionalLight, FogExp2, Group, HalfFloatType, HemisphereLight,
  LessEqualCompare, LinearFilter, Matrix4, Mesh, MeshStandardMaterial, Object3D, PCFShadowMap,
  PerspectiveCamera, PlaneGeometry, ShaderMaterial, UnsignedIntType, Vector3, WebGLRenderTarget
} from 'three';
import { PlanarReflection } from './planar.js';
import { Portal } from './portal.js';
import { Stage, frontToBack } from './runtime.js';
import { LensPass, SOFT_LAYER } from './lens.js';
import { LensGlare } from './glare.js';
import { CameraShake } from './camera-shake.js';
import { WeatherCycle, yawForSun } from './weather.js';
import { Lighting } from './lighting.js';
import { Atmosphere } from './atmosphere.js';
import { MistLayer } from './mist.js';
import { directLighting, syncThreeLights } from './light-rig.js';
import { applyLook } from './looks.js';
import { Mood } from './mood.js';
import { RenderModes, modePlan } from './render-modes.js';
import { ShadowRig, makeSunLight } from './shadow-rig.js';
import { WorldClock } from './world-clock.js';
import { mirrorsFor, scheduleReflection } from './mirrors.js';
import { primeShadows } from './prime-shadows.js';
import { compileForTarget, passTarget } from './context.js';
import { beginCapture, endCapture } from './capture-scope.js';

/**
 * World scales of createStageRig(). near and cameraFar set the camera, shadowBox and lightDist the sun
 * shadow, fogMul scales the fog of every look. 'vista' reaches the horizon: a deeper near plane keeps
 * depth precision over 3 km and the lens height fog carries the distance. groundSize and repeat are
 * the ground plane (meters) and texture repeat a maker should use at that scale; the rig builds no ground.
 */
export const STAGE_SCALES = /* @__PURE__ */ Object.freeze({
  tabletop: /* @__PURE__ */ Object.freeze({ near: 0.1, shadowBox: 10, lightDist: 30, fogMul: 1.5, cameraFar: 400 }),
  human:    /* @__PURE__ */ Object.freeze({ near: 0.1, shadowBox: 24, lightDist: 70, fogMul: 1.0, cameraFar: 1500 }),
  monument: /* @__PURE__ */ Object.freeze({ near: 0.1, shadowBox: 72, lightDist: 180, fogMul: 0.45, cameraFar: 2800 }),
  vista:    /* @__PURE__ */ Object.freeze({ near: 0.35, shadowBox: 96, lightDist: 260, fogMul: 0.25, cameraFar: 3000,
    groundSize: 800, repeat: 48, heightFog: true })
});

// Mode defaults of ambient occlusion and contact shadows: on where the mode has time for density,
// and by default in photoreal30, where AO is part of the look (it runs inside the subrect view).
const aoPlan = (lens, plan) => {
  const on = !!(plan?.dense || plan?.photoreal);
  if (lens.ao) lens.ao.enabled = on;
  if (lens.contactShadows) lens.contactShadows.enabled = on;
};
// RCAS sharpening of the cinema modes (FSR RCAS amount 0 to 1). Other modes keep the lens value.
const CINEMA_SHARPEN = 0.3;
const planOf = name => modePlan(name) ?? null;

// Render modes of a rig. EFFECT_ORDER has named 'ao' since 1.4, so makers registered their own AO
// under that name. A built-in effect steps aside when a maker registers the same name: their code
// keeps working and nothing is applied twice. The class is built on first use, so importing this
// module evaluates no class with an imported base (bundlers keep such a class as a side effect).
let StageModes = null;
function stageModes(stage, options) {
  StageModes ??= class StageModes extends RenderModes {
    _builtInEffect(name, set, options, stepAside) {
      const remove = super.effect(name, set, options);
      (this._builtIn ??= new Map()).set(name, { entry: this.effects.get(name), remove, stepAside });
      return remove;
    }

    effect(name, set, options) {
      const own = this._builtIn?.get(name);
      if (own) {
        this._builtIn.delete(name);
        if (this.effects.get(name) === own.entry && own.remove()) own.stepAside();
      }
      return super.effect(name, set, options);
    }

    // Runs hook(plan) now and after every change of mode. plan is null without a mode.
    _onMode(hook) {
      (this._modeHooks ??= []).push(hook);
      hook(planOf(this.name));
    }

    set(name) {
      const before = this.name;
      super.set(name);
      if (this.name !== before) for (const hook of this._modeHooks ?? []) hook(planOf(this.name));
      return this;
    }
  };
  return new StageModes(stage, options);
}

// Rig methods that load engine/rig-inspect.js on their first call. Nothing is imported or allocated before.
const INSPECT_METHODS = /* @__PURE__ */ Object.freeze(['inspect', 'tune', 'audit', 'shaderHealth', 'lightMeter', 'sightlines',
  'scaleAudit', 'memoryGuard', 'spatialMap', 'materialSwatch', 'posePreview', 'touchTargets', 'offscreenControls']);
const wantsQa = () => {
  try { return new URLSearchParams(globalThis.location?.search ?? '').get('qa') === '1'; } catch { return false; }
};
const qaOptions = qa => {
  if (qa === undefined || qa === null || typeof qa === 'boolean') return qa ? {} : null;
  if (typeof qa !== 'object' || Array.isArray(qa)) throw TypeError('qa must be a boolean or { customEnvironment, ignoreMaterials }');
  const { customEnvironment = false, ignoreMaterials = null } = qa;
  if (typeof customEnvironment !== 'boolean') throw TypeError('qa.customEnvironment must be a boolean');
  if (ignoreMaterials !== null && !Array.isArray(ignoreMaterials)) throw TypeError('qa.ignoreMaterials must be an array of names or materials');
  return { customEnvironment, ignoreMaterials };
};

// The rig of each Stage, so a second createStageRig() handle or attachRig() call never registers twice.
// Created on first use: importing this module allocates nothing.
let rigs = null;
let markedMirrors = null;

// The mirror task calls this.update(stage, dt). Time it as 'mirrors' in the pass timing of the Stage.
function markMirrors(mirrors) {
  if (typeof mirrors?.update !== 'function') return mirrors;
  if ((markedMirrors ??= new WeakSet()).has(mirrors)) return mirrors;
  markedMirrors.add(mirrors);
  const update = mirrors.update;
  mirrors.update = function (stage, dt) {
    const prev = stage?.passMark?.('mirrors');
    try { return update.call(this, stage, dt); } finally { stage?.passMark?.(prev); }
  };
  return mirrors;
}

/**
 * rig.environment: the environment map of the light rig (scene.environment), or null without one.
 * follow(dome) reflects an own sky dome and redraws the map every interval seconds of stage time.
 */
function environmentOf(stage, controller) {
  if (typeof controller?.update !== 'function') return null;
  let following = null;
  const env = {
    /** The syncThreeEnvironment() controller behind this facade. */
    get controller() { return controller; },
    get texture() { return controller.texture ?? null; },
    get disposed() { return !!controller.disposed; },
    get count() { return controller.count ?? 0; },
    get sky() { return controller.sky ?? null; },
    set sky(object) { controller.sky = object; },
    get paused() { return !!controller.paused; },
    set paused(flag) { controller.paused = flag; },
    /** The dome follow() redraws, or null. */
    get following() { return following?.dome ?? null; },
    invalidate() { controller.invalidate?.(); return env; },
    update(force = false) { return controller.update(force); },
    /** Stop following and give back the sky from before follow(). False when nothing followed. */
    unfollow() { return following ? following.stop() : false; },
    follow(dome, { interval = 0.3 } = {}) {
      if (!dome?.isObject3D) throw TypeError('follow() expects the sky dome as an Object3D');
      if (!(Number.isFinite(interval) && interval >= 0)) throw RangeError('follow() interval must be seconds >= 0');
      if (controller.disposed) throw Error('The environment is disposed');
      // A second follow() replaces the first; stop() then gives back the sky from before both.
      const previous = following ? following.previous : controller.sky ?? null;
      following?.off();
      let last = Number.isFinite(stage.time) ? stage.time : 0;
      const entry = { dome, previous, off: null, stop: null };
      entry.off = stage.use(st => {
        const time = st.time;
        if (time >= last && time - last < interval) return;
        last = time;
        controller.update(true);
      });
      entry.stop = () => {
        if (following !== entry) return false;
        following = null;
        entry.off();
        if (controller.sky === dome && !controller.disposed) controller.sky = previous;
        return true;
      };
      following = entry;
      controller.sky = dome;
      return entry.stop;
    }
  };
  return env;
}

// Render-mode effects of a rig: rays of the air, mirror rate, lens AO, cinema sharpening, soft layer.
function wireModes(modes, { lens = null, mirrors = null, camera = null, air = null }) {
  if (air?.uniforms?.rayBudget) {
    modes.effect('rays', amount => { air.uniforms.rayBudget.value = amount; });
  }
  if (mirrors) {
    // Under load mirrors refresh at a third of their rate. They never freeze.
    let mirrorPlan = null, mirrorAmount = 1;
    const paceMirrors = () => mirrors.setRate((mirrorPlan?.mirrorRate ?? 1) * (1 + 2 * mirrorAmount) / 3);
    modes.effect('mirrors', amount => { mirrorAmount = amount; paceMirrors(); }, {
      mode(plan) {
        mirrorPlan = plan;
        mirrors.setResolution(plan.mirrorResolution);
        paceMirrors();
      }
    });
  }
  // Ambient occlusion and contact shadows: on by default in cinema, cinema30 and photoreal30, faded
  // under load in the legacy modes (photoreal30 never fades them).
  // A lens without them registers nothing, so the governor never spends a step on it. A maker's
  // own 'ao' effect replaces this one; the lens AO and contact shadows then stay off by default.
  if (lens?.ao && typeof lens.ao === 'object') {
    modes._builtInEffect('ao', amount => { lens.aoFade = amount; }, { mode: plan => aoPlan(lens, plan) },
      () => { lens.aoFade = 1; aoPlan(lens, null); });
    // Without a mode (1.3.2 behavior) both stay off until the maker turns them on.
    if (modes.name === 'default') aoPlan(lens, null);
  }
  // Sharper detail in cinema and cinema30. A sharpness the app set itself is never overwritten,
  // and leaving the cinema modes gives back the value from before.
  if (typeof lens?.setSharpen === 'function') {
    const base = lens.sharpness;
    let wrote = null, appOwns = false;
    modes._onMode(plan => {
      appOwns ||= lens.sharpness !== (wrote ?? base);
      if (appOwns) return;
      if (plan?.dense) { lens.setSharpen(CINEMA_SHARPEN); wrote = CINEMA_SHARPEN; }
      else if (wrote !== null) { lens.sharpness = base; wrote = null; }
    });
  }
  // Soft particles live on SOFT_LAYER. The lens draws that layer in a late pass; without the lens
  // (eco) the camera draws it directly. So the camera keeps the layer in every mode.
  if (camera) modes._onMode(() => camera.layers.enable(SOFT_LAYER));
}

/**
 * rig.warmup() of both rigs. Compiles the scene and the lens, primes the shadow maps, and on request
 * the photo passes and extra scenes or objects. Records the linked programs for shaderHealth().
 */
function makeWarmup(stage, { camera, lens, environment, modes, shadows, before = null, warm, after = null }) {
  let primed = [];
  const release = () => { for (const p of primed.splice(0)) p.dispose(); };
  stage.own({ dispose: release });
  return async ({ shadows: prime = true, photo = false, scenes = null, report = false, signal, onProgress = null } = {}) => {
    if (typeof prime !== 'boolean') throw TypeError('warmup shadows must be a boolean');
    if (onProgress !== null && typeof onProgress !== 'function') throw TypeError('warmup onProgress must be a function');
    if (typeof photo !== 'boolean' && (typeof photo !== 'object' || photo === null || Array.isArray(photo))) {
      throw TypeError('warmup photo must be a boolean or photo warmup options');
    }
    const roots = scenes === null || scenes === undefined ? [] : Array.isArray(scenes) ? scenes : [scenes];
    for (const root of roots) if (!root?.isObject3D) throw TypeError('warmup scenes must be Scenes or Object3Ds');
    signal?.throwIfAborted?.();
    const started = performance.now();
    // The report keeps its 1.4 keys; scenesMs and photoMs appear only when that work was asked for.
    const result = { shadersMs: 0, shadowsMs: 0, envMs: 0 };
    if (roots.length) result.scenesMs = 0;
    if (photo) result.photoMs = 0;
    result.totalMs = 0;
    // onProgress({ step, done, total, programs }) after each step: env, shaders, shadows, scenes, photo.
    const total = 3 + (roots.length ? 1 : 0) + (photo ? 1 : 0);
    let done = 0;
    const timed = async (name, work) => {
      const start = performance.now();
      await work();
      result[name] = performance.now() - start;
      onProgress?.({ step: name.slice(0, -2), done: ++done, total, programs: r.info.programs?.length ?? 0 });
    };
    const r = stage.renderer, cam = camera(), pass = lens(), next = [];
    // photoreal30: the depth prepass adds invariant gl_Position to the scene materials. Hook them
    // before anything compiles, so every main program links once and in its final form.
    const pre = pass?.prepass ?? null;
    if (pre && typeof pre.materials === 'function') {
      stage.scene.updateMatrixWorld();
      pre.materials(stage.scene);
      for (const root of roots) pre.materials(root);
    }
    const casts = () => prime && shadows();
    try {
      // The map of the final light, so the first frame does not have to draw it.
      await timed('envMs', () => { environment()?.update(true); });
      await modes()?.ready;
      before?.();
      await Promise.all([
        // With photo the lens also compiles its photo variant (final pass and overlays for a linear target).
        // Every program links once: stage.warmup() the (invariant) main programs, the prepass only its
        // variants, the lens only its fullscreen passes.
        timed('shadersMs', () => Promise.all(pre ? [
          stage.warmup(),
          pre.compile(stage.scene, cam, passTarget(stage), null, { main: false }),
          pass.warmup(stage, { offscreen: !!photo, prepass: false })
        ] : [stage.warmup(), photo ? pass?.warmup(stage, { offscreen: true }) : pass?.warmup(stage)])),
        timed('shadowsMs', async () => {
          if (casts()) next.push(await primeShadows(r, stage.scene, { camera: cam, scene: stage.scene, signal }));
        }),
        // Objects that join the scene later take the lights of the scene; a Scene keeps its own.
        roots.length && timed('scenesMs', async () => {
          const target = passTarget(stage);
          await Promise.all(roots.map(root => compileForTarget(r, root, cam, root.isScene ? undefined : stage.scene, target)));
          if (pre) await Promise.all(roots.map(root => pre.compile(root, cam, target, root.isScene ? null : stage.scene, { main: false })));
          if (casts()) {
            for (const root of roots) {
              if (!root.isScene) next.push(await primeShadows(r, root, { camera: cam, scene: stage.scene, signal }));
            }
          }
        }),
        photo && timed('photoMs', async () => {
          const { warmPhoto } = await import('./photo.js');
          await warmPhoto(stage, { ...(photo === true ? {} : photo), lens: null });
        })
      ]);
    } catch (error) {
      for (const p of next) p.dispose();
      throw error;
    }
    release();
    primed = next;
    if (stage.disposed) release();
    result.totalMs = performance.now() - started;
    warm.programs = new Set(r.info.programs ?? []);
    warm.reported = null;
    // Gate 1 counts programs linked after this point (stage.programsAfterReveal).
    stage.markWarm?.();
    after?.();
    return report ? result : stage;
  };
}

// rig.photo() of both rigs. Eco mode draws without the lens, and so does the photo; the overlays of
// the parked lens still draw into it, as they do live.
function rigPhoto(stage, lens) {
  return ({ sink = null, ...options } = {}) => import('./photo.js').then(({ capturePhoto, writePhoto }) => {
    const pass = lens(), through = !!pass && stage.pass === pass;
    const parked = !through && typeof pass?.renderOverlays === 'function' ? pass : null;
    const settings = { lens: through ? pass : null, overlayLens: parked, ...options };
    return sink ? writePhoto(stage, sink, settings) : capturePhoto(stage, settings);
  });
}

// rig.onBudget(): the listeners of the Stage (runtime 1.5.1), else those of its render modes.
function budgetListener(stage, modes, fn) {
  if (typeof fn !== 'function') throw TypeError('onBudget() expects a function');
  if (typeof stage.onBudget === 'function') return stage.onBudget(fn);
  if (typeof modes?.onBudget === 'function') return modes.onBudget(fn);
  return () => false;
}

// The inspection methods, the warmup record and the ?qa=1 guards of a rig handle.
function inspectable(handle, stage, warm, qa) {
  let inspector = null;
  const call = name => (...args) => (inspector ??= import('./rig-inspect.js').catch(error => {
    inspector = null;
    throw error;
  })).then(module => module[name](handle, ...args));
  for (const name of INSPECT_METHODS) handle[name] = call(name);
  Object.defineProperty(handle, '_warm', { value: warm });
  let armed = null;
  const guard = options => {
    if (armed || !options) return;
    // One check after the first frame, reported as one [SALT-QA] warning.
    const check = call('qaCheck');
    const off = stage.use(st => {
      if (!(st.frame >= 2)) return;
      off();
      check(options).catch(error => console.warn('[SALT-QA] check failed: ' + (error?.message ?? error)));
    });
    // After each warmup: compare the program count once per frame, right after the frame (a microtask
    // queued by a task), so the last frame before an idle stage counts too. Growth names the new
    // programs in one warning, a moment later so a burst of compiles gives one line.
    const late = call('qaLateCompiles');
    let count = -1, timer = null, task = null, queued = false;
    const fire = () => {
      timer = null;
      late().catch(error => console.warn('[SALT-QA] check failed: ' + (error?.message ?? error)));
    };
    const compare = () => {
      queued = false;
      if (!task) return;
      const n = stage.renderer.info.programs?.length ?? 0;
      if (n === count) return;
      const grew = n > count;
      count = n;
      if (grew && timer === null) timer = setTimeout(fire, 250);
    };
    const watch = () => {
      if (queued) return;
      queued = true;
      queueMicrotask(compare);
    };
    armed = () => {
      count = warm.programs?.size ?? 0;
      task ??= stage.use(watch);
    };
    stop = () => {
      off();
      if (timer !== null) clearTimeout(timer);
      timer = null; task?.(); task = null; armed = null;
    };
    stage.own({ dispose: () => stop?.() });
    if (warm.programs) armed();
  };
  let stop = null;
  guard(qa);
  return { guard, arm: () => armed?.(), stop: () => { stop?.(); stop = null; } };
}

/**
 * One-line complete cinematic Stage + LensPass + LensGlare + CameraShake + WeatherCycle + Sky +
 * PCFShadowMap DirectionalLight + HemisphereLight + FogExp2 + calibrated applyLook() setup!
 * Eliminates ~65 lines of boilerplate while exposing every underlying object as full escape hatches.
 *
 * mode:    'performance' | 'cinema' | 'cinema30' | 'eco'. Without it the Stage behaves as in 1.3.2.
 * shadows: true | false | 'cached' | 'cascade' | { mode, mapSize, half, refreshHz, follow }.
 */
export function createStageRig({
  canvas = null,
  look = 'overcast-studio',
  scale = 'human',
  air = false,
  sky = 'ground',
  ambient = 'hemi',
  envSunLobe = true,
  sort = null,
  cameraAzimuth = 14,
  fov = 42,
  minFps = 30,
  mode = null,
  maxPixels = 2073600,
  bloom = 0.14,
  lens: lensOpts = null,
  temporal = true,
  shadows = true,
  syncLights = true,
  exposeGlobals = true,
  qa = wantsQa()
} = {}) {
  const qaChecks = qaOptions(qa);
  // photoreal30 lights its diffuse ambient through IndirectLight alone (M2): without an explicit
  // ambient option it starts with ambient 'env', so the hemisphere light stays at 0.
  if (mode === 'photoreal30' && arguments[0]?.ambient === undefined) ambient = 'env';
  const el = canvas ?? globalThis.document?.querySelector?.('canvas') ?? null;
  if (!el) throw TypeError('createStageRig requires a canvas element');
  const scaleName = Object.hasOwn(STAGE_SCALES, scale) ? scale : 'human';
  const sp = STAGE_SCALES[scaleName];
  const shadowOptions = typeof shadows === 'object' && shadows ? { ...shadows }
    : { mode: typeof shadows === 'string' ? shadows : 'box' };
  shadowOptions.mode ??= 'box';
  const cascade = !!shadows && shadowOptions.mode === 'cascade';
  const aspect = (globalThis.innerWidth || 1920) / Math.max(1, globalThis.innerHeight || 1080);

  const camera = new PerspectiveCamera(fov, aspect, sp.near, sp.cameraFar);
  const stage = new Stage({
    canvas: el, camera, antialias: false, adaptive: true,
    minFps, maxPixels, measure: true, autoResize: true
  });
  stage.renderer.shadowMap.enabled = !!shadows;
  stage.renderer.shadowMap.type = PCFShadowMap;

  // Build Lighting & Three shadow bridge FIRST so optional volumetric air ('shafts'|'haze'|'mist') attaches cleanly to LensPass!
  const lighting = stage.own(new Lighting());
  let airObj = null;
  let shadowBridge = null, dummyDepth = null, dummyTarget = null, airWind = null;
  const shadowed = !!shadows && !cascade;
  if (air) {
    if (cascade) console.warn('Salt: sun shafts in the air need one shadow map. With shadows: "cascade" the air is lit without shadows.');
    const airCfg = typeof air === 'string' ? { mode: air } : { mode: 'shafts', ...air };
    const airMode = airCfg.mode ?? 'shafts';
    dummyDepth = stage.own(new DepthTexture(1, 1, UnsignedIntType));
    dummyDepth.compareFunction = LessEqualCompare;
    // A render target gives the stand-in real depth storage. An empty depth
    // texture does not match its shadow sampler and raises a GL error.
    dummyTarget = stage.own(new WebGLRenderTarget(1, 1, { depthTexture: dummyDepth, generateMipmaps: false }));
    shadowBridge = {
      uniforms: {
        saltShadowVP: { value: new Matrix4() },
        saltDepth: { value: dummyDepth },
        // Zero until the first shadow map exists.
        saltShadowPower: { value: 0 }
      }
    };
    if (airMode === 'mist') {
      // Mist drifts a little on its own. The wind of the weather comes on top.
      airWind = { x: airCfg.wind?.[0] ?? 0.3, z: airCfg.wind?.[1] ?? 0.1 };
      // MistLayer reads its shadow map from the uniforms of the light.
      airObj = stage.own(new MistLayer({
        lighting: { uniforms: { ...lighting.uniforms, ...shadowBridge.uniforms } },
        shadow: shadowed,
        floor: airCfg.floor ?? airCfg.base ?? 0,
        height: airCfg.height ?? 4.5,
        density: airCfg.density ?? 0.055,
        shafts: airCfg.shafts ?? 0.65,
        start: airCfg.start ?? airCfg.near ?? 2,
        range: airCfg.range ?? airCfg.far ?? Math.min(sp.shadowBox * 2.2, 120)
      }));
    } else {
      const isShafts = airMode === 'shafts';
      airObj = stage.own(new Atmosphere({
        lighting,
        shadow: isShafts && shadowed ? shadowBridge : null,
        flame: 0,
        smoke: 0,
        density: airCfg.density ?? (isShafts ? 0.020 : 0.014),
        shafts: airCfg.shafts ?? (isShafts ? 0.42 : 0),
        diffuse: airCfg.diffuse ?? (isShafts ? 0.08 : 0.12),
        forward: airCfg.forward ?? 0.52,
        range: airCfg.range ?? Math.min(sp.shadowBox * 1.5, 78)
      }));
    }
  }

  const lens = stage.own(new LensPass(stage.renderer, {
    hdr: true, packed: true, bloom, threshold: 0.94,
    atmosphere: airObj,
    ...(temporal ? { temporal: { history: 0.88, jitter: 1, compact: true } } : { temporal: false }),
    ...(typeof lensOpts === 'object' && lensOpts ? lensOpts : {})
  }));
  stage.pass = lens;
  // Height fog lives in the final pass of the lens (when the lens has it). Vista turns it on.
  let heightFogFollowsFog = true;
  let syncedHeightFog = null;
  if (sp.heightFog && lens.heightFog) lens.heightFog.enabled = true;
  const glare = stage.own(new LensGlare({ maxLights: 2 }).attach(lens));
  const sunGlare = { direction: new Vector3(0.4, 0.6, 0.6).normalize(), color: 0xffe4be, intensity: 2.6 };
  const shake = new CameraShake({ maxOffset: 0.2, maxRoll: 1.5, decay: 2.6 });
  const clock = stage.clock = new WorldClock();
  const mirrors = markMirrors(mirrorsFor(stage));

  const weather = new WeatherCycle({
    duration: 120,
    keys: [{ at: 0, hour: 14.2, cloud: 0.35 }, { at: 0.6, hour: 17.6, cloud: 0.24 }]
  });
  const fog = new FogExp2(0xc9d0d6, 0.0022 * sp.fogMul);
  const hemi = new HemisphereLight(0xffffff, 0xa8a096, ambient === 'env' ? 0 : 0.75);
  // With ambient 'env' the environment alone lights the ambient; no sync, look or blend touches the hemi.
  const syncedHemi = ambient === 'env' ? null : hemi;
  const sun = cascade ? makeSunLight({ color: 0xffffff, intensity: 3, range: shadowOptions.range ?? sp.shadowBox * 5 })
    : new DirectionalLight(0xffffff, 3.0);
  let autoSyncLights = !!syncLights;
  // Registered before the light rig, so a blend is part of the light of the same frame.
  const mood = stage.own(new Mood(stage, {
    weather, lens, fog, hemi: syncedHemi, sun, cameraAzimuth, fogScale: sp.fogMul,
    look: (name, opts) => applyPreset(name, opts), autoLights: () => autoSyncLights, mirrors: () => mirrors
  }));
  // Enable ShadowToe + generous nocturnal ceiling so art-directed night looks (sodium-industrial, midnight-cyan) keep rich contrast!
  const rig = directLighting(stage, {
    light: lighting, intent: 'natural', weather, lens, env: envSunLobe === false ? { envSunLobe: false } : true,
    scheduler: false, toe: true, maxExposure: 2.2
  });
  mood.rig = rig;
  const skyMode = sky;
  const skyMesh = stage.own(rig.light.sky());
  skyMesh.userData.noWarp = true;
  skyMesh.userData.noSwap = true;
  skyMesh.userData.saltSky = true;
  stage.scene.add(skyMesh);

  sun.castShadow = !!shadows;
  if (!cascade) {
    sun.shadow.mapSize.set(2048, 2048);
    sun.shadow.camera.left = -sp.shadowBox; sun.shadow.camera.right = sp.shadowBox;
    sun.shadow.camera.top = sp.shadowBox; sun.shadow.camera.bottom = -sp.shadowBox;
    sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.03;
  }
  if (!(sp.heightFog && lens.heightFog?.enabled)) stage.scene.fog = fog;
  stage.scene.add(sun, hemi);
  // The Stage keeps the sort, so a depth prepass gives it back to the main pass.
  if (sort === 'front') { stage.renderer.setOpaqueSort(frontToBack); stage.opaqueSort = frontToBack; }
  if (sun.target) stage.scene.add(sun.target);
  const shadowRig = stage.own(new ShadowRig(stage, sun, {
    mode: shadowOptions.mode, half: sp.shadowBox, distance: sp.lightDist, refreshHz: shadowOptions.refreshHz ?? 0
  }));
  if (shadowOptions.mapSize) shadowRig.setMapSize(shadowOptions.mapSize);
  if (shadowOptions.follow || shadowOptions.half) {
    shadowRig.follow(shadowOptions.follow === true ? camera : shadowOptions.follow || null, { half: shadowOptions.half });
  }

  let currentLook = null;
  const applyPreset = (name, opts = {}) => {
    const { key, ...values } = applyLook(name, { rig, lens, fog, weather, hemi: syncedHemi, cameraAzimuth, ...opts });
    fog.density *= sp.fogMul;
    // The scales stay editable on rig.look and follow a running mood.
    mood.sunScale = values.sunScale;
    mood.hemiScale = syncedHemi ? values.hemiScale : 0;
    currentLook = Object.defineProperties({ key, ...values }, {
      sunScale: { enumerable: true, configurable: true, get: () => mood.sunScale, set: v => { mood.sunScale = v; } },
      hemiScale: { enumerable: true, configurable: true, get: () => mood.hemiScale, set: v => { mood.hemiScale = v; } }
    });
    return currentLook;
  };
  const setLook = (name, opts = {}) => {
    mood.stop();
    const applied = applyPreset(name, opts);
    mood._direct(applied.key);
    mirrors.invalidate();
    return applied;
  };
  const setSunSide = (side = 'side-left', hour = null) => {
    const h = Number.isFinite(hour) ? hour : (weather.keys?.[0]?.hour ?? currentLook?.hour ?? 15.5);
    if (Number.isFinite(hour) && weather.keys?.length) weather.keys[0].hour = hour;
    weather.yaw = yawForSun({ cameraAzimuth, side, hour: h });
    weather.sample(0);
    rig.setWeatherTime?.(0);
    mood._releaseSun();
    mirrors.invalidate();
    return { side, hour: h, yaw: weather.yaw };
  };
  setLook(look);
  if (heightFogFollowsFog && lens.heightFog?.enabled && lens.heightFog.color?.isColor && fog.color) {
    lens.heightFog.color.copy(fog.color);
    syncedHeightFog = fog.color.clone();
  }

  let dummyReady = false;
  const primeDummy = () => {
    if (!dummyTarget || dummyReady) return;
    dummyReady = true;
    const r = stage.renderer, target = r.getRenderTarget(), face = r.getActiveCubeFace(), mip = r.getActiveMipmapLevel();
    r.setRenderTarget(dummyTarget);
    r.clearDepth();
    r.setRenderTarget(target, face, mip);
  };
  if (dummyTarget) {
    // A restored context starts without the storage.
    const renew = () => { dummyReady = false; };
    stage.canvas?.addEventListener?.('webglcontextrestored', renew);
    stage.own({ dispose: () => stage.canvas?.removeEventListener?.('webglcontextrestored', renew) });
  }

  const tmpLookCol = new Color(), airDrift = { x: 0, z: 0 }, sunWay = new Vector3();
  const fitShadows = (objects = null, options) => shadowRig.fit(objects, options);

  stage.use((st, dt) => {
    const time = Number.isFinite(st?.time) ? st.time : 0;
    const safeDt = Math.max(0, Math.min(Number.isFinite(dt) && dt > 0 ? dt : 1 / 60, 0.1));
    if (autoSyncLights) {
      syncThreeLights(rig, { sun, hemi: syncedHemi, fog, glare: sunGlare }, {
        distance: shadowRig.distance,
        sunScale: mood.sunScale,
        hemiScale: mood.hemiScale
      });
    }
    mood.sync();
    shadowRig.update(st);
    // The lens lights its height fog and contact shadows with the sun of this frame: world direction
    // towards the sun, and linear color times intensity.
    if (lens.sunDirection?.isVector3) {
      sunWay.copy(sun.position);
      if (sun.target) sunWay.sub(sun.target.position);
      if (sunWay.lengthSq() > 1e-12) lens.sunDirection.copy(sunWay.normalize());
    }
    if (lens.sunColor?.isColor) lens.sunColor.copy(sun.color).multiplyScalar(sun.intensity);
    if (heightFogFollowsFog && lens.heightFog?.enabled && lens.heightFog.color?.isColor && fog.color) {
      if (syncedHeightFog && !lens.heightFog.color.equals(syncedHeightFog)) {
        heightFogFollowsFog = false;
      } else {
        lens.heightFog.color.copy(fog.color);
        (syncedHeightFog ??= new Color()).copy(fog.color);
      }
    }
    if (skyMode === 'full' && lighting.uniforms?.saltGround && lighting.uniforms?.saltHorizon) {
      lighting.uniforms.saltGround.value.copy(lighting.uniforms.saltHorizon.value);
    }
    if (airObj) {
      if (typeof airObj.seek === 'function') airObj.seek(time);
      else if (typeof airObj.update === 'function') {
        const flow = lighting.uniforms.saltWind.value;
        airDrift.x = flow.x + airWind.x;
        airDrift.z = flow.z + airWind.z;
        airObj.update(safeDt, airDrift);
      }
      if (airObj.uniforms?.hazeColor && fog.color) {
        tmpLookCol.copy(fog.color).multiplyScalar(0.32);
        airObj.uniforms.hazeColor.value.copy(tmpLookCol);
      }
      const map = shadowed ? sun.shadow.map : null;
      shadowBridge.uniforms.saltShadowPower.value = map && sun.castShadow ? sun.shadow.intensity : 0;
      if (shadowed && !map) {
        primeDummy();
        shadowBridge.uniforms.saltDepth.value = dummyDepth;
      }
      if (map) {
        const depth = map.depthTexture;
        if (depth) {
          if (!depth.compareFunction) { depth.compareFunction = LessEqualCompare; depth.needsUpdate = true; }
          shadowBridge.uniforms.saltDepth.value = depth;
        }
        sun.shadow.camera.updateMatrixWorld();
        shadowBridge.uniforms.saltShadowVP.value.multiplyMatrices(
          sun.shadow.camera.projectionMatrix,
          sun.shadow.camera.matrixWorldInverse
        );
      }
    }
  });

  const modes = stageModes(stage, { mode });
  stage.own(modes);
  wireModes(modes, { lens, mirrors, camera, air: airObj });

  // Programs linked by the last warmup, so shaderHealth() can report what compiled after it.
  const warm = { programs: null, reported: null };
  let qaHooks = null;
  const environment = environmentOf(stage, rig.environment);
  const warmup = makeWarmup(stage, {
    camera: () => camera, lens: () => lens, environment: () => rig.environment, modes: () => modes,
    shadows: () => !!shadows, before: primeDummy, warm, after: () => qaHooks?.arm()
  });

  const handle = {
    stage,
    scene: stage.scene,
    camera,
    /** mode() returns the current render mode, mode(name) selects one. */
    mode(name) {
      if (name === undefined) return modes.name;
      modes.set(name);
      return handle;
    },
    /** The current render mode as a property. */
    get modeName() { return modes.name; },
    modes,
    mood,
    clock,
    shadows: shadowRig,
    mirrors,
    lens,
    glare,
    sunGlare,
    shake,
    weather,
    rig,
    lighting,
    /** The environment map of the light rig: sky, follow(dome), update(), paused. */
    environment,
    air: airObj,
    sky: skyMesh,
    sun,
    hemi,
    fog,
    get autoSyncLights() { return autoSyncLights; },
    set autoSyncLights(v) { autoSyncLights = !!v; },
    get look() { return currentLook; },
    applyLook: setLook,
    setSunSide,
    fitShadows,
    warmup,
    /** Budget events of the Stage: every step down or up of the render mode. Returns the remover. */
    onBudget(fn) { return budgetListener(stage, handle.modes, fn); },
    start(onFrame) {
      return stage.start((dt, t) => {
        onFrame?.(dt, t);
        shake.apply(camera, dt);
        glare.update(camera, [sunGlare], dt);
      });
    },
    /** Name and numbers of the world scale. */
    scale: Object.freeze({ name: scaleName, ...sp }),
    /** The lens height fog takes the color of the fog of each look. Off after you set its color yourself. */
    get heightFogFollowsFog() { return heightFogFollowsFog; },
    set heightFogFollowsFog(v) { heightFogFollowsFog = !!v; if (heightFogFollowsFog) syncedHeightFog = null; },
    /**
     * A still through the LensPass, so bloom, exposure, grade, vignette and world grades match the live
     * picture. Multi-sample: samples jittered views, aperture/focus for a real lens blur. Resolves with
     * the capturePhoto() result, or the writePhoto() result when sink is given.
     */
    photo: rigPhoto(stage, () => lens),
    dispose() { stage.dispose(); }
  };
  qaHooks = inspectable(handle, stage, warm, qaChecks);
  // M5: the photoreal audit loads on first call, so it costs nothing at startup.
  handle.auditPhotoreal = options => import('./photoreal-audit.js').then(module => module.auditPhotoreal(handle, options));
  (rigs ??= new WeakMap()).set(stage, handle);
  if (exposeGlobals && typeof globalThis.window === 'object') {
    globalThis.window.__saltStage = stage;
    globalThis.window.__saltApplyLook = setLook;
    globalThis.window.__saltSetSunSide = setSunSide;
    globalThis.window.__saltRig = handle;
  }
  return handle;
}

const isLens = v => typeof v?.render === 'function' && typeof v?.warmup === 'function' && typeof v?.resize === 'function';
const lensLike = v => v instanceof LensPass || (isLens(v) && typeof v.addOverlay === 'function');
const ATTACH_KEYS = /* @__PURE__ */ new Set(['lens', 'sun', 'hemi', 'fog', 'rig', 'environment', 'modes', 'mode', 'qa', 'exposeGlobals']);

/**
 * The rig handle for a Stage the project built itself (for example a game with its own lights and
 * passes): the same inspection, warmup, photo, render-mode and budget members as createStageRig(),
 * with null for what the project does not have. It builds no lights. It builds a LensPass only with
 * lens: true and render modes only with modes: true. A second call on the same Stage returns the same
 * handle (after taking the references it names); a Stage from createStageRig() returns that rig.
 */
export function attachRig(stage, options = {}) {
  if (!stage?.renderer || !stage.scene?.isScene || typeof stage.use !== 'function' || typeof stage.own !== 'function') {
    throw TypeError('attachRig() expects a Salt Stage');
  }
  if (options === null || typeof options !== 'object' || Array.isArray(options)) throw TypeError('attachRig() options must be an object');
  for (const key of Object.keys(options)) if (!ATTACH_KEYS.has(key)) throw TypeError(`attachRig(): unknown option ${key}`);
  if (stage.disposed) throw Error('attachRig(): the Stage is disposed');
  const known = rigs?.get(stage);
  if (known) return known._attach ? known._attach(options) : known;

  const state = { lens: null, sun: null, hemi: null, fog: undefined, rig: null, environment: null, modes: null };
  const mirrors = markMirrors(mirrorsFor(stage));
  const warm = { programs: null, reported: null };
  let hooks = null;
  const take = ({ lens, sun, hemi, fog, rig, environment, modes, mode, qa, exposeGlobals = false }) => {
    if (lens !== undefined && lens !== null && lens !== true && !isLens(lens)) throw TypeError('attachRig(): lens must be a LensPass, true or null');
    if (sun !== undefined && sun !== null && !sun?.isLight) throw TypeError('attachRig(): sun must be a light or null');
    if (hemi !== undefined && hemi !== null && !hemi?.isHemisphereLight) throw TypeError('attachRig(): hemi must be a HemisphereLight or null');
    if (fog !== undefined && fog !== null && !fog?.isFog && !fog?.isFogExp2) throw TypeError('attachRig(): fog must be a Fog, FogExp2 or null');
    if (rig !== undefined && rig !== null && typeof rig !== 'object') throw TypeError('attachRig(): rig must be a light rig or null');
    if (environment !== undefined && environment !== null && typeof environment?.update !== 'function') {
      throw TypeError('attachRig(): environment must be a syncThreeEnvironment() controller or null');
    }
    if (modes !== undefined && modes !== null && modes !== true && modes !== false && typeof modes?.set !== 'function') {
      throw TypeError('attachRig(): modes must be RenderModes, true or null');
    }
    if (mode !== undefined && mode !== null && mode !== 'default' && modePlan(mode) === undefined) throw RangeError(`attachRig(): unknown mode ${mode}`);
    // A mode needs render modes: the ones named here, built here, or already on the Stage.
    const hasModes = modes === true || (modes !== undefined && modes !== false ? !!(modes ?? stage.modes) : !!(state.modes ?? stage.modes));
    if (mode !== undefined && mode !== null && mode !== 'default' && !hasModes) {
      throw Error(`attachRig(): mode ${mode} needs render modes. Add modes: true.`);
    }
    const checks = qaOptions(qa);
    if (lens === true) {
      if (!state.lens) {
        // A LensPass already installed counts; otherwise one is built and owned by the Stage.
        if (lensLike(stage.pass)) state.lens = stage.pass;
        else {
          state.lens = stage.own(new LensPass(stage.renderer, { hdr: true, packed: true }));
          // The Stage resizes its pass only when its size changes, so the new lens starts at the current size.
          const { x, y } = stage.dimensions ?? {};
          if (x > 0 && y > 0) state.lens.resize(x, y);
          stage.pass ??= state.lens;
        }
      }
    } else if (lens !== undefined) state.lens = lens;
    if (sun !== undefined) state.sun = sun;
    if (hemi !== undefined) state.hemi = hemi;
    if (fog !== undefined) state.fog = fog;
    if (rig !== undefined) state.rig = rig;
    if (environment !== undefined || rig !== undefined) {
      const controller = environment !== undefined ? environment : rig?.environment ?? null;
      if (controller !== (state.environment?.controller ?? null)) state.environment = environmentOf(stage, controller);
    }
    if (modes === true) {
      if (!state.modes && !stage.modes) {
        state.modes = stage.own(stageModes(stage, { mode: mode === 'default' ? null : mode ?? null }));
        wireModes(state.modes, { lens: state.lens, mirrors, camera: stage.camera });
      } else if (mode !== undefined) (state.modes ?? stage.modes).set(mode ?? 'default');
    } else {
      if (modes !== undefined && modes !== false) state.modes = modes;
      if (mode !== undefined && handle.modes) handle.modes.set(mode ?? 'default');
    }
    hooks?.guard(checks);
    if (exposeGlobals && typeof globalThis.window === 'object') {
      globalThis.window.__saltStage = stage;
      globalThis.window.__saltRig = handle;
    }
    return handle;
  };
  const handle = {
    get stage() { return stage; },
    get scene() { return stage.scene; },
    get camera() { return stage.camera; },
    /** The LensPass of the project, or null. */
    get lens() { return state.lens; },
    get sun() { return state.sun; },
    get hemi() { return state.hemi; },
    /** The fog given to attachRig(), else the fog of the scene, or null. */
    get fog() { return state.fog === undefined ? stage.scene.fog ?? null : state.fog; },
    /** The light rig given to attachRig(), or null. */
    get rig() { return state.rig; },
    get modes() { return state.modes ?? stage.modes ?? null; },
    get modeName() { return handle.modes?.name ?? 'default'; },
    get environment() { return state.environment; },
    mirrors,
    sky: null,
    look: null,
    mood: null,
    weather: null,
    shadows: null,
    scale: null,
    mode(name) {
      const modes = handle.modes;
      if (name === undefined) return modes?.name ?? 'default';
      if (modes) modes.set(name);
      else if (name !== 'default') throw Error('This Stage has no render modes. attachRig(stage, { modes: true }) adds them.');
      return handle;
    },
    onBudget(fn) { return budgetListener(stage, handle.modes, fn); },
    warmup: makeWarmup(stage, {
      camera: () => stage.camera, lens: () => state.lens, environment: () => state.environment,
      modes: () => handle.modes, shadows: () => !!stage.renderer.shadowMap?.enabled, warm, after: () => hooks?.arm()
    }),
    photo: rigPhoto(stage, () => state.lens),
    /**
     * Remove the tasks attachRig() added (?qa=1 guards, environment follow). The Stage, the project's
     * objects and what lens: true or modes: true built stay. The next attachRig() builds a new handle.
     */
    detach() {
      if (rigs?.get(stage) !== handle) return false;
      rigs.delete(stage);
      hooks.stop();
      state.environment?.unfollow();
      return true;
    }
  };
  Object.defineProperty(handle, '_attach', { value: take });
  hooks = inspectable(handle, stage, warm, null);
  (rigs ??= new WeakMap()).set(stage, handle);
  if (options.lens === undefined && lensLike(stage.pass)) state.lens = stage.pass;
  if (options.qa === undefined) options = { ...options, qa: wantsQa() };
  return take(options);
}

/**
 * Drop-in reflective mirror floor (with optional alternate-reality layer 2 revealed ONLY in the reflection!).
 * Eliminates manual ShaderMaterial, epoch counters, exclusion lists and light.layers.enable() boilerplate.
 * The image refreshes refreshHz times per second and only while the floor is on screen. "only" limits it to some objects.
 */
export function makeMirrorFloor(stageOrRig, {
  size = [60, 60],
  y = 0,
  alternateLayer = 2,
  tint = 0.82,
  rainRings = 0,
  rippleScale = 0.65,
  width = 640,
  height = 360,
  hdr = false,
  refreshHz = 30,
  overscan = 1.15,
  only = null,
  lights = null
} = {}) {
  const stage = stageOrRig?.stage ?? stageOrRig;
  if (!stage?.scene || !stage?.use || !stage?.own) throw TypeError('makeMirrorFloor expects an active Stage or createStageRig() handle');
  const [w, h] = Array.isArray(size) ? size : [size, size];
  const geo = stage.own(new PlaneGeometry(w, h));
  const mesh = new Mesh(geo, null);
  mesh.name = 'SaltMirrorFloor';
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.y = y;

  const layersMask = alternateLayer ? ((1 << 0) | (1 << alternateLayer)) : (1 << 0);
  const planar = stage.own(new PlanarReflection({
    point: [0, y, 0],
    normal: [0, 1, 0],
    width,
    height,
    hdr,
    overscan,
    exclude: [mesh],
    layers: layersMask
  }));

  // Automatically enable alternateLayer on scene lights so layer-2 objects are fully lit in the reflection!
  if (alternateLayer) {
    const targetLights = Array.isArray(lights) ? lights : [];
    if (!targetLights.length) {
      stage.scene.traverse(obj => { if (obj.isLight) targetLights.push(obj); });
    }
    for (const l of targetLights) l.layers?.enable?.(alternateLayer);
  }

  const mat = stage.own(new ShaderMaterial({
    uniforms: {
      tRefl: planar.uniforms.planarView,
      uVP: planar.uniforms.planarVP,
      uTint: { value: tint },
      uTime: { value: 0 },
      uRainRings: { value: Math.max(0, Number(rainRings) || 0) },
      uRippleScale: { value: Math.max(0.1, Number(rippleScale) || 0.65) }
    },
    vertexShader: `uniform mat4 uVP;
varying vec4 vClip;
varying vec3 vWPos;
void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWPos = wp.xyz;
  vClip = uVP * wp;
  gl_Position = projectionMatrix * viewMatrix * wp;
}`,
    fragmentShader: `uniform sampler2D tRefl;
uniform float uTint, uTime, uRainRings, uRippleScale;
varying vec4 vClip;
varying vec3 vWPos;
float hash2(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
void main() {
  vec2 uv = vClip.xy / max(vClip.w, 0.0001) * 0.5 + 0.5;
  float ringHighlight = 0.0;
  if (uRainRings > 0.005) {
    vec2 p = vWPos.xz * uRippleScale;
    vec2 disp = vec2(0.0);
    for (int i = 0; i < 2; i++) {
      vec2 pp = p + vec2(float(i) * 0.47, float(i) * 0.71);
      vec2 cell = floor(pp);
      vec2 local = fract(pp) - 0.5;
      float h = hash2(cell + float(i) * 19.3);
      float ph = fract(uTime * (0.72 + h * 0.35) + h);
      float r = length(local);
      float front = r - ph * 0.48;
      float wave = sin(front * 52.0) * exp(-abs(front) * 20.0) * (1.0 - ph);
      disp += (r > 1e-4 ? local / r : vec2(0.0)) * wave;
      ringHighlight += max(0.0, wave) * 0.14;
    }
    uv += disp * (0.011 * uRainRings);
  }
  vec3 refl = texture2D(tRefl, clamp(uv, 0.002, 0.998)).rgb * uTint + vec3(ringHighlight * uRainRings);
  gl_FragColor = vec4(refl, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`
  }));
  mesh.material = mat;
  mesh.userData.noWarp = true;
  mesh.userData.noSwap = true;
  stage.scene.add(mesh);

  const mirror = scheduleReflection(stageOrRig, planar, mesh, { refreshHz, only });
  const unsub = stage.use(({ time }) => { mat.uniforms.uTime.value = time; });

  const handle = {
    mesh,
    planar,
    /** Schedule of the reflection: refreshHz, invalidate(), enabled. */
    mirror,
    material: mat,
    setRainRings(v) { mat.uniforms.uRainRings.value = Math.max(0, Number(v) || 0); return handle; },
    /** Add an Object3D exclusively to the reflected alternate-reality layer (invisible in main camera, lit in mirror!). */
    addAlternate(obj) {
      if (!obj?.traverse) return obj;
      if (alternateLayer) obj.traverse(ch => ch.layers.set(alternateLayer));
      stage.scene.add(obj);
      mirror.only?.add(obj);
      mirror.invalidate();
      return obj;
    },
    dispose() {
      unsub?.();
      mirror.remove();
      mesh.parent?.remove(mesh);
      planar.dispose();
      geo.dispose();
      mat.dispose();
    }
  };
  return handle;
}

/**
 * Drop-in live 3D Portal doorway into another Three.js Scene.
 * Automatically handles exit +Z orientation (so destination geometry along -Z works intuitively!),
 * shares stage.scene.environment (zero black metals!), draws a clean architectural bezel, and toggles cleanly via setOpen().
 */
export function makeDoorPortal(stageOrRig, {
  destination,
  size = [3.6, 5.4],
  position = [0, 2.7, -12],
  rotationY = 0,
  exitPosition = [0, 2.7, 0],
  exitYaw = Math.PI,
  frame = true,
  frameColor = 0x26292e,
  frameThickness = 0.24,
  width = 512,
  height = 768,
  hdr = true,
  refreshHz = 30,
  overscan = 1.12
} = {}) {
  const stage = stageOrRig?.stage ?? stageOrRig;
  if (!stage?.scene || !stage?.use || !stage?.own) throw TypeError('makeDoorPortal expects an active Stage or createStageRig() handle');
  if (!destination?.isScene) throw TypeError('makeDoorPortal requires a destination Three.js Scene');

  const [w, h] = Array.isArray(size) ? size : [size, size];
  if (!destination.environment && stage.scene.environment) {
    destination.environment = stage.scene.environment;
  }

  const exit = new Object3D();
  exit.position.set(exitPosition[0] ?? 0, exitPosition[1] ?? h * 0.5, exitPosition[2] ?? 0);
  exit.rotation.y = exitYaw;
  destination.add(exit);

  const portal = stage.own(new Portal({ exit, size: [w, h], width, height, hdr, overscan }));
  const group = new Group();
  group.name = 'SaltDoorPortal';
  group.position.set(position[0] ?? 0, position[1] ?? h * 0.5, position[2] ?? -12);
  group.rotation.y = rotationY;
  group.add(portal.entry);

  const frameOwned = [];
  if (frame) {
    const fMat = stage.own(new MeshStandardMaterial({ color: frameColor, roughness: 0.55, metalness: 0.45 }));
    const t = frameThickness;
    const d = t * 1.4;
    const topGeo = stage.own(new BoxGeometry(w + t * 2, t, d));
    const sideGeo = stage.own(new BoxGeometry(t, h, d));
    frameOwned.push(fMat, topGeo, sideGeo);
    const top = new Mesh(topGeo, fMat); top.position.y = h * 0.5 + t * 0.5;
    const left = new Mesh(sideGeo, fMat); left.position.x = -w * 0.5 - t * 0.5;
    const right = new Mesh(sideGeo, fMat); right.position.x = w * 0.5 + t * 0.5;
    for (const m of [top, left, right]) { m.castShadow = true; m.receiveShadow = true; group.add(m); }
  }
  stage.scene.add(group);

  const eye = new Vector3(), door = new Vector3();
  const mirror = mirrorsFor(stage).add({
    name: group.name, surface: portal.mesh, refreshHz, overscan,
    fresh: () => portal.ready,
    distance: camera => eye.setFromMatrixPosition(camera.matrixWorld).distanceTo(door.setFromMatrixPosition(portal.entry.matrixWorld)),
    capture({ renderer, scene, camera }, epoch) {
      if (!destination.environment && scene.environment) destination.environment = scene.environment;
      return portal.capture(renderer, destination, camera, epoch);
    }
  });

  let disposed = false;
  return {
    group,
    portal,
    exit,
    /** Schedule of the view through the door: refreshHz, invalidate(), enabled. */
    mirror,
    /** Cleanly open/hide the portal surface without leaving an opaque fallback box behind. */
    setOpen(open) {
      portal.enable(!!open);
      portal.entry.visible = !!open;
      mirror.enabled = !!open;
      mirror.invalidate();
      return this;
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      mirror.remove();
      group.parent?.remove(group);
      exit.parent?.remove(exit);
      portal.dispose();
      for (const r of frameOwned) r.dispose();
    }
  };
}

/**
 * Project ANY live secondary Three.js Camera (surveillance CCTV, reverse-angle mirror, top-down architectural diagram)
 * onto an in-world 3D architectural monitor / monolith screen with 0 render-target boilerplate!
 * The feed refreshes refreshHz times per second while the screen is in view. updateEvery counts frames instead.
 */
export function makeLiveCameraScreen(stageOrRig, feedCamera, {
  size = [4.8, 2.7],
  position = [0, 2.6, -6],
  rotationY = 0,
  width = 512,
  height = 288,
  frame = true,
  frameColor = 0x1d2026,
  frameThickness = 0.16,
  tint = 0xffffff,
  scanlines = 0.0,
  refreshHz = 30,
  updateEvery = null
} = {}) {
  const stage = stageOrRig?.stage ?? stageOrRig;
  if (!stage?.scene || !stage?.use || !stage?.own) throw TypeError('makeLiveCameraScreen expects a createStageRig() handle or Stage');
  if (!feedCamera?.isCamera) throw TypeError('makeLiveCameraScreen requires a Three.js Camera as feedCamera');

  const [w, h] = Array.isArray(size) ? size : [size, size * 0.5625];
  if (feedCamera.isPerspectiveCamera) {
    feedCamera.aspect = w / Math.max(0.01, h);
    feedCamera.updateProjectionMatrix();
  }

  const target = stage.own(new WebGLRenderTarget(width, height, {
    type: HalfFloatType,
    minFilter: LinearFilter,
    magFilter: LinearFilter,
    depthBuffer: true
  }));

  const group = new Group();
  group.name = 'SaltLiveCameraScreen';
  group.position.set(position[0] ?? 0, position[1] ?? 2.6, position[2] ?? -6);
  group.rotation.y = rotationY;

  const mat = stage.own(new ShaderMaterial({
    uniforms: {
      tFeed: { value: target.texture },
      uTint: { value: new Color(tint) },
      uScanlines: { value: Number(scanlines) || 0 },
      uResY: { value: height }
    },
    vertexShader: `varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: `
      uniform sampler2D tFeed;
      uniform vec3 uTint;
      uniform float uScanlines, uResY;
      varying vec2 vUv;
      void main() {
        vec3 col = texture2D(tFeed, vUv).rgb * uTint;
        if (uScanlines > 0.001) {
          float sl = 1.0 - uScanlines * (0.5 + 0.5 * sin(vUv.y * uResY * 3.14159));
          col *= sl;
        }
        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `
  }));
  const screenGeo = stage.own(new PlaneGeometry(w, h));
  const mesh = new Mesh(screenGeo, mat);
  mesh.name = 'SaltLiveCameraScreenSurface';
  mesh.userData.noSwap = true;
  group.add(mesh);

  const frameOwned = [];
  if (frame) {
    const fMat = stage.own(new MeshStandardMaterial({ color: frameColor, roughness: 0.7, metalness: 0.28 }));
    const t = frameThickness, d = Math.max(0.18, frameThickness * 1.4);
    const hGeo = stage.own(new BoxGeometry(w + t * 2, t, d));
    const vGeo = stage.own(new BoxGeometry(t, h, d));
    const backGeo = stage.own(new BoxGeometry(w + t * 2, h + t * 2, 0.08));
    frameOwned.push(fMat, hGeo, vGeo, backGeo);
    const top = new Mesh(hGeo, fMat); top.position.set(0, h * 0.5 + t * 0.5, -d * 0.2);
    const bot = new Mesh(hGeo, fMat); bot.position.set(0, -h * 0.5 - t * 0.5, -d * 0.2);
    const left = new Mesh(vGeo, fMat); left.position.set(-w * 0.5 - t * 0.5, 0, -d * 0.2);
    const right = new Mesh(vGeo, fMat); right.position.set(w * 0.5 + t * 0.5, 0, -d * 0.2);
    const back = new Mesh(backGeo, fMat); back.position.set(0, 0, -d * 0.6);
    for (const m of [top, bot, left, right, back]) { m.castShadow = true; m.receiveShadow = true; group.add(m); }
  }
  stage.scene.add(group);

  let activeCam = feedCamera;
  const mirror = mirrorsFor(stage).add({
    name: group.name, surface: mesh, independent: true, refreshHz,
    stride: updateEvery == null ? 0 : Math.max(1, Math.round(updateEvery)),
    capture({ renderer: r, scene }) {
      const before = r.getRenderTarget(), face = r.getActiveCubeFace?.() ?? 0, mip = r.getActiveMipmapLevel?.() ?? 0;
      const clear = r.autoClear, xr = r.xr?.enabled, visible = mesh.visible;
      const shadows = r.shadowMap.autoUpdate, pending = r.shadowMap.needsUpdate;
      mesh.visible = false;
      // A secondary view: main-view state (visibility buffer, prepass EQUAL depth) is off while it draws.
      beginCapture();
      try {
        // The feed uses the shadow maps of the main view. Drawing them again doubled their cost.
        r.shadowMap.autoUpdate = r.shadowMap.needsUpdate = false;
        r.autoClear = true;
        if (xr !== undefined) r.xr.enabled = false;
        activeCam.updateMatrixWorld?.();
        r.setRenderTarget(target);
        r.render(scene, activeCam);
      } finally {
        mesh.visible = visible;
        r.shadowMap.autoUpdate = shadows;
        if (pending) r.shadowMap.needsUpdate = true;
        r.autoClear = clear;
        if (xr !== undefined) r.xr.enabled = xr;
        r.setRenderTarget(before, face, mip);
        endCapture();
      }
    }
  });

  let disposed = false;
  const handle = {
    group,
    mesh,
    material: mat,
    target,
    /** Schedule of the feed: refreshHz, invalidate(), enabled. */
    mirror,
    get camera() { return activeCam; },
    setCamera(nextCam) {
      if (nextCam?.isCamera) {
        activeCam = nextCam;
        if (activeCam.isPerspectiveCamera) {
          activeCam.aspect = w / Math.max(0.01, h);
          activeCam.updateProjectionMatrix();
        }
        mirror.invalidate();
      }
      return handle;
    },
    setEnabled(flag) {
      if (mirror.enabled !== !!flag) mirror.invalidate();
      mirror.enabled = !!flag;
      return handle;
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      mirror.remove();
      group.removeFromParent();
      target.dispose();
      mat.dispose();
      screenGeo.dispose();
      for (const r of frameOwned) r.dispose();
    }
  };
  stage.own(handle);
  return handle;
}
