// Temporal anti-aliasing upscaler (TAAU) of Salt 2.0. Salt's own code (MIT).
//
// One fullscreen pass turns the jittered internal image (the active corner of
// a subrect target, scale .67..1) into an anti-aliased image at output size.
// It replaces the internal temporal resolve and the separate EASU upscale.
// The ideas (jitter-aware reconstruction, variance clipping, depth
// disocclusion, auto-reactive masks, robust contrast-adaptive sharpening) are
// public knowledge from the TAA literature (Karis 2014, Salvi 2016) and the
// FSR 2 documentation; no FSR, lygia or pmndrs source is used.
//
// Per frame, in this order:
//   jitter(camera, frame)  before the prepass and the main draw
//   snapshot()            after the opaques, before the transparents (marker)
//   restore(camera)        after the scene draw
//   resolve(camera)        before the lens final and the post passes
//
// Resolve, per output pixel:
//   1. Reconstruction. The 3x3 internal texels around the jitter-corrected
//      position are weighted by their distance to the output pixel center
//      (exp(-2.29 d^2), a Blackman-Harris fit, separable: 6 exp2 per pixel)
//      into the current sample. Input texels are sanitized first: NaN to 0,
//      +Inf and overflow to 6e4.
//   2. Sharpening. A contrast-adaptive lobe (the RCAS limiter, own code) on
//      the cross of these texels sharpens the current sample before it is
//      accumulated. The history never re-enters the sharpener, so there is no
//      feedback; the accumulated image is sharpened exactly once. Strength:
//        rcas = clamp(sharpness * (0.18 + 0.6 * (1 - scale)), 0, 1)
//      with scale = active internal width / output width: .28 at .83, .18 at 1.
//      The limiter runs in the tonemap x / (1 + max(r, g, b)), robust at any
//      brightness; the lobe then sharpens linear light and the result is
//      clamped to the linear 3x3 min and max. So no highlight gains energy near
//      the tonemap pole: a static HDR edge or highlight keeps its energy within
//      .6% at strength 1 (CPU mirror in the tests; the old untone path +900%).
//   3. Motion. Movers read the prepass velocity (uv motion, current minus
//      previous): previous uv = uv - v. Statics (velocity 0) reproject their
//      depth with previous viewProj * inverse(current viewProj), unjittered.
//   4. Disocclusion. The history alpha keeps the log depth of each output
//      pixel. A pixel whose expected previous depth lies outside the 2x2
//      stored footprint (plus a tolerance) drops its history.
//   5. Clipping. The history (Catmull-Rom, 5 bilinear taps) is clipped toward
//      the mean of the 3x3 YCoCg box mean +- gamma * sigma (gamma 1 movers,
//      1.25 statics).
//   6. Blend. History weight min(.94, n / (n + 1)), times 1 / (1 + k |motion|)
//      (output pixels), times (1 - reactive); luma-weighted (1 / (1 + luma)).
//      reactive = saturate(max(luma(|tone(final) - tone(snapshot)|) - .01, 0)
//      * reactiveScale), 0 on a frame without a snapshot (tone as in step 2;
//      the .01 deadzone covers the R11G11B10F rounding of the snapshot).
//
// hasSnapshot is true from snapshot() until the end of resolve(); jitter()
// (frame start), resolve(), reset() (also on webglcontextrestored) and
// dispose() clear it.
//
// Output: one RGBA texture at output size (RGBA16F with EXT_color_buffer_float,
// else RGBA8). rgb = scene-linear light, a = log depth code (not coverage).
// The history ping-pongs between two such targets; the newest is the output.
// Texture units: resolve 5, snapshot 1. Draws: 1 resolve plus 1 snapshot.
// No per-frame allocations; a view change only writes uniforms.

import {
  HalfFloatType, LinearFilter, Matrix4, RGBAFormat, RGBFormat, ShaderMaterial, UnsignedByteType,
  UnsignedInt101111Type, Vector2, Vector4, WebGLRenderTarget, Mesh, BufferGeometry, BufferAttribute, MeshBasicMaterial
} from 'three';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import { VIEW_GLSL, viewSize, viewTarget } from './view-rect.js';

