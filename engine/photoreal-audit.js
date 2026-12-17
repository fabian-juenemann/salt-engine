// photoreal-audit: one call that tells an LLM (or a person) whether a photoreal30 frame is healthy.
// Salt's own code (Salt 2.0 M5). Everything here runs on the CPU and is deterministic.
//
//   auditPhotoreal(target, options)   hard errors and warnings of a PhotorealStageRig, a stage rig with
//                                     a pipeline, or { pipeline, scene, camera, renderer, stage }.
//   checkGroundContact(scene, opts)   objects that float above or sink into the ground.
//   renderClayAuditFrame(rig, opts)   one isolated frame with every surface in 18 % linear grey (clay render).
//
// Hard errors: a material over the 14-unit fragment cap, BLEND hair (transparent without alpha hash),
// a missing photographic output (an SDR or presenting output counts as missing; a note when the frame
// would reach the screen linear), a missing or disabled prepass, a missing TAAU while the lens resolves
// temporally, M2 materials skipped for lack of units, a broken C1 hook order, programs compiled after
// warmup, bad telemetry and a GPU frame over budget (mean 24 ms, p95 28 ms) when telemetry is given.
// Warnings: uncompressed PBR textures of 1024 px and more, relief surfaces without saltArmMap, and
// ground contact (errors with strictGround).
import {
  Box3, Color, LinearSRGBColorSpace, Matrix4, MeshStandardMaterial, NoToneMapping, Raycaster, Vector2, Vector3, Vector4
} from 'three';
import { textureUnits } from './material-hooks.js';
import { STRICT_UNIT_CAP } from './budget.js';
import { checkHookOrder } from './photoreal-material.js';
import { isBlendHair } from './actor-shading.js';
import { photorealPipelineOf } from './photoreal-m2.js';

/** Frame budget of photoreal30 on the reference iGPU, in milliseconds. */
export const PHOTOREAL_AUDIT_LIMITS = /* @__PURE__ */ Object.freeze({ units: STRICT_UNIT_CAP, gpuMeanMs: 24, gpuP95Ms: 28, textureSize: 1024 });

export const GROUND_CONTACT_DEFAULTS = /* @__PURE__ */ Object.freeze({ maxGap: 0.02, maxSink: 0.05, minFootprint: 0.05 });

// isBlendHair lives in actor-shading.js, which classifies the same static BLEND hair (one rule for both).
export { isBlendHair };
// Whole words only: Skyscraper and WaterTower stand on the ground like any building.
const SKIP_NAME = /(?:^|[^a-z])(?:sky|skybox|skydome|clouds?|water|ocean|decals?|particles?|impostors?)(?:$|[^a-z])/i;
const PBR_MAPS = ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'aoMap', 'emissiveMap', 'displacementMap', 'bumpMap', 'alphaMap',
  'lightMap', 'clearcoatMap', 'clearcoatNormalMap', 'clearcoatRoughnessMap', 'sheenColorMap', 'sheenRoughnessMap',
  'transmissionMap', 'thicknessMap', 'specularIntensityMap', 'specularColorMap', 'iridescenceMap',
  'iridescenceThicknessMap', 'anisotropyMap'];
const AUDIT_KEYS = /* @__PURE__ */ new Set(['strictGround', 'ground', 'telemetry', 'shaderHealth', 'temporal', 'scene', 'skip']);
const GROUND_KEYS = /* @__PURE__ */ new Set(['groundY', 'groundMeshes', 'maxGap', 'maxSink', 'minFootprint', 'objects', 'skip']);
const TELEMETRY_KEYS = ['lateCompiles', 'gpuMeanMs', 'gpuP95Ms'];
// At most this many instances of one InstancedMesh are judged (evenly sampled).
const INSTANCE_CAP = 256;

const nameOf = m => m?.name || m?.type || 'material';
const listOf = material => Array.isArray(material) ? material : material ? [material] : [];

// Every material of the visible meshes below root, once, with the first mesh that draws it.
function sceneMaterials(root) {
  const seen = new Map();
  root?.traverseVisible?.(o => {
    if (!o.isMesh && !o.isPoints && !o.isLine && !o.isSprite) return;
    for (const m of listOf(o.material)) if (m?.isMaterial && !seen.has(m)) seen.set(m, o);
  });
  return seen;
}

