// Depth, normal and velocity prepass of photoreal30. Salt's own code.
//
// One scene draw before the main pass writes the opaque depth into a depth
// texture the main target shares, plus two small images:
//   normal    RGBA8. Octahedral view-space normal in 12 + 12 bits (RGB), the
//             roughness in 6 bits and a material class in 2 bits (A).
//   velocity  RG16F. Screen-uv motion of movers, current minus previous.
//             Static surfaces write 0, which means "reproject with the depth".
// The main pass then draws the prepassed materials with depthFunc EQUAL and
// without depth writes, so no opaque fragment is shaded twice.
//
// Depth parity. The prepass material of a mesh inherits from its main material
// (Object.create), runs the same onBeforeCompile hooks and therefore the same
// vertex code: skinning, morphs, instancing, batching, displacement and alpha
// test are byte-identical. Both programs declare invariant gl_Position, both
// passes use the same camera, the same jitter, the same frozen world matrices
// and the same viewport. Anything that cannot match is excluded with a reason
// (userData.saltPrepass on the material records it) and draws as before with
// LEQUAL. A material is EQUAL only when every object that uses it this frame
// was prepassed. A frame with a visible transmissive object keeps LEQUAL and
// depth writes in the main pass: Three's transmission pass redraws the opaque
// objects into its own cleared depth buffer, where EQUAL would drop them.
//
// Cost. A frame without a single prepassed object draws nothing (drawn false,
// the main pass clears its own depth). A frame without movers writes only the
// normal image: the velocity image already holds zeros, so it is neither
// cleared nor written.
//
// Nothing here allocates per frame once every material and mover was seen.

import {
  WebGLRenderTarget, DepthTexture, DepthFormat, UnsignedIntType, UnsignedByteType, HalfFloatType,
  RGBAFormat, RGFormat, NearestFilter, Material, MeshBasicMaterial, Matrix4, Frustum, Color, MathUtils, Vector2,
  NoBlending, NormalBlending, LessEqualDepth, EqualDepth
} from 'three';
import { frontToBack } from './runtime.js';
import { hookMaterial, materialHooks, previewMaterial } from './material-hooks.js';
import { viewTarget } from './view-rect.js';

/** Material classes in the 2-bit field of the normal image. */
export const PREPASS_CLASS = Object.freeze({ dielectric: 0, metal: 1, foliage: 2, actor: 3, skin: 3 });
/** Built-in material types the prepass can mirror. Everything else is excluded. */
export const PREPASS_TYPES = Object.freeze(['MeshStandardMaterial', 'MeshPhysicalMaterial', 'MeshLambertMaterial',
  'MeshPhongMaterial', 'MeshToonMaterial']);
const TYPES = new Set(PREPASS_TYPES);
const PBR = new Set(['MeshStandardMaterial', 'MeshPhysicalMaterial']);
const INVARIANT = 'salt-invariant';
const VERSION = 'salt-prepass-v1';
// Objects on this layer draw after a depth copy (lens.js SOFT_LAYER). The prepass skips them.
const SOFT_BIT = 1 << 30;
// The prepass fragment ends where lighting begins. The first anchor found is the cut.
const CUTS = ['#include <emissivemap_fragment>', '#include <lights_physical_fragment>', '#include <lights_lambert_fragment>',
  '#include <lights_phong_fragment>', '#include <lights_toon_fragment>'];

/** GLSL to decode the normal image: saltUnpackNormal(texel) returns the view-space normal, roughness and class. */
export const PREPASS_GLSL = `
#ifndef SALT_PREPASS_GLSL
#define SALT_PREPASS_GLSL
vec3 saltOctDecode(vec2 e){
  e=e*2.-1.;
  vec3 n=vec3(e,1.-abs(e.x)-abs(e.y));
  float t=max(-n.z,0.);
  n.x+=n.x>=0.?-t:t;n.y+=n.y>=0.?-t:t;
  return normalize(n);
}
vec2 saltOctOf(vec4 texel){
  vec4 b=floor(texel*255.+.5);
  return vec2(b.r*16.+floor(b.g/16.),mod(b.g,16.)*256.+b.b)/4095.;
}
// xyz: view-space normal, w: roughness. Class: saltClassOf(texel).
vec4 saltUnpackNormal(vec4 texel){
  float a=floor(texel.a*255.+.5);
  return vec4(saltOctDecode(saltOctOf(texel)),floor(a/4.)/63.);
}
float saltClassOf(vec4 texel){return mod(floor(texel.a*255.+.5),4.);}
#endif
`;

const FRAGMENT_HEAD = `
vec2 saltOctEncode(vec3 n){
  n/=max(abs(n.x)+abs(n.y)+abs(n.z),1.e-6);
  vec2 p=n.xy;
  if(n.z<0.)p=(1.-abs(p.yx))*vec2(p.x>=0.?1.:-1.,p.y>=0.?1.:-1.);
  return p*.5+.5;
}
vec4 saltPackNormal(vec3 n,float rough,float cls){
  vec2 o=floor(clamp(saltOctEncode(n),0.,1.)*4095.+.5);
  return vec4(floor(o.x/16.),mod(o.x,16.)*16.+floor(o.y/256.),mod(o.y,256.),floor(clamp(rough,0.,1.)*63.+.5)*4.+cls)/255.;
}
uniform float saltRough,saltClass;
`;

