// Box-projected GGX specular probe atlas of photoreal30. Salt's own code (MIT).
//
// One 2D texture holds up to 16 local reflection probes. Every slot is a cell of T x 1.5T texels
// (T = tile, default 128) with four octahedral tiles of the prefiltered radiance:
//   level 0  T x T     at (0, 0)       roughness 0     (plain octahedral copy of the capture)
//   level 1  T/2       at (0, T)       roughness 0.25  (GGX, importance sampled)
//   level 2  T/4       at (T/2, T)     roughness 0.5
//   level 3  T/8       at (3T/4, T)    roughness 1
// Cells fill rows of up to 4 columns: 8 slots at T = 128 make a 512 x 384 atlas.
// Octahedral layout with +Y at the tile centre (the upper hemisphere gets the most texels); a direction
// maps to p = d.xz / (|x|+|y|+|z|), folded over the diagonals when d.y < 0, uv = p * 0.5 + 0.5.
// Texel centres span uv 0 to 1 exactly (texel k of a size-s tile holds uv = k / (s - 1)), so the edge
// texels on both sides of an octahedral fold hold the same direction. Readers clamp each tap to the
// texel centres of its tile, so tiles never bleed into each other.
//
// Format: R11G11B10F (UnsignedInt101111Type, always RGBFormat for that type: ANGLE D3D11 renders it only
// so) when EXT_color_buffer_float exists, RGBA16F on request, else RGBA8 with a square-root encode over
// the range 0 to 16 (saltProbeDecode: v * v * 16).
//
// Baking is sliced: a slot takes 10 steps, 6 cube faces (128 px CubeCamera layout, one face per step)
// into one shared WebGLCubeRenderTarget, then one prefilter pass per level into its tile. bakeStep(scene)
// runs one step per call (one per frame in the pipeline); bake(scene) runs everything at once at load.
// Every step is a capture: beginCapture() / endCapture(), shadow map autoUpdate and needsUpdate off and
// restored in finally, hooked materials read no probe while their own probe is drawn, nothing runs while
// the context is lost, and a restored context bakes every slot again.
//
// Materials (MeshStandardMaterial, MeshPhysicalMaterial) read the atlas through apply(): 1 texture unit
// under the strict 14-unit cap. The hook runs right after #include <lights_fragment_maps> and replaces the
// IBL specular radiance (and the clearcoat radiance) with the local probe radiance, so the order is
// probe -> SSR (before lights_fragment_end) -> RE_IndirectSpecular, and the specular occlusion of the
// visibility buffer and the multi-scatter term of indirect.js, which act inside RE_IndirectSpecular, stay.
// Per pixel: the 2 slots with the largest influence weight (distance to the faces of the influence box =
// the room box grown by `grow`, faded over `fade` metres, smoothstep), their radiance mixed with weights
// normalized to 1, and the result blended over the original radiance by the coverage min(w1 + w2, 1).
// Outside every influence box the original radiance stays, so no probe leaks through a wall. Each probe
// direction comes from a box-projected reflection ray (slab test, far exit distance, start clamped into
// the box). Roughness picks two neighbouring levels, mixed linearly (manual trilinear).
// Anisotropy is not modelled (the probe uses the bent reflection vector of Three's isotropic path) and
// envMapIntensity does not scale probes (setIntensity does).
import {
  Group, HalfFloatType, LinearFilter, LinearMipmapLinearFilter, NoBlending, PerspectiveCamera, RGBAFormat,
  RGBFormat, ShaderMaterial, UnsignedByteType, UnsignedInt101111Type, Vector3, Vector4, WebGLCubeRenderTarget,
  WebGLRenderTarget
} from 'three';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import { beginCapture, endCapture } from './capture-scope.js';
import { claimUnits, hookMaterial, removeTextureUnits, snapshotUnits } from './material-hooks.js';
import { targetBytes } from './budget.js';

/** Most slots one atlas can hold. */
export const PROBE_ATLAS_MAX_SLOTS = 16;
/** Perceptual roughness of the four prefiltered levels. */
export const PROBE_ROUGHNESS = Object.freeze([0, 0.25, 0.5, 1]);
/** Steps of one slot bake: 6 faces and 4 levels. */
export const PROBE_BAKE_STEPS = 10;
/** Upper end of the RGBA8 fallback encode. */
export const PROBE_LOW_RANGE = 16;

export const PROBE_ATLAS_DEFAULTS = Object.freeze({
  slots: 8, tile: 128, captureSize: 128, precision: 'packed', samples: 32, near: 0.05, far: 1000,
  intensity: 1, fade: 0.5, grow: 0
});

