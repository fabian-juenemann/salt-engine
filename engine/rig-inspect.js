// Inspection, live tuning and look-dev helpers for createStageRig(). A rig loads this module on the
// first call of one of its methods (rig.inspect(), rig.tune(), ...), so a rig that never asks pays
// nothing. Every helper takes the rig handle, gives back renderer state, camera, layers and targets,
// and allocates only while it runs. All helpers are async.
import {
  Box3, DoubleSide, FrontSide, Frustum, Group, Matrix4, Mesh, MeshBasicMaterial,
  OrthographicCamera, PerspectiveCamera, Raycaster, SphereGeometry, Vector3
} from 'three';
import { textureUnits } from './material-hooks.js';
import { writePhoto } from './photo.js';
import { sunVector, yawForSun } from './weather.js';

const DEG = Math.PI / 180;
/** Height of the reference adult in meters, used by scaleAudit(). */
export const HUMAN_HEIGHT = 1.72;
/** QA limit: more fragment texture units than this is a problem (WebGL 2 guarantees 16). */
export const QA_UNIT_LIMIT = 15;
// Layer for isolated look-dev renders. The main camera never shows it.
const LOOKDEV_LAYER = 31;
// Default names of engine objects that predate userData.saltKind.
const NAME_KINDS = /* @__PURE__ */ Object.freeze({
  SaltOceanPlane: 'water', Person: 'person', People: 'crowd', Crowd: 'crowd', CrowdTiers: 'crowd', Hands: 'hands'
});
const SUBJECT_KINDS = /* @__PURE__ */ new Set(['person', 'actor', 'crowd', 'hands']);
const HUMAN_KINDS = /* @__PURE__ */ new Set(['person', 'actor']);
// WebGL 2 sampler and matrix types, by their fixed enum values.
const SAMPLERS = /* @__PURE__ */ new Set([0x8B5E, 0x8B5F, 0x8B60, 0x8B62, 0x8DC1, 0x8DC4, 0x8DC5, 0x8DCA, 0x8DCB, 0x8DCC,
  0x8DCF, 0x8DD2, 0x8DD3, 0x8DD4, 0x8DD7]);
const MATRIX_COLUMNS = /* @__PURE__ */ new Map([[0x8B5A, 2], [0x8B5B, 3], [0x8B5C, 4], [0x8B65, 2], [0x8B66, 2], [0x8B67, 3],
  [0x8B68, 3], [0x8B69, 4], [0x8B6A, 4]]);

// Rounded, and + 0 turns -0 into 0 so the JSON reads the same as the object.
const round = (v, digits = 3) => Number.isFinite(v) ? Math.round(v * 10 ** digits) / 10 ** digits + 0 : null;
const vec = (v, digits = 3) => [round(v.x, digits), round(v.y, digits), round(v.z, digits)];
const hex = c => '#' + c.getHexString();
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
// Degrees in (-180, 180]: 0 is +Z, 90 is +X.
const azimuthOf = d => {
  const a = Math.atan2(d.x ?? d[0], d.z ?? d[2]) / DEG;
  return a <= -180 ? a + 360 : a;
};
const labelOf = o => o?.name || o?.type || 'object';
const finite = v => typeof v === 'number' && Number.isFinite(v);

/** Live values of an object as plain JSON: numbers rounded, colors as hex, nested objects skipped. */
function plain(source) {
  const out = {};
  for (const [key, value] of Object.entries(source ?? {})) {
    if (typeof value === 'number') out[key] = round(value, 5);
    else if (typeof value === 'boolean' || typeof value === 'string') out[key] = value;
    else if (value?.isColor) out[key] = hex(value);
    else if (value?.isVector3) out[key] = vec(value);
  }
  return out;
}

/** Objects that announce themselves with userData.saltKind, or carry a known engine name. */
export function discover(root) {
  const found = [];
  const walk = object => {
    const kind = object.userData?.saltKind ?? (Object.hasOwn(NAME_KINDS, object.name) ? NAME_KINDS[object.name] : null);
    if (kind) {
      found.push({ object, kind, handle: object.userData?.saltHandle ?? null });
      return;
    }
    for (const child of object.children) walk(child);
  };
  if (root) walk(root);
  return found;
}

function sunDirection(rig, out) {
  if (rig.lens?.sunDirection?.isVector3 && rig.lens.sunDirection.lengthSq() > 0) return out.copy(rig.lens.sunDirection);
  // A rig from attachRig() may have no sun.
  if (!rig.sun) return out.set(0, 1, 0);
  out.copy(rig.sun.position);
  if (rig.sun.target) out.sub(rig.sun.target.position);
  return out.lengthSq() > 0 ? out.normalize() : out.set(0, 1, 0);
}

function cameraPose(camera) {
  camera.updateMatrixWorld();
  const position = camera.getWorldPosition(new Vector3()), direction = camera.getWorldDirection(new Vector3());
  return {
    position: vec(position), direction: vec(direction), target: vec(position.addScaledVector(direction, 10)),
    fov: round(camera.fov, 2), near: round(camera.near), far: round(camera.far, 1), aspect: round(camera.aspect)
  };
}

const spread = d => d ? { p50: round(d.p50, 2), p95: round(d.p95, 2), samples: d.samples } : null;

/** A compact JSON snapshot of the rig: mode, scale, look, camera, sun, lens, shadows, cost and live objects. */
export async function inspect(rig) {
  const { stage, camera, lens, sun, fog, shadows, mood } = rig;
  const report = stage.report();
  const toSun = sunDirection(rig, new Vector3());
  const found = discover(rig.scene), counts = {};
  for (const { kind } of found) counts[kind] = (counts[kind] ?? 0) + 1;
  return {
    mode: rig.mode?.() ?? report.mode,
    scale: rig.scale?.name ?? null,
    look: rig.look?.key ?? null,
    mood: mood ? { name: mood.name ?? null, active: !!mood.active, progress: round(mood.progress) } : null,
    camera: cameraPose(camera),
    sun: sun ? {
      direction: vec(toSun), elevation: round(Math.asin(clamp(toSun.y, -1, 1)) / DEG, 2),
      azimuth: round(azimuthOf(toSun), 2), intensity: round(sun.intensity), color: hex(sun.color)
    } : null,
    lens: lens ? {
      active: stage.pass === lens, exposure: round(lens.exposure), bloom: round(lens.bloom),
      focus: round(lens.focus), aperture: round(lens.aperture),
      grade: lens.grade ? { contrast: round(lens.grade.x), saturation: round(lens.grade.y), warmth: round(lens.grade.z), vignette: round(lens.grade.w) } : null,
      temporal: lens.temporal ? !!lens.temporal.enabled : false
    } : null,
    fog: fog ? { density: round(fog.density, 6), color: hex(fog.color) } : null,
    heightFog: lens?.heightFog ? plain(lens.heightFog) : null,
    ao: lens?.ao ? { ...plain(lens.ao), fade: round(lens.aoFade ?? 1) } : null,
    contactShadows: lens?.contactShadows ? plain(lens.contactShadows) : null,
    shadowBox: {
      mode: shadows?.mode ?? null, half: round(shadows?.half), distance: round(shadows?.distance),
      mapSize: sun?.shadow?.mapSize?.x ?? null
    },
    render: {
      width: report.width, height: report.height, outputWidth: report.outputWidth, outputHeight: report.outputHeight,
      scale: round(report.scale), draws: report.draws, triangles: report.triangles, programs: report.programs,
      geometries: report.geometries, textures: report.textures
    },
    timing: { fps: round(report.fps, 1), frame: spread(report.frame), cpu: spread(report.cpu), gpu: spread(report.gpu) },
    objects: found.map(({ object, kind, handle }) => ({
      kind, name: labelOf(object), visible: object.visible,
      position: vec(object.getWorldPosition(new Vector3())), handle: !!handle
    })),
    counts
  };
}