/** Pack a unit view-space normal, roughness and class into four bytes exactly like the prepass shader. */
export function packNormal(x, y, z, rough = 1, cls = 0) {
  const s = Math.abs(x) + Math.abs(y) + Math.abs(z) || 1;
  let px = x / s, py = y / s;
  if (z / s < 0) {
    const ax = (1 - Math.abs(py)) * (px >= 0 ? 1 : -1), ay = (1 - Math.abs(px)) * (py >= 0 ? 1 : -1);
    px = ax; py = ay;
  }
  const clamp01 = v => Math.min(1, Math.max(0, v));
  const ox = Math.floor(clamp01(px * 0.5 + 0.5) * 4095 + 0.5), oy = Math.floor(clamp01(py * 0.5 + 0.5) * 4095 + 0.5);
  return [ox >> 4, ((ox & 15) << 4) | (oy >> 8), oy & 255, (Math.floor(clamp01(rough) * 63 + 0.5) << 2) | (cls & 3)];
}

/** Decode four bytes of the normal image: { x, y, z, rough, cls }. */
export function unpackNormal(bytes) {
  const [r, g, b, a] = bytes;
  const ox = (r << 4) | (g >> 4), oy = ((g & 15) << 8) | b;
  let ex = ox / 4095 * 2 - 1, ey = oy / 4095 * 2 - 1;
  const z = 1 - Math.abs(ex) - Math.abs(ey), t = Math.max(-z, 0);
  ex += ex >= 0 ? -t : t; ey += ey >= 0 ? -t : t;
  const l = Math.hypot(ex, ey, z) || 1;
  return { x: ex / l, y: ey / l, z: z / l, rough: (a >> 2) / 63, cls: a & 3 };
}

/**
 * Why a material cannot be prepassed, or null when it can. Checks the live state, so a
 * material that turns transparent for a fade drops out of the prepass in the same frame.
 */
export function prepassReason(material) {
  if (!material?.isMaterial) return 'not-a-material';
  if (material.isShaderMaterial) return 'shader-material';
  if (!TYPES.has(material.type)) return 'unsupported-type';
  if (material.visible === false) return 'invisible';
  if (material.transparent) return 'transparent';
  if (material.transmission > 0) return 'transmission';
  if (material.alphaHash) return 'alpha-hash';
  if (material.alphaToCoverage) return 'alpha-to-coverage';
  if (material.depthWrite === false) return 'no-depth-write';
  if (material.depthTest === false) return 'no-depth-test';
  if (material.colorWrite === false) return 'no-color-write';
  if (material.stencilWrite === true) return 'stencil-write';
  if (material.wireframe) return 'wireframe';
  if (material.depthFunc !== LessEqualDepth) return 'depth-func';
  if (material.blending !== NormalBlending && material.blending !== NoBlending) return 'blending';
  const data = material.userData;
  if (data?.saltPrepass === false) return 'opt-out';
  if (data?.saltSky) return 'sky';
  return null;
}

/** Why one object cannot be prepassed, or null. Its materials are checked separately. */
export function prepassObjectReason(object) {
  if (!object?.isMesh) return 'not-a-mesh';
  if (object.userData?.saltPrepass === false) return 'opt-out';
  if (object.userData?.saltSky) return 'sky';
  if ((object.layers.mask & SOFT_BIT) !== 0) return 'soft-layer';
  return null;
}

function classOf(material) {
  const named = material.userData?.saltClass;
  if (typeof named === 'string' && Object.hasOwn(PREPASS_CLASS, named)) return PREPASS_CLASS[named];
  if (Number.isInteger(named) && named >= 0 && named <= 3) return named;
  // An ARM material keeps metalness 1 for its .b channel (or for a detached map): the per-pixel
  // metalnessFactor >= .5 test in the prepass decides, not the material-wide value.
  if (material.userData?.saltArmMap || material.userData?.saltUnits?.['salt-arm']) return 0;
  return material.isMeshStandardMaterial && !material.metalnessMap && material.metalness >= 0.5 ? 1 : 0;
}

function roughOf(material) {
  if (material.isMeshPhongMaterial) return Math.sqrt(2 / (Math.max(0, material.shininess) + 2));
  if (material.isMeshStandardMaterial) return material.roughness;
  return 1;
}

