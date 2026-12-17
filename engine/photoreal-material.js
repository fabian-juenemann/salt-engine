// Photoreal material core of photoreal30 (Stage 3 Batch 3B). Salt's own code (MIT).
//
// One hook, 'salt-photoreal-core', registered last on a MeshStandardMaterial or MeshPhysicalMaterial
// (canonical C1 order: world-mask -> surfaceDetail -> tracks -> lightMaterials -> salt-skin -> photoreal core):
//
//   saltArm   One sampler, saltArmMap, reads ambient occlusion (.r), roughness (.g) and metalness or height (.b).
//             aoMap, roughnessMap and metalnessMap are detached while the hook lives, so Three binds no
//             duplicate samplers: 3 units become 1 (2 saved), 2 become 1 on a zero-metal material. The math is
//             Three r187's: aomap_fragment (aoMapIntensity, clearcoat, sheen and indirect specular
//             occlusion), roughnessFactor *= .g, metalnessFactor *= .b. A zero-metal material
//             (userData.saltZeroMetal) keeps metal 0 and .b is height.
//   normals   BC5 (RED_GREEN_RGTC2_Format), RG11 EAC and RG: Three r187 defines USE_PACKED_NORMALMAP and
//             rebuilds z itself; this hook adds nothing, so there is one unpack. A UASTC normal twin
//             (userData.saltNormalEncoding === 'uastc-ra') keeps x in .r and y in .a: the fetch returns
//             (r, a, z) with z rebuilt once, and the chunk's own "* 2.0 - 1.0" stays the only unpack.
//   LOD bias  saltLodBias, a float uniform: map, alphaMap, emissiveMap, normalMap and saltArmMap fetch with
//             texture(s, uv, bias). lodBiasFor(internal, output) = log2(internal / output), about -0.27 at
//             a scale of 0.83. 'auto' follows setAutoLodBias (the pipeline feeds the TAAU ratio). 0 units.
//   ARH-POM   Parallax occlusion mapping on dielectrics, height from saltArmMap .b (0 extra units): 8 to 12
//             linear steps by view angle plus 2 secant refinements in tangent space; the scale (clamped to
//             [0, 0.12]) fades to 0 over the last quarter before parallaxMaxDistance (at most 14 m) and the
//             search is skipped beyond it. The offset moves every map UV before it is sampled. It is computed
//             in the ARM texture's UV space, so the maps of one PBR set share one tiling (as loadPBR sets).
//   decals    Forward OBB decals (DecalSystem): up to 16 boxes in uniform arrays, one shared atlas sampler
//             (claimUnits key 'shared:saltDecalAtlas'), edge fade, normal-angle cutoff, albedo, roughness and
//             normal blend. 0 extra passes.
//
// Every sampler is claimed with claimUnits, so the strict 14-unit cap of photoreal30 throws and a cap above
// the hardware limit of 16 (for example 17) throws a RangeError. dispose() restores the maps and the claims.
// Under surface-detail's hex tiling the fetches keep its texture2D macro (no LOD bias, no POM: the hex cells
// would not match the parallax search).
import {
  DataTexture, Matrix4, MeshPhysicalMaterial, Quaternion, RGBAFormat, RGFormat, RG11_EAC_Format, RED_GREEN_RGTC2_Format,
  SRGBColorSpace, Vector3, Vector4
} from 'three';
import {
  applyTranslucency, claimUnits, hookMaterial, materialHooks, removeTextureUnits, snapshotUnits, textureUnits
} from './material-hooks.js';
import { hookSkin } from './skin.js';

export const PHOTOREAL_CORE_ID = 'salt-photoreal-core';
export const ARM_UNIT_KEY = 'salt-arm';
export const DECAL_UNIT_KEY = 'shared:saltDecalAtlas';
export const POM_MAX_SCALE = 0.12;
export const POM_MAX_DISTANCE = 14;
export const POM_MIN_STEPS = 8;
export const POM_MAX_STEPS = 12;
export const POM_REFINE_STEPS = 2;
export const LOD_BIAS_RANGE = Object.freeze([-2, 2]);
export const DECAL_MIN_CAPACITY = 8;
export const DECAL_MAX_CAPACITY = 16;
/** Width of the normal-angle cutoff ramp, in cosine units. */
export const DECAL_CUTOFF_RAMP = 0.1;

/** Canonical C1 hook order. Each stage lists the hook id prefixes that belong to it. */
export const C1_HOOK_ORDER = Object.freeze([
  Object.freeze({ stage: 'world-mask', ids: Object.freeze(['salt-world-mask']) }),
  Object.freeze({ stage: 'surfaceDetail', ids: Object.freeze(['salt-detail']) }),
  Object.freeze({ stage: 'tracks', ids: Object.freeze(['tracks']) }),
  Object.freeze({ stage: 'lightMaterials', ids: Object.freeze(['salt-light']) }),
  Object.freeze({ stage: 'salt-skin', ids: Object.freeze(['salt-skin']) }),
  Object.freeze({ stage: 'photoreal core', ids: Object.freeze([PHOTOREAL_CORE_ID]) })
]);

// Weather grafts (rain film, snow) carry the surfaceDetail prefix but anchor before
// clearcoat_normal_fragment_begin, after every chunk the core touches, so their place in the list never matters.
const ORDER_FREE = ['salt-detail-rainfilm-', 'salt-detail-snow-'];

const stageOf = id => {
  if (ORDER_FREE.some(prefix => id.startsWith(prefix))) return -1;
  for (let i = 0; i < C1_HOOK_ORDER.length; i++) {
    for (const prefix of C1_HOOK_ORDER[i].ids) if (id === prefix || id.startsWith(prefix + '-') || id.startsWith(prefix + ':')) return i;
  }
  return -1;
};

/**
 * Check the hooks of a material against the canonical C1 order. Hooks outside the six stages and the weather
 * grafts (ORDER_FREE) are ignored.
 * Returns { ok, order: [{ id, stage }], violations: string[] }.
 */
export function checkHookOrder(material) {
  const order = [], violations = [];
  let last = -1, lastId = '';
  for (const id of materialHooks(material)) {
    const s = stageOf(id);
    if (s < 0) continue;
    order.push({ id, stage: C1_HOOK_ORDER[s].stage });
    if (s < last) violations.push(`"${id}" (${C1_HOOK_ORDER[s].stage}) runs after "${lastId}" (${C1_HOOK_ORDER[last].stage})`);
    if (s >= last) { last = s; lastId = id; }
  }
  return { ok: violations.length === 0, order, violations };
}

