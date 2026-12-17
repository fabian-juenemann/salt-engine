// Shared half-resolution depth pyramid of photoreal30. Salt's own code.
//
// Built from the prepass depth texture after the opaque passes, in three draws:
//   1. level 0   RG16F, half resolution. R: closest linear view depth of the
//                2 x 2 full-resolution texels, G: farthest. With a prepass normal
//                image the target is RGBA16F and BA holds the octahedral normal
//                (0 to 1) of the closest texel.
//   2. scratch   RG16F atlas of levels 1 to 3, each read straight from level 0.
//   3. hi-z      RG16F atlas of levels 1 to 6 (R: min, G: max): levels 1 to 3
//                copied from the scratch, levels 4 to 6 reduced from scratch level 3.
// Levels sit side by side in the atlas: level k at saltPyrRect[k].xy, active size
// saltPyrRect[k].zw. Level k covers 2^k x 2^k level 0 texels. Every read clamps
// to the active rect, so a subrect view never sees stale texels. Depths are
// pushed outwards by 2^-10 before the half-float store, so min stays a lower and
// max an upper bound. Changing the view only writes uniforms, viewports and
// scissors; every draw stays inside the active rects.

import { WebGLRenderTarget, HalfFloatType, RGBAFormat, RGFormat, NearestFilter, ShaderMaterial, Vector2, Vector4 } from 'three';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import { PREPASS_GLSL } from './prepass.js';

/** Highest Hi-Z level. Level k is 2^k times smaller than level 0 (half resolution). */
export const PYRAMID_MAX_LEVEL = 6;
const FAR = 1e9; // x of an unused level rect: never picked

/**
 * GLSL for readers. Declares the pyramid uniforms; merge pyramid.uniforms into the material.
 * saltPyrMinMax(level, p): closest and farthest linear depth of texel p of a level (0 to 6).
 * saltPyrOct(p): octahedral normal (0 to 1) of level 0 texel p.
 */
export const PYRAMID_GLSL = `
#ifndef SALT_PYRAMID_GLSL
#define SALT_PYRAMID_GLSL
uniform highp sampler2D saltPyrLevel0,saltPyrHiZ;
uniform vec4 saltPyrRect[7];
vec2 saltPyrMinMax(int level,ivec2 p){
  vec4 r=saltPyrRect[level];
  ivec2 q=clamp(p,ivec2(0),ivec2(r.zw)-1);
  return level==0?texelFetch(saltPyrLevel0,q,0).rg:texelFetch(saltPyrHiZ,ivec2(r.xy)+q,0).rg;
}
vec2 saltPyrOct(ivec2 p){
  vec4 r=saltPyrRect[0];
  return texelFetch(saltPyrLevel0,clamp(p,ivec2(0),ivec2(r.zw)-1),0).ba;
}
#endif
`;

const VERTEX = `
void main(){gl_Position=vec4(position.xy,0.,1.);}
`;

const LEVEL0 = `
${PREPASS_GLSL}
uniform highp sampler2D saltPyrDepth;
#ifdef SALT_PYR_NORMAL
uniform sampler2D saltPyrNormal;
#endif
uniform vec2 saltPyrActive;
uniform vec4 saltPyrClip;
// Linear depth from raw d: v = (1 - d) x + d y with x, y the near and far ends
// (1 / near and 1 / far for perspective). No cancellation at far / near ratios
// of 1e5 and more in float32, and never a division by zero.
float saltLinear(float d){
  float v=(1.-d)*saltPyrClip.x+d*saltPyrClip.y;
  return saltPyrClip.z>.5?v:1./max(v,1.e-7);
}
void main(){
  ivec2 p=ivec2(gl_FragCoord.xy)*2,top=ivec2(saltPyrActive)-1;
  float lo=3.e38,hi=0.;
  vec2 oct=vec2(0.);
  for(int j=0;j<2;j++)for(int i=0;i<2;i++){
    ivec2 q=min(p+ivec2(i,j),top);
    float z=saltLinear(texelFetch(saltPyrDepth,q,0).r);
    if(z<lo){
      lo=z;
#ifdef SALT_PYR_NORMAL
      oct=saltOctOf(texelFetch(saltPyrNormal,q,0));
#endif
    }
    hi=max(hi,z);
  }
  gl_FragColor=vec4(min(lo*(1.-1./1024.),65504.),min(hi*(1.+1./1024.),65504.),oct);
}
`;