// Cut the fragment shader where lighting begins and write the prepass outputs instead.
// Returns null when the text has no cut or a hook discards or writes depth after it.
function cutFragment(text, pbr, velocity) {
  let at = -1;
  for (const anchor of CUTS) if ((at = text.indexOf(anchor)) >= 0) break;
  if (at < 0) return null;
  if (/\b(?:discard|gl_FragDepth|gl_FragDepthEXT)\b/.test(text.slice(at))) return null;
  const head = text.indexOf('void main');
  if (head < 0 || head > at) return null;
  const write = `
  #ifdef SALT_PREPASS_PBR
  float saltR=roughnessFactor,saltK=saltClass<.5&&metalnessFactor>=.5?1.:saltClass;
  #else
  float saltR=saltRough,saltK=saltClass;
  #endif
  gl_FragColor=saltPackNormal(normal,saltR,saltK);
  #ifdef SALT_PREPASS_VELOCITY
  #ifdef SALT_PREPASS_MOVER
  // A vertex behind either camera plane has no screen motion: write 0, never NaN or Inf.
  saltVelocity=saltCur.w>1.e-5&&saltPrev.w>1.e-5?vec4(clamp((saltCur.xy/saltCur.w-saltPrev.xy/saltPrev.w)*.5,-8.,8.),0.,0.):vec4(0.);
  #else
  saltVelocity=vec4(0.);
  #endif
  #endif
}
`;
  const defs = (pbr ? '#define SALT_PREPASS_PBR\n' : '') + (velocity ? '#define SALT_PREPASS_VELOCITY\nlayout(location = 1) out highp vec4 saltVelocity;\n' : '');
  return defs + text.slice(0, head) + FRAGMENT_HEAD + text.slice(head, at) + write;
}

const VERTEX_HEAD = `
#ifdef SALT_PREPASS_MOVER
uniform mat4 saltPrevModel,saltPrevViewProj,saltViewProjNow;
varying vec4 saltCur,saltPrev;
#endif
`;
const VERTEX_MOTION = `
#ifdef SALT_PREPASS_MOVER
  vec4 saltLocal=vec4(transformed,1.);
  #ifdef USE_BATCHING
  saltLocal=batchingMatrix*saltLocal;
  #endif
  #ifdef USE_INSTANCING
  saltLocal=instanceMatrix*saltLocal;
  #endif
  saltCur=saltViewProjNow*(modelMatrix*saltLocal);
  saltPrev=saltPrevViewProj*(saltPrevModel*saltLocal);
#endif
`;
const FRAGMENT_MOVER = `
#ifdef SALT_PREPASS_MOVER
varying vec4 saltCur,saltPrev;
#endif
`;

// Patch a compiled main shader into the prepass shader. Throws only for text a CPU trial already refused.
function patchShader(shader, pbr, velocity, mover) {
  const flag = mover && velocity ? '#define SALT_PREPASS_MOVER\n' : '';
  let vs = shader.vertexShader;
  if (!vs.includes('invariant gl_Position')) vs = vs.replace('#include <common>', 'invariant gl_Position;\n#include <common>');
  vs = vs.replace('#include <common>', `#include <common>\n${VERTEX_HEAD}`)
    .replace('#include <project_vertex>', `#include <project_vertex>\n${VERTEX_MOTION}`);
  const fs = cutFragment(shader.fragmentShader, pbr, velocity);
  if (fs === null) throw Error('Salt prepass: the fragment shader has no cut point. Mark the material userData.saltPrepass = false.');
  shader.vertexShader = flag + vs;
  shader.fragmentShader = flag + fs.replace('void main', `${FRAGMENT_MOVER}void main`);
}

// A prepass material: the main material seen through Object.create, with its own identity, its own
// listeners and a compile step that runs the main hooks first. Three keeps program state per material
// object, so the main material is never touched.
function makeVariant(source, pbr, velocity, mover, uniforms) {
  const v = Object.create(source);
  const id = new Material().id;
  const compile = function (shader, renderer) {
    source.onBeforeCompile.call(this, shader, renderer);
    for (const name of Object.keys(uniforms)) shader.uniforms[name] = uniforms[name];
    patchShader(shader, pbr, velocity, mover);
  };
  const suffix = `|${VERSION}${velocity ? 'v' : ''}${mover && velocity ? 'm' : ''}`;
  const data = (value, writable = true) => ({ value, writable, configurable: true, enumerable: false });
  Object.defineProperties(v, {
    id: { value: id }, uuid: data(MathUtils.generateUUID()), _listeners: data(undefined),
    onBeforeCompile: data(compile), customProgramCacheKey: data(() => source.customProgramCacheKey() + suffix),
    transparent: data(false), blending: data(NoBlending), depthTest: data(true), depthWrite: data(true),
    depthFunc: data(LessEqualDepth), colorWrite: data(true), alphaToCoverage: data(false),
    isSaltPrepass: data(true, false), saltSource: data(source, false), saltMover: data(mover && velocity, false)
  });
  return v;
}

const SKIP = /* @__PURE__ */ new MeshBasicMaterial({ visible: false, name: 'Salt prepass skip' });
// Draw buffers of the prepass target: normal only, and normal plus velocity (gl.COLOR_ATTACHMENT0 + i).
const ONE_BUFFER = [0x8CE0], TWO_BUFFERS = [0x8CE0, 0x8CE1];

