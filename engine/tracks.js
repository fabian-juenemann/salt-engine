import {
  BufferAttribute, BufferGeometry, ClampToEdgeWrapping, Color, CustomBlending, DoubleSide, DynamicDrawUsage, GLSL3, HalfFloatType,
  InstancedBufferAttribute, InstancedBufferGeometry, LinearFilter, MaxEquation, Mesh, NoBlending, OneFactor,
  OrthographicCamera, RawShaderMaterial, RGBAFormat, RGFormat, Scene, UnsignedByteType, Vector2, Vector4, WebGLRenderTarget
} from 'three';
import { claimUnits, hookMaterial, removeTextureUnits, snapshotUnits } from './material-hooks.js';

// Deformable ground: footprints, wheel ruts and drag marks in snow, sand or mud.
// A square RG buffer follows a target in whole texels. R = cavity depth, G = rim height, both
// normalized by maxDepth and combined with MAX blending, so repeated stamps never dig deeper
// than the deepest one. applyTracks() reads it from any built-in lit material: vertex displacement
// where the mesh is dense enough, a normal from the height gradient and a slight darkening.
// Own code; the min/max stamp buffer follows the common snow-deformation idea (render targets
// that scroll with the player), written from scratch here.

const STAMP_VS = `precision highp float;
in vec3 position;
in vec4 saltStampA; // x, z, radius, depth (0..1)
in vec4 saltStampB; // heading direction x, z, stretch, rim (fraction of depth)
uniform vec4 saltTrackView; // min x, min z, 1 / size, unused
out vec2 vLocal;
out vec4 vStamp;
void main() {
  vLocal = position.xy * 1.6;
  vec2 dir = saltStampB.xy, side = vec2(dir.y, -dir.x);
  vec2 world = saltStampA.xy + (dir * vLocal.y * saltStampB.z + side * vLocal.x) * saltStampA.z;
  vec2 uv = (world - saltTrackView.xy) * saltTrackView.z;
  vStamp = vec4(saltStampA.w, saltStampB.w, clamp((saltStampB.z - 1.0) * 1.5, 0.0, 0.6), 0.0);
  gl_Position = vec4(uv * 2.0 - 1.0, 0.0, 1.0);
}`;

const STAMP_FS = `precision highp float;
in vec2 vLocal;
in vec4 vStamp;
out vec4 saltOut;
void main() {
  float d = length(vLocal);
  // Flat-bottomed bowl inside the footprint, a raised ring of displaced material around it.
  float cavity = 1.0 - smoothstep(0.6, 1.0, d);
  float rim = smoothstep(0.8, 1.1, d) * (1.0 - smoothstep(1.1, 1.6, d));
  float ahead = 1.0 + vStamp.z * clamp(vLocal.y / 1.6, -1.0, 1.0);
  saltOut = vec4(cavity * vStamp.x, rim * vStamp.x * vStamp.y * ahead, 0.0, 1.0);
}`;

/**
 * GLSL ES 3.00 chunk that reads a track field in an own shader: a ShaderMaterial, a RawShaderMaterial with
 * glslVersion GLSL3, or an onBeforeCompile shader. Bind the uniforms with field.bind(material or shader) and put
 * the chunk once before main() of each stage that uses it. applyTracks() uses the same chunk, so both always agree.
 *   saltTrackSample(worldXZ) -> (cavity, rim) in 0..1 of maxDepth: tint cavities dark and rims bright.
 *   saltTrackHeight(worldXZ) -> height in metres, negative in a print, positive on its rim.
 * Both are 0 before the first stamp and fade out at the edge of the buffer.
 */