const MAT_ID = 'salt-probe-atlas-v1';
const UNIT_KEY = 'salt-probe-atlas';
const OWNERS = new WeakMap(); // material -> ProbeAtlas that hooked it
const COLUMNS = 4;

const pow2 = (v, lo, hi) => Number.isInteger(v) && v >= lo && v <= hi && (v & (v - 1)) === 0;
const num = v => typeof v === 'number' && Number.isFinite(v);

/**
 * GLSL of the readers: octahedral encode, tile taps, box projection and influence weights. Needs
 * SALT_PROBE_N (slot count) defined first, SALT_PROBE_LOW on the RGBA8 path.
 */
export const PROBE_ATLAS_GLSL = `
#ifndef SALT_PROBE_ATLAS_GLSL
#define SALT_PROBE_ATLAS_GLSL
uniform sampler2D saltProbeAtlas;
// x tile T, y columns, z 1 / atlas width, w 1 / atlas height.
uniform vec4 saltProbeGrid;
// x reading on (0 or 1), y intensity.
uniform vec4 saltProbeMix;
// xyz capture point, w ready (0 or 1).
uniform vec4 saltProbePos[SALT_PROBE_N];
// xyz room box min, w fade margin in metres.
uniform vec4 saltProbeMin[SALT_PROBE_N];
// xyz room box max, w influence grow in metres.
uniform vec4 saltProbeMax[SALT_PROBE_N];
vec3 saltProbeDecode(vec3 v){
  #ifdef SALT_PROBE_LOW
    return v*v*${PROBE_LOW_RANGE.toFixed(1)};
  #else
    return v;
  #endif
}
vec2 saltProbeOct(vec3 d){
  d/=max(abs(d.x)+abs(d.y)+abs(d.z),1.e-6);
  vec2 p=d.xz;
  if(d.y<0.)p=(1.-abs(p.yx))*vec2(p.x>=0.?1.:-1.,p.y>=0.?1.:-1.);
  return p*.5+.5;
}
// Influence weight of slot i at the world point p: 0 outside, smooth 0 to 1 over the fade margin.
float saltProbeWeight(int i,vec3 p){
  vec4 a=saltProbeMin[i],b=saltProbeMax[i];
  vec3 lo=p-(a.xyz-b.w),hi=(b.xyz+b.w)-p;
  float d=min(min(min(lo.x,lo.y),lo.z),min(min(hi.x,hi.y),hi.z));
  float w=clamp(d/max(a.w,1.e-3),0.,1.);
  return w*w*(3.-2.*w)*saltProbePos[i].w;
}
// Box projection: the ray from p (clamped into the room box) along r leaves the box at the smallest of
// the per-axis exit distances; the probe looks from its capture point towards that exit.
vec3 saltProbeDir(int i,vec3 p,vec3 r){
  vec3 lo=saltProbeMin[i].xyz,hi=saltProbeMax[i].xyz;
  vec3 q=clamp(p,lo,hi);
  vec3 rr=vec3(r.x>=0.?1.:-1.,r.y>=0.?1.:-1.,r.z>=0.?1.:-1.)*max(abs(r),vec3(1.e-5));
  vec3 t=(mix(lo,hi,step(0.,rr))-q)/rr;
  float tf=max(min(min(t.x,t.y),t.z),0.);
  vec3 d=q+r*tf-saltProbePos[i].xyz;
  float l2=dot(d,d);
  return l2>1.e-8?d*inversesqrt(l2):r;
}
vec3 saltProbeTap(int i,int lv,vec2 uv){
  float T=saltProbeGrid.x,s=T*exp2(-float(lv));
  int cols=int(saltProbeGrid.y+.5);
  vec2 o=vec2(float(i-(i/cols)*cols)*T,float(i/cols)*T*1.5)+(lv==0?vec2(0.):vec2(T-2.*s,T));
  // Texel centres span exactly [0, 1]: the edge texels hold the edge directions, so mirrored texels
  // across the lower-hemisphere fold store the same direction (no seam crease).
  vec2 px=o+.5+clamp(uv,0.,1.)*(s-1.);
  return saltProbeDecode(textureLod(saltProbeAtlas,px*saltProbeGrid.zw,0.).rgb);
}
// Perceptual roughness to a level position: piecewise linear through ${PROBE_ROUGHNESS.join(', ')}.
float saltProbeLevel(float r){
  float l=r<=${PROBE_ROUGHNESS[1].toFixed(2)}?r*${(1 / PROBE_ROUGHNESS[1]).toFixed(1)}:r<=${PROBE_ROUGHNESS[2].toFixed(2)}?1.+(r-${PROBE_ROUGHNESS[1].toFixed(2)})*${(1 / (PROBE_ROUGHNESS[2] - PROBE_ROUGHNESS[1])).toFixed(1)}:2.+(r-${PROBE_ROUGHNESS[2].toFixed(2)})*${(1 / (PROBE_ROUGHNESS[3] - PROBE_ROUGHNESS[2])).toFixed(1)};
  return clamp(l,0.,3.);
}
vec3 saltProbeSample(int i,vec3 p,vec3 r,float rough){
  vec2 uv=saltProbeOct(saltProbeDir(i,p,r));
  float l=saltProbeLevel(rough);
  int l0=int(floor(l)),l1=min(l0+1,3);
  return mix(saltProbeTap(i,l0,uv),saltProbeTap(i,l1,uv),l-float(l0));
}
#endif
`;

