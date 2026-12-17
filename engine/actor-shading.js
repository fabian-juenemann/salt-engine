// Salt 2.0 M4 actor shading: one hook in the C1 slot salt-skin that shades the five actor classes of a human
// (0 skin, 1 eye, 2 tongue and teeth, 3 cloth, 4 hair) on built-in MeshStandardMaterial and MeshPhysicalMaterial.
// 0 extra texture units: it reads the material's own maps and, in the 'auto' variant, the per-vertex class
// attribute aSaltActorClass (written by tools-dev/skin-class-bake.mjs, attached with attachActorClasses).
//
// Per class:
//   skin    metalness 0, F0 0.028, dual-lobe specular (the material's lobe plus a broader oil lobe, energy mixed),
//           pre-integrated wrap diffuse: a warm hemoglobin bleed vec3(1, .28, .12) peaked at the terminator.
//   eye     wet cornea: roughness 0.045, F0 0.025, grazing iris darkening (eyeRefraction), upper-lid occlusion.
//   tongue  moist: roughness 0.18, F0 0.028, cavity darkening, no skin bleed.
//   cloth   Charlie micro-fibre sheen (Estevez and Kulla 2017) with Neubelt visibility, tinted by the albedo,
//           energy-compensated with Three's IBLSheenBRDF fit (the formulation of material-hooks.js).
//   hair    dual-lobe Kajiya-Kay along the strand tangent (the UV-V direction from screen derivatives, else world up
//           projected into the tangent plane) replacing the GGX lobe; BLEND hair becomes alpha-hashed (0 sorting).
//
// Composition. The light terms wrap Three's RE_Direct with the chain pattern of material-hooks.js: the wrapper calls
// the RE_Direct defined where it stands and adds or rescales what that call returned. Because the class edits
// before and after lights_physical_fragment change the PhysicalMaterial itself, the indirect chain (IndirectLight,
// AutoColorBounce, ProbeAtlas, SSR, the VisBuffer AO and SO) sees the same F0 and roughness without a wrapper.
// The specular lobes that scale the inner result (skin oil, cloth keep, eye and mouth occlusion) carry its
// shadowing exactly. The new terms (skin bleed, cloth sheen, hair lobes) need the light visibility: when the
// VisBuffer or the sun-shadow bind sits inside this wrapper (hooked later, the pipeline order), their factor is read
// from their globals (SALT_VIS, SALT_SUN_BOUND, which only the sun-shadow bind defines); when they sit outside, the
// light arrives already attenuated. Three's own shadow maps act before RE_Direct in both cases.
//
// skin.js (hookSkin, id 'salt-skin') on the same material: its scattering and F0 win, this hook then skips the skin
// bleed and the skin F0 (SALT_ACTOR_SKIN_DELEGATED) and keeps the oil lobe and the other classes, whichever hook was
// registered first (the delegation reads the material's hook list, not only the shader text). Both hooks declare
// aSaltActorClass only when the vertex shader does not declare it yet, and both read the sun visibility the same way.
// The surface edits sit before emissivemap_fragment, inside the part of the shader the depth prepass keeps, so the
// prepass writes the same roughness and metalness as the colour pass.
import { BufferAttribute, Vector4 } from 'three';
import { hookMaterial, materialHooks } from './material-hooks.js';
import { C1_HOOK_ORDER } from './photoreal-material.js';

export const ACTOR_SHADING_ID = 'salt-skin-actor-v1';
/** material.defines key that carries the variant into Three's program cache key (0..4 a class, 5 auto). */
export const ACTOR_VARIANT_DEFINE = 'SALT_ACTOR_VARIANT';
const VARIANT_DEFINE = ACTOR_VARIANT_DEFINE;
const VARIANT_CODE = Object.freeze({ skin: 0, eye: 1, tongue: 2, cloth: 3, hair: 4, auto: 5 });
export const ACTOR_CLASS_ID = Object.freeze({ skin: 0, eye: 1, tongue: 2, cloth: 3, hair: 4 });
export const ACTOR_CLASS_ATTRIBUTE = 'aSaltActorClass';
export const ACTOR_CLASSES = Object.freeze(['skin', 'eye', 'tongue', 'cloth', 'hair', 'generic', 'auto']);
export const ACTOR_SHADING_DEFAULTS = Object.freeze({
  skinScatter: 1,
  eyeRefraction: true,
  hairAnisotropy: 1,
  clothSheen: 0.6,
  oilWeight: 0.15,
  oilRoughness: 1.6,
  cavity: 0.35,
  lidOcclusion: 0.3,
  hairAlphaHash: true,
  classAttribute: true
});
/** Hair lobe exponents and tangent shifts (primary white, secondary albedo-tinted). */
export const ACTOR_HAIR_LOBES = Object.freeze({ primary: 80, secondary: 16, primaryShift: 0.08, secondaryShift: -0.12 });

const SKIN_STAGE = C1_HOOK_ORDER.findIndex(s => s.stage === 'salt-skin');
const stageOf = id => {
  for (let i = 0; i < C1_HOOK_ORDER.length; i++) {
    for (const prefix of C1_HOOK_ORDER[i].ids) if (id === prefix || id.startsWith(prefix + '-') || id.startsWith(prefix + ':')) return i;
  }
  return -1;
};
const OWNERS = new WeakMap(); // material -> ActorShading
const FLAGS = new WeakMap(); // material -> hair flags before convertBlendHair
// lash is anchored so flashlight is not hair.
const HAIR_NAME = /hair|(?:^|[^a-z])lash|eyelash|brow|opacity|beard/i;
/** Lens and glass materials: never hair, never alpha-hashed (Business_Female_02 f015_glasses, visors). */
export const GLASS_NAME = /glass|visor|goggle|lens|shield|cornea/i;
const EYE_NAME = /eye|cornea|iris/i;
const MOUTH_NAME = /teeth|tooth|tongue|mouth/i;
const SKIN_NAME = /skin|head|face/i;
const CLOTH_NAME = /body|cloth|shirt|pants|trouser|jacket|dress|skirt|shoe|boot|coat|wardrobe|uniform/i;