export const TRACKS_GLSL = `
// highp: a RawShaderMaterial fragment stage would default to lowp samplers.
uniform highp sampler2D saltTrackMap;
uniform vec4 saltTrackRect;
uniform vec4 saltTrackParams;
// saltTrackRect: min x, min z, 1 / size, on (0 before the first stamp).
// saltTrackParams: maxDepth in metres, 1 / resolution, edge fade, unused.
vec2 saltTrackUV(vec2 worldXZ) { return (worldXZ - saltTrackRect.xy) * saltTrackRect.z; }
// 1 inside the buffer, fading to 0 at its edge.
float saltTrackFade(vec2 uv) {
  vec2 edge = min(uv, 1.0 - uv);
  return smoothstep(0.0, saltTrackParams.z, min(edge.x, edge.y));
}
// Height in metres at a buffer UV: minus the cavity, plus the rim where no cavity cuts it.
float saltTrackHeightUV(vec2 uv) {
  vec2 rg = textureLod(saltTrackMap, uv, 0.0).rg;
  return (rg.g * (1.0 - smoothstep(0.0, 0.15, rg.r)) - rg.r) * saltTrackParams.x * saltTrackFade(uv);
}
vec2 saltTrackSample(vec2 worldXZ) {
  if (saltTrackRect.w < 0.5) return vec2(0.0);
  vec2 uv = saltTrackUV(worldXZ);
  vec2 rg = textureLod(saltTrackMap, uv, 0.0).rg;
  return vec2(rg.r, rg.g * (1.0 - smoothstep(0.0, 0.15, rg.r))) * saltTrackFade(uv);
}
float saltTrackHeight(vec2 worldXZ) {
  return saltTrackRect.w > 0.5 ? saltTrackHeightUV(saltTrackUV(worldXZ)) : 0.0;
}
`;

// Reads one point of the field into a 1x1 RGBA8 target: cavity, rim, height / maxDepth * 0.5 + 0.5, inside.
const PROBE_VS = `precision highp float;
in vec3 position;
void main() { gl_Position = vec4(position.xy, 0.0, 1.0); }`;

const PROBE_FS = `precision highp float;
${TRACKS_GLSL}
uniform vec2 saltTrackProbe;
out vec4 saltOut;
void main() {
  vec2 uv = saltTrackUV(saltTrackProbe);
  float inside = step(0.0, min(min(uv.x, uv.y), min(1.0 - uv.x, 1.0 - uv.y))) * step(0.5, saltTrackRect.w);
  float height = saltTrackHeight(saltTrackProbe) / saltTrackParams.x;
  saltOut = vec4(saltTrackSample(saltTrackProbe), clamp(height * 0.5 + 0.5, 0.0, 1.0), inside);
}`;

const SCROLL_VS = `precision highp float;
in vec3 position;
void main() { gl_Position = vec4(position.xy, 0.0, 1.0); }`;

const SCROLL_FS = `precision highp float;
precision highp int;
uniform highp sampler2D saltTrackSource;
uniform ivec2 saltTrackShift;
uniform int saltTrackSize;
out vec4 saltOut;
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy) + saltTrackShift;
  bool inside = p.x >= 0 && p.y >= 0 && p.x < saltTrackSize && p.y < saltTrackSize;
  saltOut = inside ? texelFetch(saltTrackSource, p, 0) : vec4(0.0);
}`;

/**
 * Whole-texel scroll for a buffer that follows a point. Returns the snapped minimum corner and the
 * shift in texels from the current corner, or a zero shift while the target is within step texels.
 */
export function trackScroll(minX, minZ, x, z, size, resolution, step = 16) {
  const texel = size / resolution;
  const nx = Math.round((x - size / 2) / texel), nz = Math.round((z - size / 2) / texel);
  const dx = nx - Math.round(minX / texel), dz = nz - Math.round(minZ / texel);
  if (Math.abs(dx) < step && Math.abs(dz) < step) return { minX, minZ, dx: 0, dz: 0 };
  return { minX: nx * texel, minZ: nz * texel, dx, dz };
}

// Checks the kind of a follow target without reading it: a function may need objects that exist only later.
function followable(follow) {
  if (follow == null || typeof follow === 'function' || follow.isObject3D || Array.isArray(follow)) return follow ?? null;
  if (typeof follow === 'object' && 'x' in follow && 'z' in follow) return follow;
  throw TypeError('follow must be an Object3D, a Vector3, [x, z] or a function');
}

function where(follow, out) {
  if (!follow) return null;
  if (typeof follow === 'function') { const p = follow(); return p ? out.set(p.x, p.z ?? p.y) : null; }
  if (follow.isObject3D) { follow.updateWorldMatrix(true, false); const e = follow.matrixWorld.elements; return out.set(e[12], e[14]); }
  if (Number.isFinite(follow.x) && Number.isFinite(follow.z)) return out.set(follow.x, follow.z);
  if (Array.isArray(follow)) return out.set(follow[0], follow[1]);
  throw TypeError('follow must be an Object3D, a Vector3, [x, z] or a function');
}