// The hour of WeatherCycle whose sun stands at this elevation, morning or afternoon side.
function hourFor(elevation, afternoon) {
  const goal = Math.sin(elevation * DEG);
  let lo = afternoon ? 12 : 6, hi = afternoon ? 18 : 12;
  for (let i = 0; i < 40; i++) {
    const mid = (lo + hi) / 2;
    if ((sunVector(mid, 0)[1] < goal) !== afternoon) lo = mid; else hi = mid;
  }
  return (lo + hi) / 2;
}

function aimSun(rig, { elevation, azimuth }) {
  const { weather } = rig;
  const now = sunDirection(rig, new Vector3());
  const hourNow = weather.state?.hour ?? weather.keys[0].hour;
  // The day sun of WeatherCycle climbs from about 2.2 to 59.2 degrees.
  const lowest = Math.asin(sunVector(6, 0)[1]) / DEG, highest = Math.asin(sunVector(12, 0)[1]) / DEG;
  const wanted = finite(elevation) ? elevation : Math.asin(clamp(now.y, -1, 1)) / DEG;
  const hour = hourFor(clamp(wanted, lowest + 0.01, highest - 0.01), hourNow >= 12 && hourNow < 18);
  const side = finite(azimuth) ? azimuth : azimuthOf(now);
  for (const key of weather.keys) key.hour = hour;
  weather.yaw = yawForSun({ cameraAzimuth: side, side: 0, hour });
  rig.mood?._releaseSun?.();
  rig.mirrors?.invalidate?.();
  const v = sunVector(hour, weather.yaw);
  return { elevation: round(Math.asin(v[1]) / DEG, 2), azimuth: round(azimuthOf(v), 2), hour: round(hour, 3) };
}

const LENS_KEYS = /* @__PURE__ */ new Set(['exposure', 'bloom', 'grade', 'heightFog', 'ao', 'contactShadows']);
const toVector = (value, out) => Array.isArray(value) ? out.fromArray(value) : value?.isVector3 ? out.copy(value) :
  value && finite(value.x) ? out.set(value.x, value.y, value.z) : null;

/**
 * Live changes without a rebuild: exposure, bloom, grade, fog, heightFog, ao, sun {elevation, azimuth}
 * in degrees, mood (look name or { look, seconds }), wind (0..1 or { strength, direction }), ocean
 * { waves, foam, tint } through the saltHandle of each water, camera { position, target, fov, near, far }.
 * Only uniforms and plain values change, so no shader links. Returns { changed, ignored }.
 * exposure and grade are the authored values: as with any value a maker writes, the light studio of
 * the look and the night guard apply their correction on top each frame, so inspect() shows the result.
 */
export async function tune(rig, patch = {}) {
  if (!patch || typeof patch !== 'object') throw TypeError('tune() expects an object');
  const { lens, fog, camera, weather, mood, stage } = rig;
  const changed = {}, ignored = [];
  const note = (key, from, to) => { changed[key] = { from, to }; };
  const skip = (key, why) => { ignored.push(`${key}: ${why}`); };
  for (const [key, value] of Object.entries(patch)) {
    try {
      if (!lens && LENS_KEYS.has(key)) { skip(key, 'the rig has no lens'); continue; }
      switch (key) {
        case 'exposure':
          if (!finite(value) || value < 0) { skip(key, 'expected a number >= 0'); break; }
          note(key, round(lens.exposure), value); lens.exposure = value; break;
        case 'bloom':
          if (!finite(value) || value < 0) { skip(key, 'expected a number >= 0'); break; }
          if (!lens.halo) { skip(key, 'this lens was built without bloom'); break; }
          note(key, round(lens.bloom), value); lens.bloom = value; break;
        case 'grade': {
          if (!lens.grade) { skip(key, 'this lens has no grade'); break; }
          const from = { contrast: lens.grade.x, saturation: lens.grade.y, warmth: lens.grade.z, vignette: lens.grade.w };
          const g = lens.grade;
          if (finite(value.contrast)) g.x = value.contrast;
          if (finite(value.saturation)) g.y = value.saturation;
          if (finite(value.warmth)) g.z = value.warmth;
          if (finite(value.vignette)) g.w = value.vignette;
          note(key, from, { contrast: g.x, saturation: g.y, warmth: g.z, vignette: g.w }); break;
        }
        case 'fog': {
          if (!fog) { skip(key, 'the rig has no fog'); break; }
          const from = { density: fog.density, color: hex(fog.color) };
          const density = finite(value) ? value : value?.density;
          if (finite(density) && density >= 0) fog.density = density;
          if (value?.color !== undefined) {
            fog.color.set(value.color);
            // The light rig paints the look's fog color every frame; this makes the new color the look's.
            fog._saltLookFogColor = (fog._saltLookFogColor?.isColor ? fog._saltLookFogColor : fog.color.clone()).copy(fog.color);
          }
          note(key, from, { density: fog.density, color: hex(fog.color) }); break;
        }
        case 'heightFog':
        case 'ao':
        case 'contactShadows': {
          const target = lens[key];
          if (!target || typeof target !== 'object') { skip(key, `this lens has no ${key}`); break; }
          const from = plain(target);
          for (const [name, v] of Object.entries(value ?? {})) {
            if (!(name in target)) { skip(`${key}.${name}`, 'unknown field'); continue; }
            if (target[name]?.isColor) {
              target[name].set(v);
              if (key === 'heightFog' && name === 'color') rig.heightFogFollowsFog = false;
            } else if (typeof target[name] === typeof v) target[name] = v;
            else skip(`${key}.${name}`, `expected ${typeof target[name]}`);
          }
          note(key, from, plain(target)); break;
        }
        case 'sun': {
          if (!weather?.keys?.length) { skip(key, 'the rig has no weather'); break; }
          const from = inspectSun(rig);
          note(key, from, aimSun(rig, value ?? {})); break;
        }
        case 'mood': {
          if (!mood) { skip(key, 'the rig has no mood'); break; }
          const spec = typeof value === 'string' ? { look: value } : value ?? {};
          const from = mood.name ?? rig.look?.key ?? null;
          mood.to(spec.look ?? spec.name, finite(spec.seconds) ? spec.seconds : 0);
          note(key, from, spec.look ?? spec.name); break;
        }
        case 'wind': {
          if (!weather?.keys?.length) { skip(key, 'the rig has no weather'); break; }
          const strength = finite(value) ? value : value?.strength, from = { strength: weather.keys[0].wind ?? 0, direction: round(weather.bearing / DEG, 2) };
          if (finite(strength)) for (const k of weather.keys) k.wind = clamp(strength, 0, 1);
          // Direction in degrees: 0 blows towards +X, 90 towards +Z.
          if (finite(value?.direction)) weather.bearing = value.direction * DEG;
          note(key, from, { strength: weather.keys[0].wind ?? 0, direction: round(weather.bearing / DEG, 2) }); break;
        }
        case 'ocean':
        case 'water': {
          const waters = discover(rig.scene).filter(f => f.kind === 'water');
          if (!waters.length) { skip(key, 'no water in the scene'); break; }
          for (const { object, handle } of waters) {
            const h = handle ?? object;
            for (const [field, setter] of [['waves', 'setWaves'], ['foam', 'setFoam'], ['tint', 'setTint']]) {
              if (value?.[field] === undefined) continue;
              if (typeof h[setter] !== 'function') { skip(`${key}.${field}`, `${labelOf(object)} has no ${setter}()`); continue; }
              h[setter](value[field]);
              note(`${key}.${field}:${labelOf(object)}`, null, value[field]);
            }
          }
          break;
        }
        case 'camera': {
          const from = cameraPose(camera), at = new Vector3();
          if (toVector(value?.position, at)) camera.position.copy(at);
          if (toVector(value?.target, at)) camera.lookAt(at);
          let projection = false;
          for (const name of ['fov', 'near', 'far']) if (finite(value?.[name]) && value[name] > 0) { camera[name] = value[name]; projection = true; }
          if (projection) camera.updateProjectionMatrix();
          camera.updateMatrixWorld();
          // A cut, so temporal history does not smear the old view into the new one.
          lens?.cut?.();
          note(key, from, cameraPose(camera)); break;
        }
        default:
          skip(key, 'unknown setting');
      }
    } catch (error) {
      skip(key, error?.message ?? String(error));
    }
  }
  stage.request?.();
  return { changed, ignored };
}

