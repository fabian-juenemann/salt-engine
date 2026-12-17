// Foliage light for Salt 2.0 (M4 Flora). Salt's own code.
//
// Light model. Leaves are thin: light wraps past the terminator and shines through them. The hook wraps Three's
// RE_Direct with the chain pattern of material-hooks.js and adds three terms to the diffuse of every direct light:
//   wrap        max(0, (N.L + w) / (1 + w)) / (1 + w). The second division keeps the integral over all light
//               directions equal to Lambert's (pi), so the wrap moves light past the terminator without adding any.
//   diffuse     t * tint * saturate(-N.L) / pi: light from behind passes through diffusely, so a leaf lit from behind
//   transmit    is never black.
//   forward     pow(saturate(V . -(L + N * distortion)), power) * saturate(-N.L) * t * tint, normalised by
//   lobe        (power + 1) / (2 pi) so the lobe integrates to at most t * tint * saturate(-N.L) over the view
//               directions: the sun glows through the canopy, in proportion to the light that reaches the back face.
// Energy: the reflected diffuse is scaled by min(1, (1 - t * max(tint)) / max(albedo)). Integrated over all light
// directions (the wrap only moves light across the terminator), reflection (both faces) plus diffuse and forward
// transmission stay below the light that arrives at the two faces (a numeric integral of foliageLightCPU checks it).
// The new terms carry the light visibility: when the VisBuffer or the sun-shadow bind sits inside this wrapper their
// factor is read from their globals, when they sit outside the light arrives attenuated (the same rule as actor-shading.js). Three's own shadow maps act before RE_Direct in both cases.
//
// C1 order. The hook id carries the 'salt-skin' prefix: the C1 subsurface light-model stage, after surfaceDetail,
// tracks and lightMaterials and before the photoreal core. checkHookOrder() therefore checks it without a change to
// the frozen C1 contract, and apply() refuses a material that already carries the core.
//
// Double-sided. apply() sets side = DoubleSide (restored by remove()): Three flips the normal with gl_FrontFacing, so
// both faces of a card shade as front faces. The prepass normal class becomes 'foliage' (userData.saltClass).
//
// Wind. Vertex-only, from the shared uniforms saltFoliageWind (direction x, direction z, strength in metres,
// frequency in Hz) and saltFoliageTime. The bend is anchored at the root: weight = h * h with h the height over
// windHeight (or uv.y with anchor 'uv'). The prepass inherits the same onBeforeCompile, so its depth matches. The code
// is always compiled in; wind off is strength 0, so setWind() and update() are uniform writes: no recompile, no
// allocation. Three's shadow depth material does not run material hooks: shadows do not sway.
//
// Dithered LOD crossfade. applyDitheredLod() adds a per-material uniform saltLodFade in [-1, 1]; 0 is opaque. The
// incoming LOD gets +f and keeps the pixels whose interleaved gradient noise (Jimenez 2014) is below f; the outgoing
// LOD gets -f and keeps exactly the complement, so the two never overlap and never leave a hole. The discard sits
// before emissivemap_fragment, where the prepass cuts its copy of the fragment, so prepass and main pass drop the same
// pixels. setLodFade() is a uniform write.
//
// Texture units: 0.
import { Color, DoubleSide, Vector4 } from 'three';
import { hookMaterial, materialHooks } from './material-hooks.js';
import { C1_HOOK_ORDER } from './photoreal-material.js';

// A float uniform as a class instance. Its own hidden class keeps `value` a double field, so a write stores in place.
// A { value: 0 } literal shares the hidden class of every { value: object } uniform, and V8 then boxes each written
// double (16 bytes per write).
class FloatUniform { constructor(value) { this.value = value; } }

/** Hook id. The 'salt-skin' prefix puts it in the C1 subsurface stage, before the photoreal core. */
export const FOLIAGE_LIGHT_ID = 'salt-skin-foliage-v1';
/** Hook id of the dithered LOD crossfade (order free: it touches no light chunk). */
export const DITHER_LOD_ID = 'salt-lod-dither-v1';
/** Define that selects the wind anchor per material (0 height, 1 uv.y); part of Three's program key. */
export const FOLIAGE_ANCHOR_DEFINE = 'SALT_FOLIAGE_ANCHOR';
export const FOLIAGE_LIGHT_DEFAULTS = Object.freeze({
  translucency: 0.4,
  subsurface: 0x9bc23a,
  wind: false,
  windStrength: 1,
  windFrequency: 0.8,
  windDirection: 0,
  windHeight: 4,
  flutter: 0.15,
  power: 6,
  distortion: 0.3,
  wrap: 0.5,
  doubleSided: true,
  anchor: 'height'
});

