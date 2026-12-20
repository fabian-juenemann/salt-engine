import { Color, Material, ShaderLib, UniformsUtils, Vector2, Vector4 } from 'three';
import { STRICT_UNIT_CAP, HARD_UNIT_LIMIT } from './budget.js';

// Composable shader hooks for built-in Three.js materials.
//
// Three calls onBeforeCompile once per program cache key. The common way to
// chain two effects reads the previous cache key lazily, after the hook was
// already replaced, so two materials with different shaders end up with one
// key and the second one silently receives the first one's program. Hooks
// registered here always contribute their id to the key, always run, and stop
// with an explicit error when the shader text they patch has moved.

const proto = Material.prototype;
const STATES = new WeakMap(); // material -> HookState
const SNAPSHOTS = new WeakMap(); // runner or key function -> { material, compile, key }
const PASSES = new WeakMap(); // shader object of one compile -> { hooks, owners }
const USED = new WeakMap(); // material -> Map of id -> number of registrations
const PASSED = new WeakMap(); // effect function -> Set of combinations whose trial run went well
const NUMBERS = new WeakMap(); // effect function -> number, because two closures can share one text
let numbers = 0;

const numberOf = fn => {
  let n = NUMBERS.get(fn);
  if (!n) NUMBERS.set(fn, n = ++numbers);
  return n;
};

// Errors of this module. A trial run passes them on and ignores all others.
class HookError extends Error {}

const anchorOf = name => (/^\w+$/.test(name) ? `#include <${name}>` : name);
const label = m => `${m.type || 'Material'}${m.name ? ` "${m.name}"` : ''}`;

class ShaderPatch {
  constructor(shader, renderer, material, id, pass, textApplied) {
    this.shader = shader;
    this.renderer = renderer;
    this.material = material;
    this.id = id;
    this._pass = pass;
    this._frozen = textApplied;
  }

  /** Share uniform objects with the program. Values stay live without a recompile. */
  uniforms(values) {
    const { owners } = this._pass;
    for (const name of Object.keys(values)) {
      const owner = owners.get(name);
      if (owner && owner.id !== this.id && owner.slot !== values[name]) {
        throw new HookError(`hookMaterial("${this.id}"): uniform "${name}" on ${label(this.material)} already belongs to "${owner.id}". Rename one of them.`);
      }
      owners.set(name, { id: this.id, slot: values[name] });
      this.shader.uniforms[name] = values[name];
    }
    return this;
  }

  has(stage, anchor) {
    return this._source(stage).includes(anchorOf(anchor));
  }

  vertex(anchor, code, where = 'after') {
    return this._insert('vertex', anchor, code, where);
  }

  fragment(anchor, code, where = 'after') {
    return this._insert('fragment', anchor, code, where);
  }

  _source(stage) {
    if (stage !== 'vertex' && stage !== 'fragment') throw RangeError('Shader stage must be "vertex" or "fragment"');
    return this.shader[stage + 'Shader'];
  }

  _insert(stage, anchor, code, where) {
    if (this._frozen) return this;
    if (where !== 'after' && where !== 'before' && where !== 'replace') throw RangeError('Hook position must be "after", "before" or "replace"');
    const source = this._source(stage);
    const text = anchorOf(anchor);
    const at = source.indexOf(text);
    if (at < 0) {
      throw new HookError(`hookMaterial("${this.id}"): anchor "${text}" not found in the ${stage} shader of ${label(this.material)}. ` +
        'The material type does not contain this chunk, or an earlier onBeforeCompile replaced it.');
    }
    const body = where === 'after' ? `${text}\n${code}` : where === 'before' ? `${code}\n${text}` : code;
    this.shader[stage + 'Shader'] = source.slice(0, at) + body + source.slice(at + text.length);
    return this;
  }
}

function applyHook(hook, shader, renderer, material) {
  let pass = PASSES.get(shader);
  if (!pass) PASSES.set(shader, pass = { hooks: new Map(), owners: new Map() });
  const earlier = pass.hooks.get(hook.id);
  if (earlier === hook) return;
  // A cloned material can carry the same effect twice. Keep one copy of the
  // GLSL and let the latest hook own the uniform values.
  hook.fn(new ShaderPatch(shader, renderer, material, hook.id, pass, earlier !== undefined));
  pass.hooks.set(hook.id, hook);
}

class HookState {
  constructor(material) {
    this.material = material;
    this.hooks = [];
    this._run = this._key = null;
    const compile = material.onBeforeCompile;
    const key = material.customProgramCacheKey;
    this.compile = this._plain('compile', compile);
    this.key = this._plain('key', key);
    const state = this;
    Object.defineProperties(material, {
      onBeforeCompile: {
        configurable: true,
        enumerable: true,
        get: () => state.runner(),
        set: value => { state.compile = state._plain('compile', value); state.changed(); }
      },
      customProgramCacheKey: {
        configurable: true,
        enumerable: true,
        get: () => state.keyer(),
        set: value => { state.key = state._plain('key', value); state.changed(); }
      }
    });
  }

  // Assigning a function read from this material earlier restores the
  // creator's own part. The hooks stay registered either way.
  _plain(part, value) {
    if (typeof value !== 'function') return null;
    if (value === proto.onBeforeCompile || value === proto.customProgramCacheKey) return null;
    const snapshot = SNAPSHOTS.get(value);
    return snapshot && snapshot.material === this.material ? snapshot[part] : value;
  }

  changed() {
    this._run = this._key = null;
  }

  // Both functions describe one fixed state, so a creator who stores them
  // before assigning a new callback chains exactly what existed at that time.
  _snapshot() {
    const { material, compile, key } = this;
    const hooks = this.hooks.slice();
    const view = Object.create(material, { onBeforeCompile: { value: compile ?? proto.onBeforeCompile } });
    let busy = false;
    const compose = () => {
      // A lazily bound default key reads material.onBeforeCompile again.
      if (busy) return compile ? compile.toString() : '';
      busy = true;
      try {
        let text = key ? String(key.call(view)) : compile ? compile.toString() : '';
        for (const hook of hooks) text += `|${hook.id}${hook.revision ? `~${hook.revision}` : ''}`;
        return text;
      } finally {
        busy = false;
      }
    };
    const run = function (shader, renderer) {
      const self = this?.isMaterial ? this : material;
      compile?.call(self, shader, renderer);
      for (const hook of hooks) applyHook(hook, shader, renderer, self);
    };
    run.toString = compose;
    const keyer = () => compose();
    const snapshot = { material, compile, key };
    SNAPSHOTS.set(run, snapshot);
    SNAPSHOTS.set(keyer, snapshot);
    this._run = run;
    this._key = keyer;
  }

  runner() {
    if (!this._run) this._snapshot();
    return this._run;
  }