function inspectSun(rig) {
  const d = sunDirection(rig, new Vector3());
  return { elevation: round(Math.asin(clamp(d.y, -1, 1)) / DEG, 2), azimuth: round(azimuthOf(d), 2) };
}

// ---------------------------------------------------------------------------------------------------
// Shader health: exact counts from the linked programs, a prediction per material, and compile drift.

function sourceOf(gl, shader) {
  try { return shader ? gl.getShaderSource(shader) ?? null : null; } catch { return null; }
}

/**
 * A readable name for a linked program. Three names a program after the material that linked it, which
 * is often unnamed; another material may share the program. Never empty.
 */
function programLabel(entry, material) {
  return entry?.name || material?.name || material?.type || entry?.type || `program ${entry?.id ?? '?'}`;
}

/** Program -> a material that uses it, preferring named ones, for the materials of the scene. */
function programMaterials(renderer, scene) {
  const found = new Map();
  if (!renderer?.properties?.has || !scene) return found;
  for (const material of sceneMaterials(scene).keys()) {
    if (!renderer.properties.has(material)) continue;
    const props = renderer.properties.get(material);
    const add = program => {
      if (!program) return;
      const known = found.get(program);
      if (!known || (!known.name && material.name)) found.set(program, material);
    };
    add(props.currentProgram);
    if (props.programs?.values) for (const program of props.programs.values()) add(program);
  }
  return found;
}

/** Fragment texture units and uniform vectors of one linked program, read from the GL. */
function countProgram(gl, entry, name = programLabel(entry, null)) {
  const program = entry.program;
  const n = program ? Number(gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS)) || 0 : 0;
  const fragment = sourceOf(gl, entry.fragmentShader);
  let blocks = null;
  if (n && typeof gl.getActiveUniforms === 'function') {
    const indices = Array.from({ length: n }, (_, i) => i);
    const list = gl.getActiveUniforms(program, indices, gl.UNIFORM_BLOCK_INDEX);
    if (list && list.length === n) blocks = list;
  }
  const seen = new Map();
  let units = 0, vectors = 0;
  for (let i = 0; i < n; i++) {
    const info = gl.getActiveUniform(program, i);
    if (!info) continue;
    // Members of uniform blocks do not use default-block vectors.
    if (blocks && blocks[i] !== -1 && blocks[i] !== null && blocks[i] !== undefined) continue;
    const base = info.name.split(/[.[]/)[0];
    // Uniforms of the vertex shader only do not count for the fragment stage.
    if (fragment) {
      let used = seen.get(base);
      if (used === undefined) seen.set(base, used = new RegExp('\\b' + base + '\\b').test(fragment));
      if (!used) continue;
    }
    const size = info.size || 1;
    if (SAMPLERS.has(info.type)) units += size;
    else vectors += (MATRIX_COLUMNS.get(info.type) ?? 1) * size;
  }
  return { name, units, vectors, uniforms: n, exact: !!fragment };
}

function sceneMaterials(scene) {
  const found = new Map();
  scene.traverse(o => {
    if (!o.isMesh && !o.isPoints && !o.isLine && !o.isSprite) return;
    for (const m of Array.isArray(o.material) ? o.material : [o.material]) if (m && !found.has(m)) found.set(m, o);
  });
  return found;
}

// Options of audit(), shaderHealth() and qaCheck(): customEnvironment skips the metal check (the
// project lights metal its own way), ignoreMaterials (names or Material objects) skips their checks.
function checkOptions({ customEnvironment = false, ignoreMaterials = null } = {}) {
  if (typeof customEnvironment !== 'boolean') throw TypeError('customEnvironment must be a boolean');
  if (ignoreMaterials !== null && !Array.isArray(ignoreMaterials)) throw TypeError('ignoreMaterials must be an array of names or materials');
  const ignored = new Set();
  for (const m of ignoreMaterials ?? []) {
    if (typeof m !== 'string' && !m?.isMaterial) throw TypeError('ignoreMaterials must be an array of names or materials');
    ignored.add(m);
  }
  return { customEnvironment, ignores: material => ignored.size > 0 && (ignored.has(material) || (!!material.name && ignored.has(material.name))) };
}

/** Names of the programs linked since the last rig.warmup() outside reveal/audit, or null before the first. */
function lateNames(rig, entries, owners) {
  const warmed = rig._warm?.programs ?? null;
  if (!warmed) return null;
  const revealed = rig.stage?.revealedPrograms;
  return entries.filter(p => !warmed.has(p) && !revealed?.has(p)).map(p => programLabel(p, owners.get(p)));
}

/**
 * Per linked program: fragment texture units and uniform vectors read from the GL. Per material:
 * the program it uses and the prediction of material-hooks.js textureUnits() (skipped with
 * predict: false). Flags metallic materials without an environment, and lists programs linked after warmup.
 */
export async function shaderHealth(rig, { predict = true, ...options } = {}) {
  const { customEnvironment, ignores } = checkOptions(options);
  const r = rig.stage.renderer, gl = r.getContext(), scene = rig.scene;
  const entries = r.info.programs ?? [];
  const owners = programMaterials(r, scene);
  const counted = new Map(entries.map(p => [p, countProgram(gl, p, programLabel(p, owners.get(p)))]));
  const predictUnits = predict ? textureUnits : null;
  const limits = {
    units: Number(gl.getParameter(gl.MAX_TEXTURE_IMAGE_UNITS)) || 16,
    vectors: Number(gl.getParameter(gl.MAX_FRAGMENT_UNIFORM_VECTORS)) || 224
  };
  const materials = [], flags = [];
  for (const [material, owner] of sceneMaterials(scene)) {
    const program = r.properties?.has?.(material) ? r.properties.get(material).currentProgram : null;
    const real = program ? counted.get(program) : null;
    let predicted = null;
    if (predictUnits) {
      try { predicted = predictUnits(material, { scene, renderer: r }); } catch (error) { predicted = { error: error?.message }; }
    }
    const metal = (material.metalness ?? 0) > 0.5, skipped = ignores(material);
    const entry = {
      name: material.name || material.type, owner: labelOf(owner), program: real?.name ?? null,
      units: real?.units ?? null, vectors: real?.vectors ?? null,
      predicted: finite(predicted?.total) ? predicted.total : null, parts: predicted?.parts ?? null,
      metal: metal || undefined, ignored: skipped || undefined
    };
    // The material itself, not enumerable: JSON reports stay as they were, audits match by object.
    Object.defineProperty(entry, 'material', { value: material });
    materials.push(entry);
    if (metal && !skipped && !customEnvironment && !scene.environment && !material.envMap) {
      flags.push({ code: 'metal-without-environment', material: material.name || material.type, object: labelOf(owner) });
    }
  }
  const programs = [...counted.values()];
  let worst = null;
  for (const p of programs) if (!worst || p.units > worst.units) worst = p;
  const late = lateNames(rig, entries, owners);
  return {
    limits, programs, materials, flags,
    worst: worst ? { name: worst.name, units: worst.units, vectors: worst.vectors } : null,
    compileDelta: late ? late.length : null,
    compiledAfterWarmup: late,
    predictor: predictUnits ? 'textureUnits' : null
  };
}