class TrackField {
  constructor(renderer, { size = 24, resolution = 512, follow = null, center = [0, 0], maxDepth = 0.25, step = 16,
    rim = 0.35, stretch = 1.35, maxQueue = 4096, batch = 256 } = {}) {
    if (!renderer?.isWebGLRenderer) throw TypeError('makeTrackField expects a WebGLRenderer');
    if (!(size > 0 && Number.isFinite(size))) throw RangeError('size must be positive');
    if (!Number.isInteger(resolution) || resolution < 16 || resolution > 4096) throw RangeError('resolution must be an integer from 16 to 4096');
    if (!(maxDepth > 0)) throw RangeError('maxDepth must be positive');
    if (!Number.isInteger(step) || step < 1 || step > resolution / 2) throw RangeError('step must be an integer from 1 to resolution / 2');
    this.renderer = renderer;
    this.size = size;
    this.resolution = resolution;
    this.texel = size / resolution;
    // Read first in stamp() or update(), never here: the target may not exist yet.
    this.follow = followable(follow);
    this.maxDepth = maxDepth;
    this.step = step;
    this.rim = rim;
    this.stretch = stretch;
    this.maxQueue = maxQueue;
    this.batch = batch;
    this.queue = [];
    this.dropped = 0;
    this.stamps = 0;
    this.lastShift = [0, 0];
    this.targets = null;
    this.closed = false;
    this._where = new Vector2();
    this._centered = false;
    this._count = { accepted: 0, culled: 0, cleared: 0, rejected: 0, draws: 0 };
    this._probe = null;
    this.min = new Vector2(this._snap(center[0]), this._snap(center[1]));
    // Shared by every material from applyTracks(). w of saltTrackRect switches the reads on.
    this.uniforms = {
      saltTrackMap: { value: null },
      saltTrackRect: { value: new Vector4(this.min.x, this.min.y, 1 / size, 0) },
      saltTrackParams: { value: new Vector4(maxDepth, 1 / resolution, 0.06, 0) }
    };
    this._passes = null;
    this._clear = new Color();
  }

  _snap(v) { return Math.round((v - this.size / 2) / this.texel) * this.texel; }

  // Center the buffer on the follow target once, before the buffer exists.
  _centerOnce() {
    const c = where(this.follow, this._where);
    if (c) this.min.set(this._snap(c.x), this._snap(c.y));
    this._centered = !!c || !this.follow;
  }

  /** The GLSL chunk for own shaders, the same as TRACKS_GLSL. */
  get glsl() { return TRACKS_GLSL; }

  /**
   * Bind the field uniforms to a ShaderMaterial or an onBeforeCompile shader. They are the same objects as
   * field.uniforms, so the material follows every scroll and stamp. Put TRACKS_GLSL into the shader source.
   */
  bind(target) {
    const uniforms = target?.uniforms;
    if (!uniforms || typeof uniforms !== 'object') throw TypeError('bind expects a ShaderMaterial or a shader with uniforms');
    Object.assign(uniforms, this.uniforms);
    return target;
  }

  /**
   * Counters for a field that seems empty. stamps = flushed + culled + dropped + cleared + queued.
   * rejected counts stamp() calls with an invalid position, radius or depth.
   */
  stats() {
    const c = this._count;
    return {
      stamps: c.accepted, flushed: this.stamps, culled: c.culled, dropped: this.dropped, cleared: c.cleared,
      queued: this.queue.length / 8, rejected: c.rejected, draws: c.draws, allocated: !!this.targets, bytes: this.bytes
    };
  }

  /** The buffer texture, null until the first stamp. */
  get texture() { return this.targets ? this.targets[0].texture : null; }
  get allocated() { return !!this.targets; }
  get bytes() { return this.targets ? this.resolution ** 2 * (this._half ? 4 : 2) * 2 : 0; }

  /**
   * Queue one imprint at world (x, z). radius in metres, depth in metres (clamped to maxDepth).
   * dirAngle is a heading as in Object3D.rotation.y (0 faces +Z); a finite heading stretches the
   * print along it and pushes the rim forward. Drawn in the next update().
   */
  stamp(x, z, radius, depth, dirAngle = NaN) {
    if (this.closed) throw Error('Track field disposed');
    if (!(Number.isFinite(x) && Number.isFinite(z) && Number.isFinite(radius) && Number.isFinite(depth) && radius > 0 && depth > 0)) {
      this._count.rejected++;
      return this;
    }
    if (!this._centered && !this.targets) this._centerOnce();
    this._count.accepted++;
    if (this.queue.length >= this.maxQueue * 8) { this.queue.splice(0, 8); this.dropped++; }
    const aimed = Number.isFinite(dirAngle);
    this.queue.push(x, z, radius, Math.min(1, depth / this.maxDepth),
      aimed ? Math.sin(dirAngle) : 0, aimed ? Math.cos(dirAngle) : 1, aimed ? this.stretch : 1, this.rim);
    return this;
  }