// After lights_fragment_maps: radiance holds Three's IBL specular (0 without an envMap).
const MAT_MAIN = `
#if defined( RE_IndirectSpecular )
if(saltProbeMix.x>.5){
  vec3 saltProbeP=((vec4(geometryPosition,1.)-viewMatrix[3])*viewMatrix).xyz;
  float saltW1=0.,saltW2=0.;
  int saltI1=0,saltI2=0;
  for(int i=0;i<SALT_PROBE_N;i++){
    float w=saltProbeWeight(i,saltProbeP);
    if(w>saltW1){saltW2=saltW1;saltI2=saltI1;saltW1=w;saltI1=i;}
    else if(w>saltW2){saltW2=w;saltI2=i;}
  }
  if(saltW1>0.){
    float saltK=1./(saltW1+saltW2),saltCover=min(saltW1+saltW2,1.);
    // A back-facing normal (dot(N, V) < 0) gives R = -N, and the bend toward N can cancel to 0.
    vec3 saltB=mix(reflect(-geometryViewDir,geometryNormal),geometryNormal,material.roughness*material.roughness);
    vec3 saltR=inverseTransformDirection(dot(saltB,saltB)>1.e-8?normalize(saltB):geometryNormal,viewMatrix);
    vec3 saltL=saltProbeSample(saltI1,saltProbeP,saltR,material.roughness)*(saltW1*saltK);
    if(saltW2>0.)saltL+=saltProbeSample(saltI2,saltProbeP,saltR,material.roughness)*(saltW2*saltK);
    radiance=mix(radiance,saltL*saltProbeMix.y,saltCover);
    #ifdef USE_CLEARCOAT
      vec3 saltCB=mix(reflect(-geometryViewDir,geometryClearcoatNormal),geometryClearcoatNormal,material.clearcoatRoughness*material.clearcoatRoughness);
      vec3 saltC=inverseTransformDirection(dot(saltCB,saltCB)>1.e-8?normalize(saltCB):geometryClearcoatNormal,viewMatrix);
      vec3 saltCL=saltProbeSample(saltI1,saltProbeP,saltC,material.clearcoatRoughness)*(saltW1*saltK);
      if(saltW2>0.)saltCL+=saltProbeSample(saltI2,saltProbeP,saltC,material.clearcoatRoughness)*(saltW2*saltK);
      clearcoatRadiance=mix(clearcoatRadiance,saltCL*saltProbeMix.y,saltCover);
    #endif
  }
}
#endif
`;

const VERTEX = `
void main(){gl_Position=vec4(position.xy,0.,1.);}
`;