// ---------------------------------------------------------------------------------------------------------------------
// GLSL
const DIRECT_ARGS = 'const in IncidentLight directLight, const in vec3 geometryPosition, const in vec3 geometryNormal, ' +
  'const in vec3 geometryViewDir, const in vec3 geometryClearcoatNormal, const in PhysicalMaterial material, inout ReflectedLight reflectedLight';
const DIRECT_CALL = 'directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight';
const H = ACTOR_HAIR_LOBES;
const f = v => (Number.isInteger(v) ? v.toFixed(1) : String(v));

/** Fragment pars of the actor hook (after lights_physical_pars_fragment). Uniforms saltActorA and saltActorB. */
export const ACTOR_SHADING_PARS = /* glsl */`
uniform vec4 saltActorA;
uniform vec4 saltActorB;
#ifdef SALT_ACTOR_AUTO
flat varying float vSaltActorK;
int saltActorK = 0;
#else
const int saltActorK = SALT_ACTOR_FIXED;
#endif
vec3 saltActorT = vec3( 0.0, 1.0, 0.0 );
float saltActorSpecOcc = 1.0;
vec3 saltActorUnit( vec3 v ) { return v * inversesqrt( max( dot( v, v ), 1e-8 ) ); }
float saltActorLightVis( vec3 dir ) {
  float v = 1.0;
#ifdef SALT_VIS
  if ( dot( dir, saltVisSunView ) > 0.99996 ) v *= saltVis.g;
#endif
#ifdef SALT_SUN_BOUND
  if ( dot( dir, saltSunBoundDir ) > 0.99996 ) v *= saltSunBound;
#endif
  return v;
}
float saltActorAo() {
#ifdef SALT_VIS
  return mix( 1.0, saltVis.r, saltVisMix.y );
#else
  return 1.0;
#endif
}
float saltActorGgx( float a2, float nh ) {
  float d = nh * nh * ( a2 - 1.0 ) + 1.0;
  return a2 / ( PI * max( d * d, 1e-8 ) );
}
float saltActorSmith( float a2, float nl, float nv ) {
  float gv = nl * sqrt( nv * nv * ( 1.0 - a2 ) + a2 );
  float gl = nv * sqrt( nl * nl * ( 1.0 - a2 ) + a2 );
  return 0.5 / max( gv + gl, 1e-6 );
}
float saltActorCharlie( float r, float nh ) {
  float invAlpha = 1.0 / max( r * r, 1e-4 );
  float sin2h = max( 1.0 - nh * nh, 0.0078125 );
  return ( 2.0 + invAlpha ) * pow( sin2h, invAlpha * 0.5 ) / ( 2.0 * PI );
}
float saltActorNeubelt( float nl, float nv ) {
  return saturate( 1.0 / ( 4.0 * ( nl + nv - nl * nv ) + 1e-5 ) );
}
float saltActorKK( vec3 t, vec3 h, float e ) {
  float th = dot( t, h );
  return pow( max( 1.0 - th * th, 1e-8 ), 0.5 * e ) * smoothstep( -1.0, 0.0, th );
}
void saltActorDirect( ${DIRECT_ARGS} ) {
  ReflectedLight saltBefore = reflectedLight;
  RE_Direct( ${DIRECT_CALL} );
  vec3 saltDS = reflectedLight.directSpecular - saltBefore.directSpecular;
  float nlRaw = dot( geometryNormal, directLight.direction );
  float nl = saturate( nlRaw );
  float nv = saturate( dot( geometryNormal, geometryViewDir ) );
  // L == -V gives a zero half vector: the guard keeps h finite, and the lobes that need a direction (sheen, KK) are off.
  vec3 hv = directLight.direction + geometryViewDir;
  float hv2 = dot( hv, hv );
  vec3 h = hv * inversesqrt( max( hv2, 1e-6 ) );
  float hOk = hv2 > 1e-6 ? 1.0 : 0.0;
  float nh = saturate( dot( geometryNormal, h ) );
  if ( saltActorK == 0 ) {
    // Oil lobe: the inner GGX result times the ratio of the broad to the sharp lobe keeps its F, light and shadow.
    float a1 = pow2( max( material.roughness, 0.045 ) );
    float a2 = pow2( min( max( material.roughness, 0.045 ) * saltActorB.y + 0.1, 1.0 ) );
    float l1 = saltActorGgx( a1 * a1, nh ) * saltActorSmith( a1 * a1, nl, nv );
    float l2 = saltActorGgx( a2 * a2, nh ) * saltActorSmith( a2 * a2, nl, nv );
    reflectedLight.directSpecular = saltBefore.directSpecular + saltDS * ( 1.0 - saltActorB.x + saltActorB.x * l2 / max( l1, 1e-8 ) );
#ifndef SALT_ACTOR_SKIN_DELEGATED
    // Pre-integrated wrap: the light past and around the terminator, red-orange, darkened by the AO.
    float wrapped = saturate( ( nlRaw + 0.5 ) / 1.5 );
    float bleed = max( wrapped - nl, 0.0 ) * saltActorA.x * saltActorLightVis( directLight.direction ) * saltActorAo();
    reflectedLight.directDiffuse += directLight.color * vec3( 1.0, 0.28, 0.12 ) * BRDF_Lambert( material.diffuseContribution ) * bleed;
#endif
  } else if ( saltActorK == 1 || saltActorK == 2 ) {
    reflectedLight.directSpecular = saltBefore.directSpecular + saltDS * saltActorSpecOcc;
  } else if ( saltActorK == 3 ) {
    if ( saltActorA.w > 0.0 ) {
      float r = clamp( material.roughness, 0.3, 1.0 );
      vec3 tint = mix( material.diffuseColor, vec3( 1.0 ), 0.5 ) * saltActorA.w;
      float keep = max( 0.0, 1.0 - max3( tint ) * max( IBLSheenBRDF( geometryNormal, geometryViewDir, r ), IBLSheenBRDF( geometryNormal, directLight.direction, r ) ) );
      reflectedLight.directDiffuse = saltBefore.directDiffuse + ( reflectedLight.directDiffuse - saltBefore.directDiffuse ) * keep;
      reflectedLight.directSpecular = saltBefore.directSpecular + saltDS * keep
        + directLight.color * tint * ( hOk * saltActorLightVis( directLight.direction ) * nl * saltActorCharlie( r, nh ) * saltActorNeubelt( nl, nv ) );
    }
  } else if ( saltActorK == 4 ) {
    vec3 t1 = saltActorUnit( saltActorT + geometryNormal * ${f(H.primaryShift)} );
    vec3 t2 = saltActorUnit( saltActorT + geometryNormal * ${f(H.secondaryShift)} );
    vec3 kk = vec3( ${f(0.1 * (H.primary + 2) / (2 * Math.PI))} * saltActorKK( t1, h, ${f(H.primary)} ) )
      + material.diffuseColor * ( ${f(0.18 * (H.secondary + 2) / (2 * Math.PI))} * saltActorKK( t2, h, ${f(H.secondary)} ) );
    float wrap = saturate( ( nlRaw + 0.25 ) / 1.25 );
    reflectedLight.directSpecular = saltBefore.directSpecular + directLight.color * kk * ( hOk * saltActorA.z * wrap * saltActorLightVis( directLight.direction ) );
  }
}
#undef RE_Direct
#define RE_Direct saltActorDirect
`;