/** Texture LOD bias for a render at `internal` pixels shown at `output` pixels: log2(internal / output). */
export function lodBiasFor(internal, output) {
  if (!(internal > 0 && output > 0)) throw RangeError('lodBiasFor expects two positive sizes');
  return clampBias(Math.log2(internal / output));
}

const clampBias = v => Math.min(Math.max(Number(v) || 0, LOD_BIAS_RANGE[0]), LOD_BIAS_RANGE[1]);
const AUTO_BIAS = { value: 0 };
/** Set the bias every 'auto' material follows (the pipeline sets lodBiasFor(internal, output)). Returns it. */
export function setAutoLodBias(value) { AUTO_BIAS.value = clampBias(value); return AUTO_BIAS.value; }
/** The bias every 'auto' material follows. */
export function autoLodBias() { return AUTO_BIAS.value; }

const clampScale = v => Math.min(Math.max(Number.isFinite(v) ? v : 0.04, 0), POM_MAX_SCALE);
const clampDistance = v => Math.min(Math.max(Number.isFinite(v) ? v : POM_MAX_DISTANCE, 0.5), POM_MAX_DISTANCE);

/**
 * CPU mirror of the parallax search. height(u, v) returns the height in [0, 1] (1 = top) at an absolute UV.
 * view is the tangent-space direction from the surface to the eye. Returns the UV offset in `out`.
 */
export function pomOffset(height, uv, view, scale, distance, maxDistance = POM_MAX_DISTANCE, out = [0, 0]) {
  const max = clampDistance(maxDistance);
  const s = clampScale(scale) * Math.min(Math.max((max - distance) / (0.25 * max), 0), 1);
  out[0] = 0; out[1] = 0;
  if (!(s > 0)) return out;
  const vz = Math.max(view[2], 0.2), px = view[0] / vz * s, py = view[1] / vz * s;
  const n = Math.floor(12 + (8 - 12) * Math.min(Math.max(view[2], 0), 1) + 0.5), step = 1 / n;
  const depth = t => 1 - height(uv[0] - px * t, uv[1] - py * t);
  let layer = 0, d = depth(0), prevLayer = 0, prevDepth = d;
  for (let i = 0; i < POM_MAX_STEPS; i++) {
    if (layer >= d) break;
    prevLayer = layer; prevDepth = d;
    layer = Math.min(layer + step, 1);
    d = depth(layer);
  }
  if (layer <= 0) return out;
  let a = prevLayer, fa = prevLayer - prevDepth, b = layer, fb = layer - d;
  const secant = () => a + (b - a) * Math.min(Math.max(-fa / Math.max(fb - fa, 1e-5), 0), 1);
  for (let j = 0; j < POM_REFINE_STEPS; j++) {
    const t = secant(), ft = t - depth(t);
    if (ft < 0) { a = t; fa = ft; } else { b = t; fb = ft; }
  }
  const t = secant();
  out[0] = -px * t; out[1] = -py * t;
  return out;
}

/**
 * CPU mirror of the decal weight: local is the point in the decal's unit box ([-0.5, 0.5] on each axis),
 * facing the cosine between the surface normal and the decal axis.
 */
export function decalWeight(local, facing, { edge = 0.08, cutoff = 0.3, opacity = 1 } = {}) {
  const e = Math.max(edge, 1e-4);
  let w = opacity * Math.min(Math.max((facing - cutoff) / DECAL_CUTOFF_RAMP, 0), 1);
  for (let i = 0; i < 3; i++) w *= Math.min(Math.max((0.5 - Math.abs(local[i])) / e, 0), 1);
  return w;
}

// --- GLSL -----------------------------------------------------------------------------------------------------------

const FRAG_COMMON = /* glsl */`
uniform float saltLodBias;
vec4 saltBiased( sampler2D s, vec2 uv ) { return texture( s, uv, saltLodBias ); }
`;

const ARM_PARS = /* glsl */`
uniform sampler2D saltArmMap;
uniform float saltArmAo;
varying vec2 vSaltArmUv;
`;

// UASTC-RA normal twin: x in .r, y in .a. Returns (x, y, z) in the 0..1 encoding the chunk unpacks once.
const RA_PARS = fetch => /* glsl */`
vec4 saltNormalRA( sampler2D s, vec2 uv ) {
  vec4 t = ${fetch};
  vec2 xy = vec2( t.r, t.a ) * 2.0 - 1.0;
  return vec4( t.r, t.a, sqrt( saturate( 1.0 - dot( xy, xy ) ) ) * 0.5 + 0.5, 1.0 );
}
`;

// Under parallax every map fetch uses the derivatives of its UV before the shift (scaled by the LOD bias):
// the offset jumps between search layers, and its own derivatives would pick wrong mips along those seams.
const POM_PARS = /* glsl */`
uniform vec4 saltPom;
vec2 saltGradX = vec2( 0.0 ), saltGradY = vec2( 0.0 );
vec4 saltGrad( sampler2D s, vec2 uv ) { return textureGrad( s, uv, saltGradX, saltGradY ); }
vec2 saltPomSearch( vec2 uv, vec3 v, float scale, vec2 dx, vec2 dy ) {
  vec2 p = v.xy / max( v.z, 0.2 ) * scale;
  float n = floor( mix( ${POM_MAX_STEPS}.0, ${POM_MIN_STEPS}.0, clamp( v.z, 0.0, 1.0 ) ) + 0.5 );
  float stepSize = 1.0 / n;
  float layer = 0.0;
  float depth = 1.0 - textureGrad( saltArmMap, uv, dx, dy ).b;
  float prevLayer = 0.0, prevDepth = depth;
  for ( int i = 0; i < ${POM_MAX_STEPS}; i ++ ) {
    if ( layer >= depth ) break;
    prevLayer = layer;
    prevDepth = depth;
    layer = min( layer + stepSize, 1.0 );
    depth = 1.0 - textureGrad( saltArmMap, uv - p * layer, dx, dy ).b;
  }
  if ( layer <= 0.0 ) return vec2( 0.0 );
  float a = prevLayer, fa = prevLayer - prevDepth, b = layer, fb = layer - depth;
  for ( int j = 0; j < ${POM_REFINE_STEPS}; j ++ ) {
    float t = a + ( b - a ) * clamp( - fa / max( fb - fa, 1e-5 ), 0.0, 1.0 );
    float ft = t - ( 1.0 - textureGrad( saltArmMap, uv - p * t, dx, dy ).b );
    if ( ft < 0.0 ) { a = t; fa = ft; } else { b = t; fb = ft; }
  }
  return - p * ( a + ( b - a ) * clamp( - fa / max( fb - fa, 1e-5 ), 0.0, 1.0 ) );
}
`;