  _build() {
    const { batch } = this;
    const quad = new InstancedBufferGeometry();
    quad.setAttribute('position', new BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3));
    quad.setIndex([0, 1, 2, 0, 2, 3]);
    const a = new InstancedBufferAttribute(new Float32Array(batch * 4), 4).setUsage(DynamicDrawUsage);
    const b = new InstancedBufferAttribute(new Float32Array(batch * 4), 4).setUsage(DynamicDrawUsage);
    quad.setAttribute('saltStampA', a);
    quad.setAttribute('saltStampB', b);
    quad.instanceCount = 0;
    const view = new Vector4();
    const stampMaterial = new RawShaderMaterial({
      name: 'Salt track stamp', glslVersion: GLSL3, vertexShader: STAMP_VS, fragmentShader: STAMP_FS,
      uniforms: { saltTrackView: { value: view } }, side: DoubleSide, depthTest: false, depthWrite: false,
      blending: CustomBlending, blendEquation: MaxEquation, blendEquationAlpha: MaxEquation,
      blendSrc: OneFactor, blendDst: OneFactor, blendSrcAlpha: OneFactor, blendDstAlpha: OneFactor
    });
    const stamps = new Mesh(quad, stampMaterial);
    stamps.frustumCulled = false;
    const tri = new BufferGeometry();
    tri.setAttribute('position', new BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
    const scrollMaterial = new RawShaderMaterial({
      name: 'Salt track scroll', glslVersion: GLSL3, vertexShader: SCROLL_VS, fragmentShader: SCROLL_FS,
      uniforms: { saltTrackSource: { value: null }, saltTrackShift: { value: new Vector2() }, saltTrackSize: { value: this.resolution } },
      depthTest: false, depthWrite: false, blending: NoBlending
    });
    const scroll = new Mesh(tri, scrollMaterial);
    scroll.frustumCulled = false;
    const stampScene = new Scene(), scrollScene = new Scene();
    stampScene.add(stamps);
    scrollScene.add(scroll);
    this._passes = { quad, a, b, view, stamps, scroll, stampScene, scrollScene, camera: new OrthographicCamera(-1, 1, 1, -1, -1, 1) };
    return this._passes;
  }

  /** Compile both passes now (during loading) without allocating the buffer. */
  warmup(renderer = this.renderer) {
    if (this.closed) throw Error('Track field disposed');
    const p = this._passes ?? this._build();
    renderer.compile(p.stampScene, p.camera);
    renderer.compile(p.scrollScene, p.camera);
    return this;
  }

  _allocate(renderer) {
    const half = this._half = renderer.extensions.has('EXT_color_buffer_float') || renderer.extensions.has('EXT_color_buffer_half_float');
    const make = () => new WebGLRenderTarget(this.resolution, this.resolution, {
      format: RGFormat, type: half ? HalfFloatType : UnsignedByteType, depthBuffer: false, stencilBuffer: false,
      minFilter: LinearFilter, magFilter: LinearFilter, wrapS: ClampToEdgeWrapping, wrapT: ClampToEdgeWrapping, generateMipmaps: false
    });
    this.targets = [make(), make()];
    this.targets[0].texture.name = this.targets[1].texture.name = 'Salt tracks';
    this._clearTargets(renderer, this.targets);
  }

  _clearTargets(renderer, list) {
    for (const t of list) { renderer.setRenderTarget(t); renderer.setClearColor(0x000000, 0); renderer.clear(true, false, false); }
  }