  keyer() {
    if (!this._key) this._snapshot();
    return this._key;
  }

  add(id, fn) {
    let used = USED.get(this.material);
    if (!used) USED.set(this.material, used = new Map());
    const at = this.hooks.findIndex(h => h.id === id);
    // Three does not run onBeforeCompile again for a key it has seen, so a
    // hook that replaces or returns needs a new key to connect its uniforms.
    const revision = used.get(id) ?? 0;
    const hook = { id, fn, revision };
    used.set(id, revision + 1);
    if (at < 0) this.hooks.push(hook);
    else this.hooks[at] = hook;
    this.changed();
    this.material.needsUpdate = true;
    return hook;
  }

  // Run the effect once against Three's source text, so a wrong anchor stops at
  // the call and not inside the render loop. A creator callback can add anchors
  // of its own, so materials with one are checked by the real compile only.
  rehearse(id, fn) {
    const shader = stockShader(this.material);
    if (!shader) return;
    if (this.compile) {
      const before = shader.vertexShader + shader.fragmentShader;
      try { this.compile(shader, null); } catch { return; }
      if (shader.vertexShader + shader.fragmentShader === before) return;
    }
    const hooks = this.hooks.slice(), at = hooks.findIndex(hook => hook.id === id);
    hooks[at < 0 ? hooks.length : at] = { id, fn };
    let combination = this.material.type;
    for (const hook of hooks) combination += `|${hook.id}~${numberOf(hook.fn)}`;
    let passed = PASSED.get(fn);
    if (!passed) PASSED.set(fn, passed = new Set());
    if (passed.has(combination)) return;
    try {
      for (const hook of hooks) applyHook(hook, shader, null, this.material);
      passed.add(combination);
    } catch (error) {
      if (!(error instanceof HookError)) return;
      if (!this.hooks.length) this.release();
      throw error;
    }
  }

  remove(hook) {
    const at = this.hooks.indexOf(hook);
    if (at < 0) return false;
    this.hooks.splice(at, 1);
    this.changed();
    if (!this.hooks.length) this.release();
    this.material.needsUpdate = true;
    return true;
  }

  release() {
    const { material, compile, key } = this;
    delete material.onBeforeCompile;
    delete material.customProgramCacheKey;
    if (compile) material.onBeforeCompile = compile;
    if (key) material.customProgramCacheKey = key;
    STATES.delete(material);
  }
}

/**
 * Register one shader effect on a built-in Three.js material.
 * The id becomes part of the program cache key. Registering the same id again replaces the effect.
 * fn runs once right away as a check, with no renderer, and then once for every compiled program.
 */
export function hookMaterial(material, id, fn) {
  if (!material?.isMaterial) throw TypeError('hookMaterial expects a Three.js material');
  if (material.isShaderMaterial) throw TypeError(`hookMaterial("${id}") expects a built-in material, not ${label(material)}. Edit its shader source instead.`);
  if (typeof id !== 'string' || !id || /[|~]/.test(id)) throw TypeError('hookMaterial needs a non-empty id without "|" or "~"');
  if (typeof fn !== 'function') throw TypeError(`hookMaterial("${id}") needs a function (patch) => void`);
  let state = STATES.get(material);
  if (!state) STATES.set(material, state = new HookState(material));
  // Literal patches are checked during compilation. Running them here
  // would invoke creator callbacks early and double count audit misses.
  if (!fn[Symbol.for('saltkit.shader-patch.deferred')]) state.rehearse(id, fn);
  const hook = state.add(id, fn);
  return {
    material,
    id,
    get active() { return state.hooks.includes(hook); },
    get key() { return material.customProgramCacheKey(); },
    remove: () => state.remove(hook)
  };
}

/** Ids of the effects registered on a material, in the order they run. */
export function materialHooks(material) {
  return STATES.get(material)?.hooks.map(h => h.id) ?? [];
}

const LIBRARY = {
  MeshDepthMaterial: 'depth', MeshDistanceMaterial: 'distance', MeshNormalMaterial: 'normal',
  MeshBasicMaterial: 'basic', MeshLambertMaterial: 'lambert', MeshPhongMaterial: 'phong',
  MeshToonMaterial: 'toon', MeshStandardMaterial: 'physical', MeshPhysicalMaterial: 'physical',
  MeshMatcapMaterial: 'matcap', LineBasicMaterial: 'basic', LineDashedMaterial: 'dashed',
  PointsMaterial: 'points', ShadowMaterial: 'shadow', SpriteMaterial: 'sprite'
};

function stockShader(material) {
  const source = ShaderLib[LIBRARY[material?.type]];
  return source ? {
    name: material.type,
    uniforms: UniformsUtils.clone(source.uniforms),
    vertexShader: source.vertexShader,
    fragmentShader: source.fragmentShader
  } : null;
}

/**
 * Run every hook of a material against Three's shader source without a GPU.
 * Throws the same anchor errors a real compile would, at the call site.
 */
export function previewMaterial(material, renderer = null) {
  const shader = stockShader(material);
  if (!shader) throw TypeError(`previewMaterial does not know ${material?.type ?? 'this value'}`);
  material.onBeforeCompile(shader, renderer);
  return shader;
}

// ---------------------------------------------------------------------------------------------------------------------
// Texture units. A hook that adds fragment samplers to a built-in material records them in
// material.userData.saltUnits, so a budget check can predict the sampler count of the linked program.

const SHARED_USERS = new WeakMap(); // material -> Map of "shared:<uniform>" key -> number of users

/**
 * Record that a hook adds `count` fragment samplers to a material. Keys that start with "shared:" name one sampler
 * that several effects declare under the same uniform name; it is counted once and kept until its last user leaves.
 */
export function addTextureUnits(material, key, count) {
  if (!material?.isMaterial) throw TypeError('addTextureUnits expects a material');
  if (key.startsWith('shared:')) {
    let users = SHARED_USERS.get(material);
    if (!users) SHARED_USERS.set(material, users = new Map());
    const prior = users.has(key) ? users.get(key) : (material.userData.saltUnits?.[key] ? 1 : 0);
    users.set(key, prior + 1);
  }
  material.userData.saltUnits = { ...material.userData.saltUnits, [key]: count };
}

/**
 * Remember the unit record of one key (material.userData.saltUnits and the shared user count). The returned
 * function puts both back exactly, for a claim whose effect could not be installed.
 */
export function snapshotUnits(material, key) {
  const units = material?.userData?.saltUnits, users = SHARED_USERS.get(material);
  const held = !!users?.has(key), count = held ? users.get(key) : 0;
  return () => {
    if (units === undefined) delete material.userData.saltUnits;
    else material.userData.saltUnits = units;
    const now = SHARED_USERS.get(material);
    if (!now) return;
    if (held) now.set(key, count); else now.delete(key);
    if (!now.size) SHARED_USERS.delete(material);
  };
}