// The pipeline, scene, lens, renderer and stage of an audit target.
function resolveTarget(target) {
  if (!target || typeof target !== 'object') throw TypeError('auditPhotoreal expects a rig or { pipeline, scene, camera, renderer }');
  const pipeline = target.pipeline !== undefined ? target.pipeline : photorealPipelineOf(target) ?? photorealPipelineOf(target.rig);
  const rig = target.stage && target.scene ? target : pipeline?.rig ?? target.rig ?? null;
  const stage = target.stage ?? rig?.stage ?? null;
  const scene = target.scene ?? pipeline?.scene ?? rig?.scene ?? stage?.scene ?? null;
  const renderer = target.renderer ?? stage?.renderer ?? null;
  const camera = target.camera ?? rig?.camera ?? stage?.camera ?? null;
  const lens = target.lens ?? pipeline?.lens ?? rig?.lens ?? stage?.pass ?? null;
  if (!scene?.isObject3D) throw TypeError('auditPhotoreal: the target has no scene');
  return { pipeline: pipeline ?? null, rig, stage, scene, renderer, camera, lens };
}

function issue(list, code, message, extra) { list.push({ code, message, ...extra }); }

// ---------------------------------------------------------------------------------------------------------------------
// Ground contact

const tmpSize = new Vector3(), tmpMatrix = new Matrix4();

// Objects the ground check never judges (their subtree included). userData.saltGround is handled apart.
function skipForGround(o, skip) {
  const u = o.userData ?? {};
  if (skip.has(o) || u.saltFloating || u.saltImpostor || u.saltDecal || u.saltWater || u.saltSky ||
    u.saltParticles || u.noGroundCheck) return true;
  if (o.isLight || o.isCamera || o.isPoints || o.isSprite || o.isLine) return true;
  return SKIP_NAME.test(o.name ?? '');
}

// The world box of one mesh (no recursion). The bounding boxes are computed fresh: a moved vertex or a
// posed skeleton counts. An empty geometry gives null; an unbound SkinnedMesh its bind pose.
function meshBox(mesh, out = new Box3()) {
  const g = mesh.geometry, position = g?.attributes?.position;
  if (!position || !(position.count > 0)) return null;
  g.computeBoundingBox();
  if (!g.boundingBox || g.boundingBox.isEmpty()) return null;
  out.copy(g.boundingBox);
  if (mesh.isInstancedMesh) {
    if (!(mesh.count > 0)) return null;
    mesh.computeBoundingBox();
    if (mesh.boundingBox) out.copy(mesh.boundingBox);
  } else if (mesh.isSkinnedMesh && mesh.skeleton && g.attributes.skinIndex && g.attributes.skinWeight) {
    try {
      mesh.skeleton.update();
      mesh.computeBoundingBox();
      const b = mesh.boundingBox;
      // A skeleton that never posed collapses every vertex: keep the bind pose then.
      if (b && !b.isEmpty() && b.getSize(tmpSize).lengthSq() > 1e-12) out.copy(b);
    } catch { /* the bind pose */ }
  }
  if (out.isEmpty()) return null;
  return out.applyMatrix4(mesh.matrixWorld);
}

// The world box of one instance of an InstancedMesh.
function instanceBox(mesh, index, out = new Box3()) {
  const g = mesh.geometry;
  if (!g?.attributes?.position || !(g.attributes.position.count > 0)) return null;
  g.computeBoundingBox();
  if (!g.boundingBox || g.boundingBox.isEmpty()) return null;
  mesh.getMatrixAt(index, tmpMatrix);
  return out.copy(g.boundingBox).applyMatrix4(tmpMatrix.premultiply(mesh.matrixWorld));
}

// The visible meshes of a subtree that are not ground and not skipped.
function eachMesh(root, skip, ground, visit) {
  const walk = (o, top) => {
    if (!o.visible || ground.has(o) || o.userData?.saltGround || (!top && skipForGround(o, skip))) return;
    if (o.isMesh) visit(o);
    for (const c of o.children) walk(c, false);
  };
  walk(root, true);
}

// Meshes that make the ground: userData.saltGround (also on a parent), else large flat meshes whose top is
// the lowest level. A flat mesh with scene objects under it (a ceiling) is no ground.
function findGround(root, skip, unchecked) {
  const tagged = [], flat = [], solids = [], box = new Box3();
  const visit = (o, inGround) => {
    if (!o.visible || skip.has(o)) return;
    const groundHere = inGround || !!o.userData?.saltGround;
    if (!groundHere && skipForGround(o, skip)) return;
    if (o.isMesh) {
      if (groundHere) tagged.push(o);
      else {
        try {
          if (meshBox(o, box)) {
            box.getSize(tmpSize);
            const span = Math.min(tmpSize.x, tmpSize.z);
            if (span >= 8 && tmpSize.y <= 0.15 * Math.max(tmpSize.x, tmpSize.z)) flat.push({ mesh: o, box: box.clone() });
            else solids.push(box.clone());
          }
        } catch (error) { unchecked.push({ name: o.name || o.type, reason: error?.message ?? String(error) }); }
      }
    }
    for (const c of o.children) visit(c, groundHere);
  };
  visit(root, false);
  if (tagged.length) return { meshes: tagged, source: 'saltGround' };
  const under = f => solids.some(b => b.max.y <= f.box.max.y + 0.05 && b.min.y < f.box.max.y - 0.5 &&
    b.max.x > f.box.min.x && b.min.x < f.box.max.x && b.max.z > f.box.min.z && b.min.z < f.box.max.z);
  const floors = flat.filter(f => !under(f));
  if (floors.length) {
    const low = Math.min(...floors.map(f => f.box.max.y));
    return { meshes: floors.filter(f => f.box.max.y <= low + 0.5).map(f => f.mesh), source: 'plane' };
  }
  return { meshes: [], source: 'fallback' };
}