const POM_MAIN = /* glsl */`
{
  float saltPd = length( vViewPosition );
  float saltPs = saltPom.x * clamp( ( saltPom.y - saltPd ) / max( saltPom.z, 1e-4 ), 0.0, 1.0 );
  float saltPb = exp2( saltLodBias );
  vec2 saltPst0 = dFdx( vSaltArmUv ), saltPst1 = dFdy( vSaltArmUv );
  vec3 saltPq0 = dFdx( - vViewPosition ), saltPq1 = dFdy( - vViewPosition );
  if ( saltPs > 0.0 ) {
    // No derivative inside this branch: the flat normal reuses the unconditional saltPq0 and saltPq1
    // (cross( -a, -b ) = cross( a, b ), the sign of Three's flat normal).
    #ifdef FLAT_SHADED
      vec3 saltPN = cross( saltPq0, saltPq1 );
      saltPN /= max( length( saltPN ), 1e-12 );
    #else
      vec3 saltPN = normalize( vNormal );
      #ifdef DOUBLE_SIDED
        saltPN *= gl_FrontFacing ? 1.0 : - 1.0;
      #endif
    #endif
    #ifdef USE_TANGENT
      vec3 saltPT = normalize( vTangent ), saltPB = normalize( vBitangent );
    #else
      vec3 saltPT = cross( saltPq1, saltPN ) * saltPst0.x + cross( saltPN, saltPq0 ) * saltPst1.x;
      vec3 saltPB = cross( saltPq1, saltPN ) * saltPst0.y + cross( saltPN, saltPq0 ) * saltPst1.y;
      saltPT = saltPT / max( length( saltPT ), 1e-12 );
      saltPB = saltPB / max( length( saltPB ), 1e-12 );
    #endif
    // saltPT and saltPB are the surface's own UV directions on either face (the derivative frame follows the
    // facing normal, vTangent is geometric): no extra back-face flip, or the offset would point the wrong way.
    vec3 saltPV = normalize( vViewPosition );
    vec3 saltPv = vec3( dot( saltPT, saltPV ), dot( saltPB, saltPV ), max( dot( saltPN, saltPV ), 0.0 ) );
    saltPomOffset = saltPomSearch( vSaltArmUv, saltPv, saltPs, saltPst0 * saltPb, saltPst1 * saltPb );
  }
}
`;

const DECAL_PARS = n => /* glsl */`
uniform sampler2D saltDecalAtlas;
uniform vec4 saltDecalBox[ ${n * 3} ];
uniform vec4 saltDecalRect[ ${n} ];
uniform vec4 saltDecalLook[ ${n} ];
uniform vec4 saltDecalTint[ ${n} ];
uniform vec4 saltDecalSet;
varying vec3 vSaltDecalPos;
float saltDecalWeight( vec3 l, float facing, float opacity ) {
  vec3 f = clamp( ( 0.5 - abs( l ) ) / max( saltDecalSet.x, 1e-4 ), 0.0, 1.0 );
  return f.x * f.y * f.z * opacity * clamp( ( facing - saltDecalSet.y ) / ${DECAL_CUTOFF_RAMP.toFixed(2)}, 0.0, 1.0 );
}
`;

const DECAL_MAIN = n => /* glsl */`
float saltDecalR = 0.0, saltDecalRW = 0.0, saltDecalFW = 0.0;
vec3 saltDecalA = vec3( 0.0 );
{
  #ifdef FLAT_SHADED
    vec3 saltDN = cross( dFdx( vViewPosition ), dFdy( vViewPosition ) );
    saltDN /= max( length( saltDN ), 1e-12 );
  #else
    // FLIP_SIDED already turned vNormal in the vertex shader; only a double-sided back face flips here.
    vec3 saltDN = normalize( vNormal );
    #ifdef DOUBLE_SIDED
      saltDN *= gl_FrontFacing ? 1.0 : - 1.0;
    #endif
  #endif
  saltDN = inverseTransformDirection( saltDN, viewMatrix );
  for ( int i = 0; i < ${n}; i ++ ) {
    if ( float( i ) >= saltDecalSet.z ) break;
    vec4 r0 = saltDecalBox[ i * 3 ], r1 = saltDecalBox[ i * 3 + 1 ], r2 = saltDecalBox[ i * 3 + 2 ];
    vec3 l = vec3( dot( r0.xyz, vSaltDecalPos ) + r0.w, dot( r1.xyz, vSaltDecalPos ) + r1.w, dot( r2.xyz, vSaltDecalPos ) + r2.w );
    vec3 axis = r2.xyz / max( length( r2.xyz ), 1e-12 );
    vec4 look = saltDecalLook[ i ];
    vec4 rect = saltDecalRect[ i ];
    vec2 auv = rect.xy + ( l.xy + 0.5 ) * rect.zw;
    vec2 adx = dFdx( auv ), ady = dFdy( auv );
    float w = saltDecalWeight( l, dot( saltDN, axis ), look.x );
    if ( w > 0.0 ) {
      vec4 c = textureGrad( saltDecalAtlas, auv, adx, ady );
      vec4 tint = saltDecalTint[ i ];
      float a = w * c.a;
      diffuseColor.rgb = mix( diffuseColor.rgb, c.rgb * tint.rgb, a * tint.a );
      float ra = a * look.z;
      saltDecalR = saltDecalR * ( 1.0 - ra ) + look.y * ra;
      saltDecalRW = saltDecalRW * ( 1.0 - ra ) + ra;
      float fa = a * look.w;
      saltDecalA = saltDecalA * ( 1.0 - fa ) + axis * fa;
      saltDecalFW = saltDecalFW * ( 1.0 - fa ) + fa;
    }
  }
}
`;