/** Radical inverse of index in base: the Halton sequence, index >= 1 gives values in (0, 1). */
export function halton(index, base) {
  let f = 1, r = 0, i = index;
  while (i > 0) {
    f /= base;
    r += f * (i % base);
    i = Math.floor(i / base);
  }
  return r;
}

/** 16 jitter phases, Halton(2, 3) at indices 1..16, centered: x0, y0, x1, y1, ... in internal pixels. */
export const TAAU_JITTER = Object.freeze(Array.from({ length: 32 }, (_, k) => halton((k >> 1) + 1, k & 1 ? 3 : 2) - 0.5));

/** Default options. */
export const TAAU_DEFAULTS = Object.freeze({
  historyMax: 0.94,
  velocityDecay: 0.02,
  reactiveScale: 2,
  sharpness: 1,
  gammaMover: 1,
  gammaStatic: 1.25,
  jitterScale: 1
});

const VERTEX = `
void main(){gl_Position=vec4(position.xy,0.,1.);}
`;

const RESOLVE = `
#define SALT_VIEW 1
${VIEW_GLSL}
uniform sampler2D taauColor,taauDepth,taauVelocity,taauHistory,taauSnapshot;
uniform vec4 taauOut;
uniform vec2 taauJitter;
uniform mat4 taauReproject;
uniform vec4 taauInvW,taauZRange,taauLastRange,taauBlend,taauFlags;
float taauLuma(vec3 c){return dot(c,vec3(.2126,.7152,.0722));}
vec3 taauYCoCg(vec3 c){return vec3(.25*c.r+.5*c.g+.25*c.b,.5*c.r-.5*c.b,-.25*c.r+.5*c.g-.25*c.b);}
vec3 taauRGB(vec3 c){return vec3(c.x+c.y-c.z,c.x+c.z,c.x-c.y-c.z);}
vec3 taauTone(vec3 c){return c/(1.+max(c.r,max(c.g,c.b)));}
float taauCode(float z,vec4 range){return log2(max(1.,mix(range.x,range.y,z)*range.z))*range.w;}
// Clip toward the mean: a history inside the box is kept, outside it is pulled onto the box.
vec3 taauClip(vec3 h,vec3 mean,vec3 ext){
  vec3 d=h-mean;
  vec3 q=abs(d)/max(ext,vec3(1e-6));
  float m=max(q.x,max(q.y,q.z));
  return m>1.?mean+d/m:h;
}
// Catmull-Rom history, 5 bilinear taps (the four corner taps of the 4x4 kernel are dropped).
vec3 taauHistoryAt(vec2 uv){
  vec2 pos=uv*taauOut.xy,tc=floor(pos-.5)+.5,f=pos-tc;
  if(all(lessThan(abs(f),vec2(1.5e-3)))){
    return texelFetch(taauHistory,clamp(ivec2(tc),ivec2(0),ivec2(taauOut.xy)-1),0).rgb;
  }
  vec2 w0=f*(-.5+f*(1.-.5*f)),w1=1.+f*f*(-2.5+1.5*f),w2=f*(.5+f*(2.-1.5*f)),w3=f*f*(-.5+.5*f);
  vec2 w12=w1+w2,t12=(tc+w2/w12)*taauOut.zw,t0=(tc-1.)*taauOut.zw,t3=(tc+2.)*taauOut.zw;
  float a=w12.x*w0.y,b=w0.x*w12.y,c=w12.x*w12.y,d=w3.x*w12.y,e=w12.x*w3.y;
  vec3 s=textureLod(taauHistory,vec2(t12.x,t0.y),0.).rgb*a+textureLod(taauHistory,vec2(t0.x,t12.y),0.).rgb*b
    +textureLod(taauHistory,t12,0.).rgb*c+textureLod(taauHistory,vec2(t3.x,t12.y),0.).rgb*d
    +textureLod(taauHistory,vec2(t12.x,t3.y),0.).rgb*e;
  return max(s/(a+b+c+d+e),vec3(0.));
}
void main(){
  vec2 uv=gl_FragCoord.xy*taauOut.zw;
  ivec2 size=SV_SIZE(taauColor),last=size-1;
  // Internal texel i shows the unjittered point i + .5 + jitter: the jittered image position of uv.
  vec2 src=uv*vec2(size)-taauJitter;
  ivec2 base=ivec2(floor(src));
  ivec2 c0=clamp(base,ivec2(0),last);
  vec3 sum=vec3(0.),m1=vec3(0.),m2=vec3(0.),center=vec3(0.);
  vec3 crossSum=vec3(0.),crossMin=vec3(1e9),crossMax=vec3(0.),lo3=vec3(6e4),hi3=vec3(0.);
  float wsum=0.;
  // Separable reconstruction weights: exp(-2.29 d^2) = exp2(-3.30377 dx^2) * exp2(-3.30377 dy^2).
  vec2 f0=vec2(base)+.5-src;
  vec3 gx=f0.x+vec3(-1.,0.,1.),gy=f0.y+vec3(-1.,0.,1.);
  vec3 wx=exp2(-3.30377*gx*gx),wy=exp2(-3.30377*gy*gy);
  for(int y=-1;y<=1;y++)for(int x=-1;x<=1;x++){
    ivec2 o=ivec2(x,y);
    vec3 c=texelFetch(taauColor,clamp(base+o,ivec2(0),last),0).rgb;
    // Sanitized input: NaN becomes 0, +Inf and overflow 6e4, negatives 0.
    c=clamp(mix(c,vec3(0.),isnan(c)),vec3(0.),vec3(6e4));
    float w=wx[x+1]*wy[y+1];
    sum+=c*w;wsum+=w;
    lo3=min(lo3,c);hi3=max(hi3,c);
    vec3 k=taauYCoCg(c);m1+=k;m2+=k*k;
    if(x==0&&y==0)center=c;
    else if(x==0||y==0){vec3 t=taauTone(c);crossSum+=c;crossMin=min(crossMin,t);crossMax=max(crossMax,t);}
  }
  // RCAS limiter on the cross, in tonemapped space: the lobe never pushes past the local min and max.
  vec3 lin=sum/wsum,e=taauTone(lin);
  vec3 hitMin=min(crossMin,e)/(4.*crossMax+1e-5);
  vec3 hitMax=(1.-max(crossMax,e))/(4.*crossMin-4.-1e-5);
  vec3 lobe3=max(-hitMin,hitMax);
  float lobe=max(-.1875,min(max(lobe3.r,max(lobe3.g,lobe3.b)),0.))*taauBlend.w;
  // The lobe sharpens linear light (energy-neutral, no untone pole) inside the 3x3 min and max; a NaN falls
  // back to the unsharpened sample.
  vec3 cur=(lobe*crossSum+lin)/(4.*lobe+1.);
  cur=any(isnan(cur))?lin:clamp(cur,lo3,hi3);
  vec3 mean=m1/9.,sigma=sqrt(max(m2/9.-mean*mean,vec3(0.)));
  // Motion: movers carry a velocity, statics reproject their depth (unjittered matrices).
  float z=texelFetch(taauDepth,c0,0).r;
  vec2 v=taauFlags.x>0.?texelFetch(taauVelocity,c0,0).rg:vec2(0.);
  bool mover=dot(v,v)>1e-12;
  float code=taauCode(z,taauZRange);
  vec2 prev;
  float expected;
  bool outPrev=false;
  if(mover){
    prev=uv-v;
    expected=code;
  }else{
    vec4 ndc=vec4(uv*2.-1.,z*2.-1.,1.);
    vec4 pc=taauReproject*ndc;
    float invW=dot(taauInvW,ndc);
    float pw=pc.w/max(invW,1e-6);
    prev=pc.xy/max(pc.w,1e-6)*.5+.5;
    expected=log2(max(1.,taauLastRange.z/max(pw,1e-6)))*taauLastRange.w;
    outPrev=pc.w<=1e-6||invW<=1e-6;
  }
  float weight=taauBlend.x;
  // A static point behind the previous or the current eye (w <= 0) has no history.
  if(outPrev||any(lessThan(prev,vec2(0.)))||any(greaterThan(prev,vec2(1.))))weight=0.;
  vec3 color=cur;
  if(weight>0.){
    // Disocclusion: the expected previous depth must lie within the stored 2x2 footprint.
    ivec2 hp=ivec2(floor(prev*taauOut.xy-.5)),hl=ivec2(taauOut.xy)-1;
    float lo=1e9,hi=-1e9;
    for(int j=0;j<4;j++){
      float s=texelFetch(taauHistory,clamp(hp+ivec2(j&1,j>>1),ivec2(0),hl),0).a;
      lo=min(lo,s);hi=max(hi,s);
    }
    float tol=mover?4.*Z_TOL:Z_TOL;
    if(expected<lo-tol||expected>hi+tol)weight=0.;
    // Velocity decay in output pixels.
    weight/=1.+taauBlend.y*length((uv-prev)*taauOut.xy);
    // Auto-reactive: what the transparents changed since the opaque snapshot. Compared in tonemapped space
    // with a .01 deadzone above the R11G11B10F rounding (at most .004 there), so a static opaque keeps its
    // history at any brightness.
    if(taauFlags.y>0.){
      vec3 snap=texelFetch(taauSnapshot,c0,0).rgb;
      snap=clamp(mix(snap,vec3(0.),isnan(snap)),vec3(0.),vec3(6e4));
      float diff=taauLuma(abs(taauTone(center)-taauTone(snap)));
      weight*=1.-clamp(max(diff-.01,0.)*taauBlend.z,0.,1.);
    }
  }
  if(weight>0.){
    vec3 h=taauHistoryAt(prev);
    h=taauRGB(taauClip(taauYCoCg(h),mean,(mover?taauFlags.z:taauFlags.w)*sigma));
    float wc=(1.-weight)/(1.+taauLuma(cur)),wh=weight/(1.+taauLuma(h));
    color=(cur*wc+h*wh)/(wc+wh);
  }
  gl_FragColor=vec4(max(color,vec3(0.)),code);
}
`;