  /**
   * Follow the target, scroll by whole texels and draw queued stamps. Returns true when it drew.
   * Before the first stamp this is a cheap no-op: no buffer, no pass.
   */
  update(renderer = this.renderer) {
    if (this.closed) throw Error('Track field disposed');
    if (!this.targets && !this.queue.length) return false;
    const { size, resolution } = this;
    const c = where(this.follow, this._where);
    this._centered = true;
    const p = this._passes ?? this._build();
    const target = renderer.getRenderTarget(), face = renderer.getActiveCubeFace(), mip = renderer.getActiveMipmapLevel();
    const auto = renderer.autoClear, xr = renderer.xr.enabled, alpha = renderer.getClearAlpha(), clear = renderer.getClearColor(this._clear);
    let drew = false;
    try {
      renderer.xr.enabled = false;
      renderer.autoClear = false;
      if (!this.targets) {
        this._allocate(renderer);
        if (c) { const s = trackScroll(this.min.x, this.min.y, c.x, c.y, size, resolution, 1); this.min.set(s.minX, s.minZ); }
        drew = true;
      } else if (c) {
        const s = trackScroll(this.min.x, this.min.y, c.x, c.y, size, resolution, this.step);
        this.lastShift = [s.dx, s.dz];
        if (s.dx || s.dz) {
          this.min.set(s.minX, s.minZ);
          if (Math.abs(s.dx) >= resolution || Math.abs(s.dz) >= resolution) this._clearTargets(renderer, [this.targets[0]]);
          else {
            const m = p.scroll.material.uniforms;
            m.saltTrackSource.value = this.targets[0].texture;
            m.saltTrackShift.value.set(s.dx, s.dz);
            renderer.setRenderTarget(this.targets[1]);
            renderer.render(p.scrollScene, p.camera);
            m.saltTrackSource.value = null;
            this.targets.reverse();
          }
          drew = true;
        }
      }
      if (this.queue.length) {
        p.view.set(this.min.x, this.min.y, 1 / size, 0);
        renderer.setRenderTarget(this.targets[0]);
        const q = this.queue, A = p.a.array, B = p.b.array;
        const x0 = this.min.x, z0 = this.min.y;
        let n = 0;
        const flush = () => {
          if (!n) return;
          p.a.clearUpdateRanges(); p.a.addUpdateRange(0, n * 4); p.a.needsUpdate = true;
          p.b.clearUpdateRanges(); p.b.addUpdateRange(0, n * 4); p.b.needsUpdate = true;
          p.quad.instanceCount = n;
          renderer.render(p.stampScene, p.camera);
          this.stamps += n;
          this._count.draws++;
          n = 0;
        };
        for (let i = 0; i < q.length; i += 8) {
          const reach = q[i + 2] * 1.6 * Math.max(1, q[i + 6]);
          // Cull prints that do not touch the buffer.
          if (q[i] + reach < x0 || q[i] - reach > x0 + size || q[i + 1] + reach < z0 || q[i + 1] - reach > z0 + size) {
            this._count.culled++;
            continue;
          }
          for (let k = 0; k < 4; k++) { A[n * 4 + k] = q[i + k]; B[n * 4 + k] = q[i + 4 + k]; }
          if (++n === this.batch) flush();
        }
        flush();
        q.length = 0;
        drew = true;
      }
    } finally {
      renderer.setClearColor(clear, alpha);
      renderer.setRenderTarget(target, face, mip);
      renderer.autoClear = auto;
      renderer.xr.enabled = xr;
    }
    const u = this.uniforms;
    u.saltTrackMap.value = this.targets[0].texture;
    u.saltTrackRect.value.set(this.min.x, this.min.y, 1 / size, 1);
    return drew;
  }

  /** Flatten the ground again. Keeps the buffer. */
  clear(renderer = this.renderer) {
    this._count.cleared += this.queue.length / 8;
    this.queue.length = 0;
    if (!this.targets) return this;
    const target = renderer.getRenderTarget(), alpha = renderer.getClearAlpha(), color = renderer.getClearColor(this._clear);
    this._clearTargets(renderer, this.targets);
    renderer.setClearColor(color, alpha);
    renderer.setRenderTarget(target);
    return this;
  }