// The instances of an InstancedMesh as separate entries, at most INSTANCE_CAP, evenly sampled.
function instanceEntries(mesh, out) {
  const count = Math.max(0, mesh.count | 0), step = Math.max(1, Math.ceil(count / INSTANCE_CAP));
  for (let i = 0; i < count; i += step) out.push({ object: mesh, instance: i, label: `${mesh.name || mesh.type}[${i}]` });
}

function containsGround(o, ground) {
  let found = false;
  o.traverse(c => { if (!found && c !== o && (ground.has(c) || c.userData?.saltGround)) found = true; });
  return found;
}

// The objects to check: the children of root that are not ground, sky, lights and so on. A nested scene,
// a group with userData.saltGroup or a group that holds ground meshes is opened.
function candidates(root, skip, ground) {
  const out = [];
  const visit = (o, depth) => {
    if (!o.visible || ground.has(o) || o.userData?.saltGround || skipForGround(o, skip)) return;
    if (!o.isMesh && depth < 6 && (o.isScene || o.userData?.saltGroup === true || containsGround(o, ground))) {
      for (const c of o.children) visit(c, depth + 1);
      return;
    }
    if (o.isInstancedMesh) instanceEntries(o, out);
    else out.push({ object: o, instance: null, label: o.name || o.type });
  };
  for (const c of root.children) visit(c, 0);
  return out;
}

function boxOf(entry, skip, ground, unchecked) {
  if (entry.instance !== null) return instanceBox(entry.object, entry.instance) ?? new Box3();
  const box = new Box3(), part = new Box3();
  eachMesh(entry.object, skip, ground, mesh => {
    try { if (meshBox(mesh, part)) box.union(part); }
    catch (error) { unchecked.push({ name: mesh.name || mesh.type, reason: error?.message ?? String(error) }); }
  });
  return box;
}

const overlaps = (a, b) => !(b.max.x < a.min.x || b.min.x > a.max.x || b.max.z < a.min.z || b.min.z > a.max.z);

/**
 * Objects that float above or sink into the ground. CPU only, deterministic, never throws.
 * Ground: groundMeshes, else meshes with userData.saltGround (on them or a parent), else large flat meshes
 * whose top is the lowest level (not a ceiling over scene objects), else y = groundY ?? 0. Each object
 * (each instance of an InstancedMesh, at most 256) casts 5 rays down from just above its box bottom
 * (centre and 4 inset corners); supports are the ground and other objects whose top is at most
 * max(maxSink, maxGap) over its bottom, or that it sinks into. Skipped: ground, sky, clouds, water,
 * lights, cameras, particles, decals, impostors (whole words), objects under minFootprint, hidden
 * objects, userData.saltFloating and userData.noGroundCheck. Meshes whose box cannot be read are listed
 * in unchecked.
 */