const DECAL_ROUGH = 'roughnessFactor = roughnessFactor * ( 1.0 - saltDecalRW ) + saltDecalR;';
const DECAL_NORMAL = /* glsl */`if ( saltDecalFW > 0.0 ) {
  vec3 saltDn = normal * ( 1.0 - saltDecalFW ) + ( viewMatrix * vec4( saltDecalA, 0.0 ) ).xyz;
  if ( dot( saltDn, saltDn ) > 1e-8 ) normal = normalize( saltDn );
}`;

// aomap_fragment of r187 with the ARM's red channel. USE_AOMAP is defined afterwards, so later hooks that
// read ambientOcclusion under that switch (light-materials) see the ARM occlusion. If something already
// defined USE_AOMAP, ambientOcclusion exists and the block stays out (no second declaration).
const ARM_AO = /* glsl */`
#ifndef USE_AOMAP
float ambientOcclusion = ( saltArm.r - 1.0 ) * saltArmAo + 1.0;
reflectedLight.indirectDiffuse *= ambientOcclusion;
#if defined( USE_CLEARCOAT )
  clearcoatSpecularIndirect *= ambientOcclusion;
#endif
#if defined( USE_SHEEN )
  sheenSpecularIndirect *= ambientOcclusion;
#endif
#if defined( USE_ENVMAP ) && defined( STANDARD )
  float saltArmNV = saturate( dot( geometryNormal, geometryViewDir ) );
  reflectedLight.indirectSpecular *= computeSpecularOcclusion( saltArmNV, ambientOcclusion, material.roughness );
#endif
#define USE_AOMAP
#endif
`;

const VERTEX_WORLD = /* glsl */`
{
  vec4 saltDecalW = vec4( transformed, 1.0 );
  #ifdef USE_BATCHING
    saltDecalW = batchingMatrix * saltDecalW;
  #endif
  #ifdef USE_INSTANCING
    saltDecalW = instanceMatrix * saltDecalW;
  #endif
  vSaltDecalPos = ( modelMatrix * saltDecalW ).xyz;
}
`;

// Map chunks whose UV moves with the parallax offset and whose fetch takes the LOD bias.
const MAP_CHUNKS = [
  ['map_fragment', 'vMapUv', 'USE_MAP'],
  ['alphamap_fragment', 'vAlphaMapUv', 'USE_ALPHAMAP'],
  ['emissivemap_fragment', 'vEmissiveMapUv', 'USE_EMISSIVEMAP'],
  ['normal_fragment_maps', 'vNormalMapUv', 'USE_NORMALMAP']
];

const isPackedRG = texture => !!texture && (texture.format === RGFormat || texture.format === RG11_EAC_Format ||
  texture.format === RED_GREEN_RGTC2_Format);

// --- core -----------------------------------------------------------------------------------------------------------

const CORES = new WeakMap(); // material -> core handle
const CONTROL = new WeakMap(); // core handle -> { suspend, resume, retire } (internal)
const SLOTS = ['aoMap', 'roughnessMap', 'metalnessMap'];

function armOf(material, given) {
  if (given === false) return null;
  if (given !== undefined && given !== null) {
    if (!given.isTexture) throw TypeError('applyPhotorealMaterial: arm must be a texture');
    return given;
  }
  const u = material.userData?.saltArmMap;
  if (u?.isTexture) return u;
  const { aoMap, roughnessMap, metalnessMap } = material;
  if (aoMap && (aoMap === roughnessMap || aoMap === metalnessMap)) return aoMap;
  // A shared roughness/metalness map is folded only without a separate aoMap: folding would detach that aoMap
  // (the ARM's .r would stand in for an occlusion the texture may not hold). Pass arm explicitly to fold anyway.
  if (roughnessMap && roughnessMap === metalnessMap && !aoMap) return roughnessMap;
  return null;
}

/**
 * Install the photoreal core on a MeshStandardMaterial or MeshPhysicalMaterial (see the file header).
 * A second call replaces the first one. Returns the handle. Options are checked before the prior core is
 * touched; the prior core then steps aside (hook, claims, maps) and comes back unchanged, with the same live
 * handle, when the order check, a claim (unit headroom) or the hook fails.
 */
export function applyPhotorealMaterial(material, options = {}) {
  if (!material?.isMeshStandardMaterial) throw TypeError('applyPhotorealMaterial expects a MeshStandardMaterial or MeshPhysicalMaterial');
  if (options === null || typeof options !== 'object') throw TypeError('applyPhotorealMaterial: options must be an object');
  const ud = material.userData ?? {};
  const { arm = null, lodBias = ud.saltLodBias ?? 'auto', decals = null } = options;
  if (decals !== null && !(decals instanceof DecalSystem)) throw TypeError('applyPhotorealMaterial: decals must be a DecalSystem');
  if (lodBias !== 'auto' && !Number.isFinite(lodBias)) throw RangeError("applyPhotorealMaterial: lodBias must be a number or 'auto'");
  if (arm !== null && arm !== undefined && arm !== false && !arm.isTexture) throw TypeError('applyPhotorealMaterial: arm must be a texture');
  const prior = CORES.get(material) ?? null;
  const control = prior && CONTROL.get(prior);
  control?.suspend();
  let handle;
  try {
    handle = installCore(material, options);
  } catch (error) {
    control?.resume();
    throw error;
  }
  control?.retire();
  CORES.set(material, handle);
  if (handle.decals) handle.decals._track(material);
  return handle;
}