// ---------------------------------------------------------------------------------------------------
// Rays: sightlines, ground, camera inside geometry, scale.

// Read only. A Raycaster keeps the vectors given to its constructor and ray.set() copies into them,
// so rays are always built empty and aimed with ray.set().
const DOWN = /* @__PURE__ */ Object.freeze(/* @__PURE__ */ new Vector3(0, -1, 0)), UP = /* @__PURE__ */ Object.freeze(/* @__PURE__ */ new Vector3(0, 1, 0));
const AXES = /* @__PURE__ */ Object.freeze(/* @__PURE__ */ [/* @__PURE__ */ new Vector3(1, 0, 0), /* @__PURE__ */ new Vector3(-1, 0, 0), UP, DOWN,
  /* @__PURE__ */ new Vector3(0, 0, 1), /* @__PURE__ */ new Vector3(0, 0, -1)].map(Object.freeze));

/** Visible meshes that can block a view or carry a foot. The sky and near-invisible layers do not. */
function solidMeshes(scene) {
  const list = [];
  scene.traverseVisible(o => {
    if (!o.isMesh || o.userData?.saltSky || o.userData?.noRaycast) return;
    const materials = Array.isArray(o.material) ? o.material : [o.material];
    if (materials.every(m => !m || m.visible === false || m.transparent && m.opacity < 0.3)) return;
    list.push(o);
  });
  return list;
}

function subtree(object) {
  const set = new Set();
  object?.traverse(o => set.add(o));
  return set;
}

const worldNormal = (hit, out, m = new Matrix4()) => {
  if (!hit.face) return out.set(0, 0, 0);
  m.copy(hit.object.matrixWorld);
  if (hit.object.isInstancedMesh && hit.instanceId !== undefined) {
    hit.object.getMatrixAt(hit.instanceId, m);
    m.premultiply(hit.object.matrixWorld);
  }
  return out.copy(hit.face.normal).transformDirection(m);
};

function sideOf(hit) {
  const m = hit.object.material;
  return (Array.isArray(m) ? m[hit.face?.materialIndex ?? 0] ?? m[0] : m)?.side ?? FrontSide;
}

/** Ray hits on both faces, with the side of the material each mesh really has. Materials are back at once. */
function castBoth(ray, meshes, probe) {
  const hits = [];
  for (const mesh of meshes) {
    const own = mesh.material;
    mesh.material = probe;
    const found = [];
    try { ray.intersectObject(mesh, false, found); } finally { mesh.material = own; }
    for (const hit of found) hits.push(hit);
  }
  return hits.sort((a, b) => a.distance - b.distance);
}

function eyeOf(camera) {
  camera.updateMatrixWorld();
  return camera.getWorldPosition(new Vector3());
}

/** Below ground: nothing under the eye, and the first surface above it faces up. */
function groundState(eye, meshes, layers) {
  const ray = new Raycaster();
  ray.set(eye, DOWN);
  ray.layers.mask = layers;
  const below = ray.intersectObjects(meshes, false)[0] ?? null;
  if (below) return { below: false, groundY: round(below.point.y), clearance: round(eye.y - below.point.y) };
  const probe = new MeshBasicMaterial({ side: DoubleSide });
  try {
    ray.set(eye, UP);
    const above = castBoth(ray, meshes, probe)[0] ?? null;
    const n = above ? worldNormal(above, new Vector3()) : null;
    if (above && n.y > 0.3) return { below: true, groundY: round(above.point.y), clearance: round(eye.y - above.point.y), surface: labelOf(above.object) };
    return { below: false, groundY: null, clearance: null };
  } finally { probe.dispose(); }
}

/** Inside a closed mesh: at least 5 of 6 axis rays meet the back of a one-sided surface. */
function insideState(eye, meshes, layers, far) {
  const probe = new MeshBasicMaterial({ side: DoubleSide }), ray = new Raycaster(), n = new Vector3();
  ray.far = far;
  ray.layers.mask = layers;
  let enclosed = 0, by = null;
  try {
    for (const axis of AXES) {
      ray.set(eye, axis);
      const hit = castBoth(ray, meshes, probe)[0];
      if (hit && sideOf(hit) === FrontSide && worldNormal(hit, n).dot(axis) > 0) { enclosed++; by ??= labelOf(hit.object); }
    }
  } finally { probe.dispose(); }
  return { inside: enclosed >= 5, enclosed, by };
}

function resolveSubjects(rig, subjects) {
  let list = subjects ?? globalThis.window?.__saltSubjects ?? globalThis.__saltSubjects ?? null;
  if (!list) list = discover(rig.scene).filter(f => SUBJECT_KINDS.has(f.kind)).map(f => f.object);
  if (!Array.isArray(list)) list = [list];
  const found = [], missing = [];
  for (const entry of list) {
    const object = typeof entry === 'string' ? rig.scene.getObjectByName(entry) : entry?.isObject3D ? entry :
      entry?.object?.isObject3D ? entry.object : entry?.root?.isObject3D ? entry.root : null;
    if (!object) { missing.push(typeof entry === 'string' ? entry : labelOf(entry)); continue; }
    const kind = object.userData?.saltKind ?? (Object.hasOwn(NAME_KINDS, object.name) ? NAME_KINDS[object.name] : null);
    found.push({ object, name: labelOf(object), kind });
  }
  return { found, missing };
}

/**
 * Can the camera see each subject? One ray from the eye to the center of each subject (window.__saltSubjects,
 * the given list, or every person, actor, crowd and hands in the scene). Also reports a camera inside geometry.
 */