export function checkGroundContact(scene, options = {}) {
  const result = { ok: true, checked: 0, grounded: 0, issues: [], groundY: null, source: 'fallback', errors: [], unchecked: [] };
  try {
    if (!scene?.isObject3D) throw TypeError('checkGroundContact expects a scene');
    if (options === null || typeof options !== 'object' || Array.isArray(options)) throw TypeError('Expected ground options');
    for (const key of Object.keys(options)) if (!GROUND_KEYS.has(key)) throw TypeError(`checkGroundContact: unknown option "${key}"`);
    const o = { ...GROUND_CONTACT_DEFAULTS, groundY: null, groundMeshes: null, objects: null, ...options };
    for (const key of ['maxGap', 'maxSink', 'minFootprint']) {
      if (!(Number.isFinite(o[key]) && o[key] >= 0)) throw RangeError(`checkGroundContact: ${key} must be a finite number >= 0`);
    }
    if (o.groundY !== null && !Number.isFinite(o.groundY)) throw RangeError('checkGroundContact: groundY must be finite or null');
    scene.updateWorldMatrix(true, true);
    const skip = new Set(o.skip ?? []);
    const unchecked = result.unchecked;
    let ground;
    if (o.groundMeshes) ground = { meshes: [...o.groundMeshes].filter(m => m?.isMesh), source: 'option' };
    else if (o.groundY !== null) ground = { meshes: [], source: 'groundY' };
    else ground = findGround(scene, skip, unchecked);
    const groundSet = new Set(ground.meshes);
    let fallbackY = o.groundY ?? 0;
    if (o.groundY === null && ground.meshes.length) {
      fallbackY = Infinity;
      const b = new Box3();
      for (const m of ground.meshes) {
        try { if (meshBox(m, b)) fallbackY = Math.min(fallbackY, b.max.y); }
        catch (error) { unchecked.push({ name: m.name || m.type, reason: error?.message ?? String(error) }); }
      }
      if (!Number.isFinite(fallbackY)) fallbackY = 0;
    }
    result.groundY = fallbackY; result.source = ground.source;
    let list;
    if (o.objects) {
      list = [];
      for (const x of o.objects) {
        if (!x?.isObject3D || groundSet.has(x) || x.userData?.saltGround || skipForGround(x, skip)) continue;
        if (x.isInstancedMesh) instanceEntries(x, list);
        else list.push({ object: x, instance: null, label: x.name || x.type });
      }
    } else list = candidates(scene, skip, groundSet);

    const boxes = [];
    for (const entry of list) {
      let box;
      try { box = boxOf(entry, skip, groundSet, unchecked); }
      catch (error) { unchecked.push({ name: entry.label, reason: error?.message ?? String(error) }); continue; }
      if (box.isEmpty() || !Number.isFinite(box.min.y) || !Number.isFinite(box.max.y)) continue;
      const size = box.getSize(new Vector3());
      // Sky domes and backdrops are kilometres wide; details under minFootprint are not judged.
      if (Math.max(size.x, size.y, size.z) < o.minFootprint || Math.max(size.x, size.z) > 5000) continue;
      boxes.push({ entry, box });
    }

    const raycaster = new Raycaster(), down = new Vector3(0, -1, 0), origin = new Vector3();
    const reach = Math.max(o.maxSink * 2, 0.25), rest = Math.max(o.maxSink, o.maxGap);
    const badTargets = new Set();
    for (const { entry, box } of boxes) {
      result.checked++;
      // Supports: other objects that overlap in plan and whose top is at or just over this bottom (a
      // table under a vase), or that this object sinks into (their top within reach, their bottom lower).
      const supports = new Map();
      for (const other of boxes) {
        if (other.entry === entry) continue;
        const b = other.box;
        if (!overlaps(box, b)) continue;
        const resting = b.max.y <= box.min.y + rest;
        const holding = b.max.y <= box.min.y + reach && b.min.y < box.min.y - o.maxGap;
        if (!resting && !holding) continue;
        const e = other.entry;
        if (e.instance !== null) {
          if (!supports.has(e.object)) supports.set(e.object, new Set());
          supports.get(e.object)?.add(e.instance);
        } else eachMesh(e.object, skip, groundSet, mesh => supports.set(mesh, null));
      }
      const targets = [...new Set([...ground.meshes, ...supports.keys()])];
      const accept = hit => {
        if (hit.point.y > box.min.y + reach) return false;
        if (groundSet.has(hit.object)) return true;
        if (!supports.has(hit.object)) return false;
        const instances = supports.get(hit.object);
        return instances === null || instances.has(hit.instanceId);
      };
      const cx = (box.min.x + box.max.x) / 2, cz = (box.min.z + box.max.z) / 2;
      const hx = (box.max.x - box.min.x) * 0.35, hz = (box.max.z - box.min.z) * 0.35;
      const points = [[cx, cz], [cx - hx, cz - hz], [cx + hx, cz - hz], [cx - hx, cz + hz], [cx + hx, cz + hz]];
      let support = -Infinity, rays = 0;
      if (targets.length) {
        // From just above the bottom: a roof, a canopy or a table top over the object never counts.
        const top = Math.min(box.max.y, box.min.y + reach);
        for (const [x, z] of points) {
          origin.set(x, top, z);
          raycaster.set(origin, down);
          raycaster.far = Infinity;
          const hits = [];
          for (const target of targets) {
            if (badTargets.has(target)) continue;
            try { raycaster.intersectObject(target, false, hits); }
            catch (error) {
              badTargets.add(target);
              unchecked.push({ name: target.name || target.type, reason: error?.message ?? String(error) });
            }
          }
          if (hits.length > 1) hits.sort((a, b) => a.distance - b.distance);
          const hit = hits.find(accept);
          if (hit) { rays++; support = Math.max(support, hit.point.y); }
        }
      }
      const groundY = rays ? support : fallbackY;
      const gap = box.min.y - groundY;
      const label = entry.label;
      const extra = entry.instance !== null ? { instance: entry.instance } : {};
      if (gap > o.maxGap) {
        result.issues.push({ object: entry.object, name: label, kind: 'floating', gapMeters: gap, boxMinY: box.min.y, groundY, rays, ...extra });
      } else if (gap < -o.maxSink) {
        result.issues.push({ object: entry.object, name: label, kind: 'sunken', sinkMeters: -gap, gapMeters: gap, boxMinY: box.min.y, groundY, rays, ...extra });
      } else result.grounded++;
    }
    result.ok = result.issues.length === 0;
  } catch (error) {
    // Never throws: a bad input is one more finding.
    result.ok = false;
    result.errors.push(error?.message ?? String(error));
  }
  return result;
}

