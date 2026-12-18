// Light materials: puts the Salt light modules onto built-in MeshStandardMaterial and
// MeshPhysicalMaterial through material hooks. Every feature is its own hook and reuses the GLSL text
// and the uniform objects of its module: ray-reflections and ray-candidates (lamps), ray-mask (lamp
// visibility), emitter-bounce and bounce-light (bounce), glass SunWindow (windowLight), caustics,
// ray-shadows (capsules), lightmap, probes and sky-shade (cloudShade).
//
// The glue in this file is Salt's own code (MIT): world-space position, normal and view direction
// rebuilt from Three's view-space values, one sun filter slot in Three's light loop, and the step from
// Salt's ambient unit (radiance, E / PI, see lighting.js and lightmap.js) to Three's irradiance (E).
import {RedFormat, ShaderChunk, Vector2, Vector4} from 'three';
import {addTextureUnits, hookMaterial, removeTextureUnits, snapshotUnits, textureUnits} from './material-hooks.js';
import {replaceOnce as patchReplaceOnce} from './shader-patch.js';
import {lightGLSL} from './lighting.js';
import {RayReflections} from './ray-reflections.js';
import {RayCandidates} from './ray-candidates.js';
import {EmitterBounce} from './emitter-bounce.js';
import {BounceLight} from './bounce-light.js';
import {SunWindow} from './glass.js';
import {Caustics} from './caustics.js';
import {RayShadows} from './ray-shadows.js';
import {createLightmap} from './lightmap.js';
import {probeGLSL} from './probes.js';
import {SkyShade} from './sky-shade.js';
import {NOISE_GLSL, SHARED_NOISE_CLOUD, sharedNoise, sharedNoiseUniform} from './surface-detail.js';

/** Feature names in the order lightMaterials adds them. */
export const LIGHT_FEATURES = Object.freeze(['windowLight', 'caustics', 'capsules', 'cloudShade', 'lamps', 'bounce', 'probes', 'lightmap']);

const SUN_FILTERS = new Set(['windowLight', 'caustics', 'capsules', 'cloudShade']);
const OPTION_KEYS = new Set([...LIGHT_FEATURES, 'sunIndex', 'limit', 'auto']);
const LAMP_KEYS = new Set(['capacity', 'weight', 'composite', 'items', 'candidates', 'level', 'mask', 'channels',
  'fade', 'maxDistance', 'planeY', 'roughness', 'hysteresis']);
const BOUNCE_KEYS = new Set(['capacity', 'emitters']);
const EMITTER_KEYS = new Set(['count', 'weight', 'range']);
const PROBE_KEYS = new Set(['field', 'weight', 'bounce']);
const MARK = {
  declarations: '// salt-light: declarations',
  sun: '// salt-light: sun filters',
  indirect: '// salt-light: indirect',
  late: '// salt-light: lamps'
};
const SWIZZLE = 'xyzw';
const LOCKS = new WeakMap(); // material -> handle that owns its light hooks

const label = m => `${m?.type || 'Material'}${m?.name ? ` "${m.name}"` : ''}`;
const isObject = v => v !== null && typeof v === 'object';
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

function checkKeys(value, allowed, what) {
  if (!isObject(value) || Array.isArray(value)) return;
  for (const key of Object.keys(value)) {
    if (!allowed.has(key)) throw RangeError(`lightMaterials: unknown ${what} option "${key}"`);
  }
}

function amount(value, what) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) throw RangeError(`lightMaterials: ${what} must be a finite number >= 0`);
  return value;
}

// FNV-1a. Two handles with different GLSL get different hook ids, so Three never shares their programs.
function hash(text) {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
  return (h >>> 0).toString(36);
}

function samplerCount(glsl) {
  let n = 0;
  for (const m of glsl.matchAll(/\buniform\s+(?:(?:lowp|mediump|highp)\s+)?[iu]?sampler\w*\s+([^;]+);/g)) {
    for (const name of m[1].split(',')) {
      const size = name.match(/\[\s*(\d+)\s*\]/);
      n += size ? Number(size[1]) : 1;
    }
  }
  return n;
}

function replaceOnce(text, from, to, what) {
  return patchReplaceOnce(text, from, to, what, {scope: 'lightMaterials', strict: true});
}

// Remove one name from its "uniform <type> a,b,c;" statement. Throws unless it is declared exactly once.
function dropUniform(glsl, name) {
  let found = 0;
  const out = glsl.replace(/\buniform\s+(\w+)\s+([^;]+);/g, (all, type, list) => {
    const names = list.split(',').map(x => x.trim());
    if (!names.includes(name)) return all;
    found++;
    const rest = names.filter(x => x !== name);
    return rest.length ? `uniform ${type} ${rest.join(',')};` : '';
  });
  if (found !== 1) throw TypeError(`lightMaterials: expected one declaration of ${name}`);
  return out;
}