// Pass 2 (SALT_PYR_FIRST) reduces levels 1 to 3 from level 0, pass 3 copies them
// from the scratch and reduces levels 4 to 6 from scratch level 3.
const REDUCE = `
uniform highp sampler2D saltPyrSource;
uniform vec4 saltPyrRect[7];
void main(){
  ivec2 p=ivec2(gl_FragCoord.xy);
  int k=1;
  for(int i=1;i<6;i++)if(float(p.x)>=saltPyrRect[i+1].x)k=i+1;
  vec4 r=saltPyrRect[k];
  ivec2 l=p-ivec2(r.xy);
  if(l.x>=int(r.z)||l.y>=int(r.w)){gl_FragColor=vec4(0.);return;}
#ifdef SALT_PYR_FIRST
  int size=1<<k;
  ivec2 o=l*size,top=ivec2(saltPyrRect[0].zw)-1;
#else
  if(k<=3){gl_FragColor=vec4(texelFetch(saltPyrSource,p,0).rg,0.,1.);return;}
  int size=1<<(k-3);
  vec4 b=saltPyrRect[3];
  ivec2 o=ivec2(b.xy)+l*size,top=ivec2(b.xy+b.zw)-1;
#endif
  vec2 m=vec2(3.e38,0.);
  for(int j=0;j<8;j++){
    if(j>=size)break;
    for(int i=0;i<8;i++){
      if(i>=size)break;
      vec2 t=texelFetch(saltPyrSource,min(o+ivec2(i,j),top),0).rg;
      m=vec2(min(m.x,t.x),max(m.y,t.y));
    }
  }
  gl_FragColor=vec4(m,0.,1.);
}
`;

const half = n => Math.max(1, Math.ceil(n / 2));

// Level sizes of a full-resolution size: [w0, h0, w1, h1, ...] into out.
function levelSizes(w, h, levels, out) {
  let x = half(w), y = half(h);
  out[0] = x; out[1] = y;
  for (let k = 1; k <= levels; k++) { x = half(x); y = half(y); out[2 * k] = x; out[2 * k + 1] = y; }
  return out;
}

// Viewport and scissor of a target to its lower left w x h, scissor test on while smaller.
function clipTarget(t, w, h) {
  t.viewport.set(0, 0, w, h); t.scissor.set(0, 0, w, h);
  t.scissorTest = w < t.width || h < t.height;
}

function makeTarget(type, format, name) {
  const t = new WebGLRenderTarget(1, 1, {
    type, format, depthBuffer: false, stencilBuffer: false,
    minFilter: NearestFilter, magFilter: NearestFilter, generateMipmaps: false
  });
  t.texture.name = name;
  return t;
}

/** Shared depth pyramid. createDepthPyramid() builds one; LensPass builds its own with setPrepass(true). */
export class DepthPyramid {
  constructor(renderer, { source, normal = null, levels = PYRAMID_MAX_LEVEL, size = null } = {}) {
    if (!renderer?.isWebGLRenderer && !renderer?.getContext) throw TypeError('createDepthPyramid expects a WebGLRenderer');
    if (!source?.isTexture) throw TypeError('createDepthPyramid expects options.source, the depth texture');
    if (normal !== null && !normal?.isTexture) throw TypeError('Expected options.normal as a texture or null');
    if (!(Number.isInteger(levels) && levels >= 1 && levels <= PYRAMID_MAX_LEVEL)) throw RangeError(`Pyramid levels must be 1 to ${PYRAMID_MAX_LEVEL}`);
    this.renderer = renderer;
    this.source = source;
    this.normal = normal;
    this.levels = levels;
    const caps = renderer.capabilities ?? {};
    /** Why the pyramid cannot run, or null. update() does nothing while it is set. */
    this.reason = !renderer.extensions?.has?.('EXT_color_buffer_float') ? 'needs EXT_color_buffer_float'
      : caps.logarithmicDepthBuffer ? 'logarithmic depth' : null;
    this.enabled = this.reason === null;
    this.reversed = !!caps.reversedDepthBuffer;
    this.level0 = makeTarget(HalfFloatType, normal ? RGBAFormat : RGFormat, 'Salt depth pyramid level 0');
    this.scratch = makeTarget(HalfFloatType, RGFormat, 'Salt depth pyramid scratch');
    this.hiZ = makeTarget(HalfFloatType, RGFormat, 'Salt hi-z');
    this.rects = Array.from({ length: PYRAMID_MAX_LEVEL + 1 }, () => new Vector4(FAR, 0, 0, 0));
    this.clip = new Vector4(1, 0, 0, 0);
    this.active = new Vector2(1, 1);
    this.view = { x: 1, y: 1 };
    this._sizes = new Array(2 * PYRAMID_MAX_LEVEL + 2).fill(1);
    /** Uniforms for readers of PYRAMID_GLSL. */
    this.uniforms = {
      saltPyrLevel0: { value: this.level0.texture }, saltPyrHiZ: { value: this.hiZ.texture },
      saltPyrRect: { value: this.rects }, saltPyrClip: { value: this.clip }
    };
    const material = (name, fragmentShader, uniforms, defines) => new ShaderMaterial({
      name, vertexShader: VERTEX, fragmentShader, uniforms, defines,
      depthTest: false, depthWrite: false, toneMapped: false
    });
    this._first = material('Salt depth pyramid level 0', LEVEL0, {
      saltPyrDepth: { value: source }, saltPyrNormal: { value: normal }, saltPyrActive: { value: this.active }, saltPyrClip: { value: this.clip }
    }, normal ? { SALT_PYR_NORMAL: 1 } : {});
    this._reduce = material('Salt depth pyramid levels 1-3', REDUCE,
      { saltPyrSource: { value: this.level0.texture }, saltPyrRect: { value: this.rects } }, { SALT_PYR_FIRST: 1 });
    this._final = material('Salt hi-z levels 1-6', REDUCE,
      { saltPyrSource: { value: this.scratch.texture }, saltPyrRect: { value: this.rects } }, {});
    this.quad = new FullScreenQuad(null);
    this.frames = 0;
    const s = size ?? source.image ?? { width: 1, height: 1 };
    this.resize(Math.max(1, (s.x ?? s.width) | 0), Math.max(1, (s.y ?? s.height) | 0));
  }

