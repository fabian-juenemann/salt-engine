// Split static and dynamic directional sun shadows for photoreal30. Salt's own code.
//
// Three maps, all plain depth (D16, no comparison sampler), drawn with Salt's own orthographic cameras:
//   static atlas   2 x 2048 x 2048 tiles side by side (near cascade 48 m, far cascade 400 m by default).
//                  A cascade is redrawn only when it is invalid: the sun turned more than moveThreshold
//                  degrees, the camera left leaveFraction of the cascade radius, or invalidate() was called.
//                  At most `slice` cascades redraw per frame; each keeps the matrix it was drawn with, so a
//                  stale cascade stays consistent until its turn.
//   dynamic map    1024 x 1024 around the view, redrawn every frame with only the registered dynamic casters
//                  (addDynamic: actors, vehicles). Static casters never enter it.
//   capsules       up to 16 analytic capsules (characters, props) for soft contact-scale shadows.
// Every centre is snapped to whole texels in light space, so a moving camera never makes the edges shimmer.
//
// Sampling (SUN_SHADOW_GLSL) is PCSS-lite: 6 blocker taps, then 10 filter taps on a Vogel disc rotated by
// interleaved gradient noise, scaled by the penumbra of a sun disc of sunAngle degrees. The visibility pass
// (vis-buffer.js) reads the maps, so photoreal30 materials pay 0 texture units for sun shadows; bind() is the
// forward fallback for scenes without a visibility buffer and claims 2 units under the strict cap.
// Nothing here allocates per frame once the maps exist.

import {
  WebGLRenderTarget, DepthTexture, DepthFormat, UnsignedShortType, UnsignedByteType, RedFormat, NearestFilter,
  OrthographicCamera, MeshBasicMaterial, DoubleSide, Matrix4, Vector3, Vector4
} from 'three';
import { claimUnits, hookMaterial, removeTextureUnits, snapshotUnits } from './material-hooks.js';

/** Layer of the dynamic casters. addDynamic() enables it; the dynamic camera sees only this layer. */
export const SUN_DYNAMIC_LAYER = 29;
/**
 * Layer of the static casters, set only for the duration of a static draw (reserved: do not use it for
 * scene content). Children of hidden or non-casting parents stay visible to the static camera.
 */
export const SUN_STATIC_LAYER = 28;
/** Most capsules a frame can hold. */
export const SUN_MAX_CAPSULES = 16;

export const SUN_SHADOW_DEFAULTS = Object.freeze({
  staticSize: 2048,
  cascades: 2,
  near: 48,
  far: 400,
  depthRange: 600,
  dynamicSize: 1024,
  dynamicRadius: 24,
  sunAngle: 0.53,
  blockerTaps: 6,
  filterTaps: 10,
  maxBlocker: 12,
  bias: 0.03,
  normalBias: 1.5,
  moveThreshold: 0.05,
  leaveFraction: 0.25,
  slice: 1,
  capsuleSoftness: 4,
  capsuleRange: 6,
  layers: 1
});

/**
 * GLSL for readers. Merge shadows.uniforms into the material. saltSunVisibility(P, N, noise, capsules)
 * returns the sun visibility at world point P with world normal N: min(static, dynamic) times the capsule
 * term when capsules > 0.5. noise is a per-pixel value in [0, 1).
 */
