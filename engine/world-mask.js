import { Color, Vector2, Vector3, Vector4 } from 'three';
import { hookMaterial } from './material-hooks.js';

// World mask: drain colour, turn the world to plaster or paper, or wash it in
// ink, inside or outside a soft sphere. Everything runs inside the materials
// that are already drawn: one hook per material, no extra pass, no render
// target, no sampler, and in lit materials no extra varying either.
//
// Two stages per material:
//  1. Plaster and whiteout swap the surface itself before the lighting chunk
//     reads it: albedo becomes the mask colour, metals turn dielectric,
//     roughness rises to matte, emission, clearcoat, sheen and iridescence
//     drain. The renderer then lights a real matte plaster surface, with its
//     own shadows, environment and normal-map relief.
//  2. Right before opaque_fragment, still in linear HDR radiance and before
//     any tone mapper (in-material or LensPass with ACES or AgX), the final
//     radiance is drained (desaturate), flattened towards a paper level
//     (whiteout) or mapped to ink tones (ink).
//
// World position: lit and matcap shaders rebuild it from vViewPosition and the
// rigid view matrix. Unlit shaders get one varying, also derived from the view
// space position, so a vertex effect such as WorldWarp moves the mask with the
// surface the viewer actually sees, in every material type alike.

export const WORLD_MASK_MODES = Object.freeze(['desaturate', 'plaster', 'whiteout', 'ink']);
const MODE_INDEX = { desaturate: 0, plaster: 1, whiteout: 2, ink: 3 };
// Warm gypsum plaster, clean paper and a warm rice-paper ground for ink.
const MODE_COLOR = { desaturate: 0xf4efe6, plaster: 0xf4efe6, whiteout: 0xffffff, ink: 0xf4efe6 };
const LIGHT_CHUNKS = ['lights_physical_fragment', 'lights_lambert_fragment', 'lights_phong_fragment', 'lights_toon_fragment'];
// Physical and matcap declare vViewPosition in their own text, the others in these chunks.
const VIEW_CHUNKS = ['lights_lambert_pars_fragment', 'lights_phong_pars_fragment', 'lights_toon_pars_fragment'];
const ID = 'salt-world-mask';

const PARS = /* glsl */`
uniform vec3 saltWorldMaskOrigin;
uniform vec4 saltWorldMaskShape;
uniform vec3 saltWorldMaskColor;
uniform vec2 saltWorldMaskLevel;
float saltWorldMaskWeight( vec3 p ) {
  // Shape: x radius (negative = everywhere), y feather, z invert, w mode.
  // Level: x amount, y paper radiance.
  float r = saltWorldMaskShape.x;
  if ( r < 0.0 ) return saltWorldMaskLevel.x;
  float inside = 1.0 - smoothstep( r - max( saltWorldMaskShape.y, 1e-4 ), r, distance( p, saltWorldMaskOrigin ) );
  return saltWorldMaskLevel.x * ( saltWorldMaskShape.z > 0.5 ? 1.0 - inside : inside );
}
`;

// Before the lighting chunk: the inputs from which Three builds its material
// struct, so derived terms (diffuse contribution, blended F0, multiscatter)
// stay consistent with the new surface in every r187 lighting model.
const SURFACE = position => /* glsl */`
float saltWorldMaskK = saltWorldMaskWeight( ${position} );
if ( saltWorldMaskK > 0.0 && saltWorldMaskShape.w > 0.5 && saltWorldMaskShape.w < 2.5 ) {
  diffuseColor.rgb = mix( diffuseColor.rgb, saltWorldMaskColor, saltWorldMaskK );
  totalEmissiveRadiance *= 1.0 - saltWorldMaskK;
  #ifdef STANDARD
    metalnessFactor *= 1.0 - saltWorldMaskK;
    roughnessFactor = mix( roughnessFactor, max( roughnessFactor, 0.9 ), saltWorldMaskK );
  #endif
  #if defined( LAMBERT ) || defined( PHONG )
    specularStrength *= 1.0 - saltWorldMaskK;
  #endif
} else saltWorldMaskK = 0.0;
`;