  /** The Hi-Z atlas (levels 1 to 6, R min, G max). Same as hiZTexture. */
  get texture() { return this.hiZ.texture; }
  get hiZTexture() { return this.hiZ.texture; }
  get level0Texture() { return this.level0.texture; }
  /** Allocated full-resolution size of the depth source. */
  get width() { return this._w; }
  get height() { return this._h; }
  /** Materials of the three draws, for warmup. */
  get materials() { return [this._first, this._reduce, this._final]; }

  /** Allocate for a w x h depth source (the ceiling size). Resets the view to the full size. */
  resize(w, h) {
    if (!(Number.isInteger(w) && w > 0 && Number.isInteger(h) && h > 0)) throw RangeError('Bad depth pyramid size');
    this._w = w; this._h = h;
    const z = levelSizes(w, h, this.levels, this._sizes);
    let atlas = 0, first = 0;
    for (let k = 1; k <= this.levels; k++) { atlas += z[2 * k]; if (k <= 3) first += z[2 * k]; }
    this.level0.setSize(z[0], z[1]);
    this.scratch.setSize(first, z[3]);
    this.hiZ.setSize(atlas, z[3]);
    return this.setView(w, h);
  }

  /** Use the lower left w x h of the depth source (subrect resolution). No allocation, no compile. */
  setView(w, h) {
    w |= 0; h |= 0;
    if (w < 1) w = 1; else if (w > this._w) w = this._w;
    if (h < 1) h = 1; else if (h > this._h) h = this._h;
    this.view.x = w; this.view.y = h;
    this.active.set(w, h);
    const z = levelSizes(w, h, this.levels, this._sizes), rects = this.rects;
    rects[0].set(0, 0, z[0], z[1]);
    let x = 0, first = 0;
    for (let k = 1; k <= PYRAMID_MAX_LEVEL; k++) {
      if (k > this.levels) { rects[k].set(FAR, 0, 0, 0); continue; }
      rects[k].set(x, 0, z[2 * k], z[2 * k + 1]);
      x += z[2 * k];
      if (k <= 3) first = x;
    }
    clipTarget(this.level0, z[0], z[1]);
    clipTarget(this.scratch, first, z[3]);
    clipTarget(this.hiZ, x, z[3]);
    return this;
  }

  // Raw depth d to linear view depth with v = (1 - d) x + d y: 1 / v for
  // perspective (x, y = 1 / near, 1 / far), v for orthographic (near, far).
  // Reversed depth swaps the ends.
  _clip(camera) {
    const n = camera.near, f = camera.far, c = this.clip;
    if (camera.isOrthographicCamera) {
      if (this.reversed) c.set(f, n, 1, 0); else c.set(n, f, 1, 0);
    } else if (this.reversed) c.set(1 / f, 1 / n, 0, 0);
    else c.set(1 / n, 1 / f, 0, 0);
  }

  /** Rebuild from the current depth. Set { hiZ: false } when no consumer (e.g. SSR) needs levels 1-6. */
  update(camera = null, { hiZ = true } = {}) {
    if (!this.enabled) return false;
    if (camera) this._clip(camera);
    const r = this.renderer, quad = this.quad;
    const old = r.getRenderTarget(), face = r.getActiveCubeFace(), mip = r.getActiveMipmapLevel(), auto = r.autoClear;
    r.autoClear = false;
    try {
      r.setRenderTarget(this.level0); quad.material = this._first; quad.render(r);
      if (hiZ) {
        r.setRenderTarget(this.scratch); quad.material = this._reduce; quad.render(r);
        r.setRenderTarget(this.hiZ); quad.material = this._final; quad.render(r);
      }
    } finally {
      r.autoClear = auto;
      r.setRenderTarget(old, face, mip);
    }
    this.frames++;
    return true;
  }

  /** Counts and sizes, for reports and tests. */
  report() {
    return {
      enabled: this.enabled, reason: this.reason, levels: this.levels, frames: this.frames,
      width: this._w, height: this._h, viewWidth: this.view.x, viewHeight: this.view.y,
      level0: [this.level0.width, this.level0.height], atlas: [this.hiZ.width, this.hiZ.height],
      rects: this.rects.map(v => [v.x, v.y, v.z, v.w])
    };
  }

  dispose() {
    this.level0.dispose(); this.scratch.dispose(); this.hiZ.dispose();
    this._first.dispose(); this._reduce.dispose(); this._final.dispose();
    // FullScreenQuad shares one geometry across the process: never dispose it.
    this.quad.material = null;
  }
}

/** Build a depth pyramid from options.source (a depth texture), optionally with the prepass normal image. */
export function createDepthPyramid(renderer, options) {
  return new DepthPyramid(renderer, options);
}