/**
 * The prepass. createPrepass() builds one; a LensPass builds its own with lens.setPrepass(true).
 * The depth texture is shared with the main target when options.depthTexture is given.
 */
export class Prepass {
  constructor(renderer, { normals = true, velocity = true, size = null, depthTexture = null, sort = frontToBack } = {}) {
    if (!renderer?.isWebGLRenderer && !renderer?.getContext) throw TypeError('createPrepass expects a WebGLRenderer');
    if (depthTexture !== null && !depthTexture?.isDepthTexture) throw TypeError('Expected a DepthTexture to share');
    this.renderer = renderer;
    const floats = !!renderer.extensions?.has?.('EXT_color_buffer_float');
    /** Velocity needs a renderable RG16F image (EXT_color_buffer_float). Without it velocityTexture is null. */
    this.velocity = !!velocity && floats;
    this.normals = true;
    this.reason = velocity && !floats ? 'velocity needs EXT_color_buffer_float' : null;
    const s = size ?? renderer.getDrawingBufferSize?.(new Vector2()) ?? { x: 1, y: 1 };
    const w = Math.max(1, s.x | 0), h = Math.max(1, s.y | 0);
    this.target = new WebGLRenderTarget(w, h, {
      count: this.velocity ? 2 : 1, depthBuffer: true, stencilBuffer: false, type: UnsignedByteType, format: RGBAFormat,
      minFilter: NearestFilter, magFilter: NearestFilter, generateMipmaps: false
    });
    const [normal, motion] = this.target.textures;
    normal.name = 'Salt prepass normal';
    if (motion) {
      motion.name = 'Salt prepass velocity';
      motion.type = HalfFloatType; motion.format = RGFormat;
      motion.minFilter = motion.magFilter = NearestFilter;
    }
    this.ownsDepth = !depthTexture;
    const depth = depthTexture ?? new DepthTexture(w, h, UnsignedIntType);
    if (this.ownsDepth) { depth.format = DepthFormat; depth.minFilter = depth.magFilter = NearestFilter; }
    this.target.depthTexture = depth;
    /** Opaque sort of the prepass draw (front to back). The main pass gets mainSort back. */
    this.sort = sort;
    /** Opaque sort to restore after the prepass. null is Three's default. */
    this.mainSort = null;
    /**
     * Opaque sort of the main pass while it draws EQUAL: null is Three's default, which orders by
     * material. EQUAL has no overdraw left to save, so fewer program changes win.
     */
    this.equalSort = null;
    /** false skips the draw: render() then leaves drawn false and the main pass must clear its own depth. */
    this.enabled = true;
    /** true when the last render() wrote depth for the main pass to test EQUAL against. */
    this.drawn = false;
    this.frame = 0;
    this._materials = new Map(); // material -> state
    this._objects = new Map();   // object -> mover record
    // Per-frame lists keep their storage: a count marks the used part (length = 0 would free it).
    this._touched = []; this._nTouched = 0; // material states of this frame
    this._swapped = []; this._nSwapped = 0; // object, original material, ... of this frame
    this._seen = []; this._nSeen = 0;       // mover records of this frame
    this._equal = [];            // materials drawn EQUAL in the main pass (exact length)
    this._mainOn = false;
    this._clear = new Color();
    this._vpNow = new Matrix4(); this._vpPrev = new Matrix4();
    this._frustum = new Frustum(); this._vpCull = new Matrix4(); this._hasFrustum = false;
    this._shared = { saltPrevViewProj: { value: this._vpPrev }, saltViewProjNow: { value: this._vpNow } };
    this._hooks = [];
    this._layers = 0;
    this._camera = null;
    /** true when the last render() saw a visible transmissive object: the main pass then keeps LEQUAL. */
    this.transmission = false;
    // The velocity image holds non-zero texels (a mover was drawn, or the view changed).
    this._velocityDirty = true;
    this._onDispose = event => this._forget(event.target);
    this._cutOne = rec => { rec.prev.copy(rec.object.matrixWorld); };
    this._pruneOne = (rec, object) => {
      if (this.frame - rec.seen < 1024) return;
      this._release(rec);
      this._objects.delete(object);
    };
    this.stats = { frame: 0, objects: 0, excluded: 0, equal: 0, leq: 0, movers: 0, approximate: 0, variants: 0, buffers: 0, reasons: {} };
    this._visit = object => this._collect(object);
    this.view = { x: w, y: h };
  }

  get depthTexture() { return this.target.depthTexture; }
  get normalTexture() { return this.target.textures[0]; }
  get velocityTexture() { return this.velocity ? this.target.textures[1] : null; }
  get width() { return this.target.width; }
  get height() { return this.target.height; }

  /** Allocate at w x h. Must match the main target when the depth texture is shared. Resets the view. */
  resize(w, h) {
    if (!(Number.isInteger(w) && w > 0 && Number.isInteger(h) && h > 0)) throw RangeError('Bad prepass size');
    this.target.setSize(w, h);
    // setSize gave the target its full viewport and scissor back; the scissor test goes off with them.
    this.target.scissorTest = false;
    this.view.x = w; this.view.y = h;
    this._velocityDirty = true;
    return this;
  }