const SNAPSHOT = `
uniform sampler2D taauSource;
void main(){gl_FragColor=vec4(texelFetch(taauSource,ivec2(gl_FragCoord.xy),0).rgb,1.);}
`;

const u = value => ({ value });
// Write only the changed components: an unchanged double is not boxed again (zero per-frame allocation).
function set4(v, x, y, z, w) {
  if (v.x !== x) v.x = x;
  if (v.y !== y) v.y = y;
  if (v.z !== z) v.z = z;
  if (v.w !== w) v.w = w;
}
const isSize = n => Number.isInteger(n) && n >= 1 && n <= 16384;

function historyTarget(float) {
  const t = new WebGLRenderTarget(1, 1, {
    type: float ? HalfFloatType : UnsignedByteType, format: RGBAFormat, depthBuffer: false,
    minFilter: LinearFilter, magFilter: LinearFilter, generateMipmaps: false
  });
  t.texture.name = 'Salt TAAU history';
  return t;
}

export class TAAU {
  /**
   * @param {any} renderer WebGLRenderer.
   * @param {any} options outputSize [w, h] (required), internalSize [w, h] (allocated input size, default
   *   outputSize), color, depth, velocity textures and the TAAU_DEFAULTS keys.
   */
  constructor(renderer, options = {}) {
    if (!renderer) throw TypeError('TAAU needs a renderer');
    const o = { ...TAAU_DEFAULTS, ...options };
    const out = o.outputSize, inner = o.internalSize ?? out;
    if (!Array.isArray(out) || !isSize(out[0]) || !isSize(out[1])) throw RangeError('Bad TAAU outputSize');
    if (!Array.isArray(inner) || !isSize(inner[0]) || !isSize(inner[1])) throw RangeError('Bad TAAU internalSize');
    for (const key of ['historyMax', 'velocityDecay', 'reactiveScale', 'sharpness', 'gammaMover', 'gammaStatic', 'jitterScale']) {
      if (!Number.isFinite(o[key]) || o[key] < 0) throw RangeError(`Bad TAAU ${key}`);
    }
    if (o.historyMax >= 1 || o.jitterScale > 1) throw RangeError('Bad TAAU historyMax or jitterScale');
    this.renderer = renderer;
    this.historyMax = o.historyMax;
    this.velocityDecay = o.velocityDecay;
    this.reactiveScale = o.reactiveScale;
    this.gammaMover = o.gammaMover;
    this.gammaStatic = o.gammaStatic;
    // One Vector2 per Halton phase: a frame only swaps the uniform's vector, it writes no number.
    this._phases = Array.from({ length: 16 }, () => new Vector2());
    this._zero = new Vector2();
    this.jitterScale = o.jitterScale;
    this._sharpness = o.sharpness;
    const float = this.float = !!renderer.extensions?.has?.('EXT_color_buffer_float');
    this.read = historyTarget(float);
    this.write = historyTarget(float);
    this.snapshotTarget = new WebGLRenderTarget(1, 1, {
      type: float ? UnsignedInt101111Type : UnsignedByteType, format: float ? RGBFormat : RGBAFormat,
      // Linear: the resolve reads it with texelFetch, refraction (water-plane.js) samples bent uvs.
      depthBuffer: false, minFilter: LinearFilter, magFilter: LinearFilter, generateMipmaps: false
    });
    this.snapshotTarget.texture.name = 'Salt TAAU opaque snapshot';
    this.uniforms = {
      taauColor: u(o.color ?? null), taauDepth: u(o.depth ?? null), taauVelocity: u(o.velocity ?? null),
      taauHistory: u(this.read.texture), taauSnapshot: u(this.snapshotTarget.texture),
      saltView: u(new Vector4(1, 1, 1, 1)), taauOut: u(new Vector4(1, 1, 1, 1)), taauJitter: u(this._zero),
      taauReproject: u(new Matrix4()), taauInvW: u(new Float32Array([0, 0, 0, 1])), taauZRange: u(new Vector4()),
      taauLastRange: u(new Vector4()), taauBlend: u(new Vector4()), taauFlags: u(new Vector4())
    };
    const make = (name, fragmentShader, uniforms, defines) => new ShaderMaterial({
      name, vertexShader: VERTEX, fragmentShader, uniforms, defines,
      depthTest: false, depthWrite: false, toneMapped: false
    });
    this._resolve = make('Salt TAAU resolve', RESOLVE, this.uniforms, { Z_TOL: float ? '.0012' : '.0038' });
    this._snapshot = make('Salt TAAU snapshot', SNAPSHOT, { taauSource: u(null) }, {});
    this.quad = new FullScreenQuad(null);
    this._near = this._far = 0;
    this._proj = new Matrix4(); this._projInv = new Matrix4();
    this._vp = new Matrix4(); this._inv = new Matrix4(); this._prevVP = new Matrix4();
    this._viewport = new Vector4(); this._scissor = new Vector4();
    this._shifted = false; this._camera = null; this._snapped = false;
    this._frame = 0; this.frames = 0; this.disposed = false;
    this._ow = this._oh = this._iw = this._ih = this._vw = this._vh = 0;
    this._kx = this._ky = 1;
    this.resize(out[0], out[1], inner[0], inner[1]);
    // A restored context has lost every target: the history starts over.
    this._onRestored = () => { this.reset(); };
    this._canvas = renderer.domElement ?? null;
    this._canvas?.addEventListener?.('webglcontextrestored', this._onRestored, false);
  }