const SKIN_STAGE = C1_HOOK_ORDER.findIndex(s => s.stage === 'salt-skin');
const stageOf = id => {
  for (let i = 0; i < C1_HOOK_ORDER.length; i++) {
    for (const prefix of C1_HOOK_ORDER[i].ids) if (id === prefix || id.startsWith(prefix + '-') || id.startsWith(prefix + ':')) return i;
  }
  return -1;
};
const OWNERS = new WeakMap(); // material -> FoliageLight
const DITHERS = new WeakMap(); // material -> { uniforms, hook }
const OWN = Object.prototype.hasOwnProperty;
const FOLIAGE_NAME = /leaf|leaves|foliage|needle|frond|fern|grass|bush|hedge|shrub|canopy|ivy|vine/i;

const DIRECT_ARGS = 'const in IncidentLight directLight, const in vec3 geometryPosition, const in vec3 geometryNormal, ' +
  'const in vec3 geometryViewDir, const in vec3 geometryClearcoatNormal, const in PhysicalMaterial material, inout ReflectedLight reflectedLight';
const DIRECT_CALL = 'directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight';

/** Vertex wind (begin_vertex, after). Root anchored, world direction mapped to object space. */
export const FOLIAGE_WIND_VERTEX = /* glsl */`{
#if defined( ${FOLIAGE_ANCHOR_DEFINE} ) && ${FOLIAGE_ANCHOR_DEFINE} == 1
  float saltFh = clamp( uv.y, 0.0, 1.0 );
#else
  float saltFh = clamp( transformed.y / max( saltFoliageShape.x, 1e-3 ), 0.0, 1.0 );
#endif
  float saltFk = saltFh * saltFh * saltFoliageWind.z;
  if ( saltFk > 0.0 ) {
    // Object to world as project_vertex applies it: model * instance * batching.
    mat4 saltFM = modelMatrix;
#ifdef USE_INSTANCING
    saltFM = saltFM * instanceMatrix;
#endif
#ifdef USE_BATCHING
    saltFM = saltFM * batchingMatrix;
#endif
    mat3 saltFm = mat3( saltFM );
    vec3 saltFo = saltFM[ 3 ].xyz;
    // inverse( M ) d is the object-space offset that M maps exactly onto the world direction d (also for
    // non-uniform scale); a singular M (a zero scale) gets no wind.
    float saltFdet = determinant( saltFm );
    vec3 saltFd = abs( saltFdet ) > 1e-12 ? inverse( saltFm ) * vec3( saltFoliageWind.x, 0.0, saltFoliageWind.y ) : vec3( 0.0 );
    float saltFw = 6.2831853 * saltFoliageWind.w * saltFoliageTime + dot( saltFo.xz, vec2( 0.37, 0.71 ) );
    float saltFs = 0.5 + 0.35 * sin( saltFw ) + 0.15 * sin( 2.31 * saltFw + 1.7 );
    float saltFl = saltFoliageShape.y * sin( 5.3 * saltFw + dot( transformed, vec3( 2.1, 1.7, 2.9 ) ) );
    transformed += saltFd * ( saltFk * ( saltFs + saltFl ) );
  }
}`;