// After the struct exists: lobes that Three sets from uniforms.
const LOBES = /* glsl */`
if ( saltWorldMaskK > 0.0 ) {
  #ifdef USE_CLEARCOAT
    material.clearcoat *= 1.0 - saltWorldMaskK;
  #endif
  #ifdef USE_SHEEN
    material.sheenColor *= 1.0 - saltWorldMaskK;
  #endif
  #ifdef USE_IRIDESCENCE
    material.iridescence *= 1.0 - saltWorldMaskK;
  #endif
  #ifdef PHONG
    material.specularColor *= 1.0 - 0.9 * saltWorldMaskK;
  #endif
}
`;

// Final radiance, linear and before tone mapping. Irradiance is estimated as
// outgoing luminance over the albedo actually lit, so whiteout keeps a faint,
// light-level independent trace of form, and unlit plaster keeps baked light.
const RADIANCE = (position, lit) => /* glsl */`
{
  float saltMaskK = saltWorldMaskWeight( ${position} );
  if ( saltMaskK > 0.0 ) {
    const vec3 saltMaskY = vec3( 0.2126, 0.7152, 0.0722 );
    float saltMaskMode = saltWorldMaskShape.w;
    float saltMaskL = max( dot( outgoingLight, saltMaskY ), 0.0 );
    float saltMaskE = saltMaskL / max( dot( diffuseColor.rgb, saltMaskY ), 0.02 );
    vec3 saltMaskT;
    if ( saltMaskMode < 0.5 ) {
      // Luminance drain with a gentle contrast lift around mid grey in log
      // space, capped so highlights rise by at most 15 percent.
      float saltMaskC = 0.18 * pow( max( saltMaskL, 1e-6 ) / 0.18, 1.1 );
      saltMaskT = vec3( min( saltMaskC, saltMaskL * 1.15 ) );
    } else if ( saltMaskMode < 1.5 ) {
      saltMaskT = ${lit ? 'outgoingLight' : 'saltWorldMaskColor * saltMaskE'};
    } else if ( saltMaskMode < 2.5 ) {
      float saltMaskS = saltMaskE / ( saltMaskE + 0.35 );
      saltMaskT = saltWorldMaskColor * saltWorldMaskLevel.y * ( 0.8 + 0.2 * saltMaskS );
    } else {
      // Ink wash: Reinhard to 0..1 around mid grey, a steep tone curve, then a
      // half-strength pull towards four wash tones of warm black on paper.
      float saltMaskV = smoothstep( 0.2, 0.72, saltMaskL / ( saltMaskL + 0.18 ) );
      saltMaskV = mix( saltMaskV, floor( saltMaskV * 3.0 + 0.5 ) / 3.0, 0.45 );
      saltMaskT = mix( vec3( 0.012, 0.011, 0.01 ), saltWorldMaskColor * ( saltWorldMaskLevel.y * 0.92 ), saltMaskV );
    }
    outgoingLight = mix( outgoingLight, saltMaskT, saltMaskK );
  }
}
`;

const NO_COLOR = m => m.isShaderMaterial || m.isMeshDepthMaterial || m.isMeshDistanceMaterial ||
  m.isMeshNormalMaterial || m.isShadowMaterial;

const finite = (v, what) => {
  if (typeof v !== 'number' || !Number.isFinite(v)) throw RangeError(`applyWorldMask: ${what} must be a finite number`);
  return v;
};

function vectorOf(v, out, what) {
  const x = Array.isArray(v) ? v[0] : v?.x, y = Array.isArray(v) ? v[1] : v?.y, z = Array.isArray(v) ? v[2] : v?.z;
  if (![x, y, z].every(n => typeof n === 'number' && Number.isFinite(n))) {
    throw TypeError(`applyWorldMask: ${what} must be [x, y, z] or a Vector3 with finite values`);
  }
  return out.set(x, y, z);
}

const flagged = node => node?.userData?.keepColor === true || node?.userData?.noWorldMask === true;