/** Per-class surface edits, before emissivemap_fragment (roughness, metalness, albedo, hair tangent); the prepass keeps them. */
export const ACTOR_SHADING_SURFACE = /* glsl */`{
#ifdef SALT_ACTOR_AUTO
  saltActorK = int( clamp( floor( vSaltActorK + 0.5 ), 0.0, 4.0 ) );
#endif
#ifdef SALT_PREPASS_PBR
  if ( saltActorK == 0 || saltActorK == 4 ) {
    metalnessFactor = 0.0;
  } else if ( saltActorK == 1 ) {
    metalnessFactor = 0.0;
    roughnessFactor = 0.045;
  } else if ( saltActorK == 2 ) {
    metalnessFactor = 0.0;
    roughnessFactor = 0.18;
  }
#else
  vec3 saltActorV = isOrthographic ? vec3( 0.0, 0.0, 1.0 ) : saltActorUnit( vViewPosition );
  float saltActorNV = saturate( dot( normal, saltActorV ) );
  vec3 saltActorUp = saltActorUnit( ( viewMatrix * vec4( 0.0, 1.0, 0.0, 0.0 ) ).xyz );
#ifdef SALT_ACTOR_HAIR
  // Strand tangent: the UV-V direction (cotangent frame) in uniform control flow, else world up in the tangent plane.
  vec3 saltActorS = vec3( 0.0 );
#ifdef SALT_ACTOR_UV
  vec3 saltDp1 = dFdx( - vViewPosition ), saltDp2 = dFdy( - vViewPosition );
  vec2 saltDuv1 = dFdx( SALT_ACTOR_UV ), saltDuv2 = dFdy( SALT_ACTOR_UV );
  saltActorS = cross( saltDp2, normal ) * saltDuv1.y + cross( normal, saltDp1 ) * saltDuv2.y;
  saltActorS -= normal * dot( normal, saltActorS );
#ifdef DOUBLE_SIDED
  // normal is already flipped on back faces, which flips the cotangent; the UV-V direction itself does not flip.
  saltActorS *= faceDirection;
#endif
#endif
  if ( dot( saltActorS, saltActorS ) < 1e-12 ) saltActorS = saltActorUp - normal * dot( normal, saltActorUp );
  if ( dot( saltActorS, saltActorS ) < 1e-12 ) saltActorS = cross( normal, abs( normal.y ) < 0.99 ? vec3( 0.0, 1.0, 0.0 ) : vec3( 1.0, 0.0, 0.0 ) );
  saltActorT = saltActorUnit( saltActorS );
#endif
  if ( saltActorK == 0 || saltActorK == 4 ) {
    metalnessFactor = 0.0;
  } else if ( saltActorK == 1 ) {
    metalnessFactor = 0.0;
    roughnessFactor = 0.045;
    float saltDark = mix( 1.0, 0.5 + 0.5 * smoothstep( 0.0, 0.6, saltActorNV ), saltActorA.y );
    float saltLid = 1.0 - saltActorB.w * smoothstep( 0.15, 0.85, dot( normal, saltActorUp ) );
    diffuseColor.rgb *= saltDark * saltLid;
    saltActorSpecOcc = saltLid;
  } else if ( saltActorK == 2 ) {
    metalnessFactor = 0.0;
    roughnessFactor = 0.18;
    float saltCavity = mix( 1.0 - saltActorB.z, 1.0, saltActorNV );
    diffuseColor.rgb *= saltCavity;
    saltActorSpecOcc = saltCavity;
  }
#endif
}`;

/** Per-class F0, after lights_physical_fragment. */
export const ACTOR_SHADING_F0 = /* glsl */`{
#ifdef SALT_ACTOR_SKIN_DELEGATED
  float saltActorF0 = saltActorK == 1 ? 0.025 : saltActorK == 2 ? 0.028 : -1.0;
#else
  float saltActorF0 = saltActorK == 0 || saltActorK == 2 ? 0.028 : saltActorK == 1 ? 0.025 : -1.0;
#endif
  if ( saltActorF0 >= 0.0 ) {
    material.specularColor = vec3( saltActorF0 );
    material.specularColorBlended = mix( material.specularColor, diffuseColor.rgb, metalnessFactor );
  }
}`;