// Pack float uniforms of a module into one vector: the declarations become #define aliases of its components, so the
// module GLSL itself is unchanged. The packed slot reads the module's own slots whenever Three uploads it.
function packFloats(glsl, names, packed, slots) {
  if (names.length < 2 || names.length > 4) throw RangeError('lightMaterials: pack 2 to 4 floats');
  let out = glsl;
  for (const name of names) out = dropUniform(out, name);
  const value = names.length === 2 ? new Vector2() : new Vector4();
  const keys = ['x', 'y', 'z', 'w'];
  const head = `uniform vec${names.length} ${packed};\n` + names.map((n, i) => `#define ${n} ${packed}.${keys[i]}\n`).join('');
  const slot = {get value() { names.forEach((n, i) => { value[keys[i]] = slots[n].value; }); return value; }};
  return {glsl: head + out, slot};
}

// True when the Lighting noise is the default lattice that the B channel of the shared Salt noise repeats 2 x 2
// (surface-detail.js SHARED_NOISE_CLOUD). Then the clouds can read the shared saltNoise unit and look the same.
function defaultCloudNoise(lighting) {
  if (lighting.ownsNoise === false) return false;
  const tex = lighting.uniforms.saltNoise.value, n = SHARED_NOISE_CLOUD.size, data = tex?.image?.data;
  if (!tex?.isDataTexture || tex.format !== RedFormat || tex.image.width !== n || tex.image.height !== n || data?.length !== n * n) return false;
  const shared = sharedNoise().image, width = shared.width, bytes = shared.data, channel = 'rgba'.indexOf(SHARED_NOISE_CLOUD.channel);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (data[y * n + x] !== bytes[(y * width + x) * 4 + channel]) return false;
  return true;
}

let HELPERS = null;
// sat(), pow5() and noiseAt() come from lighting.js, so the modules see the functions they were written for.
function helpers() {
  if (HELPERS) return HELPERS;
  const pick = name => {
    const at = lightGLSL.indexOf(`float ${name}(`);
    const open = at < 0 ? -1 : lightGLSL.indexOf('{', at);
    for (let i = open, depth = 0; open >= 0 && i < lightGLSL.length; i++) {
      if (lightGLSL[i] === '{') depth++;
      else if (lightGLSL[i] === '}' && --depth === 0) return lightGLSL.slice(at, i + 1);
    }
    throw Error(`lightMaterials: lighting.js no longer defines ${name}()`);
  };
  return HELPERS = {sat: pick('sat'), pow5: pick('pow5'), noiseAt: pick('noiseAt')};
}

const LOOPS = {};
// Three's light loop with one extra line after the sun's light info. UNROLLED_LOOP_INDEX is replaced
// while Three unrolls the loop, so only the sun picks up the filters.
function sunLoop(kind) {
  if (LOOPS[kind]) return LOOPS[kind];
  const line = kind === 'sun' ? 'getSunLightInfo( sunLight, directLight );' : 'getDirectionalLightInfo( directionalLight, directLight );';
  const chunk = ShaderChunk.lights_fragment_begin;
  if (typeof chunk !== 'string' || chunk.split(line).length !== 2) throw Error(`lightMaterials: Three's lights_fragment_begin no longer contains "${line}"`);
  return LOOPS[kind] = chunk.replace(line, () => `${line}
		#if ( UNROLLED_LOOP_INDEX == SALT_SUN_INDEX )
		directLight.color *= saltLitTint;
		#endif`);
}

// World-space values for the modules, rebuilt from Three's view-space varyings.
const CONTEXT = `
vec3 saltLitP=((vec4(-vViewPosition,1.)-viewMatrix[3])*viewMatrix).xyz;
vec3 saltLitN=inverseTransformDirection(normal,viewMatrix);
vec3 saltLitG=inverseTransformDirection(nonPerturbedNormal,viewMatrix);
vec3 saltLitV=inverseTransformDirection(isOrthographic?vec3(0.,0.,1.):normalize(vViewPosition),viewMatrix);
`;

// textureUnits() lives in material-hooks.js (beside addTextureUnits) so inspection tools can use it without
// loading this module; it is re-exported here unchanged.
export {textureUnits};

const describe = parts => Object.entries(parts).map(([k, n]) => `${k} ${n}`).join(', ') || 'nothing';

function collect(target) {
  const out = [], seen = new Set();
  const take = (m, strict) => {
    if (!m?.isMeshStandardMaterial || m.isShaderMaterial) {
      if (strict) throw TypeError(`lightMaterials needs MeshStandardMaterial or MeshPhysicalMaterial, not ${m?.isMaterial ? label(m) : typeof m}`);
      return;
    }
    if (!seen.has(m)) { seen.add(m); out.push(m); }
  };
  const visit = item => {
    if (Array.isArray(item)) item.forEach(visit);
    else if (item?.isObject3D) item.traverse(o => { for (const m of [o.material ?? []].flat()) take(m, false); });
    else take(item, true);
  };
  visit(target);
  if (!out.length) throw RangeError('lightMaterials found no MeshStandardMaterial or MeshPhysicalMaterial');
  return out;
}

const isWindow = v => v instanceof SunWindow || (typeof v?.header === 'string' && v.header.includes('vec3 tintAt(') && v.sampler && v.uniforms);