  /**
   * True from snapshot() of the current frame until the end of resolve(): only then does snapshotTexture
   * hold this frame's opaques. jitter() (frame start), resolve(), reset() and dispose() clear it.
   */
  get hasSnapshot() { return this._snapped; }

  /** Newest resolved image at output size (RGBA16F, else RGBA8): rgb light, a log depth code. */
  get outputTexture() { return this.read.texture; }
  /** Opaque-only copy of the internal image (R11G11B10F, else RGBA8), internal allocated size. */
  get snapshotTexture() { return this.snapshotTarget.texture; }
  get materials() { return [this._resolve, this._snapshot]; }
  get outputWidth() { return this._ow; }
  get outputHeight() { return this._oh; }
  /** Allocated internal size. */
  get internalWidth() { return this._iw; }
  get internalHeight() { return this._ih; }
  /** Active internal size (the subrect corner). */
  get viewWidth() { return this._vw; }
  get viewHeight() { return this._vh; }
  /** Active internal width / output width. */
  get scale() { return this._vw / this._ow; }
  /** Texture LOD bias for the main pass: log2(active internal width / output width). */
  get lodBias() { return Math.log2(this._vw / this._ow); }
  /** Jitter of the current frame in internal pixels (a live vector, do not keep a reference across frames). */
  get jitterOffset() { return this.uniforms.taauJitter.value; }
  get jitterScale() { return this._jitterScale; }
  set jitterScale(s) {
    if (!(Number.isFinite(s) && s >= 0 && s <= 1)) throw RangeError('Bad TAAU jitterScale');
    this._jitterScale = s;
    for (let i = 0; i < 16; i++) this._phases[i].set(TAAU_JITTER[2 * i] * s, TAAU_JITTER[2 * i + 1] * s);
  }
  get sharpness() { return this._sharpness; }
  set sharpness(v) {
    if (!Number.isFinite(v) || v < 0 || v > 4) throw RangeError('Bad TAAU sharpness');
    this._sharpness = v;
  }
  /** RCAS strength: clamp(sharpness * (0.18 + 0.6 * (1 - scale)), 0, 1). */
  get rcasStrength() { return Math.min(1, Math.max(0, this._sharpness * (0.18 + 0.6 * (1 - this.scale)))); }
  get isContextLost() { return this.renderer.getContext?.()?.isContextLost?.() === true; }
  /** Nominal video memory: two history targets at output size plus the snapshot at internal size. */
  get bytes() { return 2 * this._ow * this._oh * (this.float ? 8 : 4) + this._iw * this._ih * 4; }