// ---------------------------------------------------------------------------------------------------------------------
// Clay audit

/**
 * Render one isolated frame with scene.overrideMaterial set to a matte grey MeshStandardMaterial (albedo
 * in linear sRGB, default 0.18), straight to the canvas with renderer.render(scene, camera) and the sun
 * casting shadows. The stage does not draw: no stage tasks, no lens passes (sky pass, probes, TAAU), no
 * late-program latch; the lens history is cut afterwards. Sky meshes (allowOverride false) keep their
 * own shader; preserveBackground false hides them and clears to the clay grey. Points, sprites and
 * lines are hidden for the frame, transparent meshes too with hideTransparent. The override, the
 * background, the shadows, the render target, the viewport and the hidden objects are restored in a
 * finally block, also when the draw throws, and the clay material is disposed.
 */
export function renderClayAuditFrame(rig, options = {}) {
  const opts = options ?? {};
  if (typeof opts !== 'object' || Array.isArray(opts)) throw TypeError('renderClayAuditFrame: expected clay options');
  const { albedo = 0.18, roughness = 0.85, preserveBackground = true, hideTransparent = false } = opts;
  const scene = rig?.scene ?? rig?.stage?.scene, renderer = rig?.renderer ?? rig?.stage?.renderer;
  const camera = rig?.camera ?? rig?.stage?.camera, stage = rig?.stage ?? null;
  if (!scene?.isScene) throw TypeError('renderClayAuditFrame expects a rig whose scene is a THREE.Scene');
  if (!renderer || typeof renderer.render !== 'function') throw TypeError('renderClayAuditFrame expects a rig with a renderer');
  if (!camera?.isCamera) throw TypeError('renderClayAuditFrame: no camera');
  if (!(Number.isFinite(albedo) && albedo >= 0 && albedo <= 1)) throw RangeError('renderClayAuditFrame: albedo must be in [0, 1]');
  if (!(Number.isFinite(roughness) && roughness >= 0 && roughness <= 1)) throw RangeError('renderClayAuditFrame: roughness must be in [0, 1]');
  const clay = new MeshStandardMaterial({ roughness, metalness: 0 });
  clay.color.setRGB(albedo, albedo, albedo, LinearSRGBColorSpace);
  clay.name = 'Salt clay audit';
  const sun = rig?.sun?.isLight && 'castShadow' in rig.sun ? rig.sun : null;
  const shadowMap = renderer.shadowMap ?? null;
  const before = {
    override: scene.overrideMaterial, background: scene.background, castShadow: sun ? sun.castShadow : null,
    shadowMap: shadowMap ? shadowMap.enabled : null, sunMap: sun?.shadow ? sun.shadow.map : null,
    target: typeof renderer.getRenderTarget === 'function' ? renderer.getRenderTarget() : null,
    viewport: typeof renderer.getViewport === 'function' ? renderer.getViewport(new Vector4()) : null
  };
  const programs = renderer.info?.programs ?? null, known = new Set(programs ?? []);
  const hidden = [];
  try {
    scene.overrideMaterial = clay;
    if (!preserveBackground) scene.background = new Color().setRGB(albedo, albedo, albedo, LinearSRGBColorSpace);
    scene.traverse(o => {
      if (!o.visible) return;
      const drop = (!preserveBackground && o.userData?.saltSky) || o.isPoints || o.isSprite || o.isLine ||
        (hideTransparent && o.isMesh && listOf(o.material).some(m => m?.transparent));
      if (drop) { o.visible = false; hidden.push(o); }
    });
    if (sun) sun.castShadow = true;
    if (shadowMap) { shadowMap.enabled = true; shadowMap.needsUpdate = true; }
    if (typeof renderer.setRenderTarget === 'function') renderer.setRenderTarget(null);
    if (before.viewport && typeof renderer.getSize === 'function') {
      const size = renderer.getSize(new Vector2());
      renderer.setViewport(0, 0, size.x, size.y);
    }
    renderer.render(scene, camera);
  } finally {
    scene.overrideMaterial = before.override;
    scene.background = before.background;
    for (const o of hidden) o.visible = true;
    if (sun) {
      sun.castShadow = before.castShadow;
      // A shadow map made only for this frame goes again.
      if (!before.sunMap && sun.shadow?.map) { sun.shadow.map.dispose(); sun.shadow.map = null; }
    }
    if (shadowMap) shadowMap.enabled = before.shadowMap;
    if (before.viewport) renderer.setViewport(before.viewport);
    if (typeof renderer.setRenderTarget === 'function') renderer.setRenderTarget(before.target);
    // Programs this frame linked are the audit's, not late compiles of the scene.
    if (programs && stage?.revealedPrograms) for (const p of programs) if (!known.has(p)) stage.revealedPrograms.add(p);
    clay.dispose();
    // The lens history holds the photographic frame before the clay one: start clean.
    rig?.lens?.cut?.();
  }
  const canvas = renderer.domElement ?? null;
  return { rendered: true, albedo, roughness, canvas, width: canvas?.width ?? 0, height: canvas?.height ?? 0 };
}