function panesOf(value, lighting) {
  const list = Array.isArray(value) ? value : isObject(value) && Array.isArray(value.panes) ? value.panes : [value];
  if (!list.length) throw RangeError('lightMaterials: windowLight needs at least one pane');
  return list.map((item, i) => {
    if (isWindow(item)) return {pane: item, owned: false};
    if (!isObject(item)) throw TypeError('lightMaterials: windowLight expects a SunWindow, pane options or a list of them');
    return {pane: new SunWindow(lighting, {index: i, ...item}), owned: true};
  });
}

/**
 * Put Salt light features onto MeshStandardMaterial and MeshPhysicalMaterial. rootOrMaterials is an object
 * (every standard material below it), one material or a list. Each feature is one material hook; values stay
 * live through handle.set(), and handle.dispose() restores the original programs.
 */
export function lightMaterials(rig, rootOrMaterials, options = {}) {
  if (!isObject(options)) throw TypeError('lightMaterials options must be an object');
  for (const key of Object.keys(options)) if (!OPTION_KEYS.has(key)) throw RangeError(`lightMaterials: unknown option "${key}"`);
  const materials = collect(rootOrMaterials);
  for (const m of materials) {
    if (LOCKS.has(m)) throw Error(`lightMaterials: ${label(m)} already has light materials. Dispose the first handle before adding a second one.`);
  }
  const lighting = rig?.lighting ?? null;
  const scene = rig?.scene ?? null;
  const renderer = rig?.stage?.renderer ?? rig?.renderer ?? null;
  const camera = rig?.camera ?? null;
  const on = name => options[name] != null && options[name] !== false;
  const needLighting = name => {
    if (!lighting?.uniforms?.saltSun) throw TypeError(`lightMaterials: "${name}" needs rig.lighting (a Salt Lighting)`);
  };
  const sunIndex = options.sunIndex ?? 0;
  if (!Number.isInteger(sunIndex) || sunIndex < 0 || sunIndex > 15) throw RangeError('lightMaterials: sunIndex must be an integer 0..15');
  if (options.limit != null && (!Number.isInteger(options.limit) || options.limit < 1)) throw RangeError('lightMaterials: limit must be a positive integer');

  const owned = []; // objects this call created and disposes again
  let ownsCaustics = false, ownsCloud = false;
  const features = [];
  const state = {time: 0, level: 1};
  const probeWeight = {value: 1}, bounceScale = {value: 1};
  const handle = {
    materials, features: [], reflections: null, candidates: null, mask: null, bounceLight: null, emitterBounce: null,
    windows: [], caustics: null, capsules: null, cloudShade: null, lightmap: null, probes: null, time: 0
  };
  const feature = (name, spec) => features.push({name, units: {}, uniforms: {}, ops: [], ...spec});

  try {
    // windowLight: one SunWindow per pane, one texture unit each.
    if (on('windowLight')) {
      needLighting('windowLight');
      const list = panesOf(options.windowLight, lighting), names = new Set();
      let header = '', calls = '';
      const uniforms = {};
      for (const {pane} of list) {
        const name = pane.header.match(/uniform sampler2D (pane\d+)Map;/)?.[1];
        if (!name) throw TypeError('lightMaterials: windowLight expects SunWindow panes');
        if (names.has(name)) throw RangeError(`lightMaterials: two windowLight panes use index ${name.slice(4)}`);
        names.add(name);
        const fn = `saltLitWindow${name.slice(4)}`;
        let text = replaceOnce(pane.header, 'vec3 tintAt(', `vec3 ${fn}(`, 'a SunWindow header must define tintAt once');
        const {[name + 'Sun']: sun, ...own} = pane.uniforms;
        if (sun === lighting.uniforms.saltSun) text = dropUniform(text, name + 'Sun').replace(new RegExp(`\\b${name}Sun\\b`, 'g'), 'saltSun');
        else own[name + 'Sun'] = sun;
        header += text;
        calls += `saltLitTint*=${fn}(saltLitP);\n`;
        Object.assign(uniforms, own);
        handle.windows.push(pane);
      }
      feature('windowLight', {
        id: 'salt-light-window', uniforms, units: {'salt-light-window': samplerCount(header)},
        ops: [['fragment', MARK.declarations, header, 'before'], ['fragment', MARK.sun, calls, 'before']]
      });
    }

    // caustics: Caustics receiver header, one unit for the focus map (+1 with waterline ripples).
    if (on('caustics')) {
      needLighting('caustics');
      let c = options.caustics;
      if (!(c instanceof Caustics || (typeof c?.update === 'function' && c?.uniforms?.saltCFocus && typeof c.header === 'string'))) {
        c = new Caustics(lighting, c === true ? {} : c);
        owned.push(c);
        ownsCaustics = true;
      }
      if (!c.header.includes('vec3 saltCaustic(vec3 p,vec3 n)')) throw TypeError('lightMaterials: caustics header has no saltCaustic(p,n)');
      handle.caustics = c;
      const {saltCFlux, saltCScale, ...causticUniforms} = c.uniforms;
      const packed = packFloats(c.header, ['saltCFlux', 'saltCScale'], 'saltLitCaustic', c.uniforms);
      feature('caustics', {
        id: 'salt-light-caustics', uniforms: {...causticUniforms, saltLitCaustic: packed.slot},
        units: {'salt-light-caustics': samplerCount(c.header)},
        ops: [['fragment', MARK.declarations, packed.glsl, 'before'],
          ['fragment', MARK.sun, 'saltLitTint*=saltCaustic(saltLitP,saltLitG);\n', 'before']]
      });
    }

    // capsules: RayShadows analytic capsule and sphere shadows of the sun.
    if (on('capsules')) {
      needLighting('capsules');
      let s = options.capsules;
      if (!(s instanceof RayShadows || (s?.uniforms?.saltRayA && typeof s.header === 'string'))) {
        s = new RayShadows(typeof s === 'number' ? {capacity: s} : s === true ? {} : s);
      }
      handle.capsules = s;
      feature('capsules', {
        id: 'salt-light-capsules', uniforms: s.uniforms,
        ops: [['fragment', MARK.declarations, replaceOnce(s.header, 'vec3 tintAt(', 'vec3 saltLitCapsules(', 'RayShadows header must define tintAt once'), 'before'],
          ['fragment', MARK.sun, 'saltLitTint*=saltLitCapsules(saltLitP);\n', 'before']]
      });
    }

    // cloudShade: SkyShade cloud shadows on the 128 x 128 white noise lattice of Lighting. With Lighting's default noise
    // they read the B channel of the shared Salt noise at uv * 0.5 (the same bytes, tiled 2 x 2), so they share the
    // saltNoise unit with surface detail. A custom Lighting noise keeps its own sampler (+1 unit) so the clouds still
    // match Lighting.filter clouds.
    if (on('cloudShade')) {
      needLighting('cloudShade');
      let sky = options.cloudShade;
      if (!(sky instanceof SkyShade || (typeof sky?.update === 'function' && sky?.uniforms?.saltSkyShadeA && typeof sky.header === 'string'))) {
        sky = new SkyShade(sky === true ? {} : sky);
        ownsCloud = true;
      }
      handle.cloudShade = sky;
      if (!lighting.uniforms.saltNoise) throw TypeError('lightMaterials: cloudShade needs rig.lighting.uniforms.saltNoise');
      let header = replaceOnce(sky.header, 'vec3 tintAt(', 'vec3 saltLitCloud(', 'SkyShade header must define tintAt once');
      if (!header.includes('noiseAt(')) throw TypeError('lightMaterials: SkyShade header no longer calls noiseAt');
      header = header.split('noiseAt(').join('saltLitSkyNoiseAt(');
      // lighting.js noiseAt() with its sampler (and, when shared, channel and uv scale) changed.
      let noiseAt = replaceOnce(helpers().noiseAt, 'noiseAt(', 'saltLitSkyNoiseAt(', 'lighting.js noiseAt changed');
      let declaration, units, noiseUniform;
      if (defaultCloudNoise(lighting)) {
        const {channel, uvScale} = SHARED_NOISE_CLOUD, scale = Number.isInteger(uvScale) ? `${uvScale}.` : String(uvScale);
        noiseAt = replaceOnce(noiseAt, 'textureLod(saltNoise,uv,0.).r', `textureLod(saltNoise,uv*${scale},0.).${channel}`, 'lighting.js noiseAt changed');
        // Declared once even when surface detail comes later (both use the guarded NOISE_GLSL).
        declaration = source => (/#define\s+SALT_NOISE\b/.test(source) ? '' : NOISE_GLSL) + `${noiseAt}\n${header}`;
        declaration.key = `shared ${noiseAt}\n${header}`;
        units = {'shared:saltNoise': 1};
        noiseUniform = {saltNoise: sharedNoiseUniform()};
      } else {
        noiseAt = replaceOnce(noiseAt, 'saltNoise', 'saltLitSkyNoise', 'lighting.js noiseAt changed');
        declaration = `uniform sampler2D saltLitSkyNoise;\n${noiseAt}\n${header}`;
        units = {'salt-light-cloud': 1};
        noiseUniform = {saltLitSkyNoise: lighting.uniforms.saltNoise};
      }
      feature('cloudShade', {
        id: 'salt-light-cloud', units, uniforms: {...sky.uniforms, ...noiseUniform},
        ops: [['fragment', MARK.declarations, declaration, 'before'], ['fragment', MARK.sun, 'saltLitTint*=saltLitCloud(saltLitP);\n', 'before']]
      });
    }

    // lamps: RayReflections analytic area lamps into directSpecular, optional RayMask visibility.
    let reflections = null;
    if (on('lamps')) {
      const value = options.lamps;
      let o = {};
      if (value instanceof RayReflections || (value?.uniforms?.saltSurf && typeof value.set === 'function' && typeof value.apply === 'string')) {
        reflections = value;
      } else {
        o = typeof value === 'number' ? {capacity: value} : value === true ? {} : value;
        if (!isObject(o)) throw TypeError('lightMaterials: lamps expects true, a lamp count, options or a RayReflections');
        checkKeys(o, LAMP_KEYS, 'lamps');
        reflections = new RayReflections({capacity: o.capacity ?? 4, weight: o.weight ?? 1, composite: o.composite ?? 'add'});
        const items = o.items ?? [];
        if (!Array.isArray(items)) throw TypeError('lightMaterials: lamps.items must be a list');
        if (items.length > reflections.capacity || o.candidates) {
          handle.candidates = new RayCandidates({items, capacity: reflections.capacity, fade: o.fade, maxDistance: o.maxDistance,
            planeY: o.planeY, roughness: o.roughness, hysteresis: o.hysteresis});
          if (o.level != null) state.level = amount(o.level, 'lamps.level');
        } else {
          items.forEach((it, i) => reflections.set(i, it.center, it.halfU, it.halfV, it.color ?? [1, 1, 1], it.power ?? 1));
        }
      }
      handle.reflections = reflections;
      let header = reflections.header, apply = reflections.apply;
      const mask = o.mask ?? null;
      if (mask) {
        if (!mask.header?.includes('vec4 saltRayVisibility(') || !mask.uniforms?.saltRayMap || !Number.isInteger(mask.channels)) {
          throw TypeError('lightMaterials: lamps.mask must be a RayMask');
        }
        const use = o.channels ?? Array.from({length: reflections.capacity}, (_, i) => (i < mask.channels ? i : -1));
        if (!Array.isArray(use) || use.length !== reflections.capacity) throw RangeError('lightMaterials: lamps.channels needs one channel per lamp');
        let body = 'float visibility=1.;';
        use.forEach((c, i) => {
          if (c === -1) return;
          if (!Number.isInteger(c) || c < 0 || c >= mask.channels) throw RangeError(`lightMaterials: bad mask channel ${c}`);
          body += `if(i==${i})visibility=saltLitMask.${SWIZZLE[c]};`;
        });
        const what = 'lamps.mask needs a RayReflections without a merged lamp';
        apply = replaceOnce(apply, 'vec3 spec=vec3(0.);', 'vec3 spec=vec3(0.);vec4 saltLitMask=saltRayVisibility(P);', what);
        apply = replaceOnce(apply, 'int k=i*3;', `int k=i*3;${body}if(visibility<=0.)continue;`, what);
        apply = replaceOnce(apply, 'spec+=vec3(a0.w,b0.w,c0.w)*(cdf.x*cdf.y);', 'spec+=visibility*vec3(a0.w,b0.w,c0.w)*(cdf.x*cdf.y);', what);
        header += mask.header;
        handle.mask = mask;
      }
      const composite = apply.includes('saltReflection') ? 'vec3 reflection=radiance;float saltReflection=1.;\n' : '';
      const block = `{
  vec3 P=saltLitP,N=saltLitN,R=reflect(-saltLitV,saltLitN);
  float nv=clamp(dot(N,saltLitV),1e-4,1.),rough=material.roughness,ao=saltLitAO;
  vec3 f0=material.specularColorBlended;
  vec3 edgeF=f0+(max(vec3(1.-rough),f0)-f0)*pow5(1.-nv);
  ${composite}vec3 color=vec3(0.);
${apply}
  reflectedLight.directSpecular+=color;
}
`;
      feature('lamps', {
        id: 'salt-light-lamps', uniforms: {...reflections.uniforms, ...mask?.uniforms},
        units: mask ? {'shared:saltRayMap': 1} : {},
        ops: [['fragment', MARK.declarations, header, 'before'], ['fragment', MARK.late, block, 'before']]
      });
    }

    // bounce: EmitterBounce (diffuse light of the lamps) and BounceLight (placed disks or spheres) into directDiffuse.
    if (on('bounce')) {
      const value = options.bounce;
      let o = {}, light;
      if (value instanceof BounceLight || (value?.uniforms?.saltBouncePos && typeof value.set === 'function')) {
        light = value;
      } else {
        o = typeof value === 'number' ? {capacity: value} : value === true ? {} : value;
        if (!isObject(o)) throw TypeError('lightMaterials: bounce expects true, a source count, options or a BounceLight');
        checkKeys(o, BOUNCE_KEYS, 'bounce');
        light = new BounceLight({capacity: o.capacity ?? 1});
      }
      if (light.uniforms.saltSurf) throw TypeError('lightMaterials: pass a BounceLight made without a lamp; lamps come from the lamps feature');
      const emitters = o.emitters ?? !!reflections;
      if (emitters && !reflections) throw RangeError('lightMaterials: bounce.emitters needs the lamps feature');
      checkKeys(emitters, EMITTER_KEYS, 'bounce.emitters');
      let emitter = null;
      if (emitters) {
        const e = isObject(emitters) ? emitters : {};
        emitter = new EmitterBounce({lamp: {uniforms: {saltSurf: reflections.uniforms.saltSurf}, header: '', apply: ''},
          count: e.count ?? null, weight: e.weight ?? 1, range: e.range ?? 0});
      }
      handle.bounceLight = light;
      handle.emitterBounce = emitter;
      const {saltSurf, saltEmitBounceWeight, saltEmitBounceInvRange2, ...emitterUniforms} = emitter?.uniforms ?? {};
      let emitterHeader = emitter?.header ?? '';
      if (emitter) {
        const packed = packFloats(emitterHeader, ['saltEmitBounceWeight', 'saltEmitBounceInvRange2'], 'saltLitEmit', emitter.uniforms);
        emitterHeader = packed.glsl;
        emitterUniforms.saltLitEmit = packed.slot;
      }
      const block = `{
  vec3 P=saltLitP,N=saltLitN,base=diffuseColor.rgb;
  float metal=metalnessFactor,ao=saltLitAO;
  vec3 color=vec3(0.);
${emitter?.apply ?? ''}${light.apply}
  reflectedLight.directDiffuse+=color;
}
`;
      feature('bounce', {
        id: 'salt-light-bounce', uniforms: {...emitterUniforms, ...light.uniforms},
        ops: [['fragment', MARK.declarations, emitterHeader + light.header, 'before'], ['fragment', MARK.late, block, 'before']]
      });
    }

    // probes: probes.js irradiance field, sampled per vertex (no fragment texture unit).
    if (on('probes')) {
      let value = options.probes, field = value;
      if (isObject(value) && value.field) {
        checkKeys(value, PROBE_KEYS, 'probes');
        field = value.field;
        probeWeight.value = amount(value.weight ?? 1, 'probes.weight');
        bounceScale.value = amount(value.bounce ?? 1, 'probes.bounce');
      }
      const track = field?.uniforms?.saltFieldMix && Array.isArray(field.fields) ? field : null;
      if (!field?.texture?.isData3DTexture || !field.scale?.isVector3 || !field.min?.isVector3 || !field.size?.isVector3) {
        throw TypeError('lightMaterials: probes expects a field from decodeField, a ProbeTrack or {field, weight}');
      }
      handle.probes = field;
      feature('probes', {
        id: 'salt-light-probes',
        uniforms: {saltField: {value: field.texture}, fieldScale: {value: field.scale}, fieldMin: {value: field.min},
          fieldSize: {value: field.size}, ...track?.uniforms},
        ops: [
          ['vertex', 'common', `${track ? '#define SALT_BLEND\n' : ''}${probeGLSL}\nvarying vec4 vSaltProbe;`, 'after'],
          ['vertex', 'project_vertex', `{
  vec3 n=inverseTransformDirection(transformedNormal,viewMatrix);
  vec3 p=((vec4(mvPosition.xyz,1.)-viewMatrix[3])*viewMatrix).xyz;
  vSaltProbe=saltProbe(p+.04*n,n);
}`, 'after'],
          ['fragment', MARK.declarations, 'varying vec4 vSaltProbe;\n', 'before'],
          // lighting.js: ambient*vProbe.a+vProbe.rgb*saltBounce*mix(.08,1.,saltDay), with ambient = irradiance / PI.
          ['fragment', MARK.indirect, `irradiance=mix(irradiance,irradiance*vSaltProbe.a+PI*vSaltProbe.rgb*saltLitMix.y*mix(.08,1.,saltLitMix.z),saltLitMix.x);
iblIrradiance*=mix(1.,vSaltProbe.a,saltLitMix.x);
`, 'before']
        ]
      });
    }

    // lightmap: lightmap.js atlas on uv1, applied where Three applies its own lightMap.
    let colorMap = false;
    if (on('lightmap')) {
      let lm = options.lightmap;
      if (!(typeof lm?.fragmentHeader === 'string' && lm.uniforms?.saltLightAtlas && typeof lm.world === 'string')) {
        lm = createLightmap(lm);
        owned.push(lm);
      }
      colorMap = lm.format !== 'r8';
      if (colorMap && on('probes')) throw RangeError('lightMaterials: a color lightmap replaces probes. Use an r8 lightmap together with probes, or drop probes.');
      handle.lightmap = lm;
      const {saltLightWeight, ...lightmapUniforms} = lm.uniforms;
      feature('lightmap', {
        id: 'salt-light-lightmap', uniforms: lightmapUniforms, units: {'salt-light-lightmap': samplerCount(lm.fragmentHeader)},
        ops: [
          ['vertex', 'common', lm.vertexHeader, 'after'],
          ['vertex', 'uv_vertex', lm.world, 'after'],
          ['fragment', MARK.declarations, lm.fragmentHeader, 'before'],
          // lightmap.js shade: target=ambient*lm.a(+lm.rgb*saltBounce*mix(.08,1.,saltDay)), with ambient = irradiance / PI.
          ['fragment', MARK.indirect, `{
  vec4 lm=saltLightmap();
  vec3 target=irradiance*lm.a${colorMap ? '+PI*lm.rgb*saltLitMix.y*mix(.08,1.,saltLitMix.z)' : ''};
  irradiance+=(target-irradiance)*saltLitMix.w;
  iblIrradiance*=mix(1.,lm.a,saltLitMix.w);
}
`, 'before']
        ]
      });
    }

    if (!features.length) throw RangeError('lightMaterials: turn on at least one feature (' + LIGHT_FEATURES.join(', ') + ')');

    // Core hook: helpers, shared declarations, world-space context and the markers the features insert at.
    const has = name => features.some(f => f.name === name);
    const sunFilters = features.some(f => SUN_FILTERS.has(f.name));
    const needSun = has('capsules') || has('cloudShade') || has('windowLight');
    const needMix = has('probes') || has('lightmap');
    const needContext = sunFilters || has('lamps') || has('bounce');
    const needLate = has('lamps') || has('bounce');
    const kind = rig?.sun?.isSunLight ? 'sun' : 'directional';
    const declarations = source => {
      const h = helpers();
      let s = '#ifndef SALT_LIGHT_HELPERS\n#define SALT_LIGHT_HELPERS\n';
      if (!/float\s+sat\s*\(/.test(source)) s += h.sat + '\n';
      if (!/float\s+pow5\s*\(/.test(source)) s += h.pow5 + '\n';
      s += '#endif\n';
      if (sunFilters) s += `#define SALT_SUN_INDEX ${sunIndex}\n`;
      if (needSun && !/uniform\s+vec3\s+saltSun\s*;/.test(source)) s += '#ifndef SALT_SUN\n#define SALT_SUN\nuniform vec3 saltSun;\n#endif\n';
      if (needMix) s += 'uniform vec4 saltLitMix;\n';
      return s + MARK.declarations + '\n';
    };
    declarations.key = `decl ${sunFilters ? sunIndex : '-'} ${needSun} ${needMix}`;
    // Just before main(), so declarations of earlier hooks (for example a shared saltNoise) come first.
    const coreOps = [['fragment', 'void main() {', declarations, 'before']];
    if (needContext) {
      if (sunFilters) coreOps.push(['fragment', 'lights_fragment_begin', `${CONTEXT}vec3 saltLitTint=vec3(1.);\n${MARK.sun}\n${sunLoop(kind)}`, 'replace']);
      else coreOps.push(['fragment', 'lights_fragment_begin', CONTEXT, 'before']);
    }
    if (has('probes') || has('lightmap')) coreOps.push(['fragment', 'lights_fragment_maps', `#if defined( RE_IndirectDiffuse )\n${MARK.indirect}\n#endif`, 'after']);
    if (needLate) coreOps.push(['fragment', 'aomap_fragment', `float saltLitAO=1.;\n#ifdef USE_AOMAP\nsaltLitAO=ambientOcclusion;\n#endif\n${MARK.late}`, 'after']);
    const coreUniforms = {};
    if (needSun) coreUniforms.saltSun = lighting.uniforms.saltSun;
    if (needMix) {
      // x probe weight, y bounce scale, z Lighting day (1 without Lighting), w lightmap weight. Read at upload time.
      const mix = new Vector4();
      coreUniforms.saltLitMix = {get value() {
        return mix.set(probeWeight.value, bounceScale.value, lighting?.uniforms?.saltDay?.value ?? 1,
          handle.lightmap ? handle.lightmap.uniforms.saltLightWeight.value : 1);
      }};
    }
    features.unshift({name: 'core', id: 'salt-light', units: {}, uniforms: coreUniforms, ops: coreOps});

    for (const f of features) {
      const text = f.ops.map(([stage, anchor, code, where]) => `${stage} ${anchor} ${where} ${typeof code === 'function' ? code.key : code}`).join('\n');
      f.hookId = `${f.id}:${hash(text)}`;
      const {ops, uniforms} = f;
      f.fn = patch => {
        patch.uniforms(uniforms);
        for (const [stage, anchor, code, where] of ops) {
          patch[stage](anchor, typeof code === 'function' ? code(patch.shader[stage + 'Shader']) : code, where);
        }
      };
    }
  } catch (error) {
    for (const o of owned) o?.dispose?.();
    throw error;
  }

  const limit = options.limit;
  const ctx = {scene, renderer, limit};
  const added = []; // {material, hook}
  const recorded = []; // {material, key, restore}
  // rollback: a failed install puts every key back exactly as it was (prior record and shared user
  // count, newest first). Without it (dispose) each key is released, so later claims of others stay.
  const undo = (rollback = false) => {
    for (let i = added.length - 1; i >= 0; i--) added[i].hook.remove();
    added.length = 0;
    if (rollback) for (let i = recorded.length - 1; i >= 0; i--) recorded[i].restore();
    else for (const {material, key} of recorded) removeTextureUnits(material, key);
    recorded.length = 0;
  };

  try {
    // Hard guard: refuse before any hook when a feature would push a material over the texture unit limit.
    for (const material of materials) {
      const now = textureUnits(material, ctx), parts = {...now.parts};
      let total = now.total;
      for (const f of features) {
        let need = 0;
        for (const [key, n] of Object.entries(f.units)) if (!(key.startsWith('shared:') && parts[key])) need += n;
        if (need > 0 && total + need > now.limit) {
          throw Error(`lightMaterials: adding "${f.name}" to ${label(material)} needs ${plural(need, 'more fragment texture unit')} ` +
            `and would use ${total + need} of ${now.limit}. Current: ${describe(parts)} (total ${total}).`);
        }
        total += need;
        for (const [key, n] of Object.entries(f.units)) if (!(key.startsWith('shared:') && parts[key])) parts[key] = n;
      }
    }
    for (const material of materials) {
      for (const f of features) {
        added.push({material, hook: hookMaterial(material, f.hookId, f.fn)});
        for (const [key, n] of Object.entries(f.units)) {
          recorded.push({material, key, restore: snapshotUnits(material, key)});
          addTextureUnits(material, key, n);
        }
      }
      LOCKS.set(material, handle);
    }
  } catch (error) {
    undo(true);
    for (const m of materials) if (LOCKS.get(m) === handle) LOCKS.delete(m);
    for (const o of owned) o?.dispose?.();
    throw error;
  }

  const live = name => {
    if (!features.some(f => f.name === name)) throw RangeError(`lightMaterials: "${name}" is not on for this handle`);
  };
  let remover = null, closed = false;
  const perFrame = !!(handle.candidates || ownsCaustics || ownsCloud);

  Object.assign(handle, {
    features: features.filter(f => f.name !== 'core').map(f => f.name),
    /** Hook ids per feature, as listed by materialHooks(). */
    hooks: Object.fromEntries(features.map(f => [f.name, f.hookId])),
    /** Predicted fragment texture units of one material (see textureUnits). */
    units(material) {
      if (!material?.isMaterial) throw TypeError('units() expects a material');
      return textureUnits(material, ctx);
    },
    /** Change live values. Uniforms only: never a new shader program. */
    set(name, value) {
      if (closed) throw Error('lightMaterials handle is disposed');
      live(name);
      const number = typeof value === 'number';
      if (!number && !isObject(value)) throw TypeError(`lightMaterials.set("${name}") expects a number or an object`);
      switch (name) {
        case 'lamps':
          if (number) handle.reflections.weight = value;
          else {
            if (value.weight != null) handle.reflections.weight = value.weight;
            if (value.level != null) state.level = amount(value.level, 'lamps.level');
          }
          break;
        case 'bounce': {
          const weight = number ? value : value.weight;
          if (weight != null) {
            if (!handle.emitterBounce) throw RangeError('lightMaterials: this bounce has no lamp emitters; use handle.bounceLight.set() for its sources');
            handle.emitterBounce.weight = weight;
          }
          if (!number && value.range != null) handle.emitterBounce.range = value.range;
          break;
        }
        case 'windowLight':
          for (const pane of handle.windows) {
            if (number || value.strength != null) pane.strength = number ? value : value.strength;
            if (!number && value.map) pane.map = value.map;
          }
          break;
        case 'caustics':
          if (number || value.strength != null) handle.caustics.strength = number ? value : value.strength;
          if (!number && value.enabled != null) handle.caustics.enabled = value.enabled;
          break;
        case 'capsules':
          handle.capsules.softness = number ? value : value.softness;
          break;
        case 'cloudShade':
          handle.cloudShade.update(NaN, number ? {strength: value} : value);
          break;
        case 'lightmap':
          handle.lightmap.uniforms.saltLightWeight.value = Math.min(1, amount(number ? value : value.weight, 'lightmap weight'));
          break;
        case 'probes':
          if (number || value.weight != null) probeWeight.value = Math.min(1, amount(number ? value : value.weight, 'probes.weight'));
          if (!number && value.bounce != null) bounceScale.value = amount(value.bounce, 'probes.bounce');
          if (!number && value.at != null) {
            if (typeof handle.probes.sample !== 'function') throw RangeError('lightMaterials: probes.at needs a ProbeTrack');
            handle.probes.sample(value.at);
          }
          break;
      }
      return handle;
    },
    /** Advance lamp selection, owned caustics and owned cloud shadows. Runs by itself through rig.stage.use unless auto is false. */
    update(dt = 0, seconds) {
      if (closed) return handle;
      amount(dt, 'dt');
      handle.time = state.time = Number.isFinite(seconds) ? seconds : state.time + dt;
      if (handle.candidates) {
        if (!camera) throw TypeError('lightMaterials: lamp candidates need rig.camera');
        handle.candidates.update(dt, camera, state.level, handle.reflections);
      }
      if (ownsCaustics && renderer) handle.caustics.update(renderer, state.time);
      if (ownsCloud) handle.cloudShade.update(state.time);
      return handle;
    },
    /** Remove every light hook, restore the original programs and free what this call created. */
    dispose() {
      if (closed) return;
      closed = true;
      remover?.();
      remover = null;
      undo();
      for (const m of materials) if (LOCKS.get(m) === handle) LOCKS.delete(m);
      for (const o of owned) o?.dispose?.();
    }
  });
  // A real getter (Object.assign would copy its first value).
  Object.defineProperty(handle, 'disposed', {get: () => closed, enumerable: true});
  handle.remove = handle.dispose;
  if (perFrame && options.auto !== false && typeof rig?.stage?.use === 'function') {
    remover = rig.stage.use((stage, dt) => handle.update(dt, stage.time));
  }
  return handle;
}