// One prefilter pass into one tile. Level 0 copies (SALT_PROBE_COPY), levels 1 to 3 integrate GGX with
// N = V = R (Karis split sum), Hammersley points and filtered importance sampling: each sample reads the
// cube mip whose texel solid angle matches the sample's share of the lobe.
const PREFILTER = `
uniform samplerCube saltProbeCube;
// xy tile origin in atlas texels, z tile size, w perceptual roughness.
uniform vec4 saltProbeTile;
// x cube face size, y cube top mip, z level-0 copy lod.
uniform vec4 saltProbeSrc;
vec3 saltProbeOctDir(vec2 uv){
  vec2 p=uv*2.-1.;
  vec3 n=vec3(p.x,1.-abs(p.x)-abs(p.y),p.y);
  if(n.y<0.)n.xz=(1.-abs(n.zx))*vec2(n.x>=0.?1.:-1.,n.z>=0.?1.:-1.);
  return normalize(n);
}
float saltProbeRadInv(uint b){
  b=(b<<16u)|(b>>16u);
  b=((b&0x55555555u)<<1u)|((b&0xAAAAAAAAu)>>1u);
  b=((b&0x33333333u)<<2u)|((b&0xCCCCCCCCu)>>2u);
  b=((b&0x0F0F0F0Fu)<<4u)|((b&0xF0F0F0F0u)>>4u);
  b=((b&0x00FF00FFu)<<8u)|((b&0xFF00FF00u)>>8u);
  return float(b)*2.3283064365386963e-10;
}
void main(){
  // Texel centres onto exact [0, 1] (the inverse of saltProbeTap).
  vec2 uv=(gl_FragCoord.xy-saltProbeTile.xy-.5)/max(saltProbeTile.z-1.,1.);
  vec3 N=saltProbeOctDir(clamp(uv,0.,1.));
  vec3 c;
  #ifdef SALT_PROBE_COPY
    c=textureLod(saltProbeCube,N,saltProbeSrc.z).rgb;
  #else
    float a=saltProbeTile.w*saltProbeTile.w,a2=a*a;
    vec3 up=abs(N.y)<.999?vec3(0.,1.,0.):vec3(1.,0.,0.);
    vec3 X=normalize(cross(up,N)),Y=cross(N,X);
    float texel=12.566371/(6.*saltProbeSrc.x*saltProbeSrc.x);
    vec3 sum=vec3(0.);
    float weights=0.;
    for(int i=0;i<SALT_PROBE_SAMPLES;i++){
      float u=(float(i)+.5)/float(SALT_PROBE_SAMPLES),v=saltProbeRadInv(uint(i));
      float phi=6.2831853*v;
      float ct=sqrt((1.-u)/(1.+(a2-1.)*u)),st=sqrt(max(1.-ct*ct,0.));
      vec3 H=X*(st*cos(phi))+Y*(st*sin(phi))+N*ct;
      vec3 L=2.*dot(N,H)*H-N;
      float nl=dot(N,L);
      if(nl>0.){
        float q=ct*ct*(a2-1.)+1.;
        float pdf=a2/(3.14159265*q*q)*.25;
        float lod=clamp(.5*log2(1./(float(SALT_PROBE_SAMPLES)*pdf*texel+1.e-6))+1.,0.,saltProbeSrc.y);
        sum+=textureLod(saltProbeCube,L,lod).rgb*nl;
        weights+=nl;
      }
    }
    c=sum/max(weights,1.e-4);
  #endif
  c=any(isnan(c))||any(isinf(c))?vec3(0.):clamp(c,vec3(0.),vec3(6.e4));
  #ifdef SALT_PROBE_LOW
    gl_FragColor=vec4(sqrt(clamp(c*${(1 / PROBE_LOW_RANGE).toFixed(4)},0.,1.)),1.);
  #else
    gl_FragColor=vec4(c,1.);
  #endif
}
`;

/** Atlas texel rectangle [x, y, size] of one level tile of one slot. */
export function probeTileRect(tile, slot, level, columns = COLUMNS) {
  const s = tile >> level, x = (slot % columns) * tile, y = Math.floor(slot / columns) * tile * 1.5;
  return level === 0 ? [x, y, s] : [x + tile - 2 * s, y + tile, s];
}

const toVec = (v, out, what) => {
  if (Array.isArray(v) || ArrayBuffer.isView(v)) out.set(v[0], v[1], v[2]);
  else if (v && num(v.x) && num(v.y) && num(v.z)) out.set(v.x, v.y, v.z);
  else throw TypeError(`ProbeAtlas.setSlot: ${what} must be a Vector3 or [x, y, z]`);
  if (!num(out.x) || !num(out.y) || !num(out.z)) throw TypeError(`ProbeAtlas.setSlot: ${what} must be finite`);
  return out;
};