class WorldMaskHandle {
  #mode; #radius; #feather; #hooks = new Map(); #keep = new Set(); #disposed = false; #effect; #exempt;

  constructor({ mode, amount, origin, radius, feather, invert, color, whiteLevel, exempt }) {
    if (exempt != null && typeof exempt !== 'function') throw TypeError('applyWorldMask: exempt must be a function (object, material) => boolean');
    this.#exempt = exempt ?? null;
    this.uniforms = Object.freeze({
      saltWorldMaskOrigin: { value: new Vector3() },
      saltWorldMaskShape: { value: new Vector4(-1, 2, 0, 0) },
      saltWorldMaskColor: { value: new Color() },
      saltWorldMaskLevel: { value: new Vector2(0, 3) }
    });
    this.mode = mode;
    this.color = color ?? MODE_COLOR[this.#mode];
    this.amount = amount;
    this.origin = origin;
    this.radius = radius;
    this.feather = feather;
    this.invert = invert;
    this.whiteLevel = whiteLevel;
    const u = this.uniforms;
    // One effect function per handle: its trial run happens once per material
    // type, and every hooked material shares the same uniform objects.
    this.#effect = patch => {
      const lit = LIGHT_CHUNKS.find(chunk => patch.has('fragment', chunk));
      const view = patch.has('fragment', 'varying vec3 vViewPosition;') || VIEW_CHUNKS.some(chunk => patch.has('fragment', chunk));
      const position = view ? '( cameraPosition - vViewPosition * mat3( viewMatrix ) )' : 'vSaltWorldMaskPos';
      patch.uniforms(u).fragment('common', PARS + (view ? '' : 'varying vec3 vSaltWorldMaskPos;\n'));
      if (!view) {
        // mvPosition is the final view space position in every built-in
        // vertex shader, sprites included. A rigid view matrix inverts as
        // its transpose, so the world position costs one mat3 product.
        patch.vertex('common', 'varying vec3 vSaltWorldMaskPos;')
          .vertex('fog_vertex', 'vSaltWorldMaskPos = cameraPosition + mvPosition.xyz * mat3( viewMatrix );');
      }
      if (lit) {
        const lobeAnchor = patch.has('fragment', 'saltLitTint') ? 'saltLitTint' : 'lights_fragment_begin';
        patch.fragment(lit, SURFACE(position), 'before').fragment(lobeAnchor, LOBES, 'before');
      }
      patch.fragment('opaque_fragment', RADIANCE(position, !!lit), 'before');
    };
  }