const ATTRIBUTE_DECL = /\b(?:attribute|in)\s+float\s+aSaltActorClass\b/;

function uvOf(material) {
  if (material.map) return 'vMapUv';
  if (material.alphaMap) return 'vAlphaMapUv';
  if (material.normalMap) return 'vNormalMapUv';
  return null;
}

function effect(variant, uniforms) {
  return patch => {
    const auto = variant === 'auto';
    const vertex = patch.shader.vertexShader, fragment = patch.shader.fragmentShader;
    // hookSkin on the same material, in either registration order: already in the shader, or registered and
    // about to patch (its id changes the program key, so adding or removing it recompiles this variant).
    const delegated = fragment.includes('saltSkinDirect') || materialHooks(patch.material).includes('salt-skin');
    const hair = auto || variant === 'hair';
    const uv = hair ? uvOf(patch.material) : null;
    let head = auto ? '#define SALT_ACTOR_AUTO\n' : `#define SALT_ACTOR_FIXED ${ACTOR_CLASS_ID[variant]}\n`;
    if (hair) head += '#define SALT_ACTOR_HAIR\n';
    if (uv) head += `#define SALT_ACTOR_UV ${uv}\n`;
    if (delegated) head += '#define SALT_ACTOR_SKIN_DELEGATED\n';
    patch.uniforms(uniforms);
    if (auto) {
      patch.vertex('common', (ATTRIBUTE_DECL.test(vertex) ? '' : 'attribute float aSaltActorClass;\n') + 'flat varying float vSaltActorK;');
      patch.vertex('begin_vertex', 'vSaltActorK = aSaltActorClass;');
    }
    patch.fragment('lights_physical_pars_fragment', head + ACTOR_SHADING_PARS);
    patch.fragment('emissivemap_fragment', ACTOR_SHADING_SURFACE, 'before');
    patch.fragment('lights_physical_fragment', ACTOR_SHADING_F0);
  };
}

// ---------------------------------------------------------------------------------------------------------------------
// Options
// Validation without allocation on the success path (setOptions runs per frame in some apps).
// Named property access only: a keyed load of a double field boxes a fresh number in V8.
const OWN = Object.prototype.hasOwnProperty;
const num = (v, key, lo, hi) => {
  if (v !== undefined && !(typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi)) throw RangeError(`${key} must be a number in [${lo}, ${hi}]`);
};
const bool = (v, key) => { if (v !== undefined && typeof v !== 'boolean') throw TypeError(`${key} must be a boolean`); };
function validate(o) {
  if (o == null) return;
  if (typeof o !== 'object') throw TypeError('Actor shading options must be an object');
  for (const key in o) if (!OWN.call(ACTOR_SHADING_DEFAULTS, key)) throw TypeError(`Unknown actor shading option "${key}"`);
  num(o.skinScatter, 'skinScatter', 0, 1);
  bool(o.eyeRefraction, 'eyeRefraction');
  num(o.hairAnisotropy, 'hairAnisotropy', 0, 4);
  num(o.clothSheen, 'clothSheen', 0, 1);
  num(o.oilWeight, 'oilWeight', 0, 1);
  num(o.oilRoughness, 'oilRoughness', 1, 4);
  num(o.cavity, 'cavity', 0, 1);
  num(o.lidOcclusion, 'lidOcclusion', 0, 1);
  bool(o.hairAlphaHash, 'hairAlphaHash');
  bool(o.classAttribute, 'classAttribute');
}
function assign(t, o) {
  if (o == null) return t;
  if (o.skinScatter !== undefined) t.skinScatter = o.skinScatter;
  if (o.eyeRefraction !== undefined) t.eyeRefraction = o.eyeRefraction;
  if (o.hairAnisotropy !== undefined) t.hairAnisotropy = o.hairAnisotropy;
  if (o.clothSheen !== undefined) t.clothSheen = o.clothSheen;
  if (o.oilWeight !== undefined) t.oilWeight = o.oilWeight;
  if (o.oilRoughness !== undefined) t.oilRoughness = o.oilRoughness;
  if (o.cavity !== undefined) t.cavity = o.cavity;
  if (o.lidOcclusion !== undefined) t.lidOcclusion = o.lidOcclusion;
  if (o.hairAlphaHash !== undefined) t.hairAlphaHash = o.hairAlphaHash;
  if (o.classAttribute !== undefined) t.classAttribute = o.classAttribute;
  return t;
}
function checked(options, base) {
  validate(options);
  return assign({ ...base }, options);
}

// ---------------------------------------------------------------------------------------------------------------------
// Classes of materials and meshes
const nameClass = (material, object) => {
  if (!object?.isSkinnedMesh) return null;
  const name = material?.name ?? '';
  // Eye before the transparency rule (a blended cornea is an eye), but eyelash and eyebrow stay hair; lens and
  // glass before hair (never hashed).
  if (EYE_NAME.test(name) && !/lash|brow|glass|visor|goggle|lens|shield/i.test(name)) return 'eye';
  if (GLASS_NAME.test(name)) return null;
  if (HAIR_NAME.test(name) || material?.transparent === true || material?.alphaHash === true) return 'hair';
  if (MOUTH_NAME.test(name)) return 'tongue';
  if (SKIN_NAME.test(name)) return 'skin';
  if (CLOTH_NAME.test(name)) return 'cloth';
  return null;
};

// Whole words only: Chair, Brown_Curtain, Furniture, Sulfur and Twig are no hair; Eyelash and Brow_L are.
const WORD_HAIR_NAME = /(?:^|[^a-z])hair|(?:^|[^a-z])(?:eye)?(?:lash(?:es)?|brows?|beard|fur|wig)(?:$|[^a-z])/i;
const WORD_EYE_NAME = /(?:^|[^a-z])(?:eyes?|cornea|iris|sclera)(?:$|[^a-z])/i;