/** Undo addTextureUnits for one key. A shared key stays while another user still holds it. */
export function removeTextureUnits(material, key) {
  const users = SHARED_USERS.get(material);
  if (key.startsWith('shared:') && users?.has(key)) {
    const left = users.get(key) - 1;
    if (left > 0) {
      users.set(key, left);
      return;
    }
    users.delete(key);
  }
  if (!material.userData.saltUnits) return;
  const units = { ...material.userData.saltUnits };
  delete units[key];
  if (Object.keys(units).length) material.userData.saltUnits = units;
  else delete material.userData.saltUnits;
}

// Fragment maps of built-in materials. Three binds each one when the property is set.
const UNIT_MAPS = ['map', 'matcap', 'alphaMap', 'aoMap', 'lightMap', 'normalMap', 'emissiveMap', 'metalnessMap',
  'roughnessMap', 'specularMap', 'specularColorMap', 'specularIntensityMap', 'gradientMap'];
// Physical maps that only count while their feature is on (WebGLPrograms, r187).
const UNIT_GATED = [
  ['clearcoat', ['clearcoatMap', 'clearcoatNormalMap', 'clearcoatRoughnessMap']],
  ['iridescence', ['iridescenceMap', 'iridescenceThicknessMap']],
  ['sheen', ['sheenColorMap', 'sheenRoughnessMap']],
  ['anisotropy', ['anisotropyMap']],
  ['diffuseRoughness', ['diffuseRoughnessMap']],
  ['transmission', ['transmissionMap', 'thicknessMap']]
];

/**
 * Predict the fragment texture units of a material: Three maps (physical maps only while their feature is on),
 * dfgLUT, environment, transmission, shadow maps and light maps of the scene's lights, and the units hooks
 * recorded in material.userData.saltUnits (keys starting with "shared:" are one texture shared by several hooks).
 * Lives here, beside addTextureUnits, so inspection tools can use it without loading light-materials.js.
 */
export function textureUnits(material, { scene = null, renderer = null, limit } = {}) {
  if (!material?.isMaterial) throw TypeError('textureUnits expects a Three.js material');
  const m = material, parts = {};
  const add = (name, n = 1) => { if (n > 0) parts[name] = (parts[name] ?? 0) + n; };
  for (const name of UNIT_MAPS) if (m[name]) add(name);
  if (m.bumpMap && m.wireframe === false) add('bumpMap');
  for (const [gate, names] of UNIT_GATED) if (m[gate] > 0) for (const name of names) if (m[name]) add(name);
  if (m.transmission > 0) add('transmissionSamplerMap');
  const standard = !!m.isMeshStandardMaterial;
  if (standard) add('dfgLUT');
  const environment = standard || m.isMeshLambertMaterial || m.isMeshPhongMaterial ? scene?.environment : null;
  if (m.envMap || environment) add('envMap');
  const lit = standard || m.isMeshLambertMaterial || m.isMeshToonMaterial || m.isMeshPhongMaterial ||
    m.isShadowMaterial || (m.isShaderMaterial && m.lights);
  if (lit && scene?.traverseVisible) {
    const shadows = renderer ? renderer.shadowMap?.enabled === true : true;
    let area = false;
    scene.traverseVisible(o => {
      if (o.isLight) {
        if (shadows && o.castShadow && (o.isDirectionalLight || o.isSunLight || o.isSpotLight || o.isPointLight)) add('shadowMaps');
        if (o.isSpotLight && o.map) add('spotLightMaps');
        if (o.isRectAreaLight) area = true;
      }
      if (o.isLightProbeGrid && o.texture) add('probeGrids');
    });
    if (area && standard) add('ltc', 2);
  }
  for (const [key, n] of Object.entries(m.userData?.saltUnits ?? {})) if (Number.isFinite(n)) add(key, n);
  const total = Object.values(parts).reduce((a, n) => a + n, 0);
  // Never above the 16 units Salt allows, never above the hardware, 14 while the strict cap holds.
  let cap = Math.min(limit ?? renderer?.capabilities?.maxTextures ?? HARD_UNIT_LIMIT, HARD_UNIT_LIMIT);
  if (strictUnits()) cap = Math.min(cap, STRICT_UNIT_CAP);
  return { total, parts, limit: cap };
}

// Unit policy. Legacy callers keep the 16-unit limit of the hardware. photoreal30 turns on the
// strict cap of 14, which leaves two units for the frame core. Nothing may claim past 16.
// Strict mode holds while the manual flag is on or any holder (one per photoreal30 Stage) holds it,
// so a second Stage leaving photoreal30 never lifts the cap of the first.
let STRICT_UNITS = false, STRICT_HOLDS = 0;
/** Turn the manual strict 14-unit cap on or off for every later claim. Returns the previous manual state. */
export function setStrictUnits(on) {
  const previous = STRICT_UNITS;
  STRICT_UNITS = !!on;
  return previous;
}
/** Hold the strict cap until the returned release function runs (idempotent). Holds are counted. */
export function holdStrictUnits() {
  STRICT_HOLDS++;
  let held = true;
  return () => {
    if (!held) return false;
    held = false;
    STRICT_HOLDS--;
    return true;
  };
}
/** True while the strict 14-unit cap applies: the manual flag or at least one hold. */
export function strictUnits() { return STRICT_UNITS || STRICT_HOLDS > 0; }

/**
 * Record and enforce fragment texture unit usage. Calls addTextureUnits, then checks the total
 * against cap (default 16, 14 in strict mode). Throws and rolls back when the total exceeds cap.
 * A cap above the hardware limit of 16 throws at once. Returns the new total.
 */
export function claimUnits(material, count, who, options = {}) {
  if (typeof options === 'number') options = { cap: options };
  // A call can ask for the strict cap, never lift it: strict mode (photoreal30) holds for every claim.
  const { scene = null, renderer = null } = options ?? {}, strict = strictUnits() || options?.strict === true;
  let cap = options?.cap ?? (strict ? STRICT_UNIT_CAP : HARD_UNIT_LIMIT);
  if (!material?.isMaterial) throw TypeError('claimUnits expects a material');
  if (typeof who !== 'string' || !who) throw TypeError('claimUnits needs a non-empty key');
  if (!Number.isInteger(count) || count < 1) throw RangeError('claimUnits: count must be a positive integer');
  if (!(Number.isInteger(cap) && cap >= 1 && cap <= HARD_UNIT_LIMIT))
    throw RangeError(`claimUnits("${who}"): cap ${cap} bypasses the hardware limit of ${HARD_UNIT_LIMIT} fragment texture units`);
  if (strict) cap = Math.min(cap, STRICT_UNIT_CAP);
  // A refused claim leaves the record exactly as it was: other keys, the prior count of this key
  // and the user count of a shared key.
  const restore = snapshotUnits(material, who);
  let total;
  try {
    addTextureUnits(material, who, count);
    total = textureUnits(material, { scene, renderer, limit: cap }).total;
  } catch (error) { restore(); throw error; }
  if (total > cap) {
    restore();
    throw Error(`claimUnits("${who}"): adding ${count} unit(s) to ${label(material)} would use ${total} of ${cap} fragment texture units`);
  }
  return total;
}