  /**
   * Read the field at world (x, z) back from the graphics processor: cavity and rim in 0..1, height in metres
   * (8-bit precision), inside false outside the buffer or before the first stamp. For tests and QA, not per frame.
   */
  async readback(x, z, renderer = this.renderer) {
    if (this.closed) throw Error('Track field disposed');
    if (!Number.isFinite(x) || !Number.isFinite(z)) throw RangeError('readback needs a finite x and z');
    if (!this.targets) return { cavity: 0, rim: 0, height: 0, inside: false };
    const p = this._probe ??= this._buildProbe();
    p.point.set(x, z);
    const target = renderer.getRenderTarget(), face = renderer.getActiveCubeFace(), mip = renderer.getActiveMipmapLevel();
    const xr = renderer.xr.enabled;
    try {
      renderer.xr.enabled = false;
      renderer.setRenderTarget(p.target);
      renderer.render(p.scene, p.camera);
    } finally {
      renderer.setRenderTarget(target, face, mip);
      renderer.xr.enabled = xr;
    }
    const px = await renderer.readRenderTargetPixelsAsync(p.target, 0, 0, 1, 1, new Uint8Array(4));
    return { cavity: px[0] / 255, rim: px[1] / 255, height: (px[2] / 127.5 - 1) * this.maxDepth, inside: px[3] > 127 };
  }

  _buildProbe() {
    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
    const point = new Vector2();
    const material = new RawShaderMaterial({
      name: 'Salt track probe', glslVersion: GLSL3, vertexShader: PROBE_VS, fragmentShader: PROBE_FS,
      uniforms: { ...this.uniforms, saltTrackProbe: { value: point } }, depthTest: false, depthWrite: false, blending: NoBlending
    });
    const mesh = new Mesh(geometry, material);
    mesh.frustumCulled = false;
    const scene = new Scene();
    scene.add(mesh);
    const target = new WebGLRenderTarget(1, 1, { format: RGBAFormat, type: UnsignedByteType, depthBuffer: false, stencilBuffer: false });
    return { geometry, material, scene, target, point, camera: new OrthographicCamera(-1, 1, 1, -1, -1, 1) };
  }

  dispose() {
    if (this.closed) return;
    this.closed = true;
    this._count.cleared += this.queue.length / 8;
    this.queue.length = 0;
    if (this._probe) {
      const p = this._probe;
      p.geometry.dispose(); p.material.dispose(); p.target.dispose();
      this._probe = null;
    }
    for (const t of this.targets ?? []) t.dispose();
    this.targets = null;
    if (this._passes) {
      const p = this._passes;
      p.quad.dispose(); p.stamps.material.dispose(); p.scroll.geometry.dispose(); p.scroll.material.dispose();
      this._passes = null;
    }
    this.uniforms.saltTrackMap.value = null;
    this.uniforms.saltTrackRect.value.w = 0;
  }

  toJSON() {
    return { kind: 'tracks', size: this.size, resolution: this.resolution, allocated: this.allocated, stamps: this.stamps, queued: this.queue.length / 8 };
  }
}

/** Create a camera-following track buffer. Nothing is allocated before the first stamp. */
export function makeTrackField(renderer, options = {}) {
  return new TrackField(renderer, options);
}

// The hooked materials read the field through the public chunk, so own shaders decode it the same way.
const PARS = `${TRACKS_GLSL}
varying vec2 vSaltTrackXZ;`;

const vertexCode = displace => `
{
  mat4 saltTM = modelMatrix;
  #ifdef USE_INSTANCING
    saltTM = modelMatrix * instanceMatrix;
  #endif
  vec3 saltTW = (saltTM * vec4(transformed, 1.0)).xyz;
  vSaltTrackXZ = saltTW.xz;${displace ? `
  if (saltTrackRect.w > 0.5) {
    float saltTH = saltTrackHeightUV(saltTrackUV(saltTW.xz));
    transformed += inverse(mat3(saltTM)) * vec3(0.0, saltTH, 0.0);
  }` : ''}
}`;

const SAMPLE = `
vec2 saltTrackSlope = vec2(0.0);
if (saltTrackRect.w > 0.5) {
  vec2 saltTUV = saltTrackUV(vSaltTrackXZ);
  float saltTE = saltTrackParams.y;
  float saltTL = saltTrackHeightUV(saltTUV - vec2(saltTE, 0.0)), saltTR = saltTrackHeightUV(saltTUV + vec2(saltTE, 0.0));
  float saltTD = saltTrackHeightUV(saltTUV - vec2(0.0, saltTE)), saltTU = saltTrackHeightUV(saltTUV + vec2(0.0, saltTE));
  saltTrackSlope = vec2(saltTR - saltTL, saltTU - saltTD) * saltTrackRect.z / (2.0 * saltTE);
  float saltTCavity = clamp(-(saltTL + saltTR + saltTD + saltTU) * 0.25 / saltTrackParams.x, 0.0, 1.0);
  diffuseColor.rgb *= 1.0 - saltTrackLook.y * saltTCavity;
}`;

