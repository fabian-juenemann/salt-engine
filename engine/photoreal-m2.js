// The M2 light pipeline of photoreal30 in one call: photographic output, SoftGlow, a SkyLUT sky with
// RGB aerial perspective, split sun shadows, the half-resolution visibility buffer, one exclusive
// diffuse indirect path, the subject-weighted meter and a visibility ladder slot below the
// resolution governor. Everything it changes, dispose() gives back (the render mode included), except
// the photographic output, which stays on the lens. While the buffer runs, the lens AO and contact
// shadow passes are off: the buffer already carries both.
//
// Frame order (LensPass.setPipeline): sky.update -> prepass -> pyramid -> shadows.update ->
// vis.render -> sky pass -> main pass (EQUAL + indirect + vis) -> aerial and SoftGlow ->
// photographic output. passMs buckets: prepass, shadows, vis, sky, scene, post.
//
// M3 (Stage 3, opt-in): probes (box-projected GGX probe atlas, baked a slice per frame), ssr
// (half-resolution Hi-Z reflections after vis, passMs.ssr, ladder slot 'ssr' above 'vis') and taau
// (temporal upscaler instead of TAA and EASU, passMs.taau). Material order of the indirect specular:
// probe atlas, then SSR (mix by confidence), then RE_IndirectSpecular with the visibility buffer's SO.
import { photographicOutput } from './photographic.js';
import { SoftGlow } from './soft-glow.js';
import { createSkyLUT } from './sky-lut.js';
import { createSunShadows } from './sun-shadows.js';
import { createVisBuffer, VIS_QUALITY } from './vis-buffer.js';
import { createIndirectLight } from './indirect.js';
import { applyPhotometry } from './photometry.js';
import { prepassReason, prepassObjectReason } from './prepass.js';
import { registerCaptureGuard } from './capture-scope.js';
import { createSSR, SSR_QUALITY } from './ssr.js';
import { createTAAU } from './taau.js';
import { createProbeAtlas } from './probe-atlas.js';
import { applyPhotorealMaterial, createDecals, DecalSystem, setAutoLodBias, autoLodBias } from './photoreal-material.js';
import { applyRainFilm } from './rain.js';
import { applySnowGraft } from './surface-detail.js';
import { LampAirlight, createLampAirlight } from './atmosphere.js';
import { AutoColorBounce, createAutoColorBounce } from './bounce-light.js';
import { ActorShading, createActorShading, actorClassOf, ACTOR_SHADING_ID } from './actor-shading.js';
import { FoliageLight, createFoliageLight, isFoliageMaterial, FOLIAGE_LIGHT_ID } from './foliage-light.js';
import { bindPhotorealImpostor } from './flora/vendor/impostor.js';
const IMPOSTOR_BIND_ID = 'salt-impostor-photoreal-v1';

const KEYS = new Set([
  'scene', 'sky', 'env', 'shadows', 'vis', 'glow', 'output', 'clouds', 'water', 'subject', 'subjectWeight',
  'lift', 'photometry', 'fog', 'apply', 'ladder', 'mode', 'ssr', 'taau', 'probes',
  'armHook', 'decals', 'rainFilm', 'snow', 'lampAirlight', 'autoBounce', 'refraction', 'actorShading', 'foliageLight', 'impostors'
]);

/** M3 material and weather options of createPhotorealPipeline (Stage 3B), all off by default. */
export const PHOTOREAL_M3_MATERIAL_KEYS = Object.freeze(['armHook', 'decals', 'rainFilm', 'snow', 'lampAirlight', 'autoBounce']);
// A material opts out of a pipeline graft with userData.saltWeather === false (rain film and snow).
const weatherOk = material => material.userData?.saltWeather !== false;
// The photoreal core (ARM, LOD bias, POM) goes on Track B PBR materials: loadPBR marks them.
const pbrOf = material => !!(material.userData?.saltArmMap || material.userData?.saltPbrId);
// A graft handle as a pipeline hook entry: { id, remove }.
const entry = (handle, id = handle.id) => ({ id, remove: () => handle.dispose() });

/** Ladder of the reflections: the governor steps it down before the visibility buffer. */
export const PHOTOREAL_M3_SSR_LADDER = Object.freeze(['high', 'medium', 'off']);

export const PHOTOREAL_M2_DEFAULTS = Object.freeze({
  subjectWeight: 0.6, lift: 0.5, fog: 'aerial', ladder: Object.freeze(['high', 'medium', 'low'])
});