// ---------------------------------------------------------------------------------------------------------------------
// Surface effects on MeshStandardMaterial and MeshPhysicalMaterial (Salt 1.5).
//
// Per-light effects wrap Three's RE_Direct: a wrapper calls the current RE_Direct and then adds its own term, and the
// macro is redefined to the wrapper. The macro expands where each wrapper is written, so any number of wrappers chain
// in any order. Live setters only write uniforms; nothing here sets needsUpdate after creation.
// On MeshPhysicalMaterial, sheen and iridescence use Three's own built-in lobes instead of a second copy.

// Setters keep Three's feature switch on (sheen > 0, iridescence > 0), so a live change never builds a new program.
const KEEP_ON = 1e-4;
const clamp01 = v => Math.min(Math.max(Number(v) || 0, 0), 1);

function litMaterial(material, what) {
  if (!material?.isMeshStandardMaterial) throw TypeError(`${what} expects a MeshStandardMaterial or MeshPhysicalMaterial`);
  return material.isMeshPhysicalMaterial === true;
}

const DIRECT_ARGS = 'const in IncidentLight directLight, const in vec3 geometryPosition, const in vec3 geometryNormal, ' +
  'const in vec3 geometryViewDir, const in vec3 geometryClearcoatNormal, const in PhysicalMaterial material, inout ReflectedLight reflectedLight';
const DIRECT_CALL = 'directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight';
const INDIRECT_TAIL = 'const in vec3 geometryPosition, const in vec3 geometryNormal, const in vec3 geometryViewDir, ' +
  'const in vec3 geometryClearcoatNormal, const in PhysicalMaterial material, inout ReflectedLight reflectedLight';
const INDIRECT_CALL = 'geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight';

const wrapDirect = (name, body) => `void ${name}( ${DIRECT_ARGS} ) {
  ReflectedLight saltBefore = reflectedLight;
  RE_Direct( ${DIRECT_CALL} );
${body}
}
#undef RE_Direct
#define RE_Direct ${name}
`;

// Fabric sheen. Charlie distribution (Estevez and Kulla 2017) and Neubelt visibility (Neubelt and Pettineo 2013) in the
// formulation of Filament's brdf.fs (Apache-2.0); energy scaling with Three's IBLSheenBRDF fit (MIT). The cloth
// diffuse follows Filament's cloth model: wrapped Lambert, Fd_Wrap(NoL, 0.5), tinted by saturate(subsurface + NoL).
const SHEEN_ID = 'salt-sheen-v1';
const SHEEN_PARS = /* glsl */`
uniform vec3 saltSheenColor;
uniform vec4 saltSheenParams;
uniform vec3 saltSheenSubsurface;
float saltSheenD( float roughness, float nh ) {
  float invAlpha = 1.0 / max( roughness * roughness, 1e-4 );
  float sin2h = max( 1.0 - nh * nh, 0.0078125 );
  return ( 2.0 + invAlpha ) * pow( sin2h, invAlpha * 0.5 ) / ( 2.0 * PI );
}
float saltSheenV( float nv, float nl ) {
  return saturate( 1.0 / ( 4.0 * ( nl + nv - nl * nv ) + 1e-5 ) );
}
${wrapDirect('saltSheenDirect', `  float nl = saturate( dot( geometryNormal, directLight.direction ) );
  float nv = saturate( dot( geometryNormal, geometryViewDir ) );
  float nh = saturate( dot( geometryNormal, normalize( directLight.direction + geometryViewDir ) ) );
  float r = saltSheenParams.x;
  float keep = 1.0 - max3( saltSheenColor ) * max( IBLSheenBRDF( geometryNormal, geometryViewDir, r ), IBLSheenBRDF( geometryNormal, directLight.direction, r ) );
  vec3 diffuse = reflectedLight.directDiffuse - saltBefore.directDiffuse;
  if ( saltSheenParams.y > 0.0 ) {
    float wrap = saturate( ( dot( geometryNormal, directLight.direction ) + 0.5 ) / 2.25 );
    vec3 cloth = directLight.color * wrap * saturate( saltSheenSubsurface + nl ) * BRDF_Lambert( material.diffuseContribution );
    diffuse = mix( diffuse, cloth, saltSheenParams.y );
  }
  reflectedLight.directDiffuse = saltBefore.directDiffuse + diffuse * keep;
  reflectedLight.directSpecular = saltBefore.directSpecular + ( reflectedLight.directSpecular - saltBefore.directSpecular ) * keep
    + directLight.color * nl * saltSheenColor * ( saltSheenD( r, nh ) * saltSheenV( nv, nl ) );`)}
void saltSheenIndirectDiffuse( const in vec3 irradiance, ${INDIRECT_TAIL} ) {
  ReflectedLight saltBefore = reflectedLight;
  RE_IndirectDiffuse( irradiance, ${INDIRECT_CALL} );
  float albedo = IBLSheenBRDF( geometryNormal, geometryViewDir, saltSheenParams.x );
  float keep = 1.0 - max3( saltSheenColor ) * albedo;
  reflectedLight.indirectDiffuse = saltBefore.indirectDiffuse + ( reflectedLight.indirectDiffuse - saltBefore.indirectDiffuse ) * keep;
  reflectedLight.indirectSpecular += irradiance * saltSheenColor * albedo * RECIPROCAL_PI;
}
#undef RE_IndirectDiffuse
#define RE_IndirectDiffuse saltSheenIndirectDiffuse
void saltSheenIndirectSpecular( const in vec3 radiance, const in vec3 irradiance, const in vec3 clearcoatRadiance, ${INDIRECT_TAIL} ) {
  ReflectedLight saltBefore = reflectedLight;
  RE_IndirectSpecular( radiance, irradiance, clearcoatRadiance, ${INDIRECT_CALL} );
  float albedo = IBLSheenBRDF( geometryNormal, geometryViewDir, saltSheenParams.x );
  float keep = 1.0 - max3( saltSheenColor ) * albedo;
  reflectedLight.indirectDiffuse = saltBefore.indirectDiffuse + ( reflectedLight.indirectDiffuse - saltBefore.indirectDiffuse ) * keep;
  reflectedLight.indirectSpecular = saltBefore.indirectSpecular + ( reflectedLight.indirectSpecular - saltBefore.indirectSpecular ) * keep
    + irradiance * saltSheenColor * albedo * RECIPROCAL_PI;
}
#undef RE_IndirectSpecular
#define RE_IndirectSpecular saltSheenIndirectSpecular
`;