export class ProbeAtlas {
  constructor(renderer, options = {}) {
    if (!renderer || typeof renderer.render !== 'function') throw TypeError('ProbeAtlas expects a WebGLRenderer');
    const o = { ...PROBE_ATLAS_DEFAULTS, ...options };
    if (!Number.isInteger(o.slots) || o.slots < 1 || o.slots > PROBE_ATLAS_MAX_SLOTS)
      throw RangeError(`ProbeAtlas: slots must be an integer from 1 to ${PROBE_ATLAS_MAX_SLOTS}`);
    if (!pow2(o.tile, 32, 512)) throw RangeError('ProbeAtlas: tile must be a power of two from 32 to 512');
    if (!pow2(o.captureSize, 16, 512)) throw RangeError('ProbeAtlas: captureSize must be a power of two from 16 to 512');
    if (!Number.isInteger(o.samples) || o.samples < 4 || o.samples > 256) throw RangeError('ProbeAtlas: samples must be an integer from 4 to 256');
    if (o.precision !== 'packed' && o.precision !== 'half') throw RangeError('ProbeAtlas: precision must be "packed" or "half"');
    if (!(o.near > 0 && o.far > o.near)) throw RangeError('ProbeAtlas: need 0 < near < far');
    if (!(num(o.intensity) && o.intensity >= 0)) throw RangeError('ProbeAtlas: intensity must be a number >= 0');
    if (!(num(o.fade) && o.fade > 0)) throw RangeError('ProbeAtlas: fade must be a positive number of metres');
    if (!num(o.grow)) throw RangeError('ProbeAtlas: grow must be a finite number of metres');
    this.renderer = renderer;
    this.slots = o.slots;
    this.tile = o.tile;
    this.captureSize = o.captureSize;
    this.samples = o.samples;
    this.defaultFade = o.fade;
    this.defaultGrow = o.grow;
    this.columns = Math.min(COLUMNS, o.slots);
    this.rows = Math.ceil(o.slots / COLUMNS);
    this.width = this.columns * o.tile;
    this.height = this.rows * o.tile * 1.5;
    /** true without EXT_color_buffer_float: RGBA8 atlas with the square-root encode, 8-bit capture. */
    this.low = !renderer.extensions?.has?.('EXT_color_buffer_float');
    const type = this.low ? UnsignedByteType : o.precision === 'half' ? HalfFloatType : UnsignedInt101111Type;
    this.atlas = new WebGLRenderTarget(this.width, this.height, {
      type,
      // ANGLE D3D11: UnsignedInt101111Type renders only with RGBFormat.
      format: type === UnsignedInt101111Type ? RGBFormat : RGBAFormat,
      minFilter: LinearFilter, magFilter: LinearFilter, generateMipmaps: false, depthBuffer: false
    });
    this.atlas.texture.name = 'Salt probe atlas';
    this.atlas.scissorTest = true;
    this.capture = new WebGLCubeRenderTarget(o.captureSize, {
      type: this.low ? UnsignedByteType : HalfFloatType, format: RGBAFormat,
      generateMipmaps: true, minFilter: LinearMipmapLinearFilter, magFilter: LinearFilter
    });
    this.capture.texture.name = 'Salt probe capture';
    this.capture.texture.mipmapsAutoUpdate = false;

    const N = o.slots, list = () => Array.from({ length: N }, () => new Vector4(0, 0, 0, 0));
    /** Shared uniform objects of the hooked materials: values change without a recompile. */
    this.materialUniforms = {
      saltProbeAtlas: { value: this.atlas.texture },
      saltProbeGrid: { value: new Vector4(o.tile, this.columns, 1 / this.width, 1 / this.height) },
      saltProbeMix: { value: new Vector4(1, o.intensity, 0, 0) },
      saltProbePos: { value: list() },
      saltProbeMin: { value: list() },
      saltProbeMax: { value: list() }
    };
    const prefix = `#define SALT_PROBE_N ${N}\n${this.low ? '#define SALT_PROBE_LOW\n' : ''}`;
    this._pars = prefix + PROBE_ATLAS_GLSL;
    this._main = MAT_MAIN;

    const top = Math.log2(o.captureSize);
    this._prefilterUniforms = {
      saltProbeCube: { value: this.capture.texture },
      saltProbeTile: { value: new Vector4() },
      // Level 0: an octahedral texel covers about 6 C^2 / T^2 cube texels; read half a mip finer than that.
      saltProbeSrc: { value: new Vector4(o.captureSize, top, Math.max(0, 0.5 * Math.log2(6 * o.captureSize * o.captureSize / (o.tile * o.tile)) - 0.5), 0) }
    };
    const make = (name, defines) => new ShaderMaterial({
      name, vertexShader: VERTEX, fragmentShader: PREFILTER, uniforms: this._prefilterUniforms,
      defines: { SALT_PROBE_SAMPLES: o.samples, ...(this.low ? { SALT_PROBE_LOW: 1 } : {}), ...defines },
      depthTest: false, depthWrite: false, blending: NoBlending, toneMapped: false
    });
    this._copy = make('Salt probe copy', { SALT_PROBE_COPY: 1 });
    this._ggx = make('Salt probe GGX prefilter', {});
    this._quad = new FullScreenQuad(null);

    // Six face cameras in the CubeCamera layout of the WebGL coordinate system.
    this._rig = new Group();
    this._faces = [];
    const looks = [[1, 0, 0, 0, 1, 0], [-1, 0, 0, 0, 1, 0], [0, 1, 0, 0, 0, -1], [0, -1, 0, 0, 0, 1], [0, 0, 1, 0, 1, 0], [0, 0, -1, 0, 1, 0]];
    for (const [x, y, z, ux, uy, uz] of looks) {
      const cam = new PerspectiveCamera(-90, 1, o.near, o.far);
      cam.up.set(ux, uy, uz);
      cam.lookAt(x, y, z);
      if (Number.isInteger(o.layers)) cam.layers.mask = o.layers;
      this._rig.add(cam);
      this._faces.push(cam);
    }
    this._rig.updateMatrixWorld(true);

    this._defined = new Uint8Array(N);
    this._dirty = new Uint8Array(N);
    this._want = Array.from({ length: N }, () => new Vector3()); // capture point asked for
    this._job = -1;
    this._phase = 0;
    this._next = 0;
    this._jobPos = new Vector3();
    this._hidden = [];
    this._hiddenCount = 0;
    this.ignore = new Set();
    // Bound once: Set.forEach with it allocates no iterator per step.
    // The list keeps its length (entries are cleared, not dropped), so its backing store is not reallocated.
    this._hide = o => { if (o?.visible) { this._hidden[this._hiddenCount++] = o; o.visible = false; } };
    this._materials = new Map();
    this.enabled = true;
    this.disposed = false;
    this.bakes = 0;
    this.steps = 0;
    this._busy = false;
    // A lost context drops the atlas: every defined slot reads nothing until it is baked again.
    this._restored = () => {
      const pos = this.materialUniforms.saltProbePos.value;
      for (let i = 0; i < N; i++) if (this._defined[i]) { this._dirty[i] = 1; pos[i].w = 0; }
      this._job = -1;
      this._phase = 0;
    };
    this._canvas = renderer.domElement ?? null;
    this._canvas?.addEventListener?.('webglcontextrestored', this._restored);
  }