  /** Render into the lower left w x h corner without reallocation (subrect resolution). */
  setView(w, h) {
    const t = this.target;
    w = Math.min(Math.max(1, w | 0), t.width); h = Math.min(Math.max(1, h | 0), t.height);
    if (w !== this.view.x || h !== this.view.y) this._velocityDirty = true;
    this.view.x = w; this.view.y = h;
    viewTarget(t, w / t.width, h / t.height);
    return this;
  }

  /**
   * Camera cut: every known object starts from its current world matrix, so the next frame
   * writes no velocity across the cut. LensPass.cut() calls it.
   */
  cut() {
    this._objects.forEach(this._cutOne);
    // The frame after a cut writes both buffers once, so no velocity from before the cut survives.
    this._velocityDirty = true;
    return this;
  }

  /** Same as setView, under the subrect name of the frame core. */
  setSubrect(w, h) { return this.setView(w, h); }

  _state(material) {
    let ms = this._materials.get(material);
    if (!ms) {
      ms = {
        material, variant: null, warm: null, warmUser: null, warmUniforms: null, hook: null, version: -1, reason: null, trial: null, used: -1, blocked: -1, touched: -1,
        pbr: PBR.has(material.type), uniforms: { saltRough: { value: 1 }, saltClass: { value: 0 } }
      };
      this._materials.set(material, ms);
      material.addEventListener('dispose', this._onDispose);
    }
    return ms;
  }

  // A tracked material was disposed: drop its variants, its invariant hook and its state.
  _forget(material) {
    const ms = this._materials.get(material);
    if (!ms) return;
    material.removeEventListener('dispose', this._onDispose);
    this._objects.forEach(rec => { if (rec.variant?.saltSource === material) this._release(rec); });
    ms.variant?.dispose(); ms.warm?.dispose();
    if (ms.hook) {
      const i = this._hooks.indexOf(ms.hook);
      if (i >= 0) this._hooks.splice(i, 1);
      ms.hook.remove();
    }
    const at = this._equal.indexOf(material);
    if (at >= 0) {
      if (this._mainOn) { material.depthFunc = LessEqualDepth; material.depthWrite = true; }
      this._equal.splice(at, 1);
    }
    this._materials.delete(material);
  }

  // The live reason of a material this frame, with a CPU trial of its shader text on each version.
  _reason(ms) {
    const m = ms.material;
    const live = prepassReason(m);
    if (live) return live;
    if (ms.version !== m.version || ms.trial === null) {
      ms.version = m.version;
      ms.trial = this._trial(m);
      if (!ms.trial) {
        if (!materialHooks(m).includes(INVARIANT)) {
          ms.hook = hookMaterial(m, INVARIANT, p => p.vertex('common', 'invariant gl_Position;', 'before'));
          this._hooks.push(ms.hook);
          ms.version = m.version;
        }
        ms.uniforms.saltRough.value = roughOf(m);
        ms.uniforms.saltClass.value = classOf(m);
      }
    }
    return ms.trial || null;
  }

  // Run the material's hooks on Three's stock source and check the cut. '' when it passes.
  _trial(material) {
    let shader;
    try { shader = previewMaterial(material); } catch { return 'unverifiable-hooks'; }
    if (!shader.vertexShader.includes('#include <project_vertex>') || !shader.vertexShader.includes('#include <common>')) return 'no-vertex-anchor';
    return cutFragment(shader.fragmentShader, PBR.has(material.type), this.velocity) === null ? 'late-discard-or-no-cut' : '';
  }

  _variant(ms) {
    if (!ms.variant) { ms.variant = makeVariant(ms.material, ms.pbr, this.velocity, false, ms.uniforms); this.stats.variants++; }
    return ms.variant;
  }

  _mover(ms, rec) {
    if (rec.variant && rec.variant.saltSource === ms.material) return rec.variant;
    this._release(rec);
    // The first mover of a material takes the warm variant, so its program is already linked.
    if (ms.warm && ms.warmUser === null) {
      ms.warmUser = rec; rec.warm = ms;
      ms.warmUniforms.saltPrevModel.value = rec.prev;
      rec.variant = ms.warm;
    } else {
      const uniforms = { ...ms.uniforms, ...this._shared, saltPrevModel: { value: rec.prev } };
      rec.variant = makeVariant(ms.material, ms.pbr, this.velocity, true, uniforms);
      this.stats.variants++;
    }
    return rec.variant;
  }

  // Give a record's mover variant back: the warm one returns to its material, others are disposed.
  _release(rec) {
    if (rec.warm) { rec.warm.warmUser = null; rec.warm = null; }
    else rec.variant?.dispose();
    rec.variant = null;
  }