/**
 * Cloth sheen: a soft rim of light at grazing angles, as on velvet, wool or brushed cotton.
 * MeshPhysicalMaterial uses Three's built-in sheen (sheen, sheenColor, sheenRoughness); MeshStandardMaterial gets the
 * same lobe through a hook. `subsurface` (a colour) adds Filament's wrapped cloth diffuse and needs a hook on both.
 */
export function applyFabricSheen(material, { color = 0xffffff, roughness = 0.6, intensity = 1, subsurface = null } = {}) {
  const physical = litMaterial(material, 'applyFabricSheen');
  const tint = new Color(color);
  const state = { intensity: Math.max(Number(intensity) || 0, 0), roughness: Math.min(Math.max(Number(roughness) || 0, 0.07), 1) };
  const cloth = subsurface !== null && subsurface !== undefined;
  const u = {
    saltSheenColor: { value: new Color(0, 0, 0) },
    saltSheenParams: { value: new Vector4(state.roughness, cloth ? 1 : 0, 0, 0) },
    saltSheenSubsurface: { value: new Color(cloth ? subsurface : 0x000000) }
  };
  const before = physical ? { sheen: material.sheen, color: material.sheenColor.clone(), roughness: material.sheenRoughness } : null;
  const sync = () => {
    u.saltSheenParams.value.x = state.roughness;
    if (physical) {
      material.sheen = Math.max(state.intensity, KEEP_ON);
      material.sheenColor.copy(tint);
      material.sheenRoughness = state.roughness;
    } else {
      u.saltSheenColor.value.copy(tint).multiplyScalar(state.intensity);
    }
  };
  sync();
  const hook = !physical || cloth ? hookMaterial(material, SHEEN_ID, patch => patch.uniforms(u)
    .fragment('lights_physical_pars_fragment', SHEEN_PARS)) : null;
  const handle = {
    material,
    id: SHEEN_ID,
    delegated: physical,
    uniforms: u,
    get active() { return hook ? hook.active : material.sheen > 0; },
    setColor(value) { tint.set(value); sync(); return handle; },
    setRoughness(value) { state.roughness = Math.min(Math.max(Number(value) || 0, 0.07), 1); sync(); return handle; },
    setIntensity(value) { state.intensity = Math.max(Number(value) || 0, 0); sync(); return handle; },
    setSubsurface(value) {
      if (!hook || !cloth) throw Error('applyFabricSheen: pass subsurface at creation to change it live');
      u.saltSheenSubsurface.value.set(value);
      return handle;
    },
    remove() {
      if (physical) {
        material.sheen = before.sheen;
        material.sheenColor.copy(before.color);
        material.sheenRoughness = before.roughness;
      }
      return hook ? hook.remove() : true;
    }
  };
  return handle;
}

// Translucency: light that passes through thin or soft matter (leaves, wax, ears, paper).
// Back scatter after Barre-Brisebois and Bouchard, "Approximating Translucency for a Fast, Cheap and Convincing
// Subsurface Scattering Look", GDC 2011 (the light vector is bent by the normal), with the forward-scatter Gaussian and
// thickness blend of Filament's subsurface model (Apache-2.0). The wrap term adds Fd_Wrap light past the terminator.
const TRANSLUCENCY_ID = 'salt-translucency-v1';
const TRANSLUCENCY_PARS = /* glsl */`
uniform vec3 saltTlColor;
uniform vec4 saltTlParams;
${wrapDirect('saltTlDirect', `  float nlRaw = dot( geometryNormal, directLight.direction );
  float w = saltTlParams.w;
  float wrapped = saturate( ( nlRaw + w ) / ( ( 1.0 + w ) * ( 1.0 + w ) ) );
  reflectedLight.directDiffuse += directLight.color * BRDF_Lambert( material.diffuseContribution ) * max( wrapped - saturate( nlRaw ), 0.0 );
  vec3 through = normalize( directLight.direction + geometryNormal * saltTlParams.z );
  float forward = exp2( ( saturate( dot( geometryViewDir, - through ) ) - 1.0 ) * saltTlParams.y );
  float thickness = saltTlParams.x;
  float back = saturate( nlRaw * thickness + ( 1.0 - thickness ) ) * 0.5;
  float scatter = mix( back, 1.0, forward ) * ( 1.0 - thickness );
  reflectedLight.directDiffuse += directLight.color * saltTlColor * ( scatter * RECIPROCAL_PI );`)}`;

/**
 * Translucency for thin or soft matter: light wraps past the terminator and shines through from behind.
 * thickness 0..1 (0 = paper thin), power sharpens the forward glow, distortion bends it along the normal, wrap 0..1.
 */
export function applyTranslucency(material, { color = 0xff7755, intensity = 1, thickness = 0.4, power = 8, distortion = 0.25, wrap = 0.4 } = {}) {
  litMaterial(material, 'applyTranslucency');
  const tint = new Color(color);
  let strength = Math.max(Number(intensity) || 0, 0);
  const u = {
    saltTlColor: { value: new Color() },
    saltTlParams: { value: new Vector4(clamp01(thickness), Math.max(Number(power) || 0, 0.5), Number(distortion) || 0, clamp01(wrap)) }
  };
  const sync = () => u.saltTlColor.value.copy(tint).multiplyScalar(strength);
  sync();
  const hook = hookMaterial(material, TRANSLUCENCY_ID, patch => patch.uniforms(u)
    .fragment('lights_physical_pars_fragment', TRANSLUCENCY_PARS));
  const handle = {
    material,
    id: TRANSLUCENCY_ID,
    delegated: false,
    uniforms: u,
    get active() { return hook.active; },
    setColor(value) { tint.set(value); sync(); return handle; },
    setIntensity(value) { strength = Math.max(Number(value) || 0, 0); sync(); return handle; },
    setThickness(value) { u.saltTlParams.value.x = clamp01(value); return handle; },
    set({ power: p, distortion: d, wrap: w } = {}) {
      const v = u.saltTlParams.value;
      if (p !== undefined) v.y = Math.max(Number(p) || 0, 0.5);
      if (d !== undefined) v.z = Number(d) || 0;
      if (w !== undefined) v.w = clamp01(w);
      return handle;
    },
    remove: () => hook.remove()
  };
  return handle;
}