/** Fragment light terms (lights_physical_pars_fragment, after). */
export const FOLIAGE_LIGHT_PARS = /* glsl */`
#define SALT_FOLIAGE 1
uniform vec4 saltFoliageA;
uniform vec3 saltFoliageTint;
vec3 saltFoliageUnit( vec3 v ) { return v * inversesqrt( max( dot( v, v ), 1e-8 ) ); }
float saltFoliageLightVis( vec3 dir ) {
  float v = 1.0;
#ifdef SALT_VIS
  if ( dot( dir, saltVisSunView ) > 0.99996 ) v *= saltVis.g;
#endif
#ifdef SALT_SUN_BOUND
  if ( dot( dir, saltSunBoundDir ) > 0.99996 ) v *= saltSunBound;
#endif
  return v;
}
void saltFoliageDirect( ${DIRECT_ARGS} ) {
  ReflectedLight saltBefore = reflectedLight;
  RE_Direct( ${DIRECT_CALL} );
  float vis = saltFoliageLightVis( directLight.direction );
  float nlRaw = dot( geometryNormal, directLight.direction );
  float w = saltFoliageA.w;
  float wrapped = max( nlRaw + w, 0.0 ) / ( ( 1.0 + w ) * ( 1.0 + w ) );
  float t = saltFoliageA.x;
  float keep = clamp( ( 1.0 - t * max3( saltFoliageTint ) ) / max( max3( material.diffuseContribution ), 1e-4 ), 0.0, 1.0 );
  vec3 wrapDelta = directLight.color * BRDF_Lambert( material.diffuseContribution ) * ( ( wrapped - saturate( nlRaw ) ) * vis );
  reflectedLight.directDiffuse = saltBefore.directDiffuse + max( reflectedLight.directDiffuse - saltBefore.directDiffuse + wrapDelta, vec3( 0.0 ) ) * keep;
  float p = saltFoliageA.y;
  // distortion 1 with a light along -N makes L + N zero: the guarded unit vector and the back > 0 gate keep it finite.
  vec3 through = saltFoliageUnit( directLight.direction + geometryNormal * saltFoliageA.z );
  float back = saturate( - nlRaw );
  float lobe = back > 0.0 ? pow( saturate( dot( geometryViewDir, - through ) ), p ) * ( p + 1.0 ) * ( 0.5 * RECIPROCAL_PI ) * back : 0.0;
  float diffuseTransmit = back * RECIPROCAL_PI;
  reflectedLight.directDiffuse += directLight.color * saltFoliageTint * ( t * vis * 0.5 * ( lobe + diffuseTransmit ) );
}
#undef RE_Direct
#define RE_Direct saltFoliageDirect
`;

/** Wind uniforms in the vertex shader. */
export const FOLIAGE_WIND_PARS = /* glsl */`
uniform vec4 saltFoliageWind;
uniform vec4 saltFoliageShape;
uniform float saltFoliageTime;`;

/**
 * Dithered LOD crossfade GLSL. saltLodDither() discards the pixels this LOD does not own at fade saltLodFade:
 * fade > 0 keeps noise < fade, fade < 0 keeps noise >= -fade (the exact complement), fade 0 keeps all.
 */
export const DITHER_LOD_GLSL = /* glsl */`
uniform float saltLodFade;
float saltLodNoise( vec2 p ) {
  return fract( 52.9829189 * fract( dot( p, vec2( 0.06711056, 0.00583715 ) ) ) );
}
void saltLodDither() {
  float f = saltLodFade;
  if ( f != 0.0 ) {
    float d = saltLodNoise( floor( gl_FragCoord.xy ) );
    if ( f > 0.0 ? d >= f : d < - f ) discard;
  }
}`;

// ---------------------------------------------------------------------------------------------------------------------
// Options. Validation without allocation on the success path (setOptions may run per frame).
const num = (v, key, lo, hi) => {
  if (v !== undefined && !(typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi)) throw RangeError(`${key} must be a number in [${lo}, ${hi}]`);
};
const bool = (v, key) => { if (v !== undefined && typeof v !== 'boolean') throw TypeError(`${key} must be a boolean`); };
function validate(o) {
  if (o == null) return;
  if (typeof o !== 'object') throw TypeError('Foliage light options must be an object');
  for (const key in o) if (!OWN.call(FOLIAGE_LIGHT_DEFAULTS, key)) throw TypeError(`Unknown foliage light option "${key}"`);
  num(o.translucency, 'translucency', 0, 1);
  bool(o.wind, 'wind');
  num(o.windStrength, 'windStrength', 0, 100);
  num(o.windFrequency, 'windFrequency', 0, 50);
  num(o.windDirection, 'windDirection', -1e4, 1e4);
  num(o.windHeight, 'windHeight', 1e-3, 1e4);
  num(o.flutter, 'flutter', 0, 1);
  num(o.power, 'power', 0.5, 64);
  num(o.distortion, 'distortion', -1, 1);
  num(o.wrap, 'wrap', 0, 1);
  bool(o.doubleSided, 'doubleSided');
  if (o.anchor !== undefined && o.anchor !== 'height' && o.anchor !== 'uv') throw RangeError('anchor must be "height" or "uv"');
  if (o.subsurface !== undefined && !(typeof o.subsurface === 'number' || typeof o.subsurface === 'string' || o.subsurface?.isColor)) {
    throw TypeError('subsurface must be a colour (number, string or Color)');
  }
}
function assign(t, o) {
  if (o == null) return t;
  if (o.translucency !== undefined) t.translucency = o.translucency;
  if (o.subsurface !== undefined) t.subsurface = o.subsurface;
  if (o.wind !== undefined) t.wind = o.wind;
  if (o.windStrength !== undefined) t.windStrength = o.windStrength;
  if (o.windFrequency !== undefined) t.windFrequency = o.windFrequency;
  if (o.windDirection !== undefined) t.windDirection = o.windDirection;
  if (o.windHeight !== undefined) t.windHeight = o.windHeight;
  if (o.flutter !== undefined) t.flutter = o.flutter;
  if (o.power !== undefined) t.power = o.power;
  if (o.distortion !== undefined) t.distortion = o.distortion;
  if (o.wrap !== undefined) t.wrap = o.wrap;
  if (o.doubleSided !== undefined) t.doubleSided = o.doubleSided;
  if (o.anchor !== undefined) t.anchor = o.anchor;
  return t;
}