  get mode() { return this.#mode; }
  set mode(v) {
    if (!Object.hasOwn(MODE_INDEX, v)) throw RangeError(`applyWorldMask: unknown mode "${v}". Allowed: ${WORLD_MASK_MODES.join(', ')}`);
    const before = this.#mode;
    this.#mode = v;
    this.uniforms.saltWorldMaskShape.value.w = MODE_INDEX[v];
    // A colour still at the previous mode's default follows the new mode.
    const c = this.uniforms.saltWorldMaskColor.value;
    if (before && c.getHex() === new Color(MODE_COLOR[before]).getHex()) c.set(MODE_COLOR[v]);
  }

  get amount() { return this.uniforms.saltWorldMaskLevel.value.x; }
  set amount(v) { this.uniforms.saltWorldMaskLevel.value.x = Math.min(1, Math.max(0, finite(v, 'amount'))); }

  get radius() { return this.#radius; }
  set radius(v) {
    if (v !== Infinity) finite(v, 'radius');
    if (v < 0) throw RangeError('applyWorldMask: radius must be >= 0 or Infinity');
    this.#radius = v;
    this.uniforms.saltWorldMaskShape.value.x = v === Infinity ? -1 : v;
  }

  get feather() { return this.#feather; }
  set feather(v) {
    if (finite(v, 'feather') <= 0) throw RangeError('applyWorldMask: feather must be > 0');
    this.#feather = v;
    this.uniforms.saltWorldMaskShape.value.y = v;
  }

  get invert() { return this.uniforms.saltWorldMaskShape.value.z > 0.5; }
  set invert(v) { this.uniforms.saltWorldMaskShape.value.z = v ? 1 : 0; }

  get origin() { return this.uniforms.saltWorldMaskOrigin.value; }
  set origin(v) { vectorOf(v, this.uniforms.saltWorldMaskOrigin.value, 'origin'); }

  get color() { return this.uniforms.saltWorldMaskColor.value; }
  set color(v) {
    if (v == null) throw TypeError('applyWorldMask: color must be a Three.js colour value');
    this.uniforms.saltWorldMaskColor.value.set(v);
  }

  get whiteLevel() { return this.uniforms.saltWorldMaskLevel.value.y; }
  set whiteLevel(v) {
    if (finite(v, 'whiteLevel') <= 0) throw RangeError('applyWorldMask: whiteLevel must be > 0');
    this.uniforms.saltWorldMaskLevel.value.y = v;
  }

  /** Materials currently masked by this handle. */
  get count() {
    let n = 0;
    for (const hook of this.#hooks.values()) if (hook.active) n++;
    return n;
  }

  get disposed() { return this.#disposed; }

  /** Mask more objects or materials, with the same exemption rules. */
  apply(target) {
    if (this.#disposed) throw Error('applyWorldMask: this mask was disposed');
    const pairs = [];
    const visit = (node, owner, held) => {
      if (Array.isArray(node)) { for (const item of node) visit(item, owner, held); return; }
      if (node?.isMaterial) {
        pairs.push([owner, node, held || flagged(node)]);
        return;
      }
      if (!node?.isObject3D) throw TypeError('applyWorldMask: target must be an Object3D, a Material or an array of them');
      // Exemption reaches down from any ancestor, also above the target.
      let keep = held;
      for (let p = node; !keep && p; p = p.parent) keep = flagged(p);
      const stack = [[node, keep]];
      while (stack.length) {
        const [obj, inherited] = stack.pop();
        const own = inherited || flagged(obj);
        const mats = obj.material == null ? [] : Array.isArray(obj.material) ? obj.material : [obj.material];
        for (const m of mats) if (m?.isMaterial) pairs.push([obj, m, own || flagged(m)]);
        for (const child of obj.children) stack.push([child, own]);
      }
    };
    visit(target, null, false);
    // Exempt wins: a material shared with any exempt object keeps its colour.
    for (const [obj, m, keep] of pairs) {
      if (!keep && this.#exempt?.(obj, m) !== true) continue;
      this.#keep.add(m);
      const hook = this.#hooks.get(m);
      if (hook?.active) hook.remove();
      this.#hooks.delete(m);
    }
    for (const [, m] of pairs) {
      if (this.#keep.has(m) || NO_COLOR(m)) continue;
      const old = this.#hooks.get(m);
      if (old?.active) continue;
      this.#hooks.set(m, hookMaterial(m, ID, this.#effect));
    }
    return this;
  }

  /** Remove the hooks this handle installed. Materials recompile without the mask. */
  dispose() {
    if (this.#disposed) return;
    this.#disposed = true;
    for (const hook of this.#hooks.values()) if (hook.active) hook.remove();
    this.#hooks.clear();
    this.#keep.clear();
  }
}

/**
 * Drain colour across the world, or inside or outside a soft sphere, with zero extra passes and zero texture units.
 * Finite radius: invert false masks INSIDE the sphere (a spreading drain or reveal), invert true masks OUTSIDE it
 * (a safe, coloured interior in a grey world). radius Infinity masks everywhere and ignores invert.
 */
export function applyWorldMask(target, {
  mode = 'desaturate', amount = 0, origin = [0, 0, 0], radius = Infinity, feather = 2, invert = false,
  color = null, whiteLevel = 3, exempt = null
} = {}) {
  const handle = new WorldMaskHandle({ mode, amount, origin, radius, feather, invert, color, whiteLevel, exempt });
  return handle.apply(target);
}