// Glints: sparse mirror flakes in snow, sand, car paint or mica.
// Idea after Deliot and Belcour, "Real-Time Rendering of Glinty Appearances using Distributed Binomial Laws on
// Anisotropic Grids", HPG 2023: count flakes per pixel footprint and let the discrete sparkle turn into its expected
// value when one pixel covers many grid cells. This is an own trimmed version with two grid octaves and one flake per
// cell, not their algorithm. Flake grid in object space; the pixel footprint comes from dFdx/dFdy.
const GLINT_ID = 'salt-glint-v1';
const GLINT_PARS = /* glsl */`
uniform vec4 saltGlintA;
uniform vec4 saltGlintColor;
varying vec3 vSaltGlintPos;
varying vec3 vSaltGlintNrm;
vec4 saltGlintFlake0 = vec4( 0.0 );
vec4 saltGlintFlake1 = vec4( 0.0 );
mat3 saltGlintFrame = mat3( 1.0 );
uint saltGlintHash( uint x ) {
  x ^= x >> 16; x *= 0x7feb352du; x ^= x >> 15; x *= 0x846ca68bu; x ^= x >> 16;
  return x;
}
vec4 saltGlintRandom( vec2 cell ) {
  ivec2 c = ivec2( cell );
  uint h = saltGlintHash( uint( c.x ) ^ saltGlintHash( uint( c.y ) + 0x9e3779b9u ) );
  uint k = saltGlintHash( h + 0x632be5abu );
  return vec4( float( h & 0xffffu ), float( h >> 16u ), float( k & 0xffffu ), float( k >> 16u ) ) / 65535.0;
}
vec4 saltGlintOctave( vec2 p, float footprint ) {
  vec4 r = saltGlintRandom( floor( p ) );
  float radius = saltGlintColor.a;
  float aa = max( footprint, 1e-3 );
  float inside = 1.0 - smoothstep( radius - aa, radius + aa, length( fract( p ) - ( 0.3 + 0.4 * r.xy ) ) );
  float sharp = 1.0 - smoothstep( 0.35, 1.5, footprint );
  vec2 slope = ( vec2( r.w, fract( r.w * 7.13 + r.x ) ) * 2.0 - 1.0 ) * saltGlintA.z;
  return vec4( slope, inside * step( r.z, saltGlintA.y ) * sharp, 1.0 - sharp );
}
float saltGlintLobe( vec2 s, vec4 flake ) {
  float w2 = saltGlintA.w * saltGlintA.w;
  float spread2 = max( saltGlintA.z * saltGlintA.z, 1e-4 );
  vec2 d = s - flake.xy;
  float mean = saltGlintA.y * PI * saltGlintColor.a * saltGlintColor.a * ( PI * w2 ) / ( 4.0 * spread2 ) * exp( - dot( s, s ) / spread2 );
  return flake.z * exp( - dot( d, d ) / max( w2, 1e-6 ) ) + flake.w * mean;
}
${wrapDirect('saltGlintDirect', `  float nl = saturate( dot( geometryNormal, directLight.direction ) );
  vec3 h = inverseTransformDirection( normalize( directLight.direction + geometryViewDir ), viewMatrix ) * saltGlintFrame;
  vec2 s = h.xy / max( h.z, 0.05 );
  float g = saltGlintLobe( s, saltGlintFlake0 ) + saltGlintLobe( s, saltGlintFlake1 );
  reflectedLight.directSpecular += directLight.color * nl * saltGlintColor.rgb * g;`)}`;
const GLINT_MAIN = /* glsl */`{
  vec3 saltGa = abs( vSaltGlintNrm );
  vec3 saltGdx = dFdx( vSaltGlintPos ), saltGdy = dFdy( vSaltGlintPos );
  vec2 saltGp = vSaltGlintPos.xy, saltGx = saltGdx.xy, saltGy = saltGdy.xy;
  if ( saltGa.x > saltGa.y && saltGa.x > saltGa.z ) { saltGp = vSaltGlintPos.yz; saltGx = saltGdx.yz; saltGy = saltGdy.yz; }
  else if ( saltGa.y > saltGa.z ) { saltGp = vSaltGlintPos.xz; saltGx = saltGdx.xz; saltGy = saltGdy.xz; }
  float saltGf = max( length( saltGx ), length( saltGy ) ) * saltGlintA.x;
  saltGlintFlake0 = saltGlintOctave( saltGp * saltGlintA.x, saltGf );
  saltGlintFlake1 = saltGlintOctave( saltGp * saltGlintA.x * 2.7 + 19.3, saltGf * 2.7 );
  vec3 saltGn = inverseTransformDirection( normal, viewMatrix );
  vec3 saltGt = normalize( cross( abs( saltGn.y ) < 0.99 ? vec3( 0.0, 1.0, 0.0 ) : vec3( 1.0, 0.0, 0.0 ), saltGn ) );
  saltGlintFrame = mat3( saltGt, cross( saltGn, saltGt ), saltGn );
}`;

/**
 * Glints: sparse mirror flakes that sparkle in direct light and fade into a soft sheen at a distance.
 * density = grid cells per object unit, probability = share of cells holding a flake, roughness = spread of flake
 * slopes, sharpness = width of one flake's highlight, size = flake radius in cells (0.05 to 0.3).
 */
export function applyGlint(material, { color = 0xffffff, intensity = 6, density = 300, probability = 0.2, roughness = 0.3, sharpness = 0.035, size = 0.2 } = {}) {
  litMaterial(material, 'applyGlint');
  const tint = new Color(color);
  let strength = Math.max(Number(intensity) || 0, 0);
  const u = {
    saltGlintA: { value: new Vector4(Math.max(Number(density) || 0, 1e-3), clamp01(probability), Math.max(Number(roughness) || 0, 0.01), Math.max(Number(sharpness) || 0, 0.002)) },
    saltGlintColor: { value: new Vector4(0, 0, 0, Math.min(Math.max(Number(size) || 0, 0.02), 0.3)) }
  };
  const sync = () => u.saltGlintColor.value.set(tint.r * strength, tint.g * strength, tint.b * strength, u.saltGlintColor.value.w);
  sync();
  const hook = hookMaterial(material, GLINT_ID, patch => patch.uniforms(u)
    .vertex('common', 'varying vec3 vSaltGlintPos;\nvarying vec3 vSaltGlintNrm;')
    .vertex('project_vertex', 'vSaltGlintPos = transformed;\nvSaltGlintNrm = objectNormal;')
    .fragment('lights_physical_pars_fragment', GLINT_PARS)
    .fragment('lights_physical_fragment', GLINT_MAIN));
  const handle = {
    material,
    id: GLINT_ID,
    delegated: false,
    uniforms: u,
    get active() { return hook.active; },
    setColor(value) { tint.set(value); sync(); return handle; },
    setIntensity(value) { strength = Math.max(Number(value) || 0, 0); sync(); return handle; },
    set({ density: d, probability: p, roughness: r, sharpness: s, size: z } = {}) {
      const a = u.saltGlintA.value;
      if (d !== undefined) a.x = Math.max(Number(d) || 0, 1e-3);
      if (p !== undefined) a.y = clamp01(p);
      if (r !== undefined) a.z = Math.max(Number(r) || 0, 0.01);
      if (s !== undefined) a.w = Math.max(Number(s) || 0, 0.002);
      if (z !== undefined) u.saltGlintColor.value.w = Math.min(Math.max(Number(z) || 0, 0.02), 0.3);
      return handle;
    },
    remove: () => hook.remove()
  };
  return handle;
}