/**
 * Whether a material is foliage for the pipeline: userData.saltFoliage true, userData.saltClass 'foliage', or a leaf
 * name (leaf, needle, frond, grass, bush, ...). userData.saltFoliage false opts out. The flora vendor's own leaf
 * material (name 'leaf' with its own leaf transmission in onBeforeCompile) is left to the vendor.
 */
export function isFoliageMaterial(material, object = null) {
  if (!material?.isMeshStandardMaterial) return false;
  const data = material.userData ?? {};
  if (data.saltFoliage === false || object?.userData?.saltFoliage === false) return false;
  if (data.saltFoliage === true || object?.userData?.saltFoliage === true || data.saltClass === 'foliage') return true;
  if (data.noWorldMask === true && material.name === 'leaf' && typeof material.onBeforeCompile === 'function') return false;
  return FOLIAGE_NAME.test(material.name ?? '');
}

function effect(uniforms) {
  return patch => {
    patch.uniforms(uniforms);
    patch.vertex('common', FOLIAGE_WIND_PARS);
    patch.vertex('begin_vertex', FOLIAGE_WIND_VERTEX);
    patch.fragment('lights_physical_pars_fragment', FOLIAGE_LIGHT_PARS);
  };
}

export class FoliageLight {
  constructor(options = {}) {
    validate(options);
    this.options = assign({ ...FOLIAGE_LIGHT_DEFAULTS }, options);
    this.uniforms = {
      saltFoliageA: { value: new Vector4() },
      saltFoliageTint: { value: new Color() },
      saltFoliageWind: { value: new Vector4() },
      saltFoliageShape: { value: new Vector4() },
      saltFoliageTime: new FloatUniform(0)
    };
    this.time = 0;
    this._records = new Map(); // material -> { hook, side, hadSide, saltClass, hadClass, hadDefine, oldDefine }
    this.disposed = false;
    this._write();
  }

  _write() {
    const o = this.options, u = this.uniforms;
    u.saltFoliageA.value.set(o.translucency, o.power, o.distortion, o.wrap);
    u.saltFoliageTint.value.set(o.subsurface);
    u.saltFoliageWind.value.set(Math.cos(o.windDirection), Math.sin(o.windDirection), o.wind ? o.windStrength : 0, o.windFrequency);
    u.saltFoliageShape.value.set(o.windHeight, o.flutter, 0, 0);
  }

  /** Change options live. Uniform writes only; doubleSided and anchor act on later apply calls. */
  setOptions(partial) {
    if (this.disposed) throw Error('FoliageLight is disposed');
    validate(partial);
    assign(this.options, partial);
    this._write();
    return this;
  }

  /** Wind strength (metres at windHeight) and frequency (Hz) on every hooked material. strength > 0 turns wind on. */
  setWind(strength, frequency) {
    if (this.disposed) throw Error('FoliageLight is disposed');
    if (typeof strength !== 'number') throw TypeError('setWind expects a number strength');
    num(strength, 'windStrength', 0, 100);
    num(frequency, 'windFrequency', 0, 50);
    // No default parameter read from the options: loading a double field to pass it on can box it (allocation).
    const o = this.options, w = this.uniforms.saltFoliageWind.value;
    o.windStrength = strength; o.wind = strength > 0;
    w.z = strength > 0 ? strength : 0;
    if (frequency !== undefined) { o.windFrequency = frequency; w.w = frequency; }
    return this;
  }