/**
 * True for hair drawn with BLEND (transparent and not alpha-hashed). Glass and eyes never count (eyelashes
 * and brows do). Order: glass and eye names, material.userData.saltActorClass, the geometry's
 * saltActorClasses, then whole-word hair names of the material and the object.
 */
export function isBlendHair(material, object = null) {
  if (!material?.isMaterial || !material.transparent || material.alphaHash) return false;
  const own = material.name || object?.name || '';
  if (GLASS_NAME.test(own) || (WORD_EYE_NAME.test(own) && !WORD_HAIR_NAME.test(own))) return false;
  const given = material.userData?.saltActorClass;
  if (typeof given === 'string') return given === 'hair';
  const classes = object?.geometry?.userData?.saltActorClasses;
  if (classes && typeof classes === 'object') return classes.hair > 0;
  return WORD_HAIR_NAME.test(material.name ?? '') || WORD_HAIR_NAME.test(object?.name ?? '');
}

/**
 * The actor class of a material on a mesh, or null for a material that is not part of an actor:
 * userData.saltActorClass first (so 'generic' opts a material out even on a classed mesh); else 'auto' when the mesh
 * geometry carries aSaltActorClass; else, only on a SkinnedMesh, the name: eye (eye, cornea, iris), none for glass
 * (glass, visor, goggle, lens, shield), hair (hair, lash, brow, opacity, beard, or a transparent or alpha-hashed
 * material), tongue (teeth, tooth, tongue, mouth), skin (skin, head, face), cloth (body, cloth, shirt, ...).
 * Static meshes are classified by name only as BLEND hair (isBlendHair: a transparent wig or hair card that
 * photoreal-audit would flag), so props named "eye" stay untouched.
 */
export function actorClassOf(material, object = null) {
  if (!material?.isMaterial) return null;
  const given = material.userData?.saltActorClass;
  if (typeof given === 'string' && ACTOR_CLASSES.includes(given)) return given;
  if (object?.geometry?.attributes?.[ACTOR_CLASS_ATTRIBUTE]) return 'auto';
  if (!object?.isSkinnedMesh && isBlendHair(material, object)) return 'hair';
  return nameClass(material, object);
}

// ---------------------------------------------------------------------------------------------------------------------
// Hair: BLEND to alpha hash
/** Turn a transparent (BLEND) material into an alpha-hashed opaque one. Returns true when it changed. */
export function convertBlendHair(material) {
  if (!material?.isMaterial) throw TypeError('convertBlendHair expects a material');
  if (!material.transparent || material.alphaHash) return false;
  if (!FLAGS.has(material)) FLAGS.set(material, { transparent: material.transparent, alphaHash: material.alphaHash, depthWrite: material.depthWrite, alphaTest: material.alphaTest });
  material.transparent = false;
  material.alphaHash = true;
  material.depthWrite = true;
  material.alphaTest = 0;
  material.needsUpdate = true;
  return true;
}

/** Alpha hash on (as convertBlendHair, also for an opaque material) or off (restores the remembered flags). */
export function setHairAlphaHash(material, on) {
  if (!material?.isMaterial) throw TypeError('setHairAlphaHash expects a material');
  if (on) {
    if (material.alphaHash) return false;
    if (!FLAGS.has(material)) FLAGS.set(material, { transparent: material.transparent, alphaHash: material.alphaHash, depthWrite: material.depthWrite, alphaTest: material.alphaTest });
    material.transparent = false; material.alphaHash = true; material.depthWrite = true; material.alphaTest = 0;
    material.needsUpdate = true;
    return true;
  }
  const old = FLAGS.get(material);
  if (!old) return false;
  FLAGS.delete(material);
  Object.assign(material, old);
  material.needsUpdate = true;
  return true;
}

// ---------------------------------------------------------------------------------------------------------------------
export class ActorShading {
  constructor(options = {}) {
    this.options = checked(options, ACTOR_SHADING_DEFAULTS);
    this.uniforms = { saltActorA: { value: new Vector4() }, saltActorB: { value: new Vector4() } };
    this._records = new Map(); // material -> { hook, variant, hair }
    this.disposed = false;
    this._write();
  }

  _write() {
    const o = this.options, a = this.uniforms.saltActorA.value, b = this.uniforms.saltActorB.value;
    a.x = o.skinScatter; a.y = o.eyeRefraction ? 1 : 0; a.z = o.hairAnisotropy; a.w = o.clothSheen;
    b.x = o.oilWeight; b.y = o.oilRoughness; b.z = o.cavity; b.w = o.lidOcclusion;
  }

  /** Change options live (uniform writes only; hairAlphaHash and classAttribute act on later apply calls). */
  setOptions(partial) {
    if (this.disposed) throw Error('ActorShading is disposed');
    validate(partial);
    assign(this.options, partial);
    this._write();
    return this;
  }