// The install itself, on a material without a core. Leaves the material as it found it when it throws.
function installCore(material, options) {
  const ud = material.userData ?? {};
  const {
    arm: armGiven = null, lodBias = ud.saltLodBias ?? 'auto', parallax, parallaxScale = ud.saltParallaxScale,
    parallaxMaxDistance = ud.saltParallaxMaxDistance, decals = null, normalEncoding = ud.saltNormalEncoding,
    strictOrder = true, cap, scene = null, renderer = null
  } = options;
  if (strictOrder) {
    const check = checkHookOrder(material);
    if (!check.ok) throw Error(`applyPhotorealMaterial: hooks of ${material.type} break the C1 order: ${check.violations.join('; ')}`);
  }
  const arm = armOf(material, armGiven);
  const zeroMetal = ud.saltZeroMetal === true;
  // saltHeightInB === false says .b is metalness (a plain ARM set): no height, no parallax, metalness kept.
  const noHeight = ud.saltHeightInB === false;
  const dielectric = zeroMetal || material.metalness === 0 || (!noHeight && ud.saltParallax === true);
  const wantPom = !noHeight && (parallax ?? (ud.saltParallax === true));
  const pom = !!(arm && wantPom && dielectric && clampScale(parallaxScale) > 0);
  // .b holds height on a zero-metal or parallax material; it is metalness only on a metal ARM.
  const heightInB = !noHeight && (zeroMetal || ud.saltParallax === true || pom || (arm && !material.metalnessMap && material.metalness === 0));
  const ra = normalEncoding === 'uastc-ra';
  const claim = { scene, renderer, ...(cap !== undefined ? { cap } : {}) };

  const state = { auto: lodBias === 'auto', bias: lodBias === 'auto' ? 0 : clampBias(lodBias) };
  const maxDistance = clampDistance(parallaxMaxDistance);
  const pomVec = new Vector4(pom ? clampScale(parallaxScale) : 0, maxDistance, 0.25 * maxDistance, 0);
  const uniforms = {
    saltLodBias: { get value() { return state.auto ? AUTO_BIAS.value : state.bias; }, set value(v) { state.auto = false; state.bias = clampBias(v); } }
  };
  if (arm) {
    uniforms.saltArmMap = { value: arm };
    uniforms.saltArmAo = { get value() { return material.aoMapIntensity; }, set value(v) { material.aoMapIntensity = v; } };
    uniforms.saltArmTransform = { get value() { if (arm.matrixAutoUpdate) arm.updateMatrix(); return arm.matrix; }, set value(v) {} };
  }
  if (pom) uniforms.saltPom = { value: pomVec };

  // Units: detach the maps the ARM replaces, then claim its one sampler. Any failure puts everything back.
  const detached = {};
  const restores = [];
  const undo = () => {
    for (let i = restores.length - 1; i >= 0; i--) restores[i]();
    restores.length = 0;
    for (const slot of SLOTS) if (Object.hasOwn(detached, slot)) material[slot] = detached[slot];
  };
  let decalCapacity = 0;
  try {
    if (arm) {
      for (const slot of SLOTS) if (material[slot]) { detached[slot] = material[slot]; material[slot] = null; }
      restores.push(snapshotUnits(material, ARM_UNIT_KEY));
      claimUnits(material, 1, ARM_UNIT_KEY, claim);
    }
    if (decals) {
      restores.push(snapshotUnits(material, DECAL_UNIT_KEY));
      claimUnits(material, 1, DECAL_UNIT_KEY, claim);
      decalCapacity = decals.capacity;
      Object.assign(uniforms, decals.uniforms);
    }
  } catch (error) { undo(); throw error; }

  const config = { arm: !!arm, pom, heightInB, zeroMetal, metalFromArm: !!arm && !heightInB, ra, decals: decalCapacity };
  // The id carries the variant: Three caches programs by key, and two materials with different features must
  // never share one program.
  const id = `${PHOTOREAL_CORE_ID}:a${+config.arm}p${+pom}h${+heightInB}m${+config.metalFromArm}z${+zeroMetal}r${+ra}d${decalCapacity}`;
  let hook;
  try {
    hook = hookMaterial(material, id, patch => corePatch(patch, uniforms, config, material));
  } catch (error) { undo(); throw error; }
  material.needsUpdate = true;

  let disposed = false, suspended = false, unitRestores = [];
  const install = () => hookMaterial(material, id, patch => corePatch(patch, uniforms, config, material));
  // Hook, claims and maps off; the handle itself stays.
  const teardown = () => {
    hook.remove();
    if (arm) removeTextureUnits(material, ARM_UNIT_KEY);
    if (decals) removeTextureUnits(material, DECAL_UNIT_KEY);
    for (const slot of SLOTS) if (Object.hasOwn(detached, slot)) material[slot] = detached[slot];
    material.needsUpdate = true;
  };
  const retire = () => {
    disposed = true;
    if (decals) decals._drop(material);
    if (CORES.get(material) === handle) CORES.delete(material);
  };
  const handle = {
    material,
    id,
    uniforms,
    arm,
    parallax: pom,
    decals,
    /** Units the ARM saved: maps detached minus the one ARM sampler. */
    savedUnits: Math.max(Object.keys(detached).length - 1, 0),
    get units() { return textureUnits(material, { scene, renderer }).total; },
    get lodBias() { return uniforms.saltLodBias.value; },
    get active() { return !disposed && hook.active; },
    /** A number pins the bias; 'auto' follows setAutoLodBias. No recompile. */
    setLodBias(value) {
      if (value === 'auto') { state.auto = true; return this; }
      if (!Number.isFinite(value)) throw RangeError("setLodBias expects a number or 'auto'");
      state.auto = false; state.bias = clampBias(value);
      return this;
    },
    /** Parallax scale and fade distance (live, no recompile). Without parallax this only stores the values. */
    setParallax({ scale = pomVec.x, maxDistance: md = pomVec.y } = {}) {
      const d = clampDistance(md);
      pomVec.set(pom ? clampScale(scale) : 0, d, 0.25 * d, 0);
      return this;
    },
    /** Swap the decal system (null removes it). Reinstalls the core with the same options. */
    setDecals(system) {
      if (disposed) throw Error('photoreal core is disposed');
      return applyPhotorealMaterial(material, { ...options, decals: system ?? null, strictOrder: false });
    },
    /** Move the core hook behind hooks registered after it (the C1 order puts the core last). */
    reorder() {
      if (disposed) throw Error('photoreal core is disposed');
      hook.remove();
      hook = install();
      return this;
    },
    report() {
      return {
        arm: !!arm, savedUnits: this.savedUnits, parallax: pom, heightInB, zeroMetal, normalEncoding: ra ? 'uastc-ra' : 'rgb',
        lodBias: this.lodBias, autoLodBias: state.auto, decals: decalCapacity, units: this.units, order: checkHookOrder(material)
      };
    },
    dispose() {
      if (disposed) return;
      if (!suspended) teardown();
      retire();
    }
  };
  CONTROL.set(handle, {
    suspend() {
      if (disposed || suspended) return;
      unitRestores = [];
      if (arm) unitRestores.push(snapshotUnits(material, ARM_UNIT_KEY));
      if (decals) unitRestores.push(snapshotUnits(material, DECAL_UNIT_KEY));
      teardown();
      suspended = true;
    },
    resume() {
      if (disposed || !suspended) return;
      for (const slot of SLOTS) if (Object.hasOwn(detached, slot)) material[slot] = null;
      for (const restore of unitRestores) restore();
      unitRestores = [];
      hook = install();
      material.needsUpdate = true;
      suspended = false;
    },
    retire() {
      if (disposed) return;
      suspended = false;
      unitRestores = [];
      retire();
    }
  });
  return handle;
}