export async function sightlines(rig, subjects = null) {
  const camera = rig.camera, eye = eyeOf(camera), meshes = solidMeshes(rig.scene);
  const { found, missing } = resolveSubjects(rig, subjects);
  const frustum = new Frustum().setFromProjectionMatrix(new Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
  const ray = new Raycaster();
  ray.layers.mask = camera.layers.mask;
  const rows = found.map(({ object, name, kind }) => {
    const box = new Box3().setFromObject(object);
    const aim = box.isEmpty() ? object.getWorldPosition(new Vector3()) : box.getCenter(new Vector3());
    const way = aim.clone().sub(eye), distance = way.length();
    const own = subtree(object);
    ray.set(eye, way.normalize());
    ray.near = camera.near; ray.far = Math.max(camera.near, distance);
    const hit = ray.intersectObjects(meshes.filter(m => !own.has(m)), false)[0] ?? null;
    const screen = aim.clone().project(camera), inFrustum = frustum.containsPoint(aim);
    return {
      name, kind, distance: round(distance, 2), inFrustum, visible: inFrustum && !hit,
      blocker: hit ? labelOf(hit.object) : null, blockerDistance: hit ? round(hit.distance, 2) : null,
      screen: [round(screen.x), round(screen.y)]
    };
  });
  return { camera: vec(eye), ...insideState(eye, meshes, camera.layers.mask, 50), subjects: rows, missing };
}

/**
 * Feet on the ground and plausible size: feetY - groundY under each subject, and the height against a
 * 1.72 m adult for people and actors (or objects with userData.saltHuman).
 */
export async function scaleAudit(rig, subjects = null, { human = HUMAN_HEIGHT, tolerance = 0.2, gap = 0.05 } = {}) {
  const meshes = solidMeshes(rig.scene), { found, missing } = resolveSubjects(rig, subjects);
  const ray = new Raycaster();
  ray.layers.mask = rig.camera.layers.mask;
  const rows = found.map(({ object, name, kind }) => {
    const box = new Box3().setFromObject(object);
    if (box.isEmpty()) return { name, kind, empty: true, flags: [] };
    const size = box.getSize(new Vector3()), center = box.getCenter(new Vector3()), feetY = box.min.y;
    const own = subtree(object);
    ray.set(new Vector3(center.x, feetY + Math.max(1, Math.min(size.y, 3)), center.z), DOWN);
    const hit = ray.intersectObjects(meshes.filter(m => !own.has(m)), false)[0] ?? null;
    const groundY = hit ? hit.point.y : null, lift = groundY === null ? null : feetY - groundY;
    const isHuman = HUMAN_KINDS.has(kind) || object.userData?.saltHuman === true;
    const ratio = size.y / human, flags = [];
    if (lift !== null && lift > gap) flags.push('floating');
    if (lift !== null && lift < -gap) flags.push('sunk');
    if (isHuman && Math.abs(ratio - 1) > tolerance) flags.push('scale');
    return {
      name, kind, height: round(size.y), width: round(size.x), depth: round(size.z), feetY: round(feetY),
      groundY: round(groundY), gap: round(lift), humanRatio: round(ratio), human: isHuman, flags
    };
  });
  return { human, subjects: rows, problems: rows.filter(r => r.flags.length).length, missing };
}

// ---------------------------------------------------------------------------------------------------
// Pictures: light meter, map, swatches, pose views. All go through photo.js, which holds the stage and
// gives back the renderer state; this module gives back layers, fog and the sky.

function photoView(stage, camera) {
  return {
    renderer: stage.renderer, scene: stage.scene, camera, time: stage.time,
    get running() { return stage.running; }, get paused() { return stage.paused; },
    get drawing() { return stage.drawing; }, get disposed() { return stage.disposed; }, get lost() { return stage.lost; },
    hold: () => stage.hold(), dimensions: stage.dimensions, width: stage.width, height: stage.height
  };
}

/**
 * Top-down sRGB RGBA pixels of one camera view. lens: the LensPass for the full live look, or null.
 * Lens overlays (HUD, gizmos) stay out of these pictures.
 */
async function shoot(stage, camera, { width, height, samples = 1, lens = null, focus, signal }) {
  const data = new Uint8ClampedArray(width * height * 4);
  await writePhoto(photoView(stage, camera), tile => {
    const row = tile.width * 4;
    for (let y = 0; y < tile.height; y++) {
      data.set(tile.data.subarray(y * row, (y + 1) * row), ((tile.y + y) * width + tile.x) * 4);
    }
  }, { width, height, samples, lens, overlays: false, ...(finite(focus) ? { focus } : {}), ...(signal ? { signal } : {}) });
  return data;
}

function canvas2d(width, height) {
  const doc = globalThis.document;
  const canvas = doc?.createElement ? doc.createElement('canvas') :
    typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(width, height) : null;
  if (!canvas) return null;
  canvas.width = width; canvas.height = height;
  const ctx = canvas.getContext('2d');
  return ctx ? { canvas, ctx } : null;
}

async function urlOf(canvas) {
  if (typeof canvas.toDataURL === 'function') return canvas.toDataURL('image/png');
  const blob = await canvas.convertToBlob({ type: 'image/png' });
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let text = '';
  for (let i = 0; i < bytes.length; i += 32768) text += String.fromCharCode(...bytes.subarray(i, i + 32768));
  return 'data:image/png;base64,' + btoa(text);
}

/** A PNG data URL of RGBA pixels when the page has a canvas, otherwise null. */
async function dataURL(width, height, data) {
  if (typeof ImageData === 'undefined') return null;
  const surface = canvas2d(width, height);
  if (!surface) return null;
  surface.ctx.putImageData(new ImageData(data, width, height), 0, 0);
  return urlOf(surface.canvas);
}

const liveLens = rig => rig.stage.pass === rig.lens ? rig.lens : null;

/**
 * Meter the final picture (through the lens, downsampled): % clipped (a channel at 254 or more),
 * % crushed (luma at 4 or less), mean luminance, hero figure-ground contrast and the top-5 palette.
 */
export async function lightMeter(rig, { width = 192, height = null, hero = null, clip = 254, crush = 4, signal } = {}) {
  const { stage, camera } = rig;
  const dims = stage.dimensions, aspect = dims?.x > 0 && dims?.y > 0 ? dims.x / dims.y : camera.aspect || 16 / 9;
  const w = Math.max(8, Math.round(width)), h = height ? Math.max(8, Math.round(height)) : Math.max(8, Math.round(w / aspect));
  const data = await shoot(stage, camera, { width: w, height: h, samples: 1, lens: liveLens(rig), signal });
  const linear = new Float32Array(256);
  for (let i = 0; i < 256; i++) { const c = i / 255; linear[i] = c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; }
  const luminance = new Float32Array(w * h), bins = new Map();
  let clipped = 0, crushed = 0, total = 0;
  for (let i = 0, p = 0; i < data.length; i += 4, p++) {
    const r = data[i], g = data[i + 1], b = data[i + 2];
    if (Math.max(r, g, b) >= clip) clipped++;
    if (0.2126 * r + 0.7152 * g + 0.0722 * b <= crush) crushed++;
    total += luminance[p] = 0.2126 * linear[r] + 0.7152 * linear[g] + 0.0722 * linear[b];
    const key = (r >> 5) << 6 | (g >> 5) << 3 | b >> 5;
    const bin = bins.get(key);
    if (bin) { bin[0]++; bin[1] += r; bin[2] += g; bin[3] += b; } else bins.set(key, [1, r, g, b]);
  }
  const count = w * h;
  const palette = [...bins.values()].sort((a, b) => b[0] - a[0]).slice(0, 5).map(([n, r, g, b]) => ({
    hex: '#' + [r, g, b].map(v => Math.round(v / n).toString(16).padStart(2, '0')).join(''), share: round(100 * n / count, 2)
  }));
  return {
    width: w, height: h, clipped: round(100 * clipped / count, 2), crushed: round(100 * crushed / count, 2),
    meanLuminance: round(total / count, 4), hero: heroContrast(rig, hero, luminance, w, h), palette
  };
}

function heroContrast(rig, hero, luminance, w, h) {
  const { found } = resolveSubjects(rig, hero ?? null);
  const subject = found[0];
  if (!subject) return null;
  const box = new Box3().setFromObject(subject.object);
  if (box.isEmpty()) return null;
  const camera = rig.camera, p = new Vector3();
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (let i = 0; i < 8; i++) {
    p.set(i & 1 ? box.max.x : box.min.x, i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z).project(camera);
    if (p.z > 1) continue;
    x0 = Math.min(x0, (p.x + 1) / 2 * w); x1 = Math.max(x1, (p.x + 1) / 2 * w);
    y0 = Math.min(y0, (1 - p.y) / 2 * h); y1 = Math.max(y1, (1 - p.y) / 2 * h);
  }
  const ix0 = clamp(Math.floor(x0), 0, w), ix1 = clamp(Math.ceil(x1), 0, w), iy0 = clamp(Math.floor(y0), 0, h), iy1 = clamp(Math.ceil(y1), 0, h);
  if (ix1 <= ix0 || iy1 <= iy0) return { name: subject.name, onScreen: false };
  const padX = Math.ceil((ix1 - ix0) / 2), padY = Math.ceil((iy1 - iy0) / 2);
  const ox0 = clamp(ix0 - padX, 0, w), ox1 = clamp(ix1 + padX, 0, w), oy0 = clamp(iy0 - padY, 0, h), oy1 = clamp(iy1 + padY, 0, h);
  let inSum = 0, inN = 0, outSum = 0, outN = 0;
  for (let y = oy0; y < oy1; y++) for (let x = ox0; x < ox1; x++) {
    const l = luminance[y * w + x];
    if (x >= ix0 && x < ix1 && y >= iy0 && y < iy1) { inSum += l; inN++; } else { outSum += l; outN++; }
  }
  const inside = inN ? inSum / inN : 0, around = outN ? outSum / outN : 0;
  const ratio = (Math.max(inside, around) + 0.05) / (Math.min(inside, around) + 0.05);
  return {
    name: subject.name, onScreen: true, rect: [ix0, iy0, ix1 - ix0, iy1 - iy0], inside: round(inside, 4), around: round(around, 4),
    ratio: round(ratio, 2), ev: round(Math.log2((inside + 1e-4) / (around + 1e-4)), 2)
  };
}

/** Snapshot of renderer.info.memory and the program list. diff() names what grew since. */
export async function memoryGuard(rig) {
  const info = rig.stage.renderer.info;
  const take = () => ({ geometries: info.memory.geometries, textures: info.memory.textures, programs: (info.programs ?? []).length });
  const before = take(), known = new Set(info.programs ?? []);
  return {
    before,
    diff() {
      const now = take(), added = (info.programs ?? []).filter(p => !known.has(p));
      const delta = { geometries: now.geometries - before.geometries, textures: now.textures - before.textures, programs: now.programs - before.programs };
      const leaks = [];
      if (delta.textures > 0) leaks.push(`${delta.textures} more texture${delta.textures > 1 ? 's' : ''} on the GPU: dispose() what is no longer drawn`);
      if (delta.geometries > 0) leaks.push(`${delta.geometries} more geometr${delta.geometries > 1 ? 'ies' : 'y'} on the GPU`);
      if (added.length) leaks.push(`${added.length} program${added.length > 1 ? 's' : ''} linked since the snapshot`);
      const owners = added.length ? programMaterials(rig.stage.renderer, rig.scene) : null;
      return { before, now, delta, newPrograms: added.map(p => programLabel(p, owners.get(p))), leaks };
    }
  };
}

function mapObjects(rig, subjects, limit) {
  const picked = new Map();
  for (const { object, kind } of discover(rig.scene)) picked.set(object, kind);
  for (const { object, kind } of resolveSubjects(rig, subjects).found) if (!picked.has(object)) picked.set(object, kind);
  // Top-level things of a size that fits a floor plan.
  for (const object of rig.scene.children) {
    if (picked.size >= limit) break;
    if (picked.has(object) || object.isLight || object.isCamera || object.userData?.saltSky || !object.visible) continue;
    const box = new Box3().setFromObject(object);
    if (box.isEmpty()) continue;
    const size = box.getSize(new Vector3()), footprint = Math.max(size.x, size.z);
    // Grounds, floors and water sheets are the paper of the plan, not things on it.
    if (footprint > 400 || footprint >= 20 && size.y <= 0.05 * footprint) continue;
    picked.set(object, object.userData?.saltKind ?? null);
  }
  const forward = new Vector3();
  return [...picked].slice(0, limit).map(([object, kind]) => {
    const box = new Box3().setFromObject(object);
    object.updateWorldMatrix(true, false);
    forward.set(0, 0, 1).transformDirection(object.matrixWorld);
    const center = box.isEmpty() ? object.getWorldPosition(new Vector3()) : box.getCenter(new Vector3());
    return {
      name: labelOf(object), kind, center: [round(center.x, 2), round(center.z, 2)],
      box: box.isEmpty() ? null : [round(box.min.x, 2), round(box.min.z, 2), round(box.max.x, 2), round(box.max.z, 2)],
      height: box.isEmpty() ? 0 : round(box.max.y - box.min.y, 2), facing: round(azimuthOf(forward), 1),
      top: box.isEmpty() ? center.y : box.max.y, bottom: box.isEmpty() ? center.y : box.min.y
    };
  });
}

/**
 * One top-down floor plan: a meter grid, the camera's field of view, Box3 outlines and facing arrows
 * (+Z of each object). North (-Z) is up. Returns the plan as JSON, with dataURL when a canvas exists.
 */
export async function spatialMap(rig, { size = 512, margin = 4, subjects = null, limit = 64, render = true, signal } = {}) {
  const camera = rig.camera, eye = eyeOf(camera), look = camera.getWorldDirection(new Vector3());
  const objects = mapObjects(rig, subjects, limit);
  let minX = eye.x, maxX = eye.x, minZ = eye.z, maxZ = eye.z, top = eye.y, bottom = eye.y;
  for (const o of objects) {
    const [x0, z0, x1, z1] = o.box ?? [o.center[0], o.center[1], o.center[0], o.center[1]];
    // A discovered ocean would turn everything else into dots; it stays listed but sets no bounds.
    if (x1 - x0 > 400 || z1 - z0 > 400) continue;
    minX = Math.min(minX, x0); maxX = Math.max(maxX, x1); minZ = Math.min(minZ, z0); maxZ = Math.max(maxZ, z1);
    top = Math.max(top, o.top); bottom = Math.min(bottom, o.bottom);
  }
  // A square plan with a margin, so meters are the same in both directions.
  const span = Math.max(maxX - minX, maxZ - minZ, 4) + 2 * margin, cx = (minX + maxX) / 2, cz = (minZ + maxZ) / 2;
  const bounds = { minX: round(cx - span / 2, 2), maxX: round(cx + span / 2, 2), minZ: round(cz - span / 2, 2), maxZ: round(cz + span / 2, 2) };
  const steps = [1, 2, 5, 10, 20, 50, 100, 200, 500];
  const grid = steps.find(s => span / s <= 40) ?? 1000;
  const aspect = camera.aspect || 1, hfov = 2 * Math.atan(Math.tan(camera.fov * DEG / 2) * aspect);
  const reach = Math.min(camera.far, span), heading = azimuthOf(look) * DEG;
  const ray = a => [round(eye.x + Math.sin(heading + a) * reach, 2), round(eye.z + Math.cos(heading + a) * reach, 2)];
  const plan = {
    size: [size, size], bounds, metersPerPixel: round(span / size, 4), grid,
    camera: { x: round(eye.x, 2), y: round(eye.y, 2), z: round(eye.z, 2), heading: round(heading / DEG, 1), fov: round(hfov / DEG, 1), cone: [[round(eye.x, 2), round(eye.z, 2)], ray(-hfov / 2), ray(hfov / 2)] },
    objects: objects.map(({ top: _t, bottom: _b, ...o }) => ({
      ...o, arrow: [o.center, [round(o.center[0] + Math.sin(o.facing * DEG) * 1.2, 2), round(o.center[1] + Math.cos(o.facing * DEG) * 1.2, 2)]]
    })),
    dataURL: null
  };
  const surface = render ? canvas2d(size, size) : null;
  if (!surface || typeof ImageData === 'undefined') return plan;
  // The photo of the plan: orthographic, from above, without fog and sky.
  const map = new OrthographicCamera(-span / 2, span / 2, span / 2, -span / 2, 0.1, top - bottom + 200);
  map.position.set(cx, top + 100, cz); map.up.set(0, 0, -1); map.lookAt(cx, bottom, cz); map.updateMatrixWorld();
  map.layers.mask = camera.layers.mask;
  const { scene } = rig, fog = scene.fog, sky = rig.sky, skyVisible = sky?.visible;
  let data;
  try {
    scene.fog = null;
    if (sky) sky.visible = false;
    data = await shoot(rig.stage, map, { width: size, height: size, samples: 1, lens: null, signal });
  } finally {
    scene.fog = fog;
    if (sky) sky.visible = skyVisible;
  }
  const { ctx, canvas } = surface;
  ctx.putImageData(new ImageData(data, size, size), 0, 0);
  const px = x => (x - bounds.minX) / span * size, pz = z => (z - bounds.minZ) / span * size;
  ctx.lineWidth = 1; ctx.strokeStyle = 'rgba(255,255,255,0.22)';
  for (let g = Math.ceil(bounds.minX / grid) * grid; g <= bounds.maxX; g += grid) { ctx.beginPath(); ctx.moveTo(px(g), 0); ctx.lineTo(px(g), size); ctx.stroke(); }
  for (let g = Math.ceil(bounds.minZ / grid) * grid; g <= bounds.maxZ; g += grid) { ctx.beginPath(); ctx.moveTo(0, pz(g)); ctx.lineTo(size, pz(g)); ctx.stroke(); }
  const [c0, c1, c2] = plan.camera.cone;
  ctx.fillStyle = 'rgba(80,160,255,0.25)'; ctx.strokeStyle = 'rgba(80,160,255,0.9)';
  ctx.beginPath(); ctx.moveTo(px(c0[0]), pz(c0[1])); ctx.lineTo(px(c1[0]), pz(c1[1])); ctx.lineTo(px(c2[0]), pz(c2[1])); ctx.closePath(); ctx.fill(); ctx.stroke();
  ctx.font = '11px sans-serif';
  for (const o of plan.objects) {
    ctx.strokeStyle = 'rgba(255,210,80,0.95)'; ctx.fillStyle = 'rgba(255,210,80,0.95)';
    if (o.box) ctx.strokeRect(px(o.box[0]), pz(o.box[1]), px(o.box[2]) - px(o.box[0]), pz(o.box[3]) - pz(o.box[1]));
    const [[ax, az], [bx, bz]] = o.arrow;
    ctx.beginPath(); ctx.moveTo(px(ax), pz(az)); ctx.lineTo(px(bx), pz(bz)); ctx.stroke();
    ctx.beginPath(); ctx.arc(px(bx), pz(bz), 2.5, 0, Math.PI * 2); ctx.fill();
    ctx.fillText(o.name, px(o.center[0]) + 4, pz(o.center[1]) - 4);
  }
  ctx.fillStyle = 'rgba(255,255,255,0.8)';
  ctx.fillText(`${grid} m grid, north up`, 6, size - 6);
  plan.dataURL = await urlOf(canvas);
  return plan;
}

// Show only the look-dev layer, lit by the sun and sky of the rig. Returns the undo.
function isolate(rig, objects) {
  const saved = new Map();
  const add = o => { if (o && !saved.has(o)) { saved.set(o, o.layers.mask); o.layers.enable(LOOKDEV_LAYER); } };
  for (const o of [rig.sun, rig.hemi, rig.sky]) add(o);
  for (const root of objects) root.traverse(add);
  return () => { for (const [o, mask] of saved) o.layers.mask = mask; };
}

function asList(materials) {
  if (materials?.isMaterial) return [[materials.name || materials.type, materials]];
  if (Array.isArray(materials)) return materials.map(m => [m?.name || m?.type || 'material', m]);
  return Object.entries(materials ?? {});
}

/**
 * Look-dev board: one sphere per material in front of the live camera, under the sky, sun and
 * environment of the scene and through the lens. Only these spheres are drawn. Returns RGBA pixels,
 * the cell of each material and a PNG dataURL when a canvas exists.
 */
export async function materialSwatch(rig, materials, { size = 160, columns = 0, samples = 4, lens = true, signal } = {}) {
  const list = asList(materials).filter(([, m]) => m?.isMaterial);
  if (!list.length) throw TypeError('materialSwatch() expects one or more materials');
  const cols = columns > 0 ? columns : Math.ceil(Math.sqrt(list.length)), rows = Math.ceil(list.length / cols);
  const live = rig.camera, eye = eyeOf(live), q = live.getWorldQuaternion(live.quaternion.clone());
  const fov = 30, pitch = 1.25, distance = (rows * pitch / 2 + 0.35) / Math.tan(fov * DEG / 2);
  const view = new PerspectiveCamera(fov, cols / rows, 0.05, distance + 10);
  view.position.copy(eye); view.quaternion.copy(q); view.updateMatrixWorld();
  view.layers.set(LOOKDEV_LAYER);
  const sphere = new SphereGeometry(0.5, 48, 32), board = new Group();
  board.name = 'Salt swatch board';
  board.position.copy(eye).add(new Vector3(0, 0, -distance).applyQuaternion(q)); board.quaternion.copy(q);
  const cells = list.map(([name, material], i) => {
    const c = i % cols, r = Math.floor(i / cols);
    const mesh = new Mesh(sphere, material);
    mesh.position.set((c - (cols - 1) / 2) * pitch, ((rows - 1) / 2 - r) * pitch, 0);
    board.add(mesh);
    return { name, x: c * size, y: r * size, size };
  });
  board.traverse(o => o.layers.set(LOOKDEV_LAYER));
  rig.scene.add(board);
  board.updateMatrixWorld(true);
  const undo = isolate(rig, []);
  try {
    const width = cols * size, height = rows * size;
    const data = await shoot(rig.stage, view, { width, height, samples, lens: lens ? liveLens(rig) : null, focus: distance, signal });
    return { width, height, data, cells, dataURL: await dataURL(width, height, data) };
  } finally {
    undo();
    rig.scene.remove(board);
    sphere.dispose();
  }
}

/**
 * Turntable of one actor or object: front, right, back and left views side by side, isolated under
 * the sky and sun of the scene. Front is the +Z of the actor. Returns RGBA pixels and a dataURL when a canvas exists.
 */
export async function posePreview(rig, actor, { size = 256, samples = 4, lens = false, signal } = {}) {
  const object = actor?.isObject3D ? actor : actor?.object ?? actor?.root ?? actor?.group ?? actor?.mesh ?? null;
  if (!object?.isObject3D) throw TypeError('posePreview() expects an Object3D or an actor with .object');
  object.updateWorldMatrix(true, true);
  const box = new Box3().setFromObject(object);
  if (box.isEmpty()) throw RangeError('posePreview(): the actor has no geometry');
  const center = box.getCenter(new Vector3()), extent = box.getSize(new Vector3());
  const front = new Vector3(0, 0, 1).transformDirection(object.matrixWorld).setY(0);
  if (front.lengthSq() < 1e-8) front.set(0, 0, 1);
  front.normalize();
  const fov = 30, radius = Math.max(extent.y, Math.hypot(extent.x, extent.z)) * 0.5 + 0.1;
  const distance = radius / Math.sin(fov * DEG / 2);
  const view = new PerspectiveCamera(fov, 1, Math.max(0.01, distance - radius * 2), distance + radius * 2);
  view.layers.set(LOOKDEV_LAYER);
  const width = size * 4, height = size, data = new Uint8ClampedArray(width * height * 4), views = [];
  const undo = isolate(rig, [object]), way = new Vector3();
  try {
    for (let i = 0; i < 4; i++) {
      way.copy(front).applyAxisAngle(UP, i * Math.PI / 2);
      view.position.copy(center).addScaledVector(way, distance);
      view.lookAt(center); view.updateMatrixWorld();
      const part = await shoot(rig.stage, view, { width: size, height: size, samples, lens: lens ? liveLens(rig) : null, focus: distance, signal });
      for (let y = 0; y < size; y++) data.set(part.subarray(y * size * 4, (y + 1) * size * 4), (y * width + i * size) * 4);
      views.push({ angle: i * 90, x: i * size });
    }
  } finally { undo(); }
  return { width, height, data, views, subject: { name: labelOf(object), size: vec(extent) }, dataURL: await dataURL(width, height, data) };
}

// ---------------------------------------------------------------------------------------------------
// Audit and the ?qa=1 guard.

function metalProblems(rig, { customEnvironment, ignores }) {
  if (customEnvironment || rig.scene.environment) return [];
  const problems = [];
  for (const [material, owner] of sceneMaterials(rig.scene)) {
    if ((material.metalness ?? 0) > 0.5 && !material.envMap && owner.visible && !ignores(material)) {
      problems.push({ code: 'metal-without-environment', message: `metallic ${material.name || material.type} on ${labelOf(owner)} has no environment and renders dark` });
    }
  }
  return problems;
}

function groundProblems(rig) {
  const eye = eyeOf(rig.camera), state = groundState(eye, solidMeshes(rig.scene), rig.camera.layers.mask);
  return state.below ? [{ code: 'camera-below-ground', message: `camera at y ${round(eye.y, 2)} is under ${state.surface} (y ${state.groundY})` }] : [];
}

function unitProblems(health) {
  const problems = [];
  for (const m of health.materials) {
    if (m.ignored) continue;
    const units = m.units ?? m.predicted;
    if (units !== null && units > QA_UNIT_LIMIT) {
      problems.push({ code: 'texture-units', message: `${m.name} on ${m.owner} uses ${units} fragment texture units (limit ${QA_UNIT_LIMIT})` });
    }
  }
  return problems;
}

/**
 * Every check in one list: metal without environment, camera below ground or inside geometry,
 * materials over 15 texture units, subjects floating, sunk, off human scale or hidden.
 * customEnvironment: true skips the metal check; ignoreMaterials skips the checks of those materials.
 */
export async function audit(rig, { subjects = null, ...options } = {}) {
  const checks = checkOptions(options);
  const health = await shaderHealth(rig, options);
  const problems = [...metalProblems(rig, checks), ...groundProblems(rig), ...unitProblems(health)];
  const sight = await sightlines(rig, subjects);
  if (sight.inside) problems.push({ code: 'camera-inside', message: `camera is inside ${sight.by}` });
  for (const s of sight.subjects) if (s.inFrustum && !s.visible) problems.push({ code: 'subject-hidden', message: `${s.name} is hidden behind ${s.blocker}` });
  const scale = await scaleAudit(rig, subjects);
  for (const s of scale.subjects) for (const flag of s.flags) {
    problems.push({ code: 'subject-' + flag, message: flag === 'scale' ? `${s.name} is ${s.height} m tall (${s.humanRatio} of ${scale.human} m)` : `${s.name} is ${flag} by ${Math.abs(s.gap)} m` });
  }
  return {
    ok: problems.length === 0, problems,
    worstUnits: health.worst?.units ?? null, compileDelta: health.compileDelta, subjects: sight.subjects.length
  };
}

/** The ?qa=1 check: metal without environment, camera below ground, materials over 15 units. One warning. */
export async function qaCheck(rig, options = {}) {
  const checks = checkOptions(options);
  const problems = [...metalProblems(rig, checks), ...groundProblems(rig), ...unitProblems(await shaderHealth(rig, options))];
  if (problems.length) console.warn(`[SALT-QA] ${problems.length} problem${problems.length > 1 ? 's' : ''}: ` + problems.map(p => p.message).join(' | '));
  else console.info('[SALT-QA] no problems found');
  return problems;
}

/**
 * The ?qa=1 compile guard: one console.warn naming the programs linked since the last rig.warmup() that
 * no earlier call named. Each such program stalled a frame. Returns the new names (empty when none).
 */
export function qaLateCompiles(rig, { limit = 8 } = {}) {
  if (!(Number.isInteger(limit) && limit >= 1)) throw RangeError('qaLateCompiles() limit must be an integer >= 1');
  const warm = rig._warm, r = rig.stage.renderer;
  if (!warm?.programs) return [];
  const reported = warm.reported ??= new Set(), revealed = rig.stage.revealedPrograms;
  // stage.reveal() compiles after warmup on purpose, a few programs per frame without a stall.
  const fresh = (r.info.programs ?? []).filter(p => !warm.programs.has(p) && !reported.has(p) && !revealed?.has(p));
  if (!fresh.length) return [];
  for (const p of fresh) reported.add(p);
  const owners = programMaterials(r, rig.scene);
  const names = fresh.map(p => programLabel(p, owners.get(p)));
  const shown = names.slice(0, limit).join(', ') + (names.length > limit ? ` and ${names.length - limit} more` : '');
  console.warn(`[SALT-QA] ${names.length} shader program${names.length > 1 ? 's' : ''} compiled after warmup: ${shown}. ` +
    'Each stalls a frame; warm them with rig.warmup({ scenes: [...] }) or rig.warmup({ photo: true }).');
  return names;
}

const DEFAULT_CONTROL_SELECTOR = 'button, a[href], input:not([type="hidden"]), select, textarea, summary, [role="button"], [tabindex]:not([tabindex="-1"])';

function collectVisibleControls(selector = DEFAULT_CONTROL_SELECTOR) {
  if (typeof document === 'undefined' || typeof window === 'undefined') return [];
  const out = [];
  for (const el of document.querySelectorAll(selector)) {
    if (el.hidden || el.disabled || el.closest('[hidden], [inert], dialog:not([open])')) continue;
    const st = window.getComputedStyle(el);
    if (st.display === 'none' || st.visibility === 'hidden' || st.pointerEvents === 'none') continue;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) continue;
    out.push({ el, rect });
  }
  return out;
}