  // Classify one object and swap in its prepass material. No allocation for a known object.
  _collect(o) {
    // Three switches LOD levels inside render(). Switch them here first: traverseVisible visits the
    // children after this call, so the level Three will draw is the one that gets swapped.
    if (o.isLOD) { if (o.autoUpdate) o.update(this._camera); return; }
    if (!(o.isMesh || o.isPoints || o.isLine || o.isSprite)) return;
    const m = o.material;
    if (!m || (o.layers.mask & this._layers) === 0) return;
    // Skip objects strictly outside the camera frustum so off-screen bobbing movers never force 2-MRT velocity writes
    // or spawn unused mover material variants, and off-screen glass never disables EqualDepth for the whole frame.
    if (this._hasFrustum && o.frustumCulled && o.geometry && !o.isSkinnedMesh && !o.isSprite) {
      if (!this._frustum.intersectsObject(o)) return;
    }
    if (!this.transmission) this._transmissive(m);
    const frame = this.frame, objectReason = prepassObjectReason(o), list = this._swapped;
    if (Array.isArray(m)) {
      let rec = this._objects.get(o);
      if (!rec) this._objects.set(o, rec = this._record(o));
      if (rec.sources.length !== m.length) { rec.sources = m.slice(); rec.array = m.slice(); }
      let any = false;
      for (let i = 0; i < m.length; i++) {
        const item = m[i];
        rec.sources[i] = item;
        if (!item) { rec.array[i] = item; continue; }
        const ms = this._touch(item);
        const reason = objectReason ?? this._reason(ms);
        if (reason) { rec.array[i] = SKIP; ms.blocked = frame; this._count(reason); }
        else { rec.array[i] = this._pick(ms, rec, o, true); ms.used = frame; any = true; }
      }
      if (any) this.stats.objects++; else this.stats.excluded++;
      list[this._nSwapped++] = o; list[this._nSwapped++] = m; o.material = rec.array;
      return;
    }
    const ms = this._touch(m);
    const reason = objectReason ?? this._reason(ms);
    list[this._nSwapped++] = o; list[this._nSwapped++] = m;
    if (reason) { o.material = SKIP; ms.blocked = frame; this.stats.excluded++; this._count(reason); return; }
    let rec = this._objects.get(o);
    if (!rec) this._objects.set(o, rec = this._record(o));
    o.material = this._pick(ms, rec, o, false);
    ms.used = frame;
    this.stats.objects++;
  }

  _transmissive(m) {
    if (Array.isArray(m)) { for (let i = 0; i < m.length; i++) if (m[i]?.visible !== false && m[i]?.transmission > 0) { this.transmission = true; return; } }
    else if (m.visible !== false && m.transmission > 0) this.transmission = true;
  }

  _record(o) {
    return { object: o, prev: o.matrixWorld.clone(), variant: null, warm: null, moving: false, seen: -1, sources: [], array: [] };
  }

  _touch(material) {
    const ms = this._state(material);
    if (ms.touched !== this.frame) { ms.touched = this.frame; this._touched[this._nTouched++] = ms; }
    return ms;
  }

  _count(reason) {
    const r = this.stats.reasons;
    r[reason] = (r[reason] ?? 0) + 1;
  }

  // Static surfaces share one variant per material. A mover (moved since the last frame, or
  // userData.saltMover) gets its own, because Three uploads material uniforms per material.
  // A mesh with several materials writes velocity 0 (approximate): one record holds one variant.
  _pick(ms, rec, o, multi) {
    if (rec.seen !== this.frame) {
      rec.seen = this.frame; this._seen[this._nSeen++] = rec;
      rec.moving = this.velocity && (o.userData?.saltMover === true || !rec.prev.equals(o.matrixWorld));
      if (rec.moving) {
        this.stats.movers++;
        if (multi || o.isSkinnedMesh || o.morphTargetInfluences?.length) this.stats.approximate++;
      }
    }
    return rec.moving && !multi ? this._mover(ms, rec) : this._variant(ms);
  }