  /**
   * Hook a material as one actor class. 'auto' uses the per-vertex class attribute (object null or a mesh with
   * aSaltActorClass; with classAttribute false or a mesh without it, the name rules of actorClassOf decide).
   * 'generic' removes the hook and returns false. Returns true when the material is hooked.
   * Throws when a later C1 stage (the photoreal core) is already on the material, or another ActorShading owns it.
   */
  apply(material, actorClass = 'auto', object = null) {
    if (this.disposed) throw Error('ActorShading is disposed');
    if (!material?.isMeshStandardMaterial) throw TypeError('ActorShading.apply expects a MeshStandardMaterial or MeshPhysicalMaterial');
    if (!ACTOR_CLASSES.includes(actorClass)) throw RangeError(`Actor class must be one of ${ACTOR_CLASSES.join(', ')}`);
    const owner = OWNERS.get(material);
    if (owner && owner !== this) throw Error('Another ActorShading already shades this material');
    if (actorClass === 'generic') { this.remove(material); return false; }
    let variant = actorClass;
    if (variant === 'auto') {
      const perVertex = this.options.classAttribute && (object === null || !!object?.geometry?.attributes?.[ACTOR_CLASS_ATTRIBUTE]);
      if (!perVertex) {
        variant = nameClass(material, object);
        if (!variant) return false;
      }
    }
    const record = this._records.get(material);
    // Per-vertex classes: a BLEND material whose baked vertices hold no hair (visor, goggle glass, U-S4-02) stays
    // blended glass; only a material that carries hair vertices (or has no counts) turns into alpha hash. Glass and
    // lens names never count as hair (nameClass returns null for them).
    const counts = variant === 'auto' ? object?.geometry?.userData?.saltActorClasses : null;
    const hairy = variant === 'hair' || (variant === 'auto' && nameClass(material, { isSkinnedMesh: true }) === 'hair' &&
      !(counts && typeof counts.hair === 'number' && counts.hair === 0));
    if (record && record.variant === variant && record.hook.active) {
      // Idempotent re-apply: a later hairAlphaHash true still converts the BLEND hair.
      if (hairy && this.options.hairAlphaHash && !record.hair && convertBlendHair(material)) record.hair = true;
      return true;
    }
    // A variant change re-registers the same id, which keeps its place in the hook list (so the C1 order holds).
    if (!record?.hook.active) {
      for (const id of materialHooks(material)) {
        if (stageOf(id) > SKIN_STAGE) {
          throw Error(`ActorShading.apply: "${id}" (${C1_HOOK_ORDER[stageOf(id)].stage}) is already on ${material.type}` +
            `${material.name ? ` "${material.name}"` : ''}; apply the actor shading (C1 salt-skin) before it`);
        }
      }
    }
    // The hook id and revision alone would let two materials with different variants share one program: the
    // variant goes into material.defines, which Three's program cache key includes.
    const defines = material.defines ?? (material.defines = {});
    const hadDefine = record ? record.hadDefine : OWN.call(defines, VARIANT_DEFINE);
    const oldDefine = record ? record.oldDefine : defines[VARIANT_DEFINE];
    const hook = hookMaterial(material, ACTOR_SHADING_ID, effect(variant, this.uniforms));
    defines[VARIANT_DEFINE] = String(VARIANT_CODE[variant]);
    let hair = record?.hair ?? false;
    if (hairy) {
      if (this.options.hairAlphaHash && !hair && convertBlendHair(material)) hair = true;
    } else if (hair) {
      // A switch from a hairy variant to a non-hairy one restores the BLEND flags.
      setHairAlphaHash(material, false);
      hair = false;
    }
    this._records.set(material, { hook, variant, hair, hadDefine, oldDefine });
    OWNERS.set(material, this);
    return true;
  }

  /** Remove the hook (and restore converted hair flags). Returns true when the material was hooked. */
  remove(material) {
    const record = this._records.get(material);
    if (!record) return false;
    this._records.delete(material);
    record.hook.remove();
    if (material.defines) {
      if (record.hadDefine) material.defines[VARIANT_DEFINE] = record.oldDefine;
      else delete material.defines[VARIANT_DEFINE];
    }
    material.needsUpdate = true;
    if (record.hair) setHairAlphaHash(material, false);
    if (OWNERS.get(material) === this) OWNERS.delete(material);
    return true;
  }

  /** The variant a material is hooked with ('skin' ... 'hair' or 'auto'), or null. */
  variantOf(material) { return this._records.get(material)?.variant ?? null; }

  get activeCount() { return this._records.size; }
  get materials() { return [...this._records.keys()]; }

  dispose() {
    if (this.disposed) return;
    for (const material of [...this._records.keys()]) this.remove(material);
    this.disposed = true;
  }
}

export function createActorShading(options) { return new ActorShading(options); }

/**
 * Shade every actor material under root (actorClassOf decides). Accepts options or an ActorShading.
 * Returns { shading, materials (hooked), hair (BLEND hair converted), classes (count per variant) }.
 */
export function applyActor(root, optionsOrShading = {}) {
  if (!root?.traverse) throw TypeError('applyActor expects an Object3D');
  const shading = optionsOrShading instanceof ActorShading ? optionsOrShading : new ActorShading(optionsOrShading);
  const classes = { skin: 0, eye: 0, tongue: 0, cloth: 0, hair: 0, auto: 0 };
  const seen = new Set();
  let materials = 0, hair = 0;
  root.traverse(o => {
    if (!o.isMesh) return;
    for (const m of Array.isArray(o.material) ? o.material : [o.material]) {
      if (!m?.isMeshStandardMaterial || seen.has(m)) continue;
      seen.add(m);
      const cls = actorClassOf(m, o);
      if (!cls || cls === 'generic') continue;
      const wasBlend = m.transparent && !m.alphaHash;
      if (!shading.apply(m, cls, o)) continue;
      materials++;
      classes[shading.variantOf(m)]++;
      if (wasBlend && m.alphaHash) hair++;
    }
  });
  return { shading, materials, hair, classes };
}

// ---------------------------------------------------------------------------------------------------------------------
// Manifest classes: "rle1:" + base64 of (class byte, LEB128 run length >= 1) pairs.
const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const B64_INDEX = new Int16Array(128).fill(-1);
for (let i = 0; i < 64; i++) B64_INDEX[B64.charCodeAt(i)] = i;

function toBase64(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const n = (bytes[i] << 16) | ((bytes[i + 1] ?? 0) << 8) | (bytes[i + 2] ?? 0);
    s += B64[(n >> 18) & 63] + B64[(n >> 12) & 63] + (i + 1 < bytes.length ? B64[(n >> 6) & 63] : '=') + (i + 2 < bytes.length ? B64[n & 63] : '=');
  }
  return s;
}