  /** Input textures of the internal image. Missing keys keep their value; null clears. */
  setInputs(inputs) {
    const U = this.uniforms;
    if ('color' in inputs) U.taauColor.value = inputs.color ?? null;
    if ('depth' in inputs) U.taauDepth.value = inputs.depth ?? null;
    if ('velocity' in inputs) U.taauVelocity.value = inputs.velocity ?? null;
    return this;
  }

  /**
   * Resize. Reallocates only on a real size change: the history (output size, then reset) or the
   * snapshot (internal allocated size). Returns true when anything was resized.
   */
  resize(outputWidth, outputHeight, internalWidth = this._iw || outputWidth, internalHeight = this._ih || outputHeight) {
    if (!isSize(outputWidth) || !isSize(outputHeight) || !isSize(internalWidth) || !isSize(internalHeight)) {
      throw RangeError('Bad TAAU size');
    }
    let changed = false;
    if (outputWidth !== this._ow || outputHeight !== this._oh) {
      this._ow = outputWidth; this._oh = outputHeight;
      this.read.setSize(outputWidth, outputHeight); this.write.setSize(outputWidth, outputHeight);
      this.uniforms.taauOut.value.set(outputWidth, outputHeight, 1 / outputWidth, 1 / outputHeight);
      this.reset();
      changed = true;
    }
    if (internalWidth !== this._iw || internalHeight !== this._ih) {
      this._iw = internalWidth; this._ih = internalHeight;
      this.snapshotTarget.setSize(internalWidth, internalHeight);
      changed = true;
    }
    if (changed) this.setView(this._kx, this._ky);
    return changed;
  }