  /**
   * Draw the prepass. now and prev are the unjittered view-projection matrices of this and the
   * last frame (velocity); without them the camera's matrices are used and velocity is 0 for statics.
   * The scene's world matrices must be current; LensPass freezes them for both passes.
   */
  render(scene, camera, now = null, prev = null) {
    const r = this.renderer;
    this.frame++;
    const stats = this.stats;
    stats.frame = this.frame; stats.objects = stats.excluded = stats.movers = stats.approximate = 0;
    for (const key in stats.reasons) stats.reasons[key] = 0;
    this.drawn = false; this.transmission = false; stats.buffers = 0;
    // An override material replaces every object's material, the prepass one included.
    if (!this.enabled || scene.overrideMaterial) { if (this._equal.length) this._equal.length = 0; stats.equal = stats.leq = 0; return this; }
    if (now) this._vpNow.copy(now); else this._vpNow.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    this._vpPrev.copy(prev ?? this._vpNow);
    this._layers = camera.layers.mask;
    this._camera = camera;
    this._hasFrustum = !!(camera?.projectionMatrix?.isMatrix4 && camera?.matrixWorldInverse?.isMatrix4);
    if (this._hasFrustum) {
      this._vpCull.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
      this._frustum.setFromProjectionMatrix(this._vpCull);
    }
    this._nTouched = this._nSwapped = this._nSeen = 0;
    const list = this._swapped;
    const old = r.getRenderTarget(), face = r.getActiveCubeFace(), mip = r.getActiveMipmapLevel();
    const background = scene.background, shadows = r.shadowMap, auto = shadows.autoUpdate, needs = shadows.needsUpdate;
    const alpha = r.getClearAlpha(), autoClear = r.autoClear, clearColor = r.autoClearColor, clearDepth = r.autoClearDepth;
    r.getClearColor(this._clear);
    let single = null;
    try {
      scene.traverseVisible(this._visit);
      // Nothing to prepass: no clear, no draw. drawn stays false and the main pass clears its own depth.
      if (stats.objects > 0) {
        scene.background = null; shadows.autoUpdate = false; shadows.needsUpdate = false;
        r.setOpaqueSort(this.sort);
        r.setClearColor(0x000000, 0);
        r.autoClear = r.autoClearColor = r.autoClearDepth = true;
        r.setRenderTarget(this.target);
        // No mover and a zero velocity image: clear and write the normal image only. Three caches the
        // draw buffers per framebuffer, so the full list goes back before the target is left.
        const gl = this.velocity && stats.movers === 0 && !this._velocityDirty ? r.getContext?.() : null;
        if (gl?.drawBuffers) { gl.drawBuffers(ONE_BUFFER); single = gl; }
        stats.buffers = single ? 1 : this.velocity ? 2 : 1;
        r.render(scene, camera);
        if (this.velocity) this._velocityDirty = stats.movers > 0;
        this.drawn = true;
      }
    } finally {
      if (single) {
        if (r.getRenderTarget() !== this.target) r.setRenderTarget(this.target);
        single.drawBuffers(TWO_BUFFERS);
      }
      for (let i = 0, n = this._nSwapped; i < n; i += 2) { list[i].material = list[i + 1]; list[i] = list[i + 1] = null; }
      this._nSwapped = 0;
      this._camera = null;
      if (!this.drawn && this._equal.length) this._equal.length = 0;
      scene.background = background; shadows.autoUpdate = auto; shadows.needsUpdate = needs;
      r.setOpaqueSort(this.mainSort);
      r.setClearColor(this._clear, alpha);
      r.autoClear = autoClear; r.autoClearColor = clearColor; r.autoClearDepth = clearDepth;
      if (r.getRenderTarget() !== old || r.getActiveCubeFace() !== face || r.getActiveMipmapLevel() !== mip) r.setRenderTarget(old, face, mip);
    }
    const frame = this.frame, equal = this._equal, touched = this._touched, nt = this._nTouched;
    let ne = 0;
    for (let i = 0; i < nt; i++) {
      const ms = touched[i];
      touched[i] = null;
      if (ms.used === frame && ms.blocked !== frame) equal[ne++] = ms.material;
    }
    // Same count as last frame (the usual case): no resize, no allocation.
    if (equal.length !== ne) equal.length = ne;
    stats.equal = ne; stats.leq = nt - ne;
    // Movers remember this frame's world matrix for the next velocity.
    const seen = this._seen;
    for (let i = 0, n = this._nSeen; i < n; i++) { seen[i].prev.copy(seen[i].object.matrixWorld); seen[i] = null; }
    this._nTouched = this._nSeen = 0;
    if ((frame & 1023) === 0) this._prune();
    return this;
  }

  /**
   * Switch the materials prepassed this frame to depthFunc EQUAL without depth writes. Call before
   * the main draw. A frame with a visible transmissive object keeps LEQUAL and depth writes (the
   * prepass depth still saves the overdraw) and returns 0.
   */
  beginMain() {
    const equal = this._equal;
    this._mainOn = true;
    if (this.transmission) return 0;
    for (let i = 0; i < equal.length; i++) { const m = equal[i]; m.depthFunc = EqualDepth; m.depthWrite = false; }
    this.renderer.setOpaqueSort(this.equalSort);
    return equal.length;
  }

  /** Restore LEQUAL and depth writes. Call after the main draw, also when it throws. */
  endMain() {
    if (!this._mainOn) return;
    this._mainOn = false;
    if (this.transmission) return;
    const equal = this._equal;
    for (let i = 0; i < equal.length; i++) { const m = equal[i]; m.depthFunc = LessEqualDepth; m.depthWrite = true; }
    this.renderer.setOpaqueSort(this.mainSort);
  }

  /** Materials drawn with EQUAL in the current main pass. */
  get equalMaterials() { return this._equal; }

  // Forget objects not drawn for 1024 frames.
  _prune() {
    // forEach, not for...of: no entry arrays. Deleting the visited entry is safe in a Map.
    this._objects.forEach(this._pruneOne);
  }