/** The core handle of a material, or null. */
export function photorealCore(material) { return CORES.get(material) ?? null; }

/**
 * The ARM hook alone: one saltArmMap sampler for occlusion, roughness and metalness or height, no parallax
 * unless asked. Same handle as applyPhotorealMaterial.
 */
export function applyArmHook(material, options = {}) {
  return applyPhotorealMaterial(material, { parallax: false, ...options });
}

function corePatch(patch, uniforms, c, material) {
  const source = patch.shader.fragmentShader ?? '';
  const hex = source.includes('#define texture2D saltHexTexture');
  const biased = !hex;
  const pom = c.pom && !hex;
  const raEncoded = c.ra && !isPackedRG(material.normalMap);
  const ra = raEncoded && !hex;
  patch.uniforms(uniforms);

  // Vertex: ARM UV and the world position of decals.
  let vpars = '';
  if (c.arm) vpars += 'uniform mat3 saltArmTransform;\nvarying vec2 vSaltArmUv;\n';
  if (c.decals) vpars += 'varying vec3 vSaltDecalPos;\n';
  if (vpars) patch.vertex('common', vpars);
  if (c.arm) patch.vertex('uv_vertex', 'vSaltArmUv = ( saltArmTransform * vec3( uv, 1.0 ) ).xy;');
  if (c.decals) patch.vertex('project_vertex', VERTEX_WORLD);

  // Fragment declarations.
  // Under hex tiling surface-detail's saltHexNormal reads the UASTC-RA twin when SALT_HEX_NORMAL_RA is set
  // (this text lands after <common> ahead of its functions, since the core hook runs last).
  let pars = raEncoded && hex ? '#define SALT_HEX_NORMAL_RA\n' + FRAG_COMMON : FRAG_COMMON;
  if (c.arm) pars += ARM_PARS;
  if (pom) pars += POM_PARS;
  if (ra) pars += RA_PARS(pom ? 'textureGrad( s, uv, saltGradX, saltGradY )' : biased ? 'texture( s, uv, saltLodBias )' : 'texture( s, uv )');
  if (c.decals) pars += DECAL_PARS(c.decals);
  patch.fragment('common', pars);

  // Before the first map fetch: parallax offset and the one ARM fetch. Under hex tiling the ARM fetch waits
  // until after map_fragment, so the albedo (not the ARM) seeds the shared hex blend weights.
  let pre = 'vec2 saltPomOffset = vec2( 0.0 );\n';
  if (pom) pre += POM_MAIN;
  const armFetch = pom
    ? 'vec4 saltArm = textureGrad( saltArmMap, vSaltArmUv + saltPomOffset, dFdx( vSaltArmUv ) * exp2( saltLodBias ), dFdy( vSaltArmUv ) * exp2( saltLodBias ) );\n'
    : `vec4 saltArm = ${biased ? 'saltBiased' : 'texture2D'}( saltArmMap, vSaltArmUv + saltPomOffset );\n`;
  if (c.arm && !hex) pre += armFetch;

  // Each map chunk: shifted UV and biased fetch around the include; the include itself stays, so its
  // anchor remains for every other hook.
  for (const [chunk, uv, flag] of MAP_CHUNKS) {
    if (!patch.has('fragment', chunk)) continue;
    const local = `saltUv${uv.slice(1)}`;
    const normal = chunk === 'normal_fragment_maps';
    const fetch = normal && ra ? 'saltNormalRA' : pom ? 'saltGrad' : biased ? 'saltBiased' : '';
    // Under parallax the gradients come from the UV before the shift (in uniform control flow).
    const grad = pom ? `saltGradX = dFdx( ${uv} ) * exp2( saltLodBias );\nsaltGradY = dFdy( ${uv} ) * exp2( saltLodBias );\n` : '';
    let before = `#ifdef ${flag}\n${grad}vec2 ${local} = ${uv} + saltPomOffset;\n#define ${uv} ${local}\n#endif\n`;
    if (fetch) before += `#undef texture2D\n#define texture2D ${fetch}\n`;
    let after = `#undef ${uv}\n`;
    if (fetch) after += '#undef texture2D\n#define texture2D texture\n';
    if (chunk === 'map_fragment') before = pre + before;
    if (chunk === 'map_fragment' && c.arm && hex) after = armFetch + after;
    patch.fragment(chunk, before, 'before').fragment(chunk, after);
  }
  // Without map_fragment the hex ARM fetch still needs a home before roughness.
  if (c.arm && hex && !patch.has('fragment', 'map_fragment')) patch.fragment('roughnessmap_fragment', armFetch, 'before');

  // ARM: roughness, metalness and occlusion after the (now map-less) chunks.
  if (c.arm) {
    patch.fragment('roughnessmap_fragment', 'roughnessFactor *= saltArm.g;');
    // .b is height whenever heightInB: the material is a dielectric, whatever material.metalness says (a
    // loadPBR parallax set keeps metalness 1 for its detached metalnessMap).
    patch.fragment('metalnessmap_fragment', c.zeroMetal || c.heightInB ? 'metalnessFactor = 0.0;' : c.metalFromArm ? 'metalnessFactor *= saltArm.b;' : '');
    patch.fragment('aomap_fragment', ARM_AO);
  } else if (c.zeroMetal) {
    patch.fragment('metalnessmap_fragment', 'metalnessFactor = 0.0;');
  }

  // Decals: albedo after the colour chunks (and every hook placed after them), roughness after the ARM,
  // normal after normal mapping and every hook placed after it.
  if (c.decals) {
    patch.fragment('alphamap_fragment', DECAL_MAIN(c.decals), 'before');
    patch.fragment('normal_fragment_begin', DECAL_ROUGH, 'before');
    patch.fragment('clearcoat_normal_fragment_begin', DECAL_NORMAL, 'before');
  }
}