// ---------------------------------------------------------------------------------------------------------------------
// The audit

function checkTelemetry(tel, errors) {
  if (typeof tel !== 'object' || Array.isArray(tel)) {
    issue(errors, 'telemetry', 'telemetry must be an object { lateCompiles, gpuMeanMs, gpuP95Ms }');
    return null;
  }
  const good = {};
  for (const key of TELEMETRY_KEYS) {
    const v = tel[key];
    if (v === undefined || v === null) continue;
    if (typeof v !== 'number' || !Number.isFinite(v) || v < 0) {
      issue(errors, 'telemetry', `telemetry.${key} must be a finite number >= 0, got ${String(v)}`, { key, value: v });
    } else good[key] = v;
  }
  return good;
}

/**
 * Audit a photoreal30 frame. Resolves with { pass, errors, warnings, unitUsage, groundContact, pipeline }.
 * options: strictGround (ground contact as errors), ground (checkGroundContact options or false),
 * telemetry ({ lateCompiles, gpuMeanMs, gpuP95Ms }, finite and >= 0), shaderHealth (false skips the
 * program count of rig-inspect.js), temporal (override whether the lens resolves temporally), scene
 * (audit this scene instead of the target's), skip (objects the ground check leaves out).
 */
export async function auditPhotoreal(target, options = {}) {
  if (options === null || typeof options !== 'object' || Array.isArray(options)) throw TypeError('Expected audit options');
  for (const key of Object.keys(options)) if (!AUDIT_KEYS.has(key)) throw TypeError(`auditPhotoreal: unknown option "${key}"`);
  const t = resolveTarget(target);
  const scene = options.scene ?? t.scene;
  if (!scene?.isObject3D) throw TypeError('auditPhotoreal: scene must be an Object3D');
  const errors = [], warnings = [];
  const materials = sceneMaterials(scene);
  const unitUsage = { cap: STRICT_UNIT_CAP, worst: 0, worstMaterial: null, materials: materials.size, compiledAfterWarmup: null };
  const overCap = new Set();

  // 1. Units: the CPU prediction, and the counted program when a renderer drew it. One error per material.
  for (const [material, object] of materials) {
    let usage;
    try { usage = textureUnits(material, { scene, renderer: t.renderer, limit: 16 }); }
    catch (error) { issue(warnings, 'units-unknown', `${nameOf(material)}: ${error?.message ?? error}`, { material: nameOf(material) }); continue; }
    if (usage.total > unitUsage.worst) { unitUsage.worst = usage.total; unitUsage.worstMaterial = nameOf(material); }
    if (usage.total > STRICT_UNIT_CAP) {
      overCap.add(material);
      issue(errors, 'units', `${nameOf(material)} on ${object.name || object.type} needs ${usage.total} fragment units (cap ${STRICT_UNIT_CAP})`,
        { total: usage.total, cap: STRICT_UNIT_CAP, worstMaterial: nameOf(material), parts: { ...usage.parts } });
    }
  }
  let late = 0;
  if (options.shaderHealth !== false && t.rig?.stage?.renderer && typeof t.rig.stage.renderer.getContext === 'function') {
    try {
      const { shaderHealth } = await import('./rig-inspect.js');
      // The audited scene, not always the rig's.
      const view = scene === t.rig.scene ? t.rig : Object.create(t.rig, { scene: { value: scene } });
      const health = await shaderHealth(view, { predict: false });
      for (const m of health.materials ?? []) {
        if (m.material && !materials.has(m.material)) continue;
        if (Number.isFinite(m.units) && m.units > STRICT_UNIT_CAP && !(m.material && overCap.has(m.material))) {
          if (m.material) overCap.add(m.material);
          issue(errors, 'units', `${m.name}: its program samples ${m.units} units (cap ${STRICT_UNIT_CAP})`,
            { total: m.units, cap: STRICT_UNIT_CAP, worstMaterial: m.name, parts: m.parts ?? null, counted: true });
        }
        if (Number.isFinite(m.units) && m.units > unitUsage.worst) { unitUsage.worst = m.units; unitUsage.worstMaterial = m.name; }
      }
      unitUsage.compiledAfterWarmup = Array.isArray(health.compiledAfterWarmup) ? [...health.compiledAfterWarmup] : null;
      late = Math.max(late, unitUsage.compiledAfterWarmup?.length ?? 0);
    } catch (error) { issue(warnings, 'shader-health', `shaderHealth unavailable: ${error?.message ?? error}`); }
  }
  const afterReveal = t.stage?.programsAfterReveal;
  if (Number.isFinite(afterReveal)) late = Math.max(late, afterReveal);

  // 2. BLEND hair. Glass and eyes may blend.
  for (const [material, object] of materials) {
    if (isBlendHair(material, object)) {
      issue(errors, 'blend-hair', `${nameOf(material)} on ${object.name || object.type} is hair drawn with BLEND; use alpha hash (convertBlendHair)`,
        { material: nameOf(material), object: object.name || object.type });
    }
  }

  // 3. Pipeline and output integrity.
  const p = t.pipeline, lens = t.lens;
  if (!p) issue(errors, 'pipeline', 'no photoreal pipeline on this target (createPhotorealPipeline or createPhotorealStage)');
  else if (p.disposed) issue(errors, 'pipeline', 'the photoreal pipeline is disposed');
  else {
    // The photographic output: the final lens shader writes saltOutput(c) and skips three's
    // tonemapping_fragment. An SDR or presenting output (hdr.js) is no photographic output.
    const out = lens?.output ?? null;
    if (!out || out.usesSDRShader || out.present !== undefined) {
      const kind = out ? ' (the lens output is an SDR or presenting output)' : '';
      const linear = !out && t.renderer && t.renderer.toneMapping === NoToneMapping
        ? ' and renderer.toneMapping is NoToneMapping: the frame reaches the screen linear' : '';
      issue(errors, 'output', `the photographic output is not active${kind}${linear}`);
    }
    if (!lens?.prepass || lens.prepass.enabled === false) issue(errors, 'prepass', 'the depth prepass is not active (photoreal30 on an HDR lens)');
    const temporal = options.temporal ?? !!lens?.temporal?.enabled;
    if (temporal && !p.taau) issue(errors, 'taau', 'the lens resolves temporally but TAAU is not installed (taau: {})');
    for (const s of p.skipped) {
      if (/unit/i.test(s.reason)) issue(errors, 'skipped', `${s.material}: ${s.part} skipped: ${s.reason}`, { ...s });
      else issue(warnings, 'skipped', `${s.material}: ${s.part} skipped: ${s.reason}`, { ...s });
    }
    for (const reason of p.reasons) issue(warnings, 'reason', reason);
  }
  // The C1 hook order of every visible material, hooked by this pipeline or by anything else.
  for (const material of materials.keys()) {
    let order;
    try { order = checkHookOrder(material); } catch { continue; }
    if (!order.ok) issue(errors, 'hook-order', `${nameOf(material)}: C1 hook order broken (${order.violations.join('; ')})`, { material: nameOf(material), violations: [...order.violations] });
  }

  const tel = options.telemetry == null ? null : checkTelemetry(options.telemetry, errors);
  if (tel?.lateCompiles !== undefined) late = Math.max(late, tel.lateCompiles);
  if (late > 0) issue(errors, 'late-compiles', `${late} programs compiled after warmup`, { lateCompiles: late });
  if (tel?.gpuMeanMs !== undefined && tel.gpuMeanMs > PHOTOREAL_AUDIT_LIMITS.gpuMeanMs) {
    issue(errors, 'gpu-mean', `GPU mean ${tel.gpuMeanMs.toFixed(2)} ms over ${PHOTOREAL_AUDIT_LIMITS.gpuMeanMs} ms`, { gpuMeanMs: tel.gpuMeanMs });
  }
  if (tel?.gpuP95Ms !== undefined && tel.gpuP95Ms > PHOTOREAL_AUDIT_LIMITS.gpuP95Ms) {
    issue(errors, 'gpu-p95', `GPU p95 ${tel.gpuP95Ms.toFixed(2)} ms over ${PHOTOREAL_AUDIT_LIMITS.gpuP95Ms} ms`, { gpuP95Ms: tel.gpuP95Ms });
  }

  // 4. Warnings: uncompressed textures (PBR, physical and the packed ARM map) and relief without the ARM map.
  const seenTextures = new Set();
  for (const [material] of materials) {
    const maps = PBR_MAPS.map(key => [key, material[key]]);
    maps.push(['userData.saltArmMap', material.userData?.saltArmMap]);
    for (const [key, tex] of maps) {
      if (!tex?.isTexture || seenTextures.has(tex) || tex.isCompressedTexture || tex.isRenderTargetTexture) continue;
      seenTextures.add(tex);
      const w = tex.image?.width ?? 0, h = tex.image?.height ?? 0;
      if (Math.max(w, h) >= PHOTOREAL_AUDIT_LIMITS.textureSize) {
        issue(warnings, 'uncompressed', `${nameOf(material)}.${key} is an uncompressed ${w} x ${h} texture; cook it to KTX2 (BC7/BC5)`,
          { material: nameOf(material), map: key, width: w, height: h });
      }
    }
    const relief = !!(material.displacementMap || material.bumpMap || material.userData?.saltRelief || material.userData?.saltPom);
    if (relief && !material.userData?.saltArmMap) {
      issue(warnings, 'relief-without-arm', `${nameOf(material)} has relief but no saltArmMap: ARH-POM and the packed ARM map do not run`, { material: nameOf(material) });
    }
  }

  // 5. Ground contact.
  let groundContact = null;
  if (options.ground !== false) {
    const skip = [...(options.skip ?? [])];
    if (t.rig?.sky?.isObject3D) skip.push(t.rig.sky);
    const groundOptions = { ...(options.ground && typeof options.ground === 'object' ? options.ground : {}) };
    groundOptions.skip = [...(groundOptions.skip ?? []), ...skip];
    groundContact = checkGroundContact(scene, groundOptions);
    const into = options.strictGround ? errors : warnings;
    for (const g of groundContact.issues) {
      const amount = g.kind === 'floating' ? `${(g.gapMeters * 100).toFixed(1)} cm above` : `${(g.sinkMeters * 100).toFixed(1)} cm below`;
      issue(into, `ground-${g.kind}`, `${g.name} is ${g.kind}: ${amount} the ground at y = ${g.groundY.toFixed(3)}`,
        { object: g.object, kind: g.kind, gapMeters: g.gapMeters, boxMinY: g.boxMinY, groundY: g.groundY });
    }
    for (const message of groundContact.errors) issue(warnings, 'ground-input', message);
    for (const u of groundContact.unchecked) issue(warnings, 'ground-input', `${u.name}: not checked (${u.reason})`, { object: u.name });
  }

  return {
    pass: errors.length === 0, errors, warnings, unitUsage, groundContact,
    pipeline: p && !p.disposed ? p.report() : null
  };
}