  /**
   * Subrect view of the internal image: active = allocated * k (rounded like viewSize). Only writes
   * uniforms and the snapshot viewport; the history stays at output size and is kept.
   */
  setView(kx, ky = kx) {
    if (!(kx > 0 && kx <= 1 && ky > 0 && ky <= 1)) throw RangeError('Bad TAAU view');
    this._kx = kx; this._ky = ky;
    this._vw = viewSize(this._iw, kx); this._vh = viewSize(this._ih, ky);
    set4(this.uniforms.saltView.value, this._vw / this._iw, this._vh / this._ih, this._vw, this._vh);
    viewTarget(this.snapshotTarget, kx, ky);
    return this;
  }

  /** Forget the history (camera cut, teleport, context restore). */
  reset() {
    this.frames = 0;
    this._snapped = false;
    this.uniforms.taauJitter.value = this._zero;
  }

  /**
   * Shift the projection by phase frameIndex & 15 of the Halton(2, 3) pattern, in active internal pixels.
   * Call before the prepass and the main draw; restore(camera) after the scene draw. frameIndex defaults
   * to an internal counter. Returns the offset in internal pixels.
   */
  jitter(camera, frameIndex = this._frame) {
    if (this.disposed) throw Error('TAAU was disposed');
    // A frame without restore(): unshift the camera of that frame, not the new one.
    if (this._shifted) this.restore(this._camera);
    const offset = this.uniforms.taauJitter.value = this._phases[frameIndex & 15];
    this._frame = (frameIndex + 1) | 0;
    this._camera = camera;
    this._snapped = false;
    const p = camera.projectionMatrix;
    this._proj.copy(p); this._projInv.copy(camera.projectionMatrixInverse);
    // At negative view z, adding to column 2 moves the image left and down: internal texel i then
    // shows the unjittered point i + .5 + offset.
    p.elements[8] += 2 * offset.x / this._vw;
    p.elements[9] += 2 * offset.y / this._vh;
    camera.projectionMatrixInverse.copy(p).invert();
    this._shifted = true;
    return offset;
  }