export const SUN_SHADOW_GLSL = `
#ifndef SALT_SUN_SHADOW_GLSL
#define SALT_SUN_SHADOW_GLSL
uniform highp sampler2D saltSunStatic,saltSunDynamic;
uniform mat4 saltSunMatrix[3];
uniform vec4 saltSunCascade[3];
uniform vec4 saltSunParams,saltSunTaps,saltSunTexel;
uniform vec3 saltSunDir;
uniform vec4 saltSunCapA[${SUN_MAX_CAPSULES}],saltSunCapB[${SUN_MAX_CAPSULES}];
uniform vec4 saltSunCapInfo;
vec2 saltSunVogel(int i,float n,float spin){
  float r=sqrt((float(i)+.5)/n),a=float(i)*2.3999632+spin;
  return r*vec2(cos(a),sin(a));
}
// Tile-local clamp first: a tap past the border of cascade 0 never reads cascade 1.
float saltSunDepth(highp sampler2D map,vec2 uv,float tile,float tiles,bool reversed){
  ivec2 size=textureSize(map,0);
  int tw=size.x/max(int(tiles+.5),1);
  int tx=clamp(int(floor(uv.x*float(tw))),0,tw-1)+int(tile+.5)*tw;
  int ty=clamp(int(floor(uv.y*float(size.y))),0,size.y-1);
  float d=texelFetch(map,ivec2(tx,ty),0).r;
  return reversed?1.-d:d;
}
// PCSS-lite on one cascade. s: tile uv and depth of the receiver. c: world width, depth span, active, tile.
float saltSunPCSS(highp sampler2D map,vec3 s,vec4 c,float tiles,float spin){
  bool rev=saltSunParams.w>.5;
  float texel=1./float(textureSize(map,0).y);
  float zr=s.z-saltSunParams.y/c.y;
  float spread=saltSunParams.x/c.x;
  float search=clamp(spread*saltSunTaps.z,2.*texel,32.*texel);
  float sum=0.,found=0.;
  for(int i=0;i<8;i++){
    if(float(i)>=saltSunTaps.x)break;
    float z=saltSunDepth(map,s.xy+saltSunVogel(i,saltSunTaps.x,spin)*search,c.w,tiles,rev);
    if(z<zr){sum+=z;found+=1.;}
  }
  if(found<.5)return 1.;
  float pen=clamp((zr-sum/found)*c.y*spread,1.5*texel,search);
  float lit=0.;
  for(int i=0;i<16;i++){
    if(float(i)>=saltSunTaps.y)break;
    lit+=step(zr,saltSunDepth(map,s.xy+saltSunVogel(i,saltSunTaps.y,spin+1.3)*pen,c.w,tiles,rev));
  }
  return lit/saltSunTaps.y;
}
vec3 saltSunProject(int k,vec3 P,vec3 N){
  vec4 s=saltSunMatrix[k]*vec4(P+N*(saltSunParams.z*saltSunTexel[k]),1.);
  return s.xyz;
}
// 0 inside, 1 at the border of the tile.
float saltSunEdge(vec3 s){vec2 e=abs(s.xy*2.-1.);return max(e.x,e.y);}
float saltSunCapsules(vec3 P){
  float vis=1.;
  vec3 L=saltSunDir;
  for(int i=0;i<${SUN_MAX_CAPSULES};i++){
    if(float(i)>=saltSunCapInfo.x)break;
    vec3 a=saltSunCapA[i].xyz,ab=saltSunCapB[i].xyz-a,w=P-a;
    float r=saltSunCapA[i].w,B=dot(L,ab),C=dot(ab,ab),D=dot(L,w),E=dot(ab,w);
    float u=clamp(C-B*B>1.e-6?(E-D*B)/(C-B*B):.5,0.,1.);
    vec3 v=a+ab*u-P;
    float dist=length(v);
    if(dist<=r*1.05)continue;
    float sep=acos(clamp(dot(v,L)/dist,-1.,1.));
    float size=asin(min(r/dist,1.));
    float soft=max(saltSunCapInfo.y,1.e-4),range=max(saltSunCapInfo.z,1.e-4);
    float occ=1.-smoothstep(size-soft,size+soft,sep);
    occ*=1.-smoothstep(.5*range,range,dist);
    vis*=1.-occ*saltSunCapInfo.w;
  }
  return vis;
}
float saltSunVisibility(vec3 P,vec3 N,float noise,float capsules){
  float spin=noise*6.2831853;
  float vis=1.;
  if(saltSunCascade[0].z>.5){
    vec3 s0=saltSunProject(0,P,N);
    float e0=saltSunEdge(s0);
    bool two=saltSunCascade[1].z>.5;
    // Dithered hand-over to the far cascade in the outer tenth of the near tile; a lone cascade fades out.
    float t0=two?clamp((e0-.9)*10.,0.,1.):0.;
    bool near=s0.z<1.&&e0<1.&&noise>=t0;
    if(near)vis=mix(saltSunPCSS(saltSunStatic,s0,saltSunCascade[0],saltSunTaps.w,spin),1.,two?0.:smoothstep(.85,1.,e0));
    else if(two){
      vec3 s1=saltSunProject(1,P,N);
      float e1=saltSunEdge(s1);
      if(e1<1.&&s1.z<1.)vis=mix(saltSunPCSS(saltSunStatic,s1,saltSunCascade[1],saltSunTaps.w,spin),1.,smoothstep(.85,1.,e1));
    }
  }
  if(saltSunCascade[2].z>.5){
    vec3 s2=saltSunProject(2,P,N);
    float e2=saltSunEdge(s2);
    if(e2<1.&&s2.z<1.)vis=min(vis,mix(saltSunPCSS(saltSunDynamic,s2,saltSunCascade[2],1.,spin+.7),1.,smoothstep(.8,1.,e2)));
  }
  if(capsules>.5&&saltSunCapInfo.x>.5)vis*=saltSunCapsules(P);
  return vis;
}
#endif
`;