// Thin-film iridescence (soap bubbles, oil films, beetle shells, heat-tinted metal).
// Belcour and Barla, "A Practical Extension to Microfacet Theory for the Modeling of Varying Iridescence",
// SIGGRAPH 2017: Airy summation of two interfaces with the published Gaussian fit of the CIE sensitivities, two orders,
// structured after the Khronos glTF Sample Viewer (Apache-2.0). Own GLSL. The view-dependent reflectance is turned
// back into a Schlick F0, as the glTF viewer does, and replaces the specular colour of the material.
const IRIDESCENCE_ID = 'salt-iridescence-v1';
const IRIDESCENCE_PARS = /* glsl */`
uniform vec4 saltIridA;
vec3 saltIridSensitivity( float opd, vec3 shift ) {
  float phase = 2.0 * PI * opd * 1.0e-9;
  vec3 val = vec3( 5.4856e-13, 4.4201e-13, 5.2481e-13 );
  vec3 pos = vec3( 1.6810e+06, 1.7953e+06, 2.2084e+06 );
  vec3 spread = vec3( 4.3278e+09, 9.3046e+09, 6.6121e+09 );
  vec3 xyz = val * sqrt( 2.0 * PI * spread ) * cos( pos * phase + shift ) * exp( - phase * phase * spread );
  xyz.x += 9.7470e-14 * sqrt( 2.0 * PI * 4.5282e+09 ) * cos( 2.2399e+06 * phase + shift.x ) * exp( - 4.5282e+09 * phase * phase );
  xyz /= 1.0685e-7;
  return mat3( 3.2404542, -0.9692660, 0.0556434, -1.5371385, 1.8760108, -0.2040259, -0.4985314, 0.0415560, 1.0572252 ) * xyz;
}
vec3 saltIridFilm( float filmIor, float cosTheta1, float thickness, vec3 baseF0 ) {
  float eta = mix( 1.0, filmIor, smoothstep( 0.0, 0.03, thickness ) );
  float sin2 = ( 1.0 - cosTheta1 * cosTheta1 ) / ( eta * eta );
  if ( sin2 >= 1.0 ) return vec3( 1.0 );
  float cosTheta2 = sqrt( 1.0 - sin2 );
  float r0 = ( eta - 1.0 ) / ( eta + 1.0 );
  r0 *= r0;
  float x1 = 1.0 - cosTheta1;
  float R12 = r0 + ( 1.0 - r0 ) * x1 * x1 * x1 * x1 * x1;
  float T121 = 1.0 - R12;
  float phi21 = eta < 1.0 ? 0.0 : PI;
  vec3 root = sqrt( clamp( baseF0, 0.0, 0.9999 ) );
  vec3 baseIor = ( 1.0 + root ) / ( 1.0 - root );
  vec3 r1 = ( baseIor - eta ) / ( baseIor + eta );
  r1 *= r1;
  float x2 = 1.0 - cosTheta2;
  vec3 R23 = r1 + ( 1.0 - r1 ) * x2 * x2 * x2 * x2 * x2;
  vec3 phi = vec3( phi21 ) + PI * ( 1.0 - step( vec3( eta ), baseIor ) );
  float opd = 2.0 * eta * thickness * cosTheta2;
  vec3 R123 = clamp( R12 * R23, 1e-5, 0.9999 );
  vec3 r123 = sqrt( R123 );
  vec3 Rs = T121 * T121 * R23 / ( 1.0 - R123 );
  vec3 I = R12 + Rs;
  vec3 Cm = ( Rs - T121 ) * r123;
  I += Cm * 2.0 * saltIridSensitivity( opd, phi );
  Cm *= r123;
  I += Cm * 2.0 * saltIridSensitivity( 2.0 * opd, 2.0 * phi );
  return max( I, vec3( 0.0 ) );
}`;
const IRIDESCENCE_MAIN = /* glsl */`if ( saltIridA.x > 0.0 ) {
  vec3 saltIv = isOrthographic ? vec3( 0.0, 0.0, 1.0 ) : normalize( vViewPosition );
  float saltInv = saturate( dot( normal, saltIv ) );
  float saltIx = pow( 1.0 - saltInv, 5.0 );
  vec3 saltIfD = saturate( ( saltIridFilm( saltIridA.y, saltInv, saltIridA.z, material.specularColor ) - saltIx ) / max( 1.0 - saltIx, 1e-4 ) );
  vec3 saltIfM = saturate( ( saltIridFilm( saltIridA.y, saltInv, saltIridA.z, material.diffuseColor ) - saltIx ) / max( 1.0 - saltIx, 1e-4 ) );
  material.specularColor = mix( material.specularColor, saltIfD, saltIridA.x );
  material.specularColorBlended = mix( material.specularColorBlended, mix( saltIfD, saltIfM, material.metalness ), saltIridA.x );
  material.diffuseColor = mix( material.diffuseColor, saltIfM, saltIridA.x * material.metalness );
}`;

/**
 * Thin-film iridescence. ior is the film's index of refraction, thickness its thickness in nanometres (100 to 1200).
 * MeshPhysicalMaterial uses Three's built-in iridescence (iridescence, iridescenceIOR and the thickness minimum and
 * maximum); MeshStandardMaterial gets the same model through a hook.
 */