  /** Atlas texture (sample it with saltProbeDecode). */
  get texture() { return this.atlas.texture; }
  /** Shared uniforms of the hooked materials. */
  get uniforms() { return this.materialUniforms; }
  /** Prefilter materials, for LensPass.warmup. */
  get materials() { return [this._copy, this._ggx]; }
  /** Atlas format name. */
  get format() {
    const t = this.atlas.texture.type;
    return t === UnsignedInt101111Type ? 'R11G11B10F' : t === HalfFloatType ? 'RGBA16F' : 'RGBA8';
  }
  /** Video memory of the atlas and the capture cube (with its mips and depth). */
  get bytes() { return targetBytes(this.atlas, this.renderer) + targetBytes(this.capture, this.renderer); }
  /** Steps left before every dirty slot is baked. */
  get pending() {
    let n = this._job >= 0 ? PROBE_BAKE_STEPS - this._phase : 0;
    // _pick() clears the job's flag, so a dirty job slot was moved mid-bake and bakes once more.
    for (let i = 0; i < this.slots; i++) if (this._dirty[i]) n += PROBE_BAKE_STEPS;
    return n;
  }
  /** Hooked materials. */
  get applied() { return [...this._materials.keys()]; }

  /**
   * Define or move slot `index`: capture point, room box (box projection) and blend shape. The influence
   * box is the room box grown by `grow` metres; the weight fades in over `fade` metres inside it. A new
   * slot or a moved capture point bakes again (bake: false skips that); a box change alone is uniform-only.
   * The slot keeps reading its last bake, with its old capture point, until the new bake is complete.
   */
  setSlot(index, { position, box = null, min = box?.min, max = box?.max, fade = this.defaultFade, grow = this.defaultGrow, bake } = {}) {
    this._check(index);
    const U = this.materialUniforms, w = this._want[index];
    const p = toVec(position, new Vector3(), 'position');
    const lo = toVec(min, new Vector3(), 'min'), hi = toVec(max, new Vector3(), 'max');
    if (!(lo.x < hi.x && lo.y < hi.y && lo.z < hi.z)) throw RangeError('ProbeAtlas.setSlot: box min must be below max on every axis');
    if (!(num(fade) && fade > 0)) throw RangeError('ProbeAtlas.setSlot: fade must be a positive number of metres');
    if (!num(grow)) throw RangeError('ProbeAtlas.setSlot: grow must be a finite number of metres');
    const moved = !this._defined[index] || !w.equals(p);
    U.saltProbeMin.value[index].set(lo.x, lo.y, lo.z, fade);
    U.saltProbeMax.value[index].set(hi.x, hi.y, hi.z, grow);
    w.copy(p);
    if (!this._defined[index]) U.saltProbePos.value[index].set(p.x, p.y, p.z, 0);
    this._defined[index] = 1;
    if (bake ?? moved) this._dirty[index] = 1;
    return this;
  }

  /** Remove slot `index`: it reads nothing and bakes no more. */
  clearSlot(index) {
    this._check(index);
    this._defined[index] = 0;
    this._dirty[index] = 0;
    if (this._job === index) { this._job = -1; this._phase = 0; }
    this.materialUniforms.saltProbePos.value[index].w = 0;
    return this;
  }

  /** Bake slot `index` again (every defined slot without an index). */
  invalidate(index) {
    if (index === undefined) { for (let i = 0; i < this.slots; i++) this._dirty[i] = this._defined[i]; return this; }
    this._check(index);
    if (this._defined[index]) this._dirty[index] = 1;
    return this;
  }