function fromBase64(text) {
  if (text.length % 4) throw RangeError('Bad base64 length');
  const pad = text.endsWith('==') ? 2 : text.endsWith('=') ? 1 : 0;
  const out = new Uint8Array(text.length / 4 * 3 - pad);
  let o = 0;
  for (let i = 0; i < text.length; i += 4) {
    let n = 0;
    for (let j = 0; j < 4; j++) {
      const c = text.charCodeAt(i + j);
      const v = c === 61 && i + j >= text.length - pad ? 0 : c < 128 ? B64_INDEX[c] : -1;
      if (v < 0) throw RangeError('Bad base64 character');
      n = (n << 6) | v;
    }
    if (o < out.length) out[o++] = (n >> 16) & 255;
    if (o < out.length) out[o++] = (n >> 8) & 255;
    if (o < out.length) out[o++] = n & 255;
  }
  return out;
}

/** Encode per-vertex classes (0..4) as "rle1:<base64>". */
export function encodeActorClasses(classes) {
  if (!(classes instanceof Uint8Array)) throw TypeError('encodeActorClasses expects a Uint8Array');
  const bytes = [];
  for (let i = 0; i < classes.length;) {
    const c = classes[i];
    if (c > 4) throw RangeError(`Actor class ${c} at ${i} is not 0..4`);
    let run = 1;
    while (i + run < classes.length && classes[i + run] === c) run++;
    bytes.push(c);
    for (let r = run; ; r = Math.floor(r / 128)) {
      if (r < 128) { bytes.push(r); break; }
      bytes.push((r & 127) | 128);
    }
    i += run;
  }
  return 'rle1:' + toBase64(Uint8Array.from(bytes));
}

/** Decode "rle1:<base64>" into a Uint8Array of classes (0..4). */
export function decodeActorClasses(text) {
  if (typeof text !== 'string' || !text.startsWith('rle1:')) throw TypeError('decodeActorClasses expects an "rle1:" string');
  const bytes = fromBase64(text.slice(5));
  let total = 0;
  const runs = [];
  for (let i = 0; i < bytes.length;) {
    const c = bytes[i++];
    if (c > 4) throw RangeError(`Actor class ${c} is not 0..4`);
    let run = 0, shift = 0, b;
    do {
      if (i >= bytes.length || shift > 28) throw RangeError('Truncated actor class run');
      b = bytes[i++];
      run += (b & 127) * 2 ** shift;
      shift += 7;
    } while (b & 128);
    if (run < 1) throw RangeError('Actor class run of 0');
    runs.push(c, run);
    total += run;
  }
  const out = new Uint8Array(total);
  for (let k = 0, at = 0; k < runs.length; k += 2) { out.fill(runs[k], at, at + runs[k + 1]); at += runs[k + 1]; }
  return out;
}

/**
 * Attach the baked classes of one manifest actor ({ meshes: [{ mesh, primitive, material, vertices, classes }] }) to
 * the meshes under root: the material name and vertex count must match one primitive; else a vertex count that only
 * one primitive has. Sets geometry.attributes.aSaltActorClass (Uint8, itemSize 1) and geometry.userData.saltActorClasses
 * (counts). Returns the number of meshes attached.
 */
export function attachActorClasses(root, actorEntry) {
  if (!root?.traverse) throw TypeError('attachActorClasses expects an Object3D');
  const prims = actorEntry?.meshes;
  if (!Array.isArray(prims)) throw TypeError('attachActorClasses expects a manifest actor with meshes');
  let attached = 0;
  const done = new Set();
  root.traverse(o => {
    const geometry = o.geometry, position = geometry?.attributes?.position;
    if (!o.isMesh || !position || done.has(geometry)) return;
    const name = Array.isArray(o.material) ? null : o.material?.name;
    let hit = prims.filter(p => p.vertices === position.count && name != null && p.material === name);
    if (hit.length !== 1) hit = prims.filter(p => p.vertices === position.count);
    if (hit.length !== 1) return;
    const classes = decodeActorClasses(hit[0].classes);
    if (classes.length !== position.count) throw RangeError(`Manifest classes of "${hit[0].material}" have ${classes.length} entries for ${position.count} vertices`);
    const counts = { skin: 0, eye: 0, tongue: 0, cloth: 0, hair: 0 };
    const names = ['skin', 'eye', 'tongue', 'cloth', 'hair'];
    for (let i = 0; i < classes.length; i++) counts[names[classes[i]]]++;
    geometry.setAttribute(ACTOR_CLASS_ATTRIBUTE, new BufferAttribute(classes, 1));
    geometry.userData.saltActorClasses = counts;
    done.add(geometry);
    attached++;
  });
  return attached;
}

// ---------------------------------------------------------------------------------------------------------------------
// CPU mirror of the direct light of one light for one class (Three's r187 Lambert and GGX plus the actor terms).
const dot3 = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const unit3 = v => { const s = 1 / Math.sqrt(Math.max(dot3(v, v), 1e-8)); return [v[0] * s, v[1] * s, v[2] * s]; };
const sat = x => Math.min(Math.max(x, 0), 1);
const smooth = (a, b, x) => { const t = sat((x - a) / (b - a)); return t * t * (3 - 2 * t); };
const ggx = (a2, nh) => { const d = nh * nh * (a2 - 1) + 1; return a2 / (Math.PI * Math.max(d * d, 1e-8)); };
const smith = (a2, nl, nv) => 0.5 / Math.max(nl * Math.sqrt(nv * nv * (1 - a2) + a2) + nv * Math.sqrt(nl * nl * (1 - a2) + a2), 1e-6);
const charlie = (r, nh) => { const inv = 1 / Math.max(r * r, 1e-4); return (2 + inv) * Math.pow(Math.max(1 - nh * nh, 0.0078125), inv * 0.5) / (2 * Math.PI); };
const neubelt = (nl, nv) => sat(1 / (4 * (nl + nv - nl * nv) + 1e-5));
const kk = (t, h, e) => { const th = dot3(t, h); return Math.pow(Math.max(1 - th * th, 1e-8), 0.5 * e) * smooth(-1, 0, th); };
// Three's DFG-based sheen albedo fit (IBLSheenBRDF), r187.
const sheenAlbedo = (n, v, r) => {
  const nv = sat(dot3(n, v)), r2 = r * r, rInv = 1 / (r + 0.1);
  const a = -1.9362 + 1.0678 * r + 0.4573 * r2 - 0.8469 * rInv;
  const b = -0.6014 + 0.5538 * r - 0.4670 * r2 - 0.1255 * rInv;
  return sat(Math.exp(a * nv + b));
};