  /** Put the unjittered projection back. Safe to call when nothing is shifted. */
  restore(camera) {
    if (!this._shifted) return;
    camera.projectionMatrix.copy(this._proj);
    camera.projectionMatrixInverse.copy(this._projInv);
    this._shifted = false;
  }

  /** Alias of restore. */
  clearJitter(camera) { this.restore(camera); }

  /**
   * Copy the active corner of source (default: the bound render target) into the snapshot target.
   * Call after the opaques and before the transparents of the jittered main camera, for example from
   * a marker's onBeforeRender (see createMarker). Saves and restores render target, viewport, scissor,
   * autoClear and info.autoReset (the nested draw must not reset the frame's render statistics).
   * Returns false when nothing was copied, also while a multisampled target is bound (its texture is
   * only resolved when the target is unbound, so it would hold the previous frame).
   */
  snapshot(source = this.renderer.getRenderTarget?.()?.texture ?? null) {
    if (this.disposed || !source || this.isContextLost) return false;
    const r = this.renderer, quad = this.quad;
    const old = r.getRenderTarget();
    if (old && old.samples > 0) return false;
    const face = r.getActiveCubeFace(), mip = r.getActiveMipmapLevel(), auto = r.autoClear;
    const info = r.info, autoReset = info ? info.autoReset : false;
    const state = r.state, scissorTest = state ? r.getScissorTest() : false;
    if (state) { r.getCurrentViewport(this._viewport); r.getScissor(this._scissor); }
    this._snapshot.uniforms.taauSource.value = source;
    r.autoClear = false;
    if (info) info.autoReset = false;
    try {
      r.setRenderTarget(this.snapshotTarget);
      quad.material = this._snapshot;
      quad.render(r);
    } finally {
      this._snapshot.uniforms.taauSource.value = null;
      if (info) info.autoReset = autoReset;
      r.autoClear = auto;
      r.setRenderTarget(old, face, mip);
      if (state) {
        state.viewport(this._viewport);
        if (old === null) { r.setScissor(this._scissor); r.setScissorTest(scissorTest); }
      }
    }
    this._snapped = true;
    return true;
  }