  /** Objects hidden while probes are captured (the player, particles). */
  exclude(...objects) { for (const o of objects) this.ignore.add(o); return this; }
  include(...objects) { for (const o of objects) this.ignore.delete(o); return this; }

  /** Reading on or off in every hooked material (uniform write only). */
  enable(flag = true) { this.enabled = !!flag; this.materialUniforms.saltProbeMix.value.x = this.enabled ? 1 : 0; return this; }
  /** Scale of the probe radiance. */
  setIntensity(value) {
    if (!(num(value) && value >= 0)) throw RangeError('ProbeAtlas.setIntensity: need a number >= 0');
    this.materialUniforms.saltProbeMix.value.y = value;
    return this;
  }

  /**
   * One bake step per call, at most `steps` steps: a cube face, or one prefilter level. Returns the steps
   * done (0 when nothing is dirty, while disposed, during another bake step, or while the context is lost).
   * Allocation free.
   */
  bakeStep(scene, steps = 1) {
    if (this.disposed || this._busy || this.renderer.getContext?.()?.isContextLost?.()) return 0;
    let done = 0;
    while (done < steps) {
      if (this._job < 0 && !this._pick()) break;
      this._step(scene);
      done++;
    }
    return done;
  }

  /** Bake at load: every dirty slot (or only slot `index`) completely, now. Returns the steps done. */
  bake(scene, index) {
    if (index !== undefined) {
      this._check(index);
      if (!this._defined[index]) return 0;
      // A slot moved while it was mid-bake starts over from its new capture point.
      if (this._job !== index || this._dirty[index]) {
        // A slot interrupted halfway bakes again later.
        if (this._job >= 0 && this._job !== index) this._dirty[this._job] = 1;
        this._job = index; this._phase = 0; this._dirty[index] = 0; this._jobPos.copy(this._want[index]); }
      let n = 0;
      while (this._job === index) { const k = this.bakeStep(scene, 1); if (!k) break; n += k; }
      return n;
    }
    let n = 0;
    for (;;) { const k = this.bakeStep(scene, 1); if (!k) break; n += k; }
    return n;
  }

  _check(index) {
    if (this.disposed) throw Error('ProbeAtlas was disposed');
    if (!Number.isInteger(index) || index < 0 || index >= this.slots) throw RangeError(`ProbeAtlas: slot ${index} is outside 0 to ${this.slots - 1}`);
  }

  // Start the next dirty slot, round robin.
  _pick() {
    for (let k = 0; k < this.slots; k++) {
      const i = (this._next + k) % this.slots;
      if (this._dirty[i] && this._defined[i]) {
        this._dirty[i] = 0;
        this._job = i;
        this._phase = 0;
        this._next = (i + 1) % this.slots;
        this._jobPos.copy(this._want[i]);
        return true;
      }
    }
    return false;
  }

  _step(scene) {
    const r = this.renderer, U = this.materialUniforms, mix = U.saltProbeMix.value;
    const previous = r.getRenderTarget(), face = r.getActiveCubeFace(), mip = r.getActiveMipmapLevel();
    const auto = r.autoClear, autoColor = r.autoClearColor, autoDepth = r.autoClearDepth, autoStencil = r.autoClearStencil;
    const xr = r.xr?.enabled ?? false, shadows = r.shadowMap.autoUpdate, pending = r.shadowMap.needsUpdate;
    const reading = mix.x, phase = this._phase, slot = this._job, h = this._hidden;
    this._busy = true;
    beginCapture();
    try {
      // A requested shadow map belongs to the main view: probe faces and passes must not redraw it.
      r.shadowMap.autoUpdate = false;
      r.shadowMap.needsUpdate = false;
      if (r.xr) r.xr.enabled = false;
      // Hooked materials drawn into a probe read no probe (no feedback from the old bake).
      mix.x = 0;
      if (phase < 6) {
        this.ignore.forEach(this._hide);
        this._rig.position.copy(this._jobPos);
        this._rig.updateMatrixWorld(true);
        const tex = this.capture.texture;
        // Cube mips once, after the last face.
        tex.mipmapsAutoUpdate = phase === 5;
        // Every face starts clean, whatever the caller's partial clear flags are.
        r.autoClear = true;
        r.autoClearColor = true;
        r.autoClearDepth = true;
        r.autoClearStencil = true;
        r.setRenderTarget(this.capture, phase, 0);
        r.render(scene, this._faces[phase]);
      } else {
        // probeTileRect without the array.
        const level = phase - 6, T = this.tile, s = T >> level, t = this.atlas;
        const x = (slot % this.columns) * T + (level === 0 ? 0 : T - 2 * s);
        const y = Math.floor(slot / this.columns) * T * 1.5 + (level === 0 ? 0 : T);
        this._prefilterUniforms.saltProbeTile.value.set(x, y, s, PROBE_ROUGHNESS[level]);
        t.viewport.set(x, y, s, s);
        t.scissor.set(x, y, s, s);
        r.autoClear = false;
        r.setRenderTarget(t);
        this._quad.material = level === 0 ? this._copy : this._ggx;
        this._quad.render(r);
      }
      this._phase++;
      this.steps++;
      if (this._phase >= PROBE_BAKE_STEPS) {
        const p = U.saltProbePos.value[slot];
        p.set(this._jobPos.x, this._jobPos.y, this._jobPos.z, 1);
        this._job = -1;
        this._phase = 0;
        this.bakes++;
      }
    } finally {
      try {
        for (let i = 0; i < this._hiddenCount; i++) { h[i].visible = true; h[i] = null; }
        this._hiddenCount = 0;
        this.capture.texture.mipmapsAutoUpdate = false;
        r.autoClear = auto;
        r.autoClearColor = autoColor;
        r.autoClearDepth = autoDepth;
        r.autoClearStencil = autoStencil;
        if (r.xr) r.xr.enabled = xr;
        r.setRenderTarget(previous, face, mip);
        r.shadowMap.autoUpdate = shadows;
        r.shadowMap.needsUpdate = pending;
        mix.x = reading;
      } finally { this._busy = false; endCapture(); }
    }
  }