/**
 * A reusable audit bound to one target: run(options) resolves with auditPhotoreal(target, options),
 * checkUnits() with the unit part alone, log(result) prints a short summary, dispose() drops the target.
 */
export function createPhotorealAudit(options = {}) {
  if (options === null || typeof options !== 'object') throw TypeError('Expected audit options');
  const { target = null, ...defaults } = options;
  let bound = target, last = null;
  return {
    get target() { return bound; },
    get last() { return last; },
    async run(more = {}) {
      if (!bound) throw Error('createPhotorealAudit: no target (pass { target })');
      last = await auditPhotoreal(bound, { ...defaults, ...more });
      return last;
    },
    async checkUnits() {
      if (!bound) throw Error('createPhotorealAudit: no target (pass { target })');
      const result = await auditPhotoreal(bound, { ...defaults, ground: false, shaderHealth: false });
      return { ...result.unitUsage, errors: result.errors.filter(e => e.code === 'units') };
    },
    log(result = last, sink = console) {
      if (!result) return '';
      const text = `[salt-audit] ${result.pass ? 'PASS' : 'FAIL'}: ${result.errors.length} errors, ${result.warnings.length} warnings` +
        result.errors.map(e => `\n  error ${e.code}: ${e.message}`).join('') + result.warnings.map(w => `\n  warning ${w.code}: ${w.message}`).join('');
      sink?.log?.(text);
      return text;
    },
    dispose() { bound = null; last = null; }
  };
}