// Forward fallback: the sun's direct light times the shadow visibility, picked by direction.
const BIND_ID = 'salt-sun-shadows-v1';
const DIRECT_ARGS = 'const in IncidentLight directLight, const in vec3 geometryPosition, const in vec3 geometryNormal, ' +
  'const in vec3 geometryViewDir, const in vec3 geometryClearcoatNormal, const in PhysicalMaterial material, inout ReflectedLight reflectedLight';
const DIRECT_CALL = 'geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight';
const BIND_PARS = `${SUN_SHADOW_GLSL}
#define SALT_SUN_BOUND 1
float saltSunBound = 1.0;
vec3 saltSunBoundDir = vec3( 0.0, 1.0, 0.0 );
void saltSunBoundDirect( ${DIRECT_ARGS} ) {
  IncidentLight saltLight = directLight;
  if ( dot( directLight.direction, saltSunBoundDir ) > 0.99996 ) saltLight.color *= saltSunBound;
  RE_Direct( saltLight, ${DIRECT_CALL} );
}
#undef RE_Direct
#define RE_Direct saltSunBoundDirect
`;
const BIND_MAIN = `{
  vec3 saltP = ( ( vec4( - vViewPosition, 1.0 ) - viewMatrix[ 3 ] ) * viewMatrix ).xyz;
  vec3 saltN = inverseTransformDirection( normal, viewMatrix );
  float saltIgn = fract( 52.9829189 * fract( dot( gl_FragCoord.xy, vec2( 0.06711056, 0.00583715 ) ) ) );
  saltSunBoundDir = normalize( ( viewMatrix * vec4( saltSunDir, 0.0 ) ).xyz );
  saltSunBound = saltSunVisibility( saltP, saltN, saltIgn, 1.0 );
}`;

const DEG = Math.PI / 180;
const finite = (v, d) => Number.isFinite(v) ? v : d;

function depthTarget(width, height, name) {
  const t = new WebGLRenderTarget(width, height, {
    type: UnsignedByteType, format: RedFormat, depthBuffer: true, stencilBuffer: false,
    minFilter: NearestFilter, magFilter: NearestFilter, generateMipmaps: false
  });
  const depth = new DepthTexture(width, height, UnsignedShortType);
  depth.format = DepthFormat;
  depth.compareFunction = null;
  depth.minFilter = depth.magFilter = NearestFilter;
  depth.name = name;
  t.depthTexture = depth;
  t.texture.name = `${name} (colour)`;
  return t;
}