const materialsOf = mesh => Array.isArray(mesh.material) ? mesh.material : mesh.material ? [mesh.material] : [];
const reasonOf = error => String(error?.message ?? error);

/**
 * Install the M2 pipeline on a rig (createStageRig) in photoreal30. options:
 * scene (default rig.scene), sky (SkyLUT options, a SkyLUT, or false), env (an EnvLight that feeds
 * the indirect light instead of the sky), shadows (SunShadows options or false), vis (VisBuffer
 * options or false), glow (default true), output (default true: photographicOutput(); or a
 * LensOutput, or false), clouds (a cloud layer: no sky pass, its horizon follows env or sky),
 * water (handles with setAerial), subject (Object3D or Vector3 for the meter), subjectWeight
 * (default 0.6), lift (subject separation lift in stops, default 0.5, 0 off), photometry (an
 * EV100, a preset name, a camera or a Photometry for applyPhotometry), fog ('aerial' removes
 * scene.fog while installed, 'keep' leaves it), apply (default true: hook the scene's materials),
 * ladder (visibility quality steps, default high, medium, low; false for none), mode (default
 * true: switch the rig to photoreal30). M3, all off by default: probes (a ProbeAtlas, or its options;
 * slots via pipeline.probes.setSlot), ssr (SSR options, needs the lens prepass and pyramid) and taau
 * (TAAU settings; the snapshot marker joins the scene). false or absent keeps the M2 pipeline exactly.
 */
// The live pipeline of each rig, for auditPhotoreal(rig) (photoreal-audit.js). Internal: not re-exported by photoreal30.
const PIPELINES = new WeakMap();

/** The last undisposed pipeline created on a rig, or null. */
export function photorealPipelineOf(rig) {
  const pipeline = rig && typeof rig === 'object' ? PIPELINES.get(rig) : undefined;
  return pipeline && !pipeline.disposed ? pipeline : null;
}