  /**
   * Prepare every program the prepass will need: the shared variant and one warm mover variant
   * per eligible material of the scene, plus the invariant main programs. Returns the materials
   * a compile must cover (warm manifest). Call compile() or LensPass.warmup() to link them.
   */
  materials(scene) {
    const out = [];
    const seen = new Set();
    scene.traverse(o => {
      if (!o.isMesh || prepassObjectReason(o)) return;
      // Only objects explicitly tagged userData.saltStatic === true skip mover warmup;
      // manually animated meshes (e.g. bobbing boats) often set matrixAutoUpdate = false and still move.
      const mayMove = !!(o.isSkinnedMesh || o.userData?.saltMover === true || o.userData?.saltStatic !== true);
      for (const m of Array.isArray(o.material) ? o.material : [o.material]) {
        if (!m) continue;
        const first = !seen.has(m);
        seen.add(m);
        const ms = this._state(m);
        if (this._reason(ms)) continue;
        if (first) out.push(m, this._variant(ms));
        if (mayMove && this.velocity && !ms.warm) {
          ms.warmUniforms = { ...ms.uniforms, ...this._shared, saltPrevModel: { value: new Matrix4() } };
          ms.warm = makeVariant(m, ms.pbr, true, true, ms.warmUniforms);
          this.stats.variants++;
          out.push(ms.warm);
        }
      }
    });
    return out;
  }

  /**
   * Link the prepass programs of a scene without drawing: the variants compile for the prepass
   * target, the invariant main programs for mainTarget. targetScene gives the lights for an object
   * that joins a scene later (Three's compileAsync). options.main false skips the main programs, for
   * a caller that compiles the scene for its target itself after materials(). Returns a promise.
   */
  compile(scene, camera, mainTarget = null, targetScene = null, { main = true } = {}) {
    const r = this.renderer, list = new Set(this.materials(scene));
    // Swap every drawable object to what the prepass would draw: its variant (the warm mover
    // variant in the second round). An excluded material is left out: Three's compile has no
    // visibility test, so the skip material would link a program the prepass never draws.
    const swap = warm => {
      const swapped = [];
      scene.traverse(o => {
        if (!(o.isMesh || o.isPoints || o.isLine || o.isSprite) || !o.material) return;
        const multi = Array.isArray(o.material), out = !!prepassObjectReason(o);
        const pick = m => {
          const ms = m && !out && list.has(m) ? this._materials.get(m) : null;
          return (warm && !multi ? ms?.warm : null) ?? ms?.variant ?? null;
        };
        swapped.push(o, o.material);
        o.material = multi ? o.material.map(pick).filter(Boolean) : pick(o.material);
      });
      return swapped;
    };
    const jobs = [], old = r.getRenderTarget(), face = r.getActiveCubeFace(), mip = r.getActiveMipmapLevel();
    try {
      // Main programs with invariant gl_Position, for the main target.
      if (main) {
        r.setRenderTarget(mainTarget);
        jobs.push(r.compileAsync(scene, camera, targetScene));
      }
      // Prepass programs for the prepass target: shared variants, then warm mover variants.
      r.setRenderTarget(this.target);
      for (const warm of [false, true]) {
        const swapped = swap(warm);
        try { jobs.push(r.compileAsync(scene, camera, targetScene)); }
        finally { for (let i = 0; i < swapped.length; i += 2) swapped[i].material = swapped[i + 1]; }
      }
    } finally { r.setRenderTarget(old, face, mip); }
    return Promise.all(jobs);
  }

  /** Counts of the last frame and the material states, for reports and tests. */
  report() {
    const reasons = {};
    for (const [key, n] of Object.entries(this.stats.reasons)) if (n) reasons[key] = n;
    return {
      frame: this.frame, objects: this.stats.objects, excluded: this.stats.excluded, equal: this.stats.equal,
      leq: this.stats.leq, movers: this.stats.movers, approximateMovers: this.stats.approximate,
      variants: this.stats.variants, materials: this._materials.size, reasons, velocity: this.velocity,
      buffers: this.stats.buffers, transmission: this.transmission,
      width: this.target.width, height: this.target.height, viewWidth: this.view.x, viewHeight: this.view.y
    };
  }

  /** Release the targets and the prepass programs. Removes the invariant hooks it added. */
  dispose() {
    this.endMain();
    for (const rec of this._objects.values()) this._release(rec);
    for (const ms of this._materials.values()) {
      ms.material.removeEventListener('dispose', this._onDispose);
      ms.variant?.dispose(); ms.warm?.dispose();
    }
    for (const hook of this._hooks) hook.remove();
    this._hooks.length = 0;
    this._materials.clear(); this._objects.clear();
    if (this.ownsDepth) this.target.depthTexture?.dispose();
    else this.target.depthTexture = null;
    this.target.dispose();
  }
}

/** Build a prepass. options.depthTexture shares the main target's depth (LensPass does this). */
export function createPrepass(renderer, options = {}) {
  return new Prepass(renderer, options);
}