/** Split static and dynamic sun shadows. See the file header. */
export class SunShadows {
  constructor(renderer, options = {}) {
    if (!renderer?.isWebGLRenderer && !renderer?.getContext) throw TypeError('SunShadows expects a WebGLRenderer');
    const o = { ...SUN_SHADOW_DEFAULTS, ...options };
    const pow2 = n => Number.isInteger(n) && n >= 64 && n <= 8192 && (n & (n - 1)) === 0;
    if (!pow2(o.staticSize) || !pow2(o.dynamicSize)) throw RangeError('SunShadows: map sizes must be powers of two from 64 to 8192');
    if (o.cascades !== 1 && o.cascades !== 2) throw RangeError('SunShadows: cascades must be 1 or 2');
    if (!(o.near > 0 && o.far >= o.near && o.dynamicRadius > 0 && o.depthRange > 0)) throw RangeError('SunShadows: bad cascade extents');
    if (!(Number.isInteger(o.slice) && o.slice >= 1)) throw RangeError('SunShadows: slice must be an integer >= 1');
    if (!(o.capsuleSoftness > 0 && o.capsuleRange > 0)) throw RangeError('SunShadows: capsuleSoftness and capsuleRange must be > 0');
    o.blockerTaps = Math.max(1, Math.min(8, finite(o.blockerTaps, 6) | 0));
    o.filterTaps = Math.max(1, Math.min(16, finite(o.filterTaps, 10) | 0));
    this.renderer = renderer;
    this.options = o;
    this.cascadeCount = o.cascades;
    this.staticSize = o.staticSize;
    this.dynamicSize = o.dynamicSize;
    this.radii = o.cascades === 2 ? [o.near, o.far] : [o.near];
    this.reversed = !!renderer.capabilities?.reversedDepthBuffer;
    this.staticTarget = depthTarget(o.staticSize * o.cascades, o.staticSize, 'Salt sun static shadows');
    this.dynamicTarget = depthTarget(o.dynamicSize, o.dynamicSize, 'Salt sun dynamic shadows');
    this.matrices = [new Matrix4(), new Matrix4(), new Matrix4()];
    this.cascades = [new Vector4(), new Vector4(), new Vector4()];
    this.direction = new Vector3(0, 1, 0);
    this._drawnDirection = [new Vector3(), new Vector3()];
    this._centres = [new Vector3(), new Vector3()];
    this._valid = [false, false];
    this._ever = [false, false];
    this._capA = Array.from({ length: SUN_MAX_CAPSULES }, () => new Vector4());
    this._capB = Array.from({ length: SUN_MAX_CAPSULES }, () => new Vector4());
    this._texel = new Vector4();
    this._capInfo = new Vector4(0, Math.sin(o.capsuleSoftness * DEG), o.capsuleRange, 1);
    this.uniforms = {
      saltSunStatic: { value: this.staticTarget.depthTexture },
      saltSunDynamic: { value: this.dynamicTarget.depthTexture },
      saltSunMatrix: { value: this.matrices },
      saltSunCascade: { value: this.cascades },
      saltSunParams: { value: new Vector4(2 * Math.tan(0.5 * o.sunAngle * DEG), o.bias, o.normalBias, this.reversed ? 1 : 0) },
      saltSunTaps: { value: new Vector4(o.blockerTaps, o.filterTaps, o.maxBlocker, o.cascades) },
      saltSunTexel: { value: this._texel },
      saltSunDir: { value: this.direction },
      saltSunCapA: { value: this._capA },
      saltSunCapB: { value: this._capB },
      saltSunCapInfo: { value: this._capInfo }
    };
    this._camera = new OrthographicCamera(-1, 1, 1, -1, 0, 2 * o.depthRange);
    this._camera.matrixAutoUpdate = false;
    this._camera.matrixWorldAutoUpdate = false;
    this._depthMaterial = new MeshBasicMaterial({ colorWrite: false, side: DoubleSide, fog: false, toneMapped: false });
    this._depthMaterial.name = 'Salt sun shadow depth';
    this._dynamic = new Set();
    this._static = [];
    this._bound = new Map();
    this._proj = new Matrix4();
    this._bias = new Matrix4().set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1);
    this._v = new Vector3(); this._w = new Vector3(); this._x = new Vector3(); this._y = new Vector3();
    this._basis = new Matrix4();
    this._basisFor = new Float64Array([NaN, NaN, NaN]);
    // Static casters join SUN_STATIC_LAYER for one draw; nothing changes object.visible, so the
    // children of a non-casting or dynamic parent are still drawn.
    this._mark = object => {
      if (!object.isMesh || !object.castShadow || this._dynamic.has(object)) return;
      if ((object.layers.mask & this.options.layers) === 0 || object.layers.isEnabled(SUN_STATIC_LAYER)) return;
      object.layers.enable(SUN_STATIC_LAYER);
      this._static.push(object);
    };
    // A lost context draws nothing: every static cascade redraws once the context is back.
    this._restored = () => { this._valid.fill(false); this._ever.fill(false); };
    this._canvas = renderer.domElement ?? null;
    this._canvas?.addEventListener?.('webglcontextrestored', this._restored);
    this.stats = { frame: 0, staticDraws: 0, dynamicDraws: 0, invalidations: 0, lastReason: null, lastCascade: -1 };
    this.disposed = false;
  }

  /** The static atlas and the dynamic map, as depth textures. */
  get maps() { return [this.staticTarget.depthTexture, this.dynamicTarget.depthTexture]; }
  get staticTexture() { return this.staticTarget.depthTexture; }
  get dynamicTexture() { return this.dynamicTarget.depthTexture; }
  /** Number of capsules in use. */
  get capsuleCount() { return this._capInfo.x; }
  /** Video memory of both maps, colour and depth. */
  get bytes() {
    const s = this.staticTarget, d = this.dynamicTarget;
    return s.width * s.height * 3 + d.width * d.height * 3;
  }
  /** True when cascade i holds a current drawing. */
  valid(i = 0) { return this._valid[i] === true; }

  /** Point the sun along a world direction towards the sun, or take it from a DirectionalLight. */
  setSun(value) {
    let x, y, z;
    if (value?.isLight) {
      value.updateMatrixWorld?.();
      value.target?.updateMatrixWorld?.();
      const e = value.matrixWorld.elements;
      x = e[12]; y = e[13]; z = e[14];
      if (value.target) { const t = value.target.matrixWorld.elements; x -= t[12]; y -= t[13]; z -= t[14]; }
    } else if (value?.isVector3) { x = value.x; y = value.y; z = value.z; }
    else throw TypeError('SunShadows.setSun expects a Vector3 or a DirectionalLight');
    const l = Math.sqrt(x * x + y * y + z * z);
    if (!(l > 1e-6)) return this;
    x /= l; y /= l; z /= l;
    // Unchanged directions write nothing (a per-frame call stays free of allocation).
    const d = this.direction;
    if (d.x !== x || d.y !== y || d.z !== z) d.set(x, y, z);
    return this;
  }

  /** Mark static cascades invalid: all of them, or one index. They redraw on the next update(). */
  invalidate(index = -1) {
    for (let i = 0; i < this.cascadeCount; i++) if (index < 0 || index === i) this._valid[i] = false;
    this.stats.invalidations++;
    this.stats.lastReason = 'invalidate';
    return this;
  }

  /** Register a moving caster. Its meshes that cast shadows join the dynamic map and leave the static one. */
  addDynamic(object) {
    if (!object?.isObject3D) throw TypeError('SunShadows.addDynamic expects an Object3D');
    object.traverse(o => {
      if (!o.isMesh || !o.castShadow) return;
      o.layers.enable(SUN_DYNAMIC_LAYER);
      this._dynamic.add(o);
    });
    this.invalidate();
    return this;
  }

  /** Undo addDynamic. The meshes cast into the static cache again. */
  removeDynamic(object) {
    if (!object?.isObject3D) return this;
    object.traverse(o => {
      if (!this._dynamic.delete(o)) return;
      o.layers.disable(SUN_DYNAMIC_LAYER);
    });
    this.invalidate();
    return this;
  }
  get dynamicCount() { return this._dynamic.size; }

  /** Set capsule i: segment a to b in world space, radius in metres. Returns this. */
  setCapsule(i, a, b, radius) {
    if (!(Number.isInteger(i) && i >= 0 && i < SUN_MAX_CAPSULES)) throw RangeError(`SunShadows: capsule index 0 to ${SUN_MAX_CAPSULES - 1}`);
    this._capA[i].set(a.x, a.y, a.z, Math.max(0, finite(radius, 0)));
    this._capB[i].set(b.x, b.y, b.z, 0);
    if (i >= this._capInfo.x) this._capInfo.x = i + 1;
    return this;
  }
  /** Use the first n capsules (0 turns capsules off). */
  setCapsuleCount(n) {
    this._capInfo.x = Math.max(0, Math.min(SUN_MAX_CAPSULES, n | 0));
    return this;
  }
  /** Capsules from a list of {a, b, radius}. No allocation. */
  setCapsules(list) {
    const n = Math.min(list?.length ?? 0, SUN_MAX_CAPSULES);
    for (let i = 0; i < n; i++) this.setCapsule(i, list[i].a, list[i].b, list[i].radius);
    return this.setCapsuleCount(n);
  }

  /** Taps of the blocker search and the filter (quality ladder). No recompile. */
  setTaps(blocker, filter) {
    const t = this.uniforms.saltSunTaps.value;
    t.x = Math.max(1, Math.min(8, blocker | 0));
    t.y = Math.max(1, Math.min(16, filter | 0));
    return this;
  }

  // Light-space basis of the current sun: x, y across the light, z towards the sun.
  _lightBasis() {
    const L = this.direction, x = this._x, y = this._y, key = this._basisFor;
    if (key[0] === L.x && key[1] === L.y && key[2] === L.z) return;
    key[0] = L.x; key[1] = L.y; key[2] = L.z;
    if (Math.abs(L.y) < 0.99) x.set(0, 1, 0); else x.set(1, 0, 0);
    x.crossVectors(x, L).normalize();
    y.crossVectors(L, x);
    this._basis.makeBasis(x, y, L);
  }

  // Place the orthographic camera over a centre (snapped to whole texels in light space) and write the
  // world-to-tile matrix of cascade k.
  _aim(k, centre, radius, size) {
    const cam = this._camera, L = this.direction, x = this._x, y = this._y, c = this._w.copy(centre);
    const texel = (2 * radius) / size;
    const cx = Math.round(c.dot(x) / texel) * texel, cy = Math.round(c.dot(y) / texel) * texel, cz = c.dot(L);
    c.copy(x).multiplyScalar(cx).addScaledVector(y, cy).addScaledVector(L, cz);
    const range = this.options.depthRange;
    cam.left = -radius; cam.right = radius; cam.top = radius; cam.bottom = -radius;
    cam.near = 0; cam.far = 2 * range;
    cam.updateProjectionMatrix();
    // World matrix written directly from the light basis: no Euler or quaternion round trip per frame.
    cam.position.copy(c).addScaledVector(L, range);
    cam.matrixWorld.copy(this._basis).setPosition(cam.position);
    cam.matrix.copy(cam.matrixWorld);
    cam.matrixWorldInverse.copy(cam.matrixWorld).invert();
    this._proj.makeOrthographic(-radius, radius, radius, -radius, 0, 2 * range);
    this.matrices[k].multiplyMatrices(this._bias, this._proj).multiply(cam.matrixWorldInverse);
    this.cascades[k].set(2 * radius, 2 * range, 1, k === 2 ? 0 : k);
    this._texel.setComponent(k, texel);
    return c;
  }

  _draw(scene, target, x, size) {
    const r = this.renderer;
    target.viewport.set(x, 0, size, size);
    target.scissor.set(x, 0, size, size);
    target.scissorTest = true;
    r.setRenderTarget(target);
    r.clear(false, true, false);
    r.render(scene, this._camera);
  }

  /**
   * Redraw what is due: invalid static cascades (at most options.slice per frame, every never-drawn cascade at
   * once) and the dynamic map. light (optional) updates the sun direction first. Returns the number of draws.
   */
  update(scene, camera, light = null) {
    if (this.disposed) throw Error('SunShadows was disposed');
    if (light) this.setSun(light);
    if (this.renderer.getContext?.()?.isContextLost?.()) return 0;
    const o = this.options, L = this.direction, stats = this.stats;
    stats.frame++;
    const cosMove = Math.cos(o.moveThreshold * DEG);
    camera.updateWorldMatrix(true, false);
    const me = camera.matrixWorld.elements, ex = me[12], ey = me[13], ez = me[14];
    for (let i = 0; i < this.cascadeCount; i++) {
      if (!this._valid[i]) continue;
      if (this._drawnDirection[i].dot(L) < cosMove) { this._valid[i] = false; stats.invalidations++; stats.lastReason = 'sun'; continue; }
      const c = this._centres[i], dx = ex - c.x, dy = ey - c.y, dz = ez - c.z;
      const lim = o.leaveFraction * this.radii[i];
      if (dx * dx + dy * dy + dz * dz > lim * lim) { this._valid[i] = false; stats.invalidations++; stats.lastReason = 'camera'; }
    }
    const r = this.renderer, target = r.getRenderTarget(), face = r.getActiveCubeFace(), mip = r.getActiveMipmapLevel();
    const auto = r.autoClear, override = scene.overrideMaterial, background = scene.background;
    const shadowAuto = r.shadowMap?.autoUpdate, shadowNeeds = r.shadowMap?.needsUpdate;
    const layers = this._camera.layers.mask;
    let draws = 0, slices = 0;
    r.autoClear = false;
    scene.overrideMaterial = this._depthMaterial;
    scene.background = null;
    if (r.shadowMap) { r.shadowMap.autoUpdate = false; r.shadowMap.needsUpdate = false; }
    try {
      for (let i = 0; i < this.cascadeCount; i++) {
        if (this._valid[i]) continue;
        const first = !this._ever[i];
        if (!first && slices >= o.slice) continue;
        this._lightBasis();
        this._centres[i].set(ex, ey, ez);
        this._aim(i, this._centres[i], this.radii[i], this.staticSize);
        this._camera.layers.set(SUN_STATIC_LAYER);
        try {
          scene.traverse(this._mark);
          this._draw(scene, this.staticTarget, i * this.staticSize, this.staticSize);
        } finally {
          const marked = this._static;
          for (let k = 0; k < marked.length; k++) marked[k].layers.disable(SUN_STATIC_LAYER);
          marked.length = 0;
        }
        this._drawnDirection[i].copy(L);
        this._valid[i] = this._ever[i] = true;
        if (!first) slices++;
        stats.staticDraws++; stats.lastCascade = i; draws++;
      }
      if (this._dynamic.size > 0) {
        this._lightBasis();
        camera.getWorldDirection(this._v);
        this._v.multiplyScalar(0.5 * o.dynamicRadius).add(this._w.set(ex, ey, ez));
        this._aim(2, this._v, o.dynamicRadius, this.dynamicSize);
        // A dynamic caster that stopped casting leaves the dynamic map until it casts again.
        for (const d of this._dynamic) {
          if (d.castShadow !== d.layers.isEnabled(SUN_DYNAMIC_LAYER)) {
            if (d.castShadow) d.layers.enable(SUN_DYNAMIC_LAYER); else d.layers.disable(SUN_DYNAMIC_LAYER);
          }
        }
        this._camera.layers.set(SUN_DYNAMIC_LAYER);
        this._draw(scene, this.dynamicTarget, 0, this.dynamicSize);
        stats.dynamicDraws++; draws++;
      } else this.cascades[2].z = 0;
    } finally {
      this._camera.layers.mask = layers;
      scene.overrideMaterial = override;
      scene.background = background;
      if (r.shadowMap) { r.shadowMap.autoUpdate = shadowAuto; r.shadowMap.needsUpdate = shadowNeeds; }
      r.autoClear = auto;
      r.setRenderTarget(target, face, mip);
    }
    return draws;
  }

  /** Claim the 2 sampler units of the forward fallback on a material under the unit cap. Returns the total. */
  claimUnits(material, options = {}) {
    return claimUnits(material, 2, 'salt-sun-shadows', options);
  }

  /**
   * Forward fallback without a visibility buffer: the sun's direct light of a MeshStandardMaterial or
   * MeshPhysicalMaterial is multiplied by the shadow visibility (2 units). Returns a handle with remove().
   */
  bind(material, options = {}) {
    if (this.disposed) throw Error('SunShadows was disposed');
    if (!material?.isMeshStandardMaterial) throw TypeError('SunShadows.bind expects a MeshStandardMaterial or MeshPhysicalMaterial');
    const bound = this._bound.get(material);
    if (bound) return bound;
    const restore = snapshotUnits(material, 'salt-sun-shadows');
    this.claimUnits(material, options);
    let hook;
    try {
      hook = hookMaterial(material, BIND_ID, patch => patch.uniforms(this.uniforms)
        .fragment('lights_physical_pars_fragment', BIND_PARS)
        .fragment('lights_fragment_begin', BIND_MAIN, 'before'));
    } catch (error) { restore(); throw error; }
    const handle = {
      material, id: BIND_ID,
      get active() { return hook.active; },
      // Only the live handle gives its units back: a stale or repeated remove() changes nothing.
      remove: () => {
        if (this._bound.get(material) !== handle) return false;
        this._bound.delete(material);
        const done = hook.remove();
        removeTextureUnits(material, 'salt-sun-shadows');
        return done;
      }
    };
    this._bound.set(material, handle);
    return handle;
  }

  report() {
    return {
      cascades: this.cascadeCount, staticSize: this.staticSize, dynamicSize: this.dynamicSize,
      atlas: [this.staticTarget.width, this.staticTarget.height], valid: this._valid.slice(0, this.cascadeCount),
      dynamicCasters: this._dynamic.size, capsules: this._capInfo.x, bytes: this.bytes, ...this.stats
    };
  }

  dispose() {
    if (this.disposed) return;
    for (const handle of [...this._bound.values()]) handle.remove();
    this._canvas?.removeEventListener?.('webglcontextrestored', this._restored);
    this.disposed = true;
    this.staticTarget.depthTexture.dispose(); this.staticTarget.dispose();
    this.dynamicTarget.depthTexture.dispose(); this.dynamicTarget.dispose();
    this._depthMaterial.dispose();
    for (const o of this._dynamic) o.layers.disable(SUN_DYNAMIC_LAYER);
    this._dynamic.clear();
  }
}

/** Build split static and dynamic sun shadows. */
export function createSunShadows(renderer, options) {
  return new SunShadows(renderer, options);
}