  /** Advance the wind clock by dt seconds (clamped to [0, 0.25]). Uniform write, no allocation. */
  update(dt) {
    const step = typeof dt === 'number' && dt > 0 ? (dt < 0.25 ? dt : 0.25) : 0;
    this.time = (this.time + step) % 3600;
    this.uniforms.saltFoliageTime.value = this.time;
    return this;
  }

  /**
   * Hook a MeshStandardMaterial or MeshPhysicalMaterial. Returns a handle with remove(), or the existing one.
   * Throws when the photoreal core (a later C1 stage) is already on the material, or another FoliageLight owns it.
   */
  apply(material, { anchor = this.options.anchor, doubleSided = this.options.doubleSided } = {}) {
    if (this.disposed) throw Error('FoliageLight is disposed');
    if (!material?.isMeshStandardMaterial) throw TypeError('FoliageLight.apply expects a MeshStandardMaterial or MeshPhysicalMaterial');
    if (anchor !== 'height' && anchor !== 'uv') throw RangeError('anchor must be "height" or "uv"');
    const owner = OWNERS.get(material);
    if (owner && owner !== this) throw Error('Another FoliageLight already shades this material');
    const known = this._records.get(material);
    if (known?.hook.active) return known.handle;
    for (const id of materialHooks(material)) {
      if (stageOf(id) > SKIN_STAGE) {
        throw Error(`FoliageLight.apply: "${id}" (${C1_HOOK_ORDER[stageOf(id)].stage}) is already on ${material.type}` +
          `${material.name ? ` "${material.name}"` : ''}; apply the foliage light (C1 salt-skin stage) before it`);
      }
    }
    const defines = material.defines ?? (material.defines = {});
    const data = material.userData ?? (material.userData = {});
    const record = {
      hook: null, handle: null,
      hadDefine: OWN.call(defines, FOLIAGE_ANCHOR_DEFINE), oldDefine: defines[FOLIAGE_ANCHOR_DEFINE],
      side: material.side, sided: false,
      hadClass: OWN.call(data, 'saltClass'), saltClass: data.saltClass
    };
    record.hook = hookMaterial(material, FOLIAGE_LIGHT_ID, effect(this.uniforms));
    defines[FOLIAGE_ANCHOR_DEFINE] = anchor === 'uv' ? '1' : '0';
    if (doubleSided && material.side !== DoubleSide) { material.side = DoubleSide; record.sided = true; }
    if (!record.hadClass) data.saltClass = 'foliage';
    material.needsUpdate = true;
    record.handle = {
      material, id: FOLIAGE_LIGHT_ID,
      get active() { return record.hook.active; },
      remove: () => this.remove(material)
    };
    this._records.set(material, record);
    OWNERS.set(material, this);
    return record.handle;
  }

  /** Remove the hook and restore side, define and prepass class. Returns true when the material was hooked. */
  remove(material) {
    const record = this._records.get(material);
    if (!record) return false;
    this._records.delete(material);
    record.hook.remove();
    if (material.defines) {
      if (record.hadDefine) material.defines[FOLIAGE_ANCHOR_DEFINE] = record.oldDefine;
      else delete material.defines[FOLIAGE_ANCHOR_DEFINE];
    }
    if (record.sided && material.side === DoubleSide) material.side = record.side;
    if (!record.hadClass && material.userData?.saltClass === 'foliage') delete material.userData.saltClass;
    material.needsUpdate = true;
    if (OWNERS.get(material) === this) OWNERS.delete(material);
    return true;
  }

  get activeCount() { return this._records.size; }
  get materials() { return [...this._records.keys()]; }

  dispose() {
    if (this.disposed) return;
    for (const material of [...this._records.keys()]) this.remove(material);
    this.disposed = true;
  }
}

/** Stage 0 contract: createFoliageLight(options) -> { apply, activeCount, setWind, dispose, ... }. */
export function createFoliageLight(options) { return new FoliageLight(options); }

/**
 * Dithered LOD crossfade on any built-in material (also outside the photoreal pipeline). fade in [-1, 1], 0 opaque:
 * give the incoming LOD +f and the outgoing LOD -f. Returns a handle { uniforms, setFade(f), remove() }; a second
 * call returns the same handle with the fade set.
 */