  /**
   * Read the atlas in a MeshStandardMaterial or MeshPhysicalMaterial: 1 texture unit (claimUnits, strict
   * 14-unit cap in photoreal30). Returns a handle; apply() twice returns the same handle.
   */
  apply(material, options = {}) {
    if (this.disposed) throw Error('ProbeAtlas was disposed');
    if (!material?.isMeshStandardMaterial) throw TypeError('ProbeAtlas.apply expects a MeshStandardMaterial or MeshPhysicalMaterial');
    const known = this._materials.get(material);
    if (known) return known;
    const owner = OWNERS.get(material);
    if (owner && owner !== this) throw Error('ProbeAtlas.apply: the material already reads another probe atlas');
    const restore = snapshotUnits(material, UNIT_KEY);
    claimUnits(material, 1, UNIT_KEY, options);
    let hook;
    try {
      hook = hookMaterial(material, MAT_ID, patch => patch.uniforms(this.materialUniforms)
        .fragment('lights_physical_pars_fragment', this._pars)
        .fragment('lights_fragment_maps', this._main));
    } catch (error) { restore(); throw error; }
    const handle = {
      material, id: MAT_ID,
      get active() { return hook.active; },
      // Only the live handle gives its unit back: a stale or repeated remove() changes nothing.
      remove: () => {
        if (this._materials.get(material) !== handle) return false;
        this._materials.delete(material);
        OWNERS.delete(material);
        removeTextureUnits(material, UNIT_KEY);
        return hook.remove();
      }
    };
    this._materials.set(material, handle);
    OWNERS.set(material, this);
    return handle;
  }

  /** Undo apply(). Returns false when the material was not hooked by this atlas. */
  remove(material) { return this._materials.get(material)?.remove() ?? false; }
  unapply(material) { return this.remove(material); }

  report() {
    let defined = 0, ready = 0;
    const pos = this.materialUniforms.saltProbePos.value;
    for (let i = 0; i < this.slots; i++) { defined += this._defined[i]; ready += pos[i].w > 0 ? 1 : 0; }
    return {
      slots: this.slots, defined, ready, pending: this.pending, job: this._job, phase: this._phase,
      tile: this.tile, captureSize: this.captureSize, width: this.width, height: this.height,
      format: this.format, low: this.low, roughness: PROBE_ROUGHNESS.slice(), samples: this.samples,
      materials: this._materials.size, units: 1, bakes: this.bakes, steps: this.steps, bytes: this.bytes,
      enabled: this.enabled, disposed: this.disposed
    };
  }

  dispose() {
    if (this.disposed) return;
    for (const handle of [...this._materials.values()]) handle.remove();
    this.disposed = true;
    this._canvas?.removeEventListener?.('webglcontextrestored', this._restored);
    this._job = -1;
    this._dirty.fill(0);
    this.ignore.clear();
    this.materialUniforms.saltProbeMix.value.x = 0;
    this.atlas.dispose();
    this.capture.dispose();
    this._copy.dispose();
    this._ggx.dispose();
    this._quad.material = null;
  }
}

/** Build a probe atlas. */
export function createProbeAtlas(renderer, options) {
  return new ProbeAtlas(renderer, options);
}