// --- decals ---------------------------------------------------------------------------------------------------------

const _m = new Matrix4(), _p = new Vector3(), _q = new Quaternion(), _s = new Vector3();


/**
 * Forward OBB decals: up to 16 boxes, one shared atlas sampler, no extra pass. A decal projects along the
 * box's -Z onto surfaces whose normal faces +Z within the cutoff; the atlas rectangle maps to the box's X and Y.
 */
export class DecalSystem {
  constructor({ capacity = 16, atlas = null, edge = 0.08, cutoff = 0.3 } = {}) {
    if (!(Number.isInteger(capacity) && capacity >= DECAL_MIN_CAPACITY && capacity <= DECAL_MAX_CAPACITY)) {
      throw RangeError(`DecalSystem: capacity must be an integer from ${DECAL_MIN_CAPACITY} to ${DECAL_MAX_CAPACITY}`);
    }
    if (atlas !== null && !atlas?.isTexture) throw TypeError('DecalSystem: atlas must be a texture or null');
    this.capacity = capacity;
    this._own = atlas ? null : new DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1, RGBAFormat);
    if (this._own) { this._own.colorSpace = SRGBColorSpace; this._own.needsUpdate = true; this._own.name = 'Salt decal white'; }
    this._used = new Uint8Array(capacity);
    this._materials = new Set();
    this._set = new Vector4(edge, cutoff, 0, 0);
    this.uniforms = {
      saltDecalAtlas: { value: atlas ?? this._own },
      // Flat Float32Arrays (Three uploads them as vec4 arrays as they are): writes never allocate.
      saltDecalBox: { value: new Float32Array(capacity * 12) },
      saltDecalRect: { value: new Float32Array(capacity * 4) },
      saltDecalLook: { value: new Float32Array(capacity * 4) },
      saltDecalTint: { value: new Float32Array(capacity * 4).fill(1) },
      saltDecalSet: { value: this._set }
    };
    for (let i = 0; i < capacity; i++) { this.uniforms.saltDecalRect.value[i * 4 + 2] = 1; this.uniforms.saltDecalRect.value[i * 4 + 3] = 1; }
    this.setEdge(edge).setCutoff(cutoff);
  }
  get atlas() { return this.uniforms.saltDecalAtlas.value; }
  /** Number of slots the shader walks (highest active slot + 1). */
  get count() { return this._set.z; }
  get active() { let n = 0; for (let i = 0; i < this.capacity; i++) n += this._used[i]; return n; }
  get materials() { return [...this._materials]; }
  setAtlas(texture) {
    if (!texture?.isTexture) throw TypeError('setAtlas expects a texture');
    this.uniforms.saltDecalAtlas.value = texture;
    return this;
  }
  /** Edge fade width in box units (0 to 0.5). */
  setEdge(edge) {
    if (!(edge >= 0 && edge <= 0.5)) throw RangeError('DecalSystem: edge must be in [0, 0.5]');
    this._set.x = edge; return this;
  }
  /** Normal-angle cutoff as a cosine: surfaces facing the box axis less than this get no decal. */
  setCutoff(cutoff) {
    if (!(cutoff >= -1 && cutoff <= 1)) throw RangeError('DecalSystem: cutoff must be in [-1, 1]');
    this._set.y = cutoff; return this;
  }
  /** Add a decal in the first free slot. Returns its index, or -1 when every slot is in use. */
  add(options = {}) {
    for (let i = 0; i < this.capacity; i++) if (!this._used[i]) { this.set(i, options); return i; }
    return -1;
  }
  /**
   * Set slot `index`: position, quaternion, size (Vector3, array or number; the box's metres),
   * rect [u, v, w, h] in the atlas, opacity, color [r, g, b], albedo (blend 0..1), roughness (target),
   * roughnessBlend (0..1), normal (0..1, flattens the surface normal toward the box axis). No allocation.
   */
  set(index, { position, quaternion, size, rect, opacity = 1, color, albedo = 1, roughness = 0.5, roughnessBlend = 0, normal = 0 } = {}) {
    this._slot(index);
    this.setTransform(index, position, quaternion, size);
    const k = index * 4, r = this.uniforms.saltDecalRect.value, l = this.uniforms.saltDecalLook.value;
    const t = this.uniforms.saltDecalTint.value;
    if (rect) { r[k] = rect[0]; r[k + 1] = rect[1]; r[k + 2] = rect[2]; r[k + 3] = rect[3]; }
    else { r[k] = 0; r[k + 1] = 0; r[k + 2] = 1; r[k + 3] = 1; }
    l[k] = clamp01(opacity); l[k + 1] = roughness; l[k + 2] = clamp01(roughnessBlend); l[k + 3] = clamp01(normal);
    if (color?.isColor) { t[k] = color.r; t[k + 1] = color.g; t[k + 2] = color.b; }
    else if (color) { t[k] = color[0]; t[k + 1] = color[1]; t[k + 2] = color[2]; }
    else { t[k] = 1; t[k + 1] = 1; t[k + 2] = 1; }
    t[k + 3] = clamp01(albedo);
    this._used[index] = 1;
    this._count();
    return this;
  }
  /** Move slot `index` to a box at position, quaternion and size (Vector3/Quaternion or arrays; size may be a number). */
  setTransform(index, position, quaternion, size) {
    this._slot(index);
    if (position?.isVector3) _p.copy(position); else if (position) _p.set(position[0], position[1], position[2]); else _p.set(0, 0, 0);
    if (quaternion?.isQuaternion) _q.copy(quaternion); else if (quaternion) _q.set(quaternion[0], quaternion[1], quaternion[2], quaternion[3]); else _q.identity();
    if (typeof size === 'number') _s.set(size, size, size); else if (size?.isVector3) _s.copy(size); else if (size) _s.set(size[0], size[1], size[2]); else _s.set(1, 1, 1);
    return this.setMatrix(index, _m.compose(_p, _q, _s));
  }
  /**
   * Move slot `index` to the unit box transformed by an affine world matrix (for example object.matrixWorld).
   * This is the per-frame path: it reads only matrix.elements and writes the Float32Array, so it never allocates.
   */
  setMatrix(index, matrix) {
    this._slot(index);
    const e = matrix.elements;
    const a00 = e[0], a10 = e[1], a20 = e[2], a01 = e[4], a11 = e[5], a21 = e[6], a02 = e[8], a12 = e[9], a22 = e[10];
    const c00 = a11 * a22 - a12 * a21, c01 = a02 * a21 - a01 * a22, c02 = a01 * a12 - a02 * a11;
    const c10 = a12 * a20 - a10 * a22, c11 = a00 * a22 - a02 * a20, c12 = a02 * a10 - a00 * a12;
    const c20 = a10 * a21 - a11 * a20, c21 = a01 * a20 - a00 * a21, c22 = a00 * a11 - a01 * a10;
    const det = a00 * c00 + a10 * c01 + a20 * c02;
    if (!(Math.abs(det) > 1e-20)) throw RangeError('DecalSystem: the box transform is singular (zero size)');
    const id = 1 / det, tx = e[12], ty = e[13], tz = e[14], box = this.uniforms.saltDecalBox.value, k = index * 12;
    // Rows of the inverse 3x3 (adjugate / det) and the inverse translation.
    let r0 = c00 * id, r1 = c01 * id, r2 = c02 * id;
    box[k] = r0; box[k + 1] = r1; box[k + 2] = r2; box[k + 3] = -(r0 * tx + r1 * ty + r2 * tz);
    r0 = c10 * id; r1 = c11 * id; r2 = c12 * id;
    box[k + 4] = r0; box[k + 5] = r1; box[k + 6] = r2; box[k + 7] = -(r0 * tx + r1 * ty + r2 * tz);
    r0 = c20 * id; r1 = c21 * id; r2 = c22 * id;
    box[k + 8] = r0; box[k + 9] = r1; box[k + 10] = r2; box[k + 11] = -(r0 * tx + r1 * ty + r2 * tz);
    return this;
  }
  /** setMatrix with an object's world matrix (call updateMatrixWorld first). */
  setFromObject(index, object) { return this.setMatrix(index, object.matrixWorld); }
  setOpacity(index, opacity) { this._slot(index); this.uniforms.saltDecalLook.value[index * 4] = clamp01(opacity); return this; }
  remove(index) {
    this._slot(index);
    this._used[index] = 0;
    this.uniforms.saltDecalLook.value[index * 4] = 0;
    this._count();
    return this;
  }
  clear() {
    for (let i = 0; i < this.capacity; i++) { this._used[i] = 0; this.uniforms.saltDecalLook.value[i * 4] = 0; }
    this._count();
    return this;
  }
  /** Install on a receiver (userData.saltDecalReceiver !== false). Returns the core handle, or null. */
  apply(material, options = {}) {
    if (material?.userData?.saltDecalReceiver === false) return null;
    const core = CORES.get(material);
    if (core) return core.decals === this ? core : core.setDecals(this);
    return applyPhotorealMaterial(material, { ...options, decals: this });
  }
  /** Remove these decals from a material (the core stays). */
  detach(material) {
    const core = CORES.get(material);
    if (core?.decals === this) core.setDecals(null);
    return this;
  }
  dispose() {
    for (const material of [...this._materials]) this.detach(material);
    this._materials.clear();
    this._own?.dispose();
  }
  _slot(index) {
    if (!(Number.isInteger(index) && index >= 0 && index < this.capacity)) throw RangeError(`DecalSystem: slot ${index} is out of range`);
  }
  _count() {
    let n = 0;
    for (let i = 0; i < this.capacity; i++) if (this._used[i]) n = i + 1;
    this._set.z = n;
  }
  _track(material) { this._materials.add(material); }
  _drop(material) { this._materials.delete(material); }
}