export function applyDitheredLod(material, { fade = 0 } = {}) {
  if (!material?.isMaterial || material.isShaderMaterial) throw TypeError('applyDitheredLod expects a built-in Three.js material');
  const known = DITHERS.get(material);
  if (known?.hook.active) { setLodFade(material, fade); return known.handle; }
  const uniforms = { saltLodFade: new FloatUniform(0) };
  const hook = hookMaterial(material, DITHER_LOD_ID, patch => patch.uniforms(uniforms)
    .fragment('common', DITHER_LOD_GLSL)
    .fragment('clipping_planes_fragment', 'saltLodDither();'));
  const handle = {
    material, id: DITHER_LOD_ID, uniforms,
    get active() { return hook.active; },
    setFade: f => setLodFade(material, f),
    remove: () => {
      if (DITHERS.get(material)?.handle !== handle) return false;
      DITHERS.delete(material);
      return hook.remove();
    }
  };
  DITHERS.set(material, { hook, handle, uniforms });
  setLodFade(material, fade);
  return handle;
}

/** Set the crossfade of a material hooked by applyDitheredLod. Uniform write. Returns false when not hooked. */
export function setLodFade(material, fade) {
  const entry = DITHERS.get(material);
  if (!entry) return false;
  const f = typeof fade === 'number' && Number.isFinite(fade) ? fade : 0;
  entry.uniforms.saltLodFade.value = f < -1 ? -1 : f > 1 ? 1 : f;
  return true;
}

/** CPU mirror of the dither: true when the pixel (x, y) is drawn at fade f. */
export function lodDitherKeepsCPU(x, y, fade) {
  // fade 0 or not a finite number: fully drawn (setLodFade writes 0 for a non-finite fade).
  if (!Number.isFinite(fade) || fade === 0) return true;
  const fx = Math.floor(x), fy = Math.floor(y);
  const inner = fx * 0.06711056 + fy * 0.00583715;
  const d = (52.9829189 * (inner - Math.floor(inner))) % 1;
  return fade > 0 ? d < fade : d >= -fade;
}

const dot3 = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
// Same guard as saltFoliageUnit: a zero vector stays zero instead of becoming NaN.
const unit3 = v => { const s = 1 / Math.sqrt(Math.max(dot3(v, v), 1e-8)); return [v[0] * s, v[1] * s, v[2] * s]; };

/**
 * CPU mirror of the direct light terms for one light. Vectors are unit or get normalised; light points toward the
 * light, view toward the eye. Returns radiance { reflected, transmitted, total } (rgb) and the scalar terms.
 */
export function foliageLightCPU({ normal = [0, 0, 1], view = [0, 0, 1], light = [0, 0, 1], lightColor = [1, 1, 1], albedo = [0.2, 0.35, 0.08],
  vis = 1, translucency = FOLIAGE_LIGHT_DEFAULTS.translucency, subsurface = FOLIAGE_LIGHT_DEFAULTS.subsurface,
  power = FOLIAGE_LIGHT_DEFAULTS.power, distortion = FOLIAGE_LIGHT_DEFAULTS.distortion, wrap = FOLIAGE_LIGHT_DEFAULTS.wrap } = {}) {
  const N = unit3(normal), V = unit3(view), L = unit3(light);
  const c = new Color(subsurface), tint = [c.r, c.g, c.b];
  const nl = dot3(N, L), sat = x => Math.min(Math.max(x, 0), 1);
  const wrapped = Math.max(nl + wrap, 0) / ((1 + wrap) * (1 + wrap));
  const keep = sat((1 - translucency * Math.max(...tint)) / Math.max(Math.max(...albedo), 1e-4));
  const through = unit3([L[0] + N[0] * distortion, L[1] + N[1] * distortion, L[2] + N[2] * distortion]);
  const lobe = sat(-nl) > 0 ? Math.pow(sat(-dot3(V, through)), power) * (power + 1) * 0.5 / Math.PI * sat(-nl) : 0;
  const diffuseTransmit = sat(-nl) / Math.PI;
  const reflected = [0, 1, 2].map(i => lightColor[i] * albedo[i] / Math.PI * wrapped * vis * keep);
  const transmitted = [0, 1, 2].map(i => lightColor[i] * tint[i] * translucency * vis * 0.5 * (lobe + diffuseTransmit));
  return { reflected, transmitted, total: [0, 1, 2].map(i => reflected[i] + transmitted[i]), wrapped, lobe, diffuseTransmit, keep };
}