  /**
   * A marker mesh for the scene: drawn first among the transparents (renderOrder -1e9), writes
   * nothing, and calls snapshot() for the camera of the last jitter() once per frame.
   */
  createMarker() {
    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new BufferAttribute(new Float32Array(9), 3));
    const material = new MeshBasicMaterial({ transparent: true, depthTest: false, depthWrite: false, colorWrite: false });
    const marker = new Mesh(geometry, material);
    marker.name = 'Salt TAAU snapshot marker';
    marker.frustumCulled = false; marker.castShadow = false; marker.receiveShadow = false;
    marker.renderOrder = -1e9;
    marker.onBeforeRender = (renderer, scene, camera) => {
      if (camera === this._camera && !this._snapped) this.snapshot();
    };
    return marker;
  }

  /**
   * Resolve into the history and return the output texture (output size). camera is the main camera
   * with its projection restored. viewProj and previousViewProj (unjittered) are optional; without them
   * the current one is projection * matrixWorldInverse and the previous one is kept from the last call.
   */
  resolve(camera, viewProj = null, previousViewProj = null, { hasVelocity: velocityActive = true } = {}) {
    if (this.disposed) throw Error('TAAU was disposed');
    if (this.isContextLost) { this.reset(); return this.read.texture; }
    const U = this.uniforms, { near, far } = camera;
    const vp = viewProj ? this._vp.copy(viewProj)
      : this._vp.multiplyMatrices(this._shifted ? this._proj : camera.projectionMatrix, camera.matrixWorldInverse);
    const prev = previousViewProj ?? (this.frames ? this._prevVP : vp);
    this._inv.copy(vp).invert();
    U.taauReproject.value.multiplyMatrices(prev, this._inv);
    const ie = this._inv.elements, w = U.taauInvW.value;
    w[0] = ie[3]; w[1] = ie[7]; w[2] = ie[11]; w[3] = ie[15];
    // A bad near or far (0, negative, far <= near, NaN) keeps the last good range: the codes stay finite.
    if ((near !== this._near || far !== this._far) && near > 0 && far > near && far < Infinity) {
      this._near = near; this._far = far;
      U.taauZRange.value.set(1 / near, 1 / far, far, 1 / Math.log2(far / near));
    }
    if (!this.frames) this._keepRange();
    // Inline compare-and-store: a double passed to or returned from a call that is not inlined is boxed.
    const b = U.taauBlend.value, f = U.taauFlags.value, n = this.frames;
    const history = n ? Math.min(this.historyMax, n / (n + 1)) : 0, sharp = this._sharpness;
    const rcas = Math.min(1, Math.max(0, sharp * (0.18 + 0.6 * (1 - this._vw / this._ow))));
    if (b.x !== history) b.x = history;
    if (b.y !== this.velocityDecay) b.y = this.velocityDecay;
    if (b.z !== this.reactiveScale) b.z = this.reactiveScale;
    if (b.w !== rcas) b.w = rcas;
    const hasVelocity = velocityActive && U.taauVelocity.value ? 1 : 0, hasSnapshot = this._snapped ? 1 : 0;
    if (f.x !== hasVelocity) f.x = hasVelocity;
    if (f.y !== hasSnapshot) f.y = hasSnapshot;
    if (f.z !== this.gammaMover) f.z = this.gammaMover;
    if (f.w !== this.gammaStatic) f.w = this.gammaStatic;
    U.taauHistory.value = this.read.texture;
    const r = this.renderer, quad = this.quad;
    const old = r.getRenderTarget(), face = r.getActiveCubeFace(), mip = r.getActiveMipmapLevel(), auto = r.autoClear;
    r.autoClear = false;
    try {
      r.setRenderTarget(this.write);
      quad.material = this._resolve;
      quad.render(r);
    } finally {
      r.autoClear = auto;
      r.setRenderTarget(old, face, mip);
    }
    const swap = this.read; this.read = this.write; this.write = swap;
    this._keepRange();
    this._prevVP.copy(vp);
    this._snapped = false;
    this.frames++;
    return this.read.texture;
  }

  // lastRange = zRange, written only on a change (Vector4.copy across maps can box a double per field).
  _keepRange() {
    const L = this.uniforms.taauLastRange.value, Z = this.uniforms.taauZRange.value;
    if (L.x !== Z.x) L.x = Z.x;
    if (L.y !== Z.y) L.y = Z.y;
    if (L.z !== Z.z) L.z = Z.z;
    if (L.w !== Z.w) L.w = Z.w;
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.read.dispose(); this.write.dispose(); this.snapshotTarget.dispose();
    this._resolve.dispose(); this._snapshot.dispose();
    // Not quad.dispose(): every FullScreenQuad of three shares one module geometry (Pass.js), which the
    // other passes (depth pyramid, SSR, probe atlas, lens) still draw with.
    this.quad.material = null;
    this._canvas?.removeEventListener?.('webglcontextrestored', this._onRestored, false);
    this._canvas = null;
    for (const key of ['taauColor', 'taauDepth', 'taauVelocity', 'taauHistory', 'taauSnapshot']) this.uniforms[key].value = null;
    this._camera = null; this._snapped = false;
  }
}

/** Create a TAAU. options.outputSize [w, h] is required. */
export function createTAAU(renderer, options) {
  return new TAAU(renderer, options);
}