/**
 * Audit visible interactive DOM controls whose width or height is smaller than `min` CSS px
 * (WCAG 2.2 AA minimum target size is 24 px; recommended mobile tap target is 32-44 px).
 */
export function touchTargets(_rig, { min = 24, selector = DEFAULT_CONTROL_SELECTOR } = {}) {
  if (!Number.isFinite(min) || min <= 0) throw RangeError('touchTargets() min must be positive');
  const items = collectVisibleControls(selector);
  const tooSmall = [];
  for (const { el, rect } of items) {
    if (rect.width + 0.5 < min || rect.height + 0.5 < min) {
      tooSmall.push({
        tag: el.tagName.toLowerCase(),
        id: el.id || null,
        text: (el.getAttribute('aria-label') || el.textContent || '').trim().slice(0, 48),
        width: Math.round(rect.width * 10) / 10,
        height: Math.round(rect.height * 10) / 10
      });
    }
  }
  return { ok: tooSmall.length === 0, min, checked: items.length, tooSmall };
}

/**
 * Audit visible interactive DOM controls that extend outside the current viewport bounds
 * (ignoring items intentionally clipped inside horizontally scrollable containers).
 */
export function offscreenControls(_rig, { selector = DEFAULT_CONTROL_SELECTOR, margin = 1 } = {}) {
  if (typeof window === 'undefined') return { ok: true, viewport: { width: 0, height: 0 }, checked: 0, offscreen: [] };
  const vw = window.innerWidth, vh = window.innerHeight;
  const items = collectVisibleControls(selector);
  const offscreen = [];
  for (const { el, rect } of items) {
    if (rect.right > vw + margin || rect.left < -margin || rect.bottom > vh + margin || rect.top < -margin) {
      let clippedInScroll = false;
      for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
        const pst = window.getComputedStyle(p);
        if ((pst.overflowX === 'auto' || pst.overflowX === 'scroll') && p.scrollWidth > p.clientWidth + 1) {
          const pr = p.getBoundingClientRect();
          if (pr.left >= -margin && pr.right <= vw + margin) { clippedInScroll = true; break; }
        }
      }
      if (clippedInScroll) continue;
      offscreen.push({
        tag: el.tagName.toLowerCase(),
        id: el.id || null,
        text: (el.getAttribute('aria-label') || el.textContent || '').trim().slice(0, 48),
        left: Math.round(rect.left),
        top: Math.round(rect.top),
        right: Math.round(rect.right),
        bottom: Math.round(rect.bottom)
      });
    }
  }
  return { ok: offscreen.length === 0, viewport: { width: vw, height: vh }, checked: items.length, offscreen };
}