const clamp01 = v => Math.min(Math.max(Number(v) || 0, 0), 1);

/** A DecalSystem (see the class). */
export function createDecals(options) { return new DecalSystem(options); }

// --- material factory -----------------------------------------------------------------------------------------------

const OWN_KEYS = ['skin', 'cloth', 'hair', 'subsurface', 'thinFilm', 'arm', 'lodBias', 'parallax', 'parallaxScale',
  'parallaxMaxDistance', 'decals', 'normalEncoding'];

/**
 * A MeshPhysicalMaterial with the photoreal core. skin hooks Salt's skin model, cloth turns on the built-in
 * sheen, hair the built-in anisotropy, subsurface adds translucency, thinFilm the built-in iridescence.
 * hooks lists the hook ids in order; dispose() removes the core and frees the material.
 */
export function createPhotorealMaterial(options = {}) {
  if (options === null || typeof options !== 'object') throw TypeError('createPhotorealMaterial: options must be an object');
  const params = {};
  for (const [key, value] of Object.entries(options)) if (!OWN_KEYS.includes(key)) params[key] = value;
  const material = new MeshPhysicalMaterial(params);
  const { skin = false, cloth = false, hair = false, subsurface = null, thinFilm = null } = options;
  if (cloth) { material.sheen = 1; material.sheenRoughness = 0.6; }
  if (hair) { material.anisotropy = 0.6; }
  if (thinFilm) {
    const { ior = 1.3, thickness = 400 } = thinFilm;
    material.iridescence = 1; material.iridescenceIOR = ior; material.iridescenceThicknessRange = [thickness, thickness];
  }
  if (subsurface !== null && subsurface !== undefined) applyTranslucency(material, { color: subsurface });
  if (skin) hookSkin(material);
  applyPhotorealMaterial(material, {
    arm: options.arm ?? null, lodBias: options.lodBias ?? 'auto', parallax: options.parallax,
    parallaxScale: options.parallaxScale, parallaxMaxDistance: options.parallaxMaxDistance,
    decals: options.decals ?? null, normalEncoding: options.normalEncoding
  });
  const base = material.dispose.bind(material);
  Object.defineProperty(material, 'hooks', { get: () => materialHooks(material), enumerable: false });
  // Live: follows setDecals and later applyPhotorealMaterial calls; null once the core is disposed.
  Object.defineProperty(material, 'core', { get: () => photorealCore(material), enumerable: false });
  material.dispose = () => { photorealCore(material)?.dispose(); base(); };
  return material;
}