const NORMAL = `
if (saltTrackRect.w > 0.5) {
  // Height field y = h(x, z) has the world normal (-hx, 1, -hz); only faces looking up receive it.
  mat3 saltTV = mat3(viewMatrix);
  float saltTFace = clamp(dot(normal, saltTV[1]), 0.0, 1.0);
  normal = normalize(normal - saltTV * vec3(saltTrackSlope.x, 0.0, saltTrackSlope.y) * saltTrackLook.x * saltTFace);
}`;

const HANDLES = /* @__PURE__ */ new WeakMap();

function averageEdge(mesh) {
  const g = mesh.geometry, p = g?.attributes?.position;
  if (!p) return Infinity;
  mesh.updateWorldMatrix(true, false);
  const scale = mesh.matrixWorld.getMaxScaleOnAxis(), index = g.index;
  const tris = Math.floor((index ? index.count : p.count) / 3), every = Math.max(1, Math.floor(tris / 2000));
  let sum = 0, n = 0;
  for (let t = 0; t < tris; t += every) {
    const a = index ? index.getX(t * 3) : t * 3, b = index ? index.getX(t * 3 + 1) : t * 3 + 1;
    sum += Math.hypot(p.getX(a) - p.getX(b), p.getY(a) - p.getY(b), p.getZ(a) - p.getZ(b)); n++;
  }
  return n ? sum / n * scale : Infinity;
}

/**
 * Let a lit built-in material (or every material of a mesh) show the tracks of a field.
 * displace: true, false or 'auto' (default; a mesh whose edges are at most 4 texels long is displaced,
 * a bare material is not). strength scales the normal, darken the cavity tint (default 0.18).
 * Adds 1 fragment texture unit, recorded in userData.saltUnits.tracks. Returns { remove() }.
 */
export function applyTracks(target, field, { displace = 'auto', strength = 1, darken = 0.18 } = {}) {
  if (!(field instanceof TrackField)) throw TypeError('applyTracks needs a field from makeTrackField()');
  const mesh = target?.isMesh ? target : null;
  const materials = mesh ? (Array.isArray(mesh.material) ? mesh.material : [mesh.material]) : [target];
  if (!materials.every(m => m?.isMaterial)) throw TypeError('applyTracks expects a Mesh or a built-in material');
  const moves = displace === 'auto' ? !!mesh && averageEdge(mesh) <= 4 * field.texel : !!displace;
  // Claim before each hook. A refused claim or a failed hook gives back what this call installed so far.
  const handles = [];
  try {
    for (const material of materials) handles.push(track(material));
  } catch (error) {
    for (let i = handles.length - 1; i >= 0; i--) handles[i].remove();
    throw error;
  }
  function track(material) {
    HANDLES.get(material)?.remove();
    const look = { value: new Vector2(strength, darken) };
    const id = moves ? 'tracks-displace' : 'tracks';
    const restore = snapshotUnits(material, 'tracks');
    claimUnits(material, 1, 'tracks');
    let hook;
    try {
      hook = hookMaterial(material, id, patch => {
        patch.uniforms({ ...field.uniforms, saltTrackLook: look })
          .vertex('common', PARS).vertex('begin_vertex', vertexCode(moves))
          .fragment('common', PARS + '\nuniform vec2 saltTrackLook;').fragment('color_fragment', SAMPLE);
        if (patch.has('fragment', 'normal_fragment_maps')) patch.fragment('normal_fragment_maps', NORMAL);
      });
    } catch (error) { restore(); throw error; }
    const handle = {
      material, field, displace: moves, look: look.value,
      remove() {
        if (!hook.remove()) return false;
        removeTextureUnits(material, 'tracks');
        if (HANDLES.get(material) === handle) HANDLES.delete(material);
        return true;
      },
      toJSON() { return { kind: 'tracks', displace: moves }; }
    };
    HANDLES.set(material, handle);
    return handle;
  }
  if (mesh) { mesh.userData.saltKind = 'tracks'; mesh.userData.saltHandle = field; }
  return {
    materials: handles.map(h => h.material),
    displace: moves,
    remove() {
      let any = false;
      for (const h of handles) any = h.remove() || any;
      if (mesh && mesh.userData.saltHandle === field) { delete mesh.userData.saltKind; delete mesh.userData.saltHandle; }
      return any;
    }
  };
}