export function createPhotorealPipeline(rig, options = {}) {
  if (!rig?.stage || !rig.lens || typeof rig.modes?.ladderSlot !== 'function') {
    throw TypeError('createPhotorealPipeline expects a stage rig with a lens (createStageRig)');
  }
  if (options === null || typeof options !== 'object') throw TypeError('Expected pipeline options');
  for (const key of Object.keys(options)) if (!KEYS.has(key)) throw TypeError(`createPhotorealPipeline: unknown option "${key}"`);
  const o = { ...PHOTOREAL_M2_DEFAULTS, glow: true, output: true, shadows: {}, vis: {}, sky: {}, apply: true, mode: true,
    ssr: false, taau: false, probes: false, armHook: false, decals: false, rainFilm: false, snow: false,
    lampAirlight: false, autoBounce: false, refraction: true, actorShading: false, foliageLight: false, impostors: true, ...options };
  if (typeof o.impostors !== 'boolean') throw TypeError('createPhotorealPipeline: impostors must be a boolean');
  for (const key of ['ssr', 'taau', 'probes', ...PHOTOREAL_M3_MATERIAL_KEYS, 'refraction', 'actorShading', 'foliageLight']) {
    const v = o[key], flag = typeof v === 'boolean' && (v === false || key !== 'ssr' && key !== 'taau' && key !== 'probes');
    if (!flag && v != null && typeof v !== 'object') throw TypeError(`createPhotorealPipeline: ${key} must be options, an instance or false`);
  }
  if (o.ssr && o.ssr.quality !== undefined && !Object.hasOwn(SSR_QUALITY, o.ssr.quality)) {
    throw RangeError(`createPhotorealPipeline: ssr quality must be one of ${Object.keys(SSR_QUALITY).join(', ')}`);
  }
  if (o.fog !== 'aerial' && o.fog !== 'keep') throw RangeError("createPhotorealPipeline: fog must be 'aerial' or 'keep'");
  if (!(o.lift >= 0 && o.lift <= 2)) throw RangeError('createPhotorealPipeline: lift must be in [0, 2] stops');
  if (!(o.subjectWeight >= 0 && o.subjectWeight <= 1)) throw RangeError('createPhotorealPipeline: subjectWeight must be in [0, 1]');
  if (o.ladder !== false && !(Array.isArray(o.ladder) && o.ladder.length >= 2)) throw TypeError('createPhotorealPipeline: ladder needs two steps or false');
  // Everything is checked before the first change, so a bad option leaves the rig untouched.
  if (o.ladder) for (const step of o.ladder) {
    if (!Object.hasOwn(VIS_QUALITY, step)) throw RangeError(`createPhotorealPipeline: ladder step "${step}" is not one of ${Object.keys(VIS_QUALITY).join(', ')}`);
  }
  if (o.clouds && typeof o.clouds.setHorizon !== 'function') throw TypeError('createPhotorealPipeline: clouds needs setHorizon (createCloudLayer)');
  if (o.water != null && typeof o.water[Symbol.iterator] !== 'function') throw TypeError('createPhotorealPipeline: water must be a list of water handles');
  const waters = o.water ? [...o.water] : [];
  for (const water of waters) if (typeof water?.setAerial !== 'function') throw TypeError('createPhotorealPipeline: water handles need setAerial');

  const { stage, lens, modes } = rig, renderer = stage.renderer, scene = o.scene ?? rig.scene;
  const reasons = [], undo = [];
  const state = {
    rig, scene, lens, sky: null, ownSky: false, shadows: null, vis: null, indirect: null, glow: null,
    output: null, ladder: null, handles: new Map(), skipped: [], disposed: false,
    ssr: null, taau: null, marker: null, probes: null, ownProbes: false, ssrLadder: null,
    decals: null, ownDecals: false, rainFilms: [], weatherTime: 0, refracting: [],
    lamps: null, ownLamps: false, bounce: null, ownBounce: false, actors: null, ownActors: false, foliage: null, ownFoliage: false
  };

  try {
    if (o.mode && rig.modeName !== 'photoreal30') {
      const prevMode = rig.modeName;
      rig.mode('photoreal30');
      undo.push(() => { if (rig.modeName === 'photoreal30') rig.mode(prevMode); });
    }
    if (o.mode) for (const reason of modes.photorealReasons ?? []) reasons.push(`photoreal30: ${reason}`);

    // Output first: setOutput() refuses a final pass that SoftGlow has patched.
    if (o.output) {
      if (lens.output) {
        // Built with createStageRig({ lens: { output } }): keep it unless it is an SDR or presenting one.
        if (lens.output.usesSDRShader || lens.output.present !== undefined) reasons.push('output: the lens has an SDR or presenting output');
        else state.output = lens.output;
        if (o.output !== true && o.output !== lens.output) reasons.push('output: the lens already has an output; the given one is not used');
      } else {
        // In place: the rig's LensGlare and ShadowToe patches stay.
        try { lens.setOutput(o.output === true ? photographicOutput() : o.output); state.output = lens.output; }
        catch (error) { reasons.push(`output: ${reasonOf(error)}`); }
      }
    }
    if (o.glow) {
      try { state.glow = new SoftGlow(typeof o.glow === 'object' ? o.glow : undefined).attach(lens); undo.push(() => state.glow.detach()); }
      catch (error) { reasons.push(`glow: ${reasonOf(error)}`); }
    }

    if (o.sky) {
      const given = typeof o.sky.renderSky === 'function';
      state.sky = given ? o.sky : createSkyLUT(renderer, o.sky);
      state.ownSky = !given;
      if (rig.sun) state.sky.setSun(rig.sun);
    }
    const sky = state.sky;

    if (o.shadows) {
      state.shadows = createSunShadows(renderer, o.shadows);
      // The split shadows replace Three's sun shadow map (one unit less per lit material).
      if (rig.sun?.castShadow) {
        const sun = rig.sun;
        sun.castShadow = false;
        undo.push(() => { sun.castShadow = true; });
      }
    }
    if (o.vis) {
      if (!lens.prepass || !lens.pyramid) reasons.push('vis: the lens has no prepass and depth pyramid (photoreal30 on an hdr lens)');
      else {
        state.vis = createVisBuffer(renderer, { ...o.vis, prepass: lens.prepass, pyramid: lens.pyramid, shadows: state.shadows, lens });
        // The buffer carries GTAO and contact shadows into the materials: the lens post passes would add them twice.
        const ao = lens.ao?.enabled, contact = lens.contactShadows?.enabled;
        if (lens.ao) lens.ao.enabled = false;
        if (lens.contactShadows) lens.contactShadows.enabled = false;
        undo.push(() => {
          if (lens.ao && ao !== undefined) lens.ao.enabled = ao;
          if (lens.contactShadows && contact !== undefined) lens.contactShadows.enabled = contact;
        });
      }
    }

    if (o.ssr) {
      if (!lens.prepass || !lens.pyramid) reasons.push('ssr: the lens has no prepass and depth pyramid (photoreal30 on an hdr lens)');
      else state.ssr = createSSR(renderer, { ...o.ssr, prepass: lens.prepass, pyramid: lens.pyramid });
    }
    if (o.taau) {
      if (!lens.prepass || !lens.enlarges) reasons.push('taau: the lens needs a prepass and its own final pass');
      else {
        const out = stage.output?.x > 0 && stage.output?.y > 0 ? stage.output : stage.dimensions;
        const ow = out?.x > 0 ? out.x : lens.main.width, oh = out?.y > 0 ? out.y : lens.main.height;
        const taau = state.taau = createTAAU(renderer, { ...o.taau, outputSize: [ow, oh], internalSize: [lens.main.width, lens.main.height] });
        // The marker copies the opaque image before the transparents (the reactive mask of the resolve).
        const marker = state.marker = taau.createMarker();
        scene.add(marker);
        undo.push(() => { marker.removeFromParent(); marker.geometry.dispose(); marker.material.dispose(); });
      }
    }
    if (o.probes) {
      const given = typeof o.probes.bakeStep === 'function';
      state.probes = given ? o.probes : createProbeAtlas(renderer, o.probes);
      state.ownProbes = !given;
      // One bake slice per frame (nothing while no slot is dirty), inside its own capture scope.
      const probes = state.probes, off = stage.use?.(() => { probes.bakeStep(scene); });
      if (off) undo.push(off);
    }

    const env = o.env ?? sky;
    // The RGB aerial perspective replaces the scalar fog whenever there is a sky, with or without env.
    const fogged = o.fog === 'aerial' && sky ? scene.fog : null;
    if (fogged) scene.fog = null;
    const hemi = env ? rig.hemi : null;
    if (env) {
      const indirect = state.indirect = createIndirectLight(renderer);
      indirect.follow(env);
      indirect.exclusive(scene);
      undo.push(() => indirect.release());
    } else reasons.push('indirect: no env and no sky');
    if (hemi || fogged) {
      // syncThreeLights and the mood restore the hemisphere light each frame; this task runs after them.
      const off = stage.use?.(() => {
        if (hemi && hemi.intensity !== 0) hemi.intensity = 0;
        if (fogged && scene.fog) scene.fog = null;
      });
      // Mirror and water captures can run before that task in a frame: they zero the hemisphere too.
      const unguard = hemi ? registerCaptureGuard({ suspend() { if (hemi.intensity !== 0) hemi.intensity = 0; }, resume() {} }) : null;
      undo.push(() => { unguard?.(); off?.(); if (fogged && !scene.fog) scene.fog = fogged; });
    }

    // Water before the pipeline: its aerial resolve programs join the warm list of setPipeline.
    // With the sky pass the mirrors show the SkyLUT sky too; under a cloud layer they keep the captured clouds.
    if (sky) for (const water of waters) { water.setAerial(sky, { background: !o.clouds }); undo.push(() => water.setAerial(null)); }
    // The old rig sky stays hidden for the pipeline's lifetime: no capture (planar, water, cube) draws it.
    // With a cloud layer its horizon mesh is the one sky draw (no SkyLUT sky pass), so the rig sky goes too.
    const hideSky = !!(rig.sky?.isObject3D && (sky || o.clouds));
    if (hideSky) {
      const shown = rig.sky.visible;
      rig.sky.visible = false;
      undo.push(() => { rig.sky.visible = shown; });
    }

    lens.setPipeline({
      shadows: state.shadows, vis: state.vis, sky, sun: rig.sun?.isDirectionalLight ? rig.sun : null,
      indirect: state.indirect, hide: hideSky ? [rig.sky] : [],
      skyPass: !!sky && !o.clouds, aerial: !!sky,
      warm: [...waters.map(w => w.planar?.aerialMaterial).filter(Boolean), ...(state.probes?.materials ?? [])],
      ssr: state.ssr, taau: state.taau
    });
    undo.push(() => { lens.setPipeline(null); if (lens.sky === sky) lens.setSky(null); });

    if (o.clouds && env) { o.clouds.setHorizon(env); undo.push(() => o.clouds.setHorizon(null)); }

    const meter = lens.autoExposure;
    if (meter) {
      const weight = meter.subjectWeight, target = meter.subject, lift = meter.subjectLift;
      if (o.subject) meter.setSubject(o.subject, { weight: o.subjectWeight });
      else meter.subjectWeight = o.subjectWeight;
      meter.setLift(o.lift);
      undo.push(() => {
        meter.setSubject(target ?? null);
        meter.subjectWeight = weight;
        meter.setLift(lift);
      });
    } else reasons.push('meter: the lens has no autoExposure');

    if (o.photometry !== undefined) {
      const exposure = lens.exposure;
      state.photometry = applyPhotometry(lens, o.photometry);
      undo.push(() => { lens.exposure = exposure; });
    }

    // Stage 3B: decals (one shared atlas unit), the photoreal core's automatic LOD bias, the rain film clock
    // and water refraction from the TAAU opaque snapshot.
    if (o.decals) {
      state.ownDecals = !(o.decals instanceof DecalSystem);
      state.decals = state.ownDecals ? createDecals(o.decals === true ? {} : o.decals) : o.decals;
    }
    if (o.armHook) {
      const bias = autoLodBias();
      const off = stage.use?.(() => { setAutoLodBias(state.taau ? state.taau.lodBias : 0); });
      undo.push(() => { off?.(); setAutoLodBias(bias); });
    }
    if (o.rainFilm) {
      const off = stage.use?.((s, dt) => {
        state.weatherTime += Number.isFinite(dt) ? dt : 0;
        // Indexed: this hook runs every frame and must not allocate an iterator.
        const films = state.rainFilms;
        for (let i = 0; i < films.length; i++) films[i].update(state.weatherTime);
      });
      if (off) undo.push(off);
    }
    if (o.lampAirlight) {
      if (lens.air && lens.volumes) {
        state.ownLamps = !(o.lampAirlight instanceof LampAirlight);
        state.lamps = state.ownLamps ? createLampAirlight(o.lampAirlight === true ? {} : o.lampAirlight) : o.lampAirlight;
        try { const uninstall = state.lamps.install(lens); undo.push(() => uninstall()); }
        catch (error) { reasons.push(`lampAirlight: ${reasonOf(error)}`); if (state.ownLamps) state.lamps.dispose(); state.lamps = null; }
      } else reasons.push('lampAirlight: the lens has no atmosphere');
    }
    if (o.autoBounce) {
      state.ownBounce = !(o.autoBounce instanceof AutoColorBounce);
      state.bounce = state.ownBounce ? createAutoColorBounce(o.autoBounce === true ? {} : o.autoBounce) : o.autoBounce;
      const bounce = state.bounce, camera = rig.camera, sun = rig.sun?.isDirectionalLight ? rig.sun : null;
      const off = stage.use?.(() => { bounce.update(camera, sun); });
      if (off) undo.push(off);
    }
    if (o.actorShading) {
      state.ownActors = !(o.actorShading instanceof ActorShading);
      state.actors = state.ownActors ? createActorShading(o.actorShading === true ? {} : o.actorShading) : o.actorShading;
    }
    if (o.foliageLight) {
      state.ownFoliage = !(o.foliageLight instanceof FoliageLight);
      state.foliage = state.ownFoliage ? createFoliageLight(o.foliageLight === true ? {} : o.foliageLight) : o.foliageLight;
      // An owned instance follows the stage clock (wind); a shared one is advanced by its owner.
      if (state.ownFoliage) {
        const foliage = state.foliage;
        const off = stage.use?.((s, dt) => { foliage.update(dt); });
        if (off) undo.push(off);
      }
    }
    if (state.taau && o.refraction !== false) {
      for (const water of waters) {
        if (typeof water.setRefraction !== 'function') continue;
        try {
          water.setRefraction(lens, o.refraction === true ? {} : o.refraction);
          state.refracting.push(water);
          undo.push(() => water.setRefraction(null));
        } catch (error) { reasons.push(`refraction: ${reasonOf(error)}`); }
      }
    }

    // Registered first: the governor steps the reflections down before the visibility buffer.
    if (state.ssr && o.ladder) {
      const ssr = state.ssr, start = o.ssr.quality ?? 'high', steps = PHOTOREAL_M3_SSR_LADDER.slice(PHOTOREAL_M3_SSR_LADDER.indexOf(start));
      if (steps.length >= 2) {
        state.ssrLadder = modes.ladderSlot('ssr', { steps, set: quality => ssr.setQuality(quality) });
        undo.push(() => state.ssrLadder.remove());
      }
      ssr.setQuality(start);
    }
    if (state.vis && o.ladder) {
      const vis = state.vis;
      state.ladder = modes.ladderSlot('vis', { steps: o.ladder, set: quality => vis.setQuality(quality) });
      undo.push(() => state.ladder.remove());
      // The slot starts on steps[0]: the buffer runs at that quality from the first frame.
      vis.setQuality(o.ladder[0]);
    }
  } catch (error) {
    for (let i = undo.length - 1; i >= 0; i--) try { undo[i](); } catch { /* keep unwinding */ }
    for (const part of [state.vis, state.shadows, state.indirect, state.ownSky ? state.sky : null, state.ssr, state.taau,
      state.ownProbes ? state.probes : null, state.ownDecals ? state.decals : null, state.ownLamps ? state.lamps : null,
      state.ownBounce ? state.bounce : null, state.ownActors ? state.actors : null, state.ownFoliage ? state.foliage : null]) part?.dispose?.();
    throw error;
  }

  // Is every mesh that draws this material in the prepass? (A refracting water on the soft layer is not.)
  const drawnPrepassed = (material, object) => {
    if (object) return prepassObjectReason(object) === null;
    let ok = true;
    scene.traverse(o => { if (ok && o.isMesh && materialsOf(o).includes(material) && prepassObjectReason(o) !== null) ok = false; });
    return ok;
  };

  const pipeline = {
    /** The rig, scene and lens the pipeline runs on. */
    get rig() { return rig; },
    get scene() { return scene; },
    get lens() { return lens; },
    get sky() { return state.sky; },
    get shadows() { return state.shadows; },
    get vis() { return state.vis; },
    get indirect() { return state.indirect; },
    get glow() { return state.glow; },
    get output() { return state.output; },
    get ladder() { return state.ladder; },
    get ssr() { return state.ssr; },
    get taau() { return state.taau; },
    get probes() { return state.probes; },
    /** Stage 3B: the decal system, or null. */
    get decals() { return state.decals; },
    /** Stage 3B: water handles that refract the TAAU opaque snapshot. */
    get refracting() { return [...state.refracting]; },
    /** Stage 3B: the lamp airlight installed in the lens atmosphere, or null. */
    get lampAirlight() { return state.lamps; },
    /** Stage 3B: the automatic colour bounce tracker, or null (add sources with autoBounce.add). */
    get autoBounce() { return state.bounce; },
    /** Stage 4A: the actor shading (skin, eye, tongue, cloth, hair), or null. */
    get actorShading() { return state.actors; },
    /** Stage 4B: the foliage light (translucency, wrap, wind, double-sided leaves), or null. */
    get foliageLight() { return state.foliage; },
    /** The ladder slot of the reflections ('ssr'), or null. */
    get ssrLadder() { return state.ssrLadder; },
    /** Why a part is missing, [] when all run. */
    get reasons() { return [...reasons]; },
    get applied() { return [...state.handles.keys()]; },
    /** Materials left without a hook and why, for example the 14-unit cap. */
    get skipped() { return state.skipped.map(s => ({ ...s })); },
    get disposed() { return state.disposed; },

    /**
     * Hook every MeshStandardMaterial and MeshPhysicalMaterial below root: the visibility buffer
     * (opaque only, 1 unit), the shadow fallback for transparent ones (2 units, when there is room
     * under the 14-unit cap), the probe atlas (1 unit), the reflections (opaque only, 1 unit) and the
     * indirect light (0 units). Hidden helpers (the rig sky) are left out.
     */
    apply(root = scene) {
      if (state.disposed) throw Error('The photoreal pipeline was disposed');
      root.traverse(object => {
        if (!object.isMesh || object === rig.sky || object.userData?.noM2) return;
        for (const material of materialsOf(object)) pipeline.applyMaterial(material, object);
      });
      return pipeline;
    },

    /**
     * Hook one material; returns its hook names. object (optional) is the mesh it is drawn on; without it every
     * mesh of the scene that uses the material counts. A mesh the prepass skips (soft layer, saltPrepass false,
     * sky) makes the material forward-only: shadows instead of vis, no SSR, no weather grafts.
     */
    applyMaterial(material, object = null) {
      if (state.disposed) throw Error('The photoreal pipeline was disposed');
      const skip = (part, error) => state.skipped.push({ material: material.name || material.uuid, part, reason: reasonOf(error) });
      // U-S4-13: an impostor (createImpostor's ShaderMaterial) gets the pipeline's SH9 and sun cascades. One bound
      // before (createImpostor photoreal, or by hand) is left as it is and is not removed by this pipeline.
      if (material?.isShaderMaterial && material.userData?.saltImpostor) {
        if (!o.impostors) return [];
        const bound = state.handles.get(material);
        if (bound) return bound.map(h => h.id);
        if (material.userData.saltPhotoreal) return [];
        try {
          const bind = bindPhotorealImpostor(material, { shadows: state.shadows, indirect: state.indirect, vis: state.vis });
          state.handles.set(material, [{ id: IMPOSTOR_BIND_ID, remove: () => bind.remove() }]);
          return [IMPOSTOR_BIND_ID];
        } catch (error) { skip('impostors', error); return []; }
      }
      if (!material?.isMeshStandardMaterial) return [];
      const known = state.handles.get(material);
      if (known) return known.map(h => h.id);
      const list = [];
      // The buffer describes the prepassed opaque surface: only a material the prepass draws may read it
      // (not transparent, alpha-hashed, depth-write off, wireframe, opted out...). The others get the forward shadows.
      const units = { scene, renderer }, opaque = prepassReason(material) === null && drawnPrepassed(material, object);
      // C1 order: surface detail family (rain film, snow), then the photoreal core (ARM, POM, LOD bias, decals),
      // then the M2 and M3 light hooks. Road puddles/ripples skip actors, crowds and foliage unless opted in.
      // The class also feeds rainSkip, so it is resolved even with actorShading off (applying stays gated below).
      const actorClass = actorClassOf(material, object);
      const rainSkip = material.userData?.saltWeather !== true && (
        object?.isSkinnedMesh || object?.userData?.saltCrowdVariant !== undefined ||
        material.userData?.saltClass === 'actor' || material.userData?.saltClass === 'foliage' ||
        (actorClass && actorClass !== 'generic') || isFoliageMaterial(material, object) ||
        (material.name === 'leaf' && material.userData?.noWorldMask === true) ||
        /(?:^|[^a-z])(?:grass|leaf|leaves|foliage|needle|bush|shrub)(?:$|[^a-z])/i.test(object?.name || '')
      );
      if (o.rainFilm && opaque && weatherOk(material) && !rainSkip) {
        try {
          const film = applyRainFilm(material, o.rainFilm === true ? {} : o.rainFilm);
          state.rainFilms.push(film);
          list.push({ id: film.id, remove: () => { film.dispose(); const i = state.rainFilms.indexOf(film); if (i >= 0) state.rainFilms.splice(i, 1); } });
        } catch (error) { skip('rainFilm', error); }
      }
      if (o.snow && opaque && weatherOk(material)) {
        try { list.push(entry(applySnowGraft(material, o.snow === true ? {} : o.snow))); } catch (error) { skip('snow', error); }
      }
      // Stage 4A, C1 slot salt-skin: actor classes (per-vertex aSaltActorClass, userData.saltActorClass or the
      // material name) after the surface-detail family and before the photoreal core. 0 texture units.
      if (state.actors && actorClass && actorClass !== 'generic') {
        try {
          // A hook an external ActorShading made before stays its owner's: only a new hook is removed on dispose.
          const before = state.actors.variantOf(material);
          if (state.actors.apply(material, actorClass, object) && before === null) list.push({ id: ACTOR_SHADING_ID, remove: () => state.actors.remove(material) });
        } catch (error) { skip('actorShading', error); }
      }
      // Stage 4B, same C1 slot: foliage (userData.saltFoliage, saltClass 'foliage' or a leaf name). 0 texture units.
      if (state.foliage && isFoliageMaterial(material, object)) {
        try {
          // Same for an external FoliageLight: a hook it already had on this material is not removed on dispose.
          const before = state.foliage.activeCount;
          state.foliage.apply(material);
          if (state.foliage.activeCount > before) list.push({ id: FOLIAGE_LIGHT_ID, remove: () => state.foliage.remove(material) });
        } catch (error) { skip('foliageLight', error); }
      }
      const receiver = state.decals && material.userData?.saltDecalReceiver === true;
      if ((o.armHook && pbrOf(material)) || receiver) {
        try {
          const core = applyPhotorealMaterial(material, { ...(o.armHook && typeof o.armHook === 'object' ? o.armHook : {}),
            ...(o.armHook && pbrOf(material) ? {} : { arm: false, parallax: false }), decals: receiver ? state.decals : null, ...units });
          list.push({ id: core.id, remove: () => core.dispose() });
        } catch (error) { skip('photoreal', error); }
      }
      if (state.vis && opaque) {
        try { list.push(state.vis.apply(material, units)); } catch (error) { skip('vis', error); }
      } else if (state.shadows) {
        try { list.push(state.shadows.bind(material, units)); } catch (error) { skip('shadows', error); }
      }
      if (state.probes) {
        try { list.push(state.probes.apply(material, units)); } catch (error) { skip('probes', error); }
      }
      if (state.ssr && opaque) {
        try { list.push(state.ssr.apply(material, units)); } catch (error) { skip('ssr', error); }
      }
      if (state.indirect) {
        try { list.push(state.indirect.apply(material)); } catch (error) { skip('indirect', error); }
      }
      if (state.bounce) {
        try { list.push(state.bounce.apply(material)); } catch (error) { skip('autoBounce', error); }
      }
      state.handles.set(material, list);
      return list.map(h => h.id);
    },

    /** Remove the hooks of one material, or of all. */
    unapply(material = null) {
      const entries = material ? [[material, state.handles.get(material)]] : [...state.handles];
      for (const [m, list] of entries) {
        if (!list) continue;
        for (let i = list.length - 1; i >= 0; i--) list[i].remove();
        state.handles.delete(m);
      }
      return pipeline;
    },

    report() {
      return {
        reasons: [...reasons], passOrder: [...lens.passOrder], applied: state.handles.size, skipped: state.skipped.length,
        sky: state.sky?.report?.() ?? null, shadows: state.shadows?.report?.() ?? null, vis: state.vis?.report?.() ?? null,
        indirect: state.indirect ? { source: state.indirect.source, materials: state.indirect.applied.length } : null,
        glow: state.glow ? { bytes: state.glow.bytes } : null, output: !!state.output,
        ladder: state.ladder ? { step: state.ladder.step, value: state.ladder.value } : null,
        ssrLadder: state.ssrLadder ? { step: state.ssrLadder.step, value: state.ssrLadder.value } : null,
        ssr: state.ssr?.report?.() ?? null, probes: state.probes?.report?.() ?? null,
        decals: state.decals ? { capacity: state.decals.capacity, active: state.decals.active } : null,
        rainFilms: state.rainFilms.length, refracting: state.refracting.length,
        lampAirlight: state.lamps ? { capacity: state.lamps.capacity, count: state.lamps.count } : null,
        autoBounce: state.bounce?.report?.() ?? null,
        actorShading: state.actors ? { materials: state.actors.activeCount } : null,
        foliageLight: state.foliage ? { materials: state.foliage.activeCount, wind: state.foliage.uniforms.saltFoliageWind.value.z } : null,
        impostors: [...state.handles.values()].filter(list => list.length === 1 && list[0].id === IMPOSTOR_BIND_ID).length,
        taau: state.taau ? { bytes: state.taau.bytes, scale: state.taau.scale, lodBias: state.taau.lodBias, frames: state.taau.frames } : null,
        photometry: state.photometry ?? null
      };
    },

    dispose() {
      if (state.disposed) return;
      state.disposed = true;
      if (PIPELINES.get(rig) === pipeline) PIPELINES.delete(rig);
      pipeline.unapply();
      // Every step runs even when one throws: a failed mode switch must not keep the sky or the fog away.
      for (let i = undo.length - 1; i >= 0; i--) {
        try { undo[i](); } catch (error) { console.error('[salt] photoreal pipeline undo threw', error); }
      }
      undo.length = 0;
      state.vis?.dispose();
      state.shadows?.dispose();
      state.indirect?.dispose();
      state.ssr?.dispose();
      state.taau?.dispose();
      if (state.ownProbes) state.probes?.dispose();
      if (state.ownDecals) state.decals?.dispose();
      if (state.ownLamps) state.lamps?.dispose();
      if (state.ownBounce) state.bounce?.dispose();
      if (state.ownActors) state.actors?.dispose();
      if (state.ownFoliage) state.foliage?.dispose();
      if (state.ownSky) state.sky?.dispose();
    }
  };
  if (o.apply) pipeline.apply(scene);
  PIPELINES.set(rig, pipeline);
  return pipeline;
}