export function applyIridescence(material, { intensity = 1, ior = 1.3, thickness = 400 } = {}) {
  const physical = litMaterial(material, 'applyIridescence');
  const state = { intensity: clamp01(intensity), ior: Math.max(Number(ior) || 0, 1), thickness: Math.max(Number(thickness) || 0, 0) };
  const u = { saltIridA: { value: new Vector4(0, 0, 0, 0) } };
  // Three r187 replaced iridescenceThicknessRange (now a deprecated accessor that warns) by a minimum and a maximum.
  const split = physical && 'iridescenceThicknessMinimum' in material;
  const range = () => split ? [material.iridescenceThicknessMinimum, material.iridescenceThicknessMaximum] : [...material.iridescenceThicknessRange];
  const setRange = ([lo, hi]) => {
    if (split) { material.iridescenceThicknessMinimum = lo; material.iridescenceThicknessMaximum = hi; }
    else material.iridescenceThicknessRange = [lo, hi];
  };
  const before = physical ? { intensity: material.iridescence, ior: material.iridescenceIOR, range: range() } : null;
  const sync = () => {
    if (physical) {
      material.iridescence = Math.max(state.intensity, KEEP_ON);
      material.iridescenceIOR = state.ior;
      setRange([Math.min(before.range[0], state.thickness), state.thickness]);
    } else {
      u.saltIridA.value.set(state.intensity, state.ior, state.thickness, 0);
    }
  };
  sync();
  const hook = physical ? null : hookMaterial(material, IRIDESCENCE_ID, patch => patch.uniforms(u)
    .fragment('lights_physical_pars_fragment', IRIDESCENCE_PARS)
    .fragment('lights_physical_fragment', IRIDESCENCE_MAIN));
  const handle = {
    material,
    id: IRIDESCENCE_ID,
    delegated: physical,
    uniforms: u,
    get active() { return hook ? hook.active : material.iridescence > 0; },
    setIntensity(value) { state.intensity = clamp01(value); sync(); return handle; },
    setIor(value) { state.ior = Math.max(Number(value) || 0, 1); sync(); return handle; },
    setThickness(value) { state.thickness = Math.max(Number(value) || 0, 0); sync(); return handle; },
    remove() {
      if (physical) {
        material.iridescence = before.intensity;
        material.iridescenceIOR = before.ior;
        setRange(before.range);
      }
      return hook ? hook.remove() : true;
    }
  };
  return handle;
}

// Soft particles: a transparent material fades out where it meets opaque geometry instead of cutting a hard line.
// It reads the depth copy the lens makes for objects on the soft layer (lens.softUniforms, layer 30).
const SOFT_ID = 'salt-soft-v1';
const SOFT_LAYER_NUMBER = 30; // lens.js SOFT_LAYER
const SOFT_PARS = /* glsl */`
uniform sampler2D saltSoftDepth;
uniform vec2 saltSoftClip;
uniform vec2 saltSoftPixel;
uniform float saltSoftFade;
float saltSoftViewZ( float depth ) {
  #if defined( USE_LOGARITHMIC_DEPTH_BUFFER )
    return 1.0 - exp2( depth * 2.0 / logDepthBufFC );
  #else
    return ( saltSoftClip.x * saltSoftClip.y ) / ( ( saltSoftClip.y - saltSoftClip.x ) * depth - saltSoftClip.y );
  #endif
}`;
const SOFT_MAIN = /* glsl */`{
  float saltSoftScene = saltSoftViewZ( texture( saltSoftDepth, gl_FragCoord.xy * saltSoftPixel ).r );
  #if defined( USE_LOGARITHMIC_DEPTH_BUFFER )
    float saltSoftSelf = 1.0 - vFragDepth;
  #else
    float saltSoftSelf = saltSoftViewZ( gl_FragCoord.z );
  #endif
  gl_FragColor.a *= clamp( ( saltSoftSelf - saltSoftScene ) / max( saltSoftFade, 1e-4 ), 0.0, 1.0 );
}`;

/**
 * Soft particles for any built-in material (sprites, points, smoke cards, water edges): alpha fades to zero within
 * fadeDistance world units in front of opaque geometry. Pass { lens } to share lens.softUniforms (the first read turns
 * on the lens late pass, so call this only where soft particles exist), or your own depthTexture with
 * { camera, width, height }. The first argument is a material, or a Mesh, Points or Sprite: an object (or
 * options.object) goes on the soft layer (lens.js SOFT_LAYER, 30) only, so the lens draws it after its depth copy;
 * handle.attach() moves more objects. Adds one fragment texture unit. Perspective cameras only.
 */
export function applySoftParticle(target, { lens = null, depthTexture = null, fadeDistance = 0.5, camera = null, width = 0, height = 0, object = null } = {}) {
  const material = target?.isObject3D ? target.material : target;
  if (Array.isArray(material)) throw TypeError('applySoftParticle expects an object with one material');
  if (!material?.isMaterial || material.isShaderMaterial) throw TypeError('applySoftParticle expects a built-in material');
  if (object !== null && !object?.isObject3D) throw TypeError('applySoftParticle: object must be an Object3D');
  const shared = lens ? lens.softUniforms : null;
  if (!shared && !depthTexture?.isTexture) throw TypeError('applySoftParticle needs { lens } with softUniforms or a depthTexture');
  const w = width || depthTexture?.image?.width || 1, h = height || depthTexture?.image?.height || 1;
  const u = {
    saltSoftDepth: depthTexture ? { value: depthTexture } : shared.saltSoftDepth,
    saltSoftClip: shared?.saltSoftClip ?? { value: new Vector2(camera?.near ?? 0.1, camera?.far ?? 1000) },
    saltSoftPixel: shared?.saltSoftPixel ?? { value: new Vector2(1 / w, 1 / h) },
    saltSoftFade: { value: Math.max(Number(fadeDistance) || 0, 1e-4) }
  };
  // Claim before the hook: a refused claim installs nothing, a failed hook gives the claim back.
  const restore = snapshotUnits(material, SOFT_ID);
  claimUnits(material, 1, SOFT_ID);
  let hook;
  try {
    hook = hookMaterial(material, SOFT_ID, patch => patch.uniforms(u)
      .fragment('logdepthbuf_pars_fragment', SOFT_PARS)
      .fragment('opaque_fragment', SOFT_MAIN));
  } catch (error) { restore(); throw error; }
  const layers = new Map(); // object -> layer mask before attach
  const handle = {
    material,
    id: SOFT_ID,
    delegated: false,
    layer: SOFT_LAYER_NUMBER,
    uniforms: u,
    get active() { return hook.active; },
    setFadeDistance(value) { u.saltSoftFade.value = Math.max(Number(value) || 0, 1e-4); return handle; },
    /**
     * Put an object, and each descendant that draws with this material, on the soft layer only, so the lens draws
     * them after its depth copy. Other descendants keep their layers and stay in the depth the particles fade against.
     */
    attach(target) {
      if (!target?.isObject3D) throw TypeError('attach expects an Object3D');
      const uses = o => o === target || o.material === material || (Array.isArray(o.material) && o.material.includes(material));
      target.traverse(o => {
        if (!uses(o)) return;
        if (!layers.has(o)) layers.set(o, o.layers.mask);
        o.layers.set(SOFT_LAYER_NUMBER);
      });
      return handle;
    },
    remove() {
      for (const [o, mask] of layers) o.layers.mask = mask;
      layers.clear();
      removeTextureUnits(material, SOFT_ID);
      return hook.remove();
    }
  };
  if (target?.isObject3D) handle.attach(target);
  if (object) handle.attach(object);
  return handle;
}