/**
 * One direct light on one actor class, as the shader computes it (no shadowing besides lightVisibility).
 * Inputs are view-space unit-ish vectors (normalised here with the same guard). Returns { diffuse, specular } (rgb).
 */
export function actorShadingCPU({ actorClass = 'skin', normal, view, light, tangent = [0, 1, 0], lightColor = [1, 1, 1],
  albedo = [0.5, 0.5, 0.5], roughness = 0.5, lightVisibility = 1, ao = 1, nv: nvSurface = null, up = [0, 1, 0], options = {} } = {}) {
  const o = checked(options, ACTOR_SHADING_DEFAULTS);
  const k = ACTOR_CLASS_ID[actorClass];
  if (k === undefined) throw RangeError(`actorShadingCPU: unknown class ${actorClass}`);
  const N = unit3(normal), V = unit3(view), L = unit3(light);
  let diffuseColor = albedo.slice(), rough = roughness, specOcc = 1, f0 = 0.04;
  const nvS = nvSurface ?? sat(dot3(N, V));
  if (k === 1) {
    rough = 0.045;
    const dark = (1 - (o.eyeRefraction ? 1 : 0)) + (o.eyeRefraction ? 1 : 0) * (0.5 + 0.5 * smooth(0, 0.6, nvS));
    const lid = 1 - o.lidOcclusion * smooth(0.15, 0.85, dot3(N, up));
    diffuseColor = diffuseColor.map(c => c * dark * lid); specOcc = lid; f0 = 0.025;
  } else if (k === 2) {
    rough = 0.18;
    const cav = (1 - o.cavity) + o.cavity * nvS;
    diffuseColor = diffuseColor.map(c => c * cav); specOcc = cav; f0 = 0.028;
  } else if (k === 0) f0 = 0.028;
  const r = Math.min(Math.max(rough, 0.045), 1);
  const nlRaw = dot3(N, L), nl = sat(nlRaw), nv = sat(dot3(N, V));
  const hv = [L[0] + V[0], L[1] + V[1], L[2] + V[2]], hv2 = dot3(hv, hv), hs = 1 / Math.sqrt(Math.max(hv2, 1e-6));
  const Hv = [hv[0] * hs, hv[1] * hs, hv[2] * hs], hOk = hv2 > 1e-6 ? 1 : 0;
  const nh = sat(dot3(N, Hv)), vh = sat(dot3(V, Hv));
  const F = f0 + (1 - f0) * Math.pow(1 - vh, 5);
  const a = r * r, a2 = a * a;
  const color = lightColor.map(c => c * lightVisibility);
  const spec1 = ggx(a2, nh) * smith(a2, nl, nv) * F;
  let diffuse = color.map((c, i) => c * nl * diffuseColor[i] / Math.PI * (1 - F));
  let specular = color.map(c => c * nl * spec1);
  if (k === 0) {
    const b = Math.min(r * o.oilRoughness + 0.1, 1) ** 2, b2 = b * b;
    const l1 = ggx(a2, nh) * smith(a2, nl, nv), l2 = ggx(b2, nh) * smith(b2, nl, nv);
    specular = specular.map(s => s * (1 - o.oilWeight + o.oilWeight * l2 / Math.max(l1, 1e-8)));
    const bleed = Math.max(sat((nlRaw + 0.5) / 1.5) - nl, 0) * o.skinScatter * ao;
    const tint = [1, 0.28, 0.12];
    diffuse = diffuse.map((d, i) => d + color[i] * tint[i] * diffuseColor[i] / Math.PI * bleed);
  } else if (k === 1 || k === 2) {
    specular = specular.map(s => s * specOcc);
  } else if (k === 3 && o.clothSheen > 0) {
    const rc = Math.min(Math.max(r, 0.3), 1);
    const tint = diffuseColor.map(c => (c * 0.5 + 0.5) * o.clothSheen);
    const keep = Math.max(0, 1 - Math.max(...tint) * Math.max(sheenAlbedo(N, V, rc), sheenAlbedo(N, L, rc)));
    const sheen = hOk * nl * charlie(rc, nh) * neubelt(nl, nv);
    diffuse = diffuse.map(d => d * keep);
    specular = specular.map((s, i) => s * keep + color[i] * tint[i] * sheen);
  } else if (k === 4) {
    const T = unit3(tangent);
    const t1 = unit3([T[0] + N[0] * H.primaryShift, T[1] + N[1] * H.primaryShift, T[2] + N[2] * H.primaryShift]);
    const t2 = unit3([T[0] + N[0] * H.secondaryShift, T[1] + N[1] * H.secondaryShift, T[2] + N[2] * H.secondaryShift]);
    const p = 0.1 * (H.primary + 2) / (2 * Math.PI) * kk(t1, Hv, H.primary);
    const s = 0.18 * (H.secondary + 2) / (2 * Math.PI) * kk(t2, Hv, H.secondary);
    const wrap = sat((nlRaw + 0.25) / 1.25);
    specular = color.map((c, i) => c * (p + diffuseColor[i] * s) * hOk * o.hairAnisotropy * wrap);
  }
  return { diffuse, specular };
}
