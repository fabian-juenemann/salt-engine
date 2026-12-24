import {
  AlwaysDepth, Camera, CompressedCubeTexture, CompressedTexture, BufferGeometry, DataTexture, DepthTexture, Float32BufferAttribute,
  FloatType, GLSL3, LinearFilter, LinearMipmapLinearFilter, Mesh, NearestFilter, NoBlending, NoColorSpace, RawShaderMaterial, RepeatWrapping,
  RED_GREEN_RGTC2_Format, RED_RGTC1_Format, RGBAFormat, RGBAIntegerFormat, RGBA_BPTC_Format, RGFormat,
  RedFormat, SRGBColorSpace, UnsignedIntType, WebGLRenderTarget
} from 'three';
import { compileForTarget } from './context.js';

// Pictures become block compressed textures on the graphics card, a slice per frame. Four by four texels share
// 16 bytes (BC7, BC5) or 8 bytes (BC4). The bit layouts follow EXT_texture_compression_bptc and
// EXT_texture_compression_rgtc of the Khronos registry.

const ROW = 1024, ROWS = 64, SLICES = 8;   // Size of the block target, and slices per frame.
const KINDS = {
  4: { name: 'bc7', format: RGBA_BPTC_Format, gl: 0x8E8C, srgb: 0x8E8D, bytes: 16, per: 1, mip: RGBAFormat },
  2: { name: 'bc5', format: RED_GREEN_RGTC2_Format, gl: 0x8DBD, bytes: 16, per: 1, mip: RGFormat },
  1: { name: 'bc4', format: RED_RGTC1_Format, gl: 0x8DBB, bytes: 8, per: 2, mip: RedFormat }
};

// The same object changes its contents, so every material keeps its reference. A shared source is uploaded once, as long
// as Three finds the same settings on both textures.
const SETTINGS = ['wrapS', 'wrapT', 'magFilter', 'minFilter', 'anisotropy', 'colorSpace', 'premultiplyAlpha', 'flipY'];
function adopt(into, texture) {
  into.dispose();
  into.internalFormat = null;
  for (const key of ['source', 'mipmaps', 'format', 'type', 'generateMipmaps', 'unpackAlignment', 'isCompressedTexture',
    'isCompressedCubeTexture']) into[key] = texture[key];
  into.version++;
}

/** Every mip level of a picture, in texels, blocks and bytes. */
export function blockLevels(width, height, bytes = 16) {
  if (![width, height].every(n => Number.isSafeInteger(n) && n > 0 && n <= 16384)) throw RangeError('Expected picture sizes in 1..16384');
  const levels = [];
  for (let w = width, h = height; ; w = Math.max(1, w >> 1), h = Math.max(1, h >> 1)) {
    const columns = Math.ceil(w / 4), rows = Math.ceil(h / 4);
    levels.push({ width: w, height: h, columns, rows, bytes: columns * rows * bytes });
    if (w === 1 && h === 1) return levels;
  }
}

/** The measured rule. `loss` holds the squared error of level 0 in steps of 255, summed over all its channels. */
export function judgeBlocks(loss, { minPsnr = 44, blockRms = 8, share = .001 } = {}) {
  const psnr = loss.sum > 0 ? 10 * Math.log10(65025 * loss.samples / loss.sum) : Infinity;
  const over = loss.blocks ? loss.over / loss.blocks : 0;
  const reason = loss.clear ? 'transparent' : psnr < minPsnr ? 'mean error' : over > share ? 'block error' : null;
  return { passed: !reason, reason, psnr, over, worst: loss.blocks ? Math.sqrt(loss.max * loss.blocks / loss.samples) : 0 };
}

const vertex = `in vec3 position;
void main() { gl_Position = vec4(position, 1.0); }`;
const head = `precision highp float;
precision highp int;
precision highp sampler2D;
precision highp usampler2D;
`;
const read = `uniform sampler2D source;
uniform ivec4 area;   // Width and height of the level, first row in the source, mip level of the source.
uniform ivec4 job;    // Blocks per row, first block, number of blocks, texels per row of the target.
uniform bool light;   // The source returns linear light, the block holds sRGB.
uniform uint limit;   // Squared error of a block that counts as too large.
out uvec4 bits;
// The squared error leaves through the depth, exact to 24 bits: two for a count or flags above 22 for the sum. With a
// second colour output, ANGLE on Direct3D 11 would compile the program once more at the first draw and stop the page.
// A depth of zero means that nothing was drawn, so the sum starts at one.
void report(uint e, uint flags) { gl_FragDepth = float(e + 1u | flags << 22) / 16777216.0; }
vec4 texel(ivec2 p) {
  p = min(p, area.xy - 1);
  p.y -= area.z;
  vec4 c = texelFetch(source, p, area.w);
  if (light) c.rgb = mix(c.rgb * 12.92, 1.055 * pow(max(c.rgb, vec3(1e-9)), vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c.rgb));
  return floor(c * 255.0 + 0.5);
}
`;
// Mode 6 draws one line with 16 steps through the colours of a block. Mode 1 draws two lines with 8 steps, each
// through its own part of the block, and only serves blocks that one line cannot hold.
const colour = head + read + `
const uint SHAPES[16] = uint[16](0xccccu, 0x8888u, 0xeeeeu, 0xecc8u, 0xc880u, 0xfeecu, 0xfec8u, 0xec80u,
  0xc800u, 0xffecu, 0xfe80u, 0xe800u, 0xffe8u, 0xff00u, 0xfff0u, 0xf000u);
uniform int many;     // Always 16. Direct3D takes seconds longer to compile loops whose length it knows, and unrolls them.
struct Line { vec3 a, b; uvec2 k; float e; };
vec3 px[16], sq[16], cr[16], base;

// The nearest value an end of the line can hold. p is the shared last bit of mode 1, or 2 for mode 6 with solid alpha.
vec3 held(vec3 v, int p) {
  if (p == 2) return clamp(floor(v * 0.5), 0.0, 127.0) * 2.0 + 1.0;
  float s = float(p);
  vec3 q = clamp(floor((v * 127.0 / 255.0 - s) * 0.5 + 0.5), 0.0, 63.0) * 2.0 + s;
  return q * 2.0 + floor(q / 64.0);
}
vec3 turn(vec3 s, vec3 c, vec3 v) {
  v /= max(max(abs(v.x), abs(v.y)), max(abs(v.z), 1e-9));
  return vec3(dot(vec3(s.x, c.xy), v), dot(vec3(c.x, s.y, c.z), v), dot(vec3(c.yz, s.z), v));
}
vec3 longest(vec3 s, vec3 c) {
  return s.x >= max(s.y, s.z) ? vec3(s.x, c.xy) : s.y >= s.z ? vec3(c.x, s.y, c.z) : vec3(c.yz, s.z);
}
// Scatter that stays beside the best line.
float rest(float n, vec3 m, vec3 s, vec3 c) {
  s -= m * m / n; c -= m.xxy * m.yzz / n;
  vec3 v = turn(s, c, turn(s, c, longest(s, c)));
  float l = dot(v, v);
  if (l < 1e-9) return 0.0;
  return max(0.0, s.x + s.y + s.z - dot(v, vec3(dot(vec3(s.x, c.xy), v), dot(vec3(c.x, s.y, c.z), v), dot(vec3(c.yz, s.z), v))) / l);
}
Line fit(uint mask, int p) {
  float steps = p == 2 ? 15.0 : 7.0, n = 0.0, lo = 0.0, hi = 0.0;
  vec3 m = vec3(0.0), s = vec3(0.0), c = vec3(0.0);
  for (int i = 0; i < many; i++) {
    float g = float((mask >> uint(i)) & 1u);
    n += g; m += g * (px[i] - base); s += g * sq[i]; c += g * cr[i];
  }
  s -= m * m / n; c -= m.xxy * m.yzz / n; m = m / n + base;
  vec3 axis = longest(s, c);
  for (int i = 0; i < 4; i++) axis = turn(s, c, axis);
  float l = length(axis);
  axis = l > 1e-6 ? axis / l : vec3(0.0);
  for (int i = 0; i < many; i++) {
    float t = float((mask >> uint(i)) & 1u) * dot(px[i] - m, axis);
    lo = min(lo, t); hi = max(hi, t);
  }
  vec3 a = m + axis * lo, b = m + axis * hi;
  Line best = Line(vec3(0.0), vec3(0.0), uvec2(0u), 1e9);
  for (int round = 0; round < 2; round++) {
    vec3 A, B;
    if (p == 2 && round == 0) {
      // The ends are odd. Round outwards first, so that a flat block of an even value lies between them.
      vec3 up = step(a, b), da = (a - 1.0) * 0.5, db = (b - 1.0) * 0.5;
      A = clamp(mix(ceil(da - 1e-3), floor(da + 1e-3), up), 0.0, 127.0) * 2.0 + 1.0;
      B = clamp(mix(floor(db + 1e-3), ceil(db - 1e-3), up), 0.0, 127.0) * 2.0 + 1.0;
    } else { A = held(a, p); B = held(b, p); }
    vec3 d = B - A, pa = vec3(0.0), pb = vec3(0.0);
    float dd = dot(d, d), q = dd > 0.0 ? steps / dd : 0.0, aa = 0.0, ab = 0.0, bb = 0.0, e = 0.0;
    uvec2 k = uvec2(0u);
    for (int i = 0; i < many; i++) {
      float g = float((mask >> uint(i)) & 1u), t = g * clamp(floor(dot(px[i] - A, d) * q + 0.5), 0.0, steps);
      float w = floor(t * 64.0 / steps + 0.5);
      vec3 miss = px[i] - floor((A * (64.0 - w) + B * w + 32.0) / 64.0);
      e += g * dot(miss, miss);
      if (i < 8) k.x |= uint(t) << uint(4 * i); else k.y |= uint(t) << uint(4 * i - 32);
      w /= 64.0;
      float u = 1.0 - w;
      aa += g * u * u; ab += g * u * w; bb += g * w * w; pa += g * u * px[i]; pb += g * w * px[i];
    }
    if (e < best.e) best = Line(A, B, k, e);
    float det = aa * bb - ab * ab;
    if (abs(det) < 1e-4) break;
    a = clamp((bb * pa - ab * pb) / det, 0.0, 255.0);
    b = clamp((aa * pb - ab * pa) / det, 0.0, 255.0);
  }
  return best;
}
void main() {
  bits = uvec4(0u); gl_FragDepth = 0.0;
  ivec2 at = ivec2(gl_FragCoord.xy);
  int i = at.y * job.w + at.x;
  if (i >= job.z) return;
  i += job.y;
  ivec2 corner = ivec2(i % job.x, i / job.x) * 4;
  float solid = 255.0, top = 0.0;
  vec3 m = vec3(0.0), s = vec3(0.0), c = vec3(0.0);
  for (int j = 0; j < many; j++) {
    vec4 v = texel(corner + ivec2(j & 3, j >> 2));
    solid = min(solid, v.a); top = max(top, max(v.r, max(v.g, v.b)));
    px[j] = v.rgb;
    if (j == 0) base = v.rgb;
    v.rgb -= base;
    m += v.rgb; s += sq[j] = v.rgb * v.rgb; c += cr[j] = v.xxy * v.yzz;
  }
  uint clear = solid < 254.5 ? 2u : 0u;
  // Mode 5 is the one that can hold a true zero.
  if (top == 0.0) { report(0u, clear); bits = uvec4(0x20u, 0xfffc0000u, 3u, 0u); return; }
  Line one = Line(vec3(0.0), vec3(0.0), uvec2(0u), 1e9), u = one, v = one;
  int shape = -1, last = 1;
  // The whole block first. If that is poor, both ends of both parts for each shared bit.
  for (int j = 0; j < last; j++) {
    uint mask = j == 0 ? 0xffffu : j < 3 ? ~SHAPES[shape] & 0xffffu : SHAPES[shape];
    Line t = fit(mask, j == 0 ? 2 : j - 1 & 1);
    if (j == 0) {
      one = t;
      if (t.e <= 48.0) break;
      last = 5;
      float least = 1e18;
      for (int k = 0; k < many; k++) {
        float n = 0.0;
        vec3 M = vec3(0.0), S = vec3(0.0), C = vec3(0.0);
        for (int i = 0; i < many; i++) {
          float g = float((SHAPES[k] >> uint(i)) & 1u);
          n += g; M += g * (px[i] - base); S += g * sq[i]; C += g * cr[i];
        }
        float r = rest(n, M, S, C) + rest(16.0 - n, m - M, s - S, c - C);
        if (r < least) { least = r; shape = k; }
      }
    } else if (j < 3) { if (t.e < u.e) u = t; } else if (t.e < v.e) v = t;
  }
  if (u.e + v.e >= one.e) shape = -1;
  uint e = uint((shape < 0 ? one.e : u.e + v.e) + 0.5);
  report(e, clear | uint(e > limit));
  if (shape < 0) {
    // The first index has no top bit. Exchange the ends if it needs one.
    if ((one.k.x & 8u) != 0u) { vec3 t = one.a; one.a = one.b; one.b = t; one.k = ~one.k; }
    uvec3 a = uvec3(one.a) >> 1, b = uvec3(one.b) >> 1;
    bits = uvec4(64u | a.r << 7 | b.r << 14 | a.g << 21 | b.g << 28, b.g >> 4 | a.b << 3 | b.b << 10 | 0xfffe0000u,
      (one.k.x & ~15u) | (one.k.x & 7u) << 1 | 1u, one.k.y);
    return;
  }
  // Texel 0 belongs to the first line and texel 15 to the second in all these shapes. Both have a short index.
  uint fu = (one.k.x = u.k.x | v.k.x) & 4u, fv = (one.k.y = u.k.y | v.k.y) >> 28 & 4u;
  if (fu != 0u) { vec3 t = u.a; u.a = u.b; u.b = t; }
  if (fv != 0u) { vec3 t = v.a; v.a = v.b; v.b = t; }
  uvec3 a = uvec3(u.a) >> 2, b = uvec3(u.b) >> 2, d = uvec3(v.a) >> 2, f = uvec3(v.b) >> 2;
  bits = uvec4(2u | uint(shape) << 2 | a.r << 8 | b.r << 14 | d.r << 20 | f.r << 26,
    a.g | b.g << 6 | d.g << 12 | f.g << 18 | a.b << 24 | b.b << 30,
    b.b >> 2 | d.b << 4 | f.b << 10 | (uint(u.a.r) >> 1 & 1u) << 16 | (uint(v.a.r) >> 1 & 1u) << 17, 0u);
  for (int j = 0; j < 16; j++) {
    uint t = (j < 8 ? one.k.x >> uint(4 * j) : one.k.y >> uint(4 * j - 32)) & 7u;
    if ((SHAPES[shape] >> uint(j) & 1u) != 0u ? fv != 0u : fu != 0u) t = 7u - t;
    if (j == 0) bits.z |= t << 18; else if (j < 5) bits.z |= t << uint(17 + 3 * j); else bits.w |= t << uint(3 * j - 15);
  }
}`;
// Eight even steps between two values, for one channel.
const channel = head + read + `
uniform bool pair;    // Two channels of one block. Otherwise one channel of two neighbouring blocks.
uvec2 fit(int n, int c, out uint err) {
  ivec2 corner = ivec2(n % job.x, n / job.x) * 4;
  float v[16], lo = 255.0, hi = 0.0, best = 1e9;
  for (int i = 0; i < 16; i++) { v[i] = texel(corner + ivec2(i & 3, i >> 2))[c]; lo = min(lo, v[i]); hi = max(hi, v[i]); }
  float a = lo, b = hi, A = lo, B = hi;
  uvec2 k = uvec2(0u);
  for (int round = 0; round < 3; round++) {
    float p = floor(clamp(a, 0.0, 255.0) + 0.5), q = floor(clamp(b, 0.0, 255.0) + 0.5), d = q - p, e = 0.0;
    float aa = 0.0, ab = 0.0, bb = 0.0, pa = 0.0, pb = 0.0;
    uvec2 now = uvec2(0u);
    for (int i = 0; i < 16; i++) {
      float t = d > 0.0 ? clamp(floor((v[i] - p) / d * 7.0 + 0.5), 0.0, 7.0) : 0.0, w = t / 7.0, u = 1.0 - w, miss = v[i] - mix(p, q, w);
      e += miss * miss;
      if (i < 8) now.x |= uint(t) << uint(4 * i); else now.y |= uint(t) << uint(4 * i - 32);
      aa += u * u; ab += u * w; bb += w * w; pa += u * v[i]; pb += w * v[i];
    }
    if (e < best) { best = e; k = now; A = p; B = q; }
    float det = aa * bb - ab * ab;
    if (abs(det) < 1e-4) break;
    a = (bb * pa - ab * pb) / det; b = (aa * pb - ab * pa) / det;
    if (b < a) break;
  }
  err = uint(best + 0.5);
  // The larger value comes first. That order selects eight steps.
  uvec2 o = uvec2(uint(B) | uint(A) << 8, 0u);
  if (B > A) for (int i = 0; i < 16; i++) {
    uint t = 7u - ((i < 8 ? k.x >> uint(4 * i) : k.y >> uint(4 * i - 32)) & 7u);
    t = t == 0u ? 0u : t == 7u ? 1u : t + 1u;
    int s = 16 + 3 * i;
    if (s < 32) o.x |= t << uint(s);
    if (s == 31) o.y |= t >> 1; else if (s > 31) o.y |= t << uint(s - 32);
  }
  return o;
}
void main() {
  bits = uvec4(0u); gl_FragDepth = 0.0;
  ivec2 at = ivec2(gl_FragCoord.xy);
  int i = at.y * job.w + at.x, n = pair ? 1 : 2;
  i *= n;
  if (i >= job.z) return;
  uint sum = 0u, over = 0u;
  for (int j = 0; j < 2 && i + j * (n - 1) < job.z; j++) {
    uint e;
    uvec2 word = fit(job.y + i + j * (n - 1), pair ? j : 0, e);
    if (j == 0) bits.xy = word; else bits.zw = word;
    sum += e;
    if (!pair) over += uint(e > limit);
  }
  report(sum, pair ? uint(sum > limit) : over);
}`;
const reduce = head + `uniform sampler2D source;
uniform ivec2 area;
uniform bool colour;
out uvec4 sum;        // Sum, largest value and from bit 22 the number of drawn texels, number above the limit, transparent blocks.
void main() {
  sum = uvec4(0u);
  uint most = 0u, drawn = 0u;
  ivec2 at = ivec2(gl_FragCoord.xy) * 8;
  for (int y = 0; y < 8; y++) for (int x = 0; x < 8; x++) {
    ivec2 p = at + ivec2(x, y);
    if (p.x >= area.x || p.y >= area.y) continue;
    uint v = uint(round(texelFetch(source, p, 0).x * 16777216.0));
    if (v == 0u) continue;
    uint e = (v & 0x3fffffu) - 1u;
    v >>= 22;
    sum += uvec4(e, 0u, colour ? v & 1u : v, colour ? v >> 1 : 0u);
    most = max(most, e); drawn++;
  }
  sum.y = most | drawn << 22;
}`;
const halve = head + `uniform sampler2D source;
uniform int row;
uniform bool srgb;
out vec4 mean;
vec4 texel(ivec2 p) {
  vec4 c = texelFetch(source, p, 0);
  if (srgb) c.rgb = mix(c.rgb / 12.92, pow((c.rgb + 0.055) / 1.055, vec3(2.4)), step(0.04045, c.rgb));
  return c;
}
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy) * 2 - ivec2(0, row);
  mean = 0.25 * (texel(p) + texel(p + ivec2(1, 0)) + texel(p + ivec2(0, 1)) + texel(p + ivec2(1, 1)));
}`;

const nap = ms => new Promise(done => setTimeout(done, ms));
// Goes on behind everything that the page draws in its next frame.
const frame = () => new Promise(done => {
  if (typeof requestAnimationFrame !== 'function') { setTimeout(done, 16); return; }
  // A canvas that nobody can see may get no frames.
  let late;
  const id = requestAnimationFrame(() => { clearTimeout(late); setTimeout(done); });
  late = setTimeout(() => { cancelAnimationFrame(id); done(); }, 250);
});

export class BlockEncoder {
  /**
   * @param stage A Stage, or any object with `renderer` and `canvas`.
   * @param options.budgetMs Time per frame for processor and graphics card, a number or a function. The function can
   * return 0 to pause the work, for example while a scene compiles.
   */
  constructor(stage, { budgetMs = 2, minPsnr = 44, blockRms = 8, share = .001, idleMs = 3000, limitMs = 5000 } = {}) {
    const time = typeof budgetMs === 'function' ? budgetMs : () => budgetMs;
    if (![minPsnr, blockRms, share, idleMs, limitMs].every(n => Number.isFinite(n) && n >= 0) ||
      typeof budgetMs !== 'function' && !(budgetMs > 0)) throw RangeError('Invalid block encoder options');
    this.stage = stage; this.time = time; this.rule = { minPsnr, blockRms, share }; this.idleMs = idleMs; this.limitMs = limitMs;
    this.tail = Promise.resolve(); this.waiting = 0; this.room = 16384; this.disposed = false;
    // Milliseconds until a card counts as one that never rests, and without a new program or texture before it is used.
    this.patience = 500; this.settle = 1000;
    this.done = this.refused = this.bytes = 0; this.sound = new Set();
    this.gl = stage.renderer.getContext?.();
    this.epoch = 0;
    // Programs that still compile when the context goes never report back.
    const arm = () => { this.gone = new Promise(done => { this._quit = done; }); };
    this._lost = () => { this.epoch++; this._free(); this._quit(); arm(); };
    arm();
    // Extension objects end with their context, and the next one can belong to another graphics card.
    this._restored = () => {
      const has = name => { try { return this.gl?.getExtension(name) ?? null; } catch { return null; } };
      this.kinds = new Set([...has('EXT_texture_compression_bptc') ? [4] : [], ...has('EXT_texture_compression_rgtc') ? [1, 2] : []]);
      this.timer = has('EXT_disjoint_timer_query_webgl2');
      this.slow = 0; this.costs = { cpu: 1e-4, gpu: 1e-4 };
    };
    this._restored();
    this.canvas = stage.canvas ?? stage.renderer.domElement;
    this.canvas?.addEventListener?.('webglcontextlost', this._lost);
    this.canvas?.addEventListener?.('webglcontextrestored', this._restored);
  }
  /** Can this device hold a picture with these channels and sizes as blocks? */
  supports({ width, height = width, channels = 4 }) {
    return !this.disposed && this.kinds.has(channels) && width % 4 === 0 && height % 4 === 0 && width > 0 && height > 0 &&
      Math.max(width, height) <= Math.min(16384, this.stage.renderer.capabilities?.maxTextureSize ?? 16384);
  }
  /**
   * Encode an ImageBitmap or canvas, or six of them for a cube, whose rows already have the order of the texture.
   * Resolves with { texture, passed, reason, psnr, worst, over, ... }. `texture` is null if the picture does not pass
   * the rule, the device lacks the format or the context was lost. The caller keeps and closes the pixels. A face can
   * also be a function that returns them when their turn comes. Those are closed here. With `into`, a texture that shows
   * the same picture already, that object takes over the blocks when they are complete and keeps its filters.
   */
  encode(pixels, view) {
    // The caller expects a promise, also for a signal that is aborted already.
    if (view.signal?.aborted) return Promise.reject(view.signal.reason);
    // Every picture sets this timer again when it ends, also one that never starts to encode.
    clearTimeout(this.idle);
    this.waiting++;
    const run = this.tail.then(() => this._encode(pixels, view));
    this.tail = run.then(() => {}, () => {}).then(() => {
      if (--this.waiting || this.disposed) return;
      this.idle = setTimeout(() => this._free(false), this.idleMs);
    });
    return run;
  }
  report() {
    return { waiting: this.waiting, encoded: this.done, refused: this.refused, bytes: this.bytes, blocksPerFrame: this.room };
  }
  async _encode(pixels, { width, height = width, channels = 4, into, wrapX = false, wrapY = false,
    srgb = into ? into.colorSpace === SRGBColorSpace : channels === 4, anisotropy = into?.anisotropy ?? 1, name = '', signal }) {
    const faces = Array.isArray(pixels) ? pixels : [pixels], cube = Array.isArray(pixels), epoch = this.epoch;
    const { renderer } = this.stage, { gl } = this, none = reason => ({ texture: null, passed: false, reason });
    signal?.throwIfAborted();
    if (cube && (faces.length !== 6 || width !== height)) throw RangeError('A cube needs six square pictures');
    if (!this.supports({ width, height, channels })) return none('unsupported');
    const kind = KINDS[channels], light = srgb && channels === 4, plan = blockLevels(width, height, kind.bytes);
    const begun = performance.now();
    const stopped = () => this.disposed || this.stage.disposed || epoch !== this.epoch || gl.isContextLost();
    let texture = null, own = null;
    const job = { signal, stopped, slices: null, sync: null, sent: 0, waited: 0 };
    try {
      await this._pause(job);
      if (stopped()) return none('context lost');
      await Promise.race([this._own(() => this._prepare(width, height, channels, light, plan.length > 1)), this.gone]);
      signal?.throwIfAborted();
      if (stopped()) return none('context lost');
      const images = faces.map(() => ({ width, height,
        mipmaps: plan.map(l => ({ width: l.width, height: l.height, data: new Uint8Array(l.bytes) })) }));
      this.draft = texture = cube ? new CompressedCubeTexture(images, kind.format) : new CompressedTexture(images[0].mipmaps, width, height, kind.format);
      texture.name = name;
      texture.colorSpace = light ? SRGBColorSpace : NoColorSpace;
      texture.minFilter = LinearMipmapLinearFilter; texture.magFilter = LinearFilter;
      texture.anisotropy = anisotropy;
      if (wrapX) texture.wrapS = RepeatWrapping;
      if (wrapY) texture.wrapT = RepeatWrapping;
      if (into) for (const key of SETTINGS) texture[key] = into[key];
      texture.needsUpdate = true;
      const limit = Math.min(0xffffffff, Math.ceil(this.rule.blockRms ** 2 * 16 * (channels === 4 ? 3 : channels)));
      const blocks = plan[0].columns * plan[0].rows * faces.length;
      const loss = { sum: 0, max: 0, over: 0, blocks, samples: blocks * 16 * (channels === 4 ? 3 : channels), clear: false, blank: false };
      const target = { kind, light, limit, channels };
      const log = { frames: 0, slices: 0, cpuMs: 0, gpuMs: 0, worstCpuMs: 0, worstGpuMs: 0 };
      let face = 0, level = 0, row = 0, open = null, sent = 0, works = null;
      for (;;) {
        if (face < faces.length && !open) {
          const lazy = typeof faces[face] === 'function';
          open = lazy ? await faces[face]() : faces[face];
          if (lazy) own = open;
          signal?.throwIfAborted();
          if (stopped()) return none('context lost');
          if (open?.width !== width || open.height !== height) throw RangeError('A picture has another size than its texture');
        }
        const end = await this._turn(job);
        if (end) return none(end);
        const start = performance.now();
        this._clock(log);
        works ??= this._own(() => this._works(channels, plan.length > 1));
        if (works && job.slices) this._collect(job, images, kind, loss);
        // A call can find that the context is gone before its event comes.
        if (stopped()) return none('context lost');
        if (works === false || loss.blank) { this.kinds.delete(channels); return none('unsupported'); }
        if (!works) continue;
        // The remaining blocks cannot repair a mean or a count that is already too bad.
        const verdict = judgeBlocks(loss, this.rule);
        if (!verdict.passed) { this.refused++; return { texture: null, ...verdict, ...log, ms: performance.now() - begun }; }
        let blocks = 0;
        // A whole cube in one piece takes more than a frame, a face does not.
        if (cube && sent < face) this._own(() => this._face(texture, images[sent], sent++, texture.colorSpace === SRGBColorSpace ? kind.srgb ?? kind.gl : kind.gl));
        else if (face === faces.length) break;
        else {
          const slices = job.slices = [];
          let left = this._room(), size = 0;
          while (left > 0 && slices.length < SLICES && level < plan.length) {
            const l = plan[level], most = level ? Math.floor(ROW * ROWS * kind.per / l.columns) : this.strip.image.height >> 2;
            const rows = Math.min(l.rows - row, most, Math.max(1, Math.floor(left / l.columns))), count = rows * l.columns;
            const texels = Math.ceil(count / kind.per), across = Math.min(ROW, texels), down = Math.ceil(texels / across);
            const sums = level ? 0 : Math.ceil(across / 8) * Math.ceil(down / 8);
            slices.push({ face, level, row, rows, count, texels, across, down, sums, at: size });
            size += (sums + across * down) * 16; left -= count; blocks += count; row += rows;
            if (row === l.rows) { row = 0; level++; }
          }
          this._own(() => this._send(job, size, open, target, plan, light));
          log.slices += slices.length;
          if (level === plan.length) { level = 0; face++; own?.close?.(); own = open = null; }
        }
        const cpu = performance.now() - start;
        log.frames++; log.cpuMs += cpu; log.worstCpuMs = Math.max(log.worstCpuMs, cpu);
        // The first frame also uses the programs for the first time. Its time says little about a block.
        if (log.frames > 1) this._learn('cpu', cpu, blocks);
      }
      const verdict = judgeBlocks(loss, this.rule);
      this.done++; this.slow = 0;
      // In one piece: small ones would make the browser fill the whole texture with zeros first. Three keeps the blocks.
      const show = into ?? texture;
      this._own(() => {
        if (into) adopt(into, texture);
        if (into || !cube) renderer.initTexture(show);
        if (into) texture.dispose();
      });
      this.draft = null;
      const bytes = plan.reduce((n, l) => n + l.bytes, 0) * faces.length;
      this.bytes += bytes;
      return { texture: show, ...verdict, ...log, bytes, ms: performance.now() - begun };
    } finally {
      gl.deleteSync(job.sync);
      own?.close?.();
      // What this query measured says nothing about the next picture.
      if (this.query) { gl.deleteQuery(this.query); this.query = null; }
      this.draft?.dispose(); this.draft = null;
    }
  }
  async _prepare(width, height, channels, light, mips) {
    const { renderer } = this.stage;
    if (!this.mesh) {
      const triangle = new BufferGeometry().setAttribute('position', new Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
      this.mesh = new Mesh(triangle);
      this.mesh.frustumCulled = false; this.camera = new Camera(); this.materials = {};
    }
    if (!this.blocks) {
      const make = (w, h, depthTexture = null) => new WebGLRenderTarget(w, h, { depthBuffer: !!depthTexture, depthTexture, generateMipmaps: false,
        format: RGBAIntegerFormat, type: UnsignedIntType, internalFormat: 'RGBA32UI', minFilter: NearestFilter, magFilter: NearestFilter });
      this.blocks = make(ROW, ROWS, new DepthTexture(ROW, ROWS, FloatType)); this.sums = make(ROW / 8, ROWS / 8);
    }
    // The strip holds the rows of one slice at full size, the half target the first mip level and all smaller ones.
    const strip = Math.min(height, 4 * Math.max(1, Math.floor(ROW * ROWS / (width / 4))), 4 * ROWS * 2);
    if (this.strip?.image.width !== width || this.strip.image.height < strip) {
      this.strip?.dispose();
      this.strip = new DataTexture(null, width, strip, RGBAFormat);
      this.strip.source.dataReady = false; this.strip.needsUpdate = true;
      renderer.initTexture(this.strip);
    }
    const w = width >> 1, h = height >> 1, format = KINDS[channels].mip, space = light ? SRGBColorSpace : NoColorSpace;
    if (mips && (this.half?.width !== w || this.half.height !== h || this.half.texture.format !== format || this.half.texture.colorSpace !== space)) {
      this.half?.dispose();
      this.half = new WebGLRenderTarget(w, h, { depthBuffer: false, format, colorSpace: space, generateMipmaps: false,
        minFilter: LinearMipmapLinearFilter, magFilter: NearestFilter });
    }
    const add = async (key, fragmentShader, uniforms, target) => {
      if (this.materials[key]) return;
      const material = this.materials[key] = new RawShaderMaterial({ name: 'Blocks / ' + key, glslVersion: GLSL3, vertexShader: vertex, fragmentShader,
        uniforms: Object.fromEntries(Object.entries(uniforms).map(([k, value]) => [k, { value }])), blending: NoBlending,
        depthTest: target === this.blocks, depthWrite: target === this.blocks, depthFunc: AlwaysDepth });
      const mesh = new Mesh(this.mesh.geometry, material);
      try {
        await compileForTarget(renderer, mesh, this.camera, undefined, target);
      } catch (error) {
        // The next picture asks again instead of drawing with half a program.
        material.dispose();
        if (this.materials?.[key] === material) delete this.materials[key];
        throw error;
      }
    };
    const encode = { source: null, area: [0, 0, 0, 0], job: [0, 0, 0, 0], light: false, limit: 0 };
    await Promise.all([
      add(channels === 4 ? 'colour' : 'channel', channels === 4 ? colour : channel, { ...encode, ...channels === 4 ? { many: 16 } : { pair: false } }, this.blocks),
      add('reduce', reduce, { source: null, area: [0, 0], colour: true }, this.sums),
      mips && add('halve', halve, { source: null, row: 0, srgb: false }, this.half)
    ]);
  }
  // Three skips the unit as well if it believes that this texture is bound already.
  _bind(type, texture) {
    const { gl } = this, { state, properties } = this.stage.renderer;
    state.activeTexture(gl.TEXTURE0);
    state.bindTexture(type, properties.get(texture).__webglTexture);
  }
  // A program that does not link or a target that the card refuses draws nothing, and nothing would look like a perfect
  // result. Each answer is a round trip to the graphics process, so this asks for one per frame and remembers it. Null
  // while some are missing.
  _works(channels, mips) {
    const { gl, materials, half } = this, { renderer } = this.stage, name = channels === 4 ? 'colour' : 'channel';
    const [key, part] = [[name, materials[name]], ['reduce', materials.reduce], ['blocks', this.blocks], ['sums', this.sums],
      ...mips ? [['halve', materials.halve], ['half ' + half.texture.format + half.texture.colorSpace, half]] : []].find(([key]) => !this.sound.has(key)) ?? [];
    if (!part) return true;
    let fine;
    if (part.isMaterial) {
      const program = renderer.properties.get(part).currentProgram?.program;
      fine = !program || gl.getProgramParameter(program, gl.LINK_STATUS);
    } else {
      const old = renderer.getRenderTarget(), side = renderer.getActiveCubeFace(), mip = renderer.getActiveMipmapLevel();
      try {
        renderer.setRenderTarget(part);
        fine = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
      } finally { renderer.setRenderTarget(old, side, mip); }
    }
    if (!fine) return false;
    this.sound.add(key);
    return null;
  }
  _strip(pixels, width, height, row, rows) {
    const { gl } = this, { state } = this.stage.renderer;
    this._bind(gl.TEXTURE_2D, this.strip);
    // Three remembers these values, so they have to go through its state.
    for (const [key, value] of [[gl.UNPACK_FLIP_Y_WEBGL, false], [gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false],
      [gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE], [gl.UNPACK_ALIGNMENT, 4], [gl.UNPACK_SKIP_ROWS, row]]) state.pixelStorei(key, value);
    try {
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, width, Math.min(rows, height - row), gl.RGBA, gl.UNSIGNED_BYTE, pixels);
    } finally { state.pixelStorei(gl.UNPACK_SKIP_ROWS, 0); }
  }
  _draw(key, target, values, x, y, width, height) {
    const { renderer } = this.stage, material = this.materials[key];
    for (const name in values) material.uniforms[name].value = values[name];
    const old = renderer.getRenderTarget(), side = renderer.getActiveCubeFace(), mip = renderer.getActiveMipmapLevel();
    const clear = renderer.autoClear, counts = { ...renderer.info.render };
    target.viewport.set(x, y, width, height); target.scissor.set(x, y, width, height);
    this.mesh.material = material;
    try {
      renderer.autoClear = false;
      renderer.setRenderTarget(target);
      renderer.render(this.mesh, this.camera);
      return this._after?.();
    } finally {
      this._after = null;
      renderer.setRenderTarget(old, side, mip); renderer.autoClear = clear;
      Object.assign(renderer.info.render, counts);
    }
  }
  // Every slice of a frame goes into one buffer, because every read costs a round trip.
  _send(job, size, pixels, target, plan, light) {
    const { gl } = this, { slices } = job, [{ width, height, rows }] = plan, query = this._begin();
    try {
      this._pack(() => gl.bufferData(gl.PIXEL_PACK_BUFFER, size, gl.STREAM_READ));
      for (const slice of slices) {
        if (!slice.level) this._strip(pixels, width, height, slice.row * 4, slice.rows * 4);
        this._slice(target, plan[slice.level], slice);
        if (slice.level || plan.length === 1) continue;
        this._halve(width, height, slice.row * 4, slice.rows * 4, light);
        if (slice.row + slice.rows === rows && plan.length > 2) this._mips();
      }
    } finally { this._end(query, slices.reduce((n, s) => n + s.count, 0)); }
    job.sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0); job.sent = performance.now();
    gl.flush();
  }
  _pack(work) {
    const { gl } = this;
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, this.buffer ??= gl.createBuffer());
    try { work(); } finally { gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null); }
  }
  // The errors come first, then the blocks. Only the full size is measured.
  _slice({ kind, light, limit, channels }, { width, height, columns }, { level, row, count, across, down, sums, at }) {
    const { gl } = this, colour = channels === 4, w = Math.ceil(across / 8), h = Math.ceil(down / 8);
    const read = (w, h, at) => () => this._pack(() => gl.readPixels(0, 0, w, h, gl.RGBA_INTEGER, gl.UNSIGNED_INT, at));
    this._after = read(across, down, at + sums * 16);
    this._draw(colour ? 'colour' : 'channel', this.blocks, { source: level ? this.half.texture : this.strip,
      area: [width, height, level ? 0 : row * 4, level ? level - 1 : 0], job: [columns, row * columns, count, across],
      light: light && level > 0, limit, ...colour ? {} : { pair: kind.per === 1 } }, 0, 0, across, down);
    if (!sums) return;
    this._after = read(w, h, at);
    this._draw('reduce', this.sums, { source: this.blocks.depthTexture, area: [across, down], colour }, 0, 0, w, h);
  }
  _halve(width, height, row, rows, srgb) {
    this._draw('halve', this.half, { source: this.strip, row, srgb }, 0, row / 2, width / 2, Math.min(rows, height - row) / 2);
  }
  _mips() {
    const { gl } = this;
    this._bind(gl.TEXTURE_2D, this.half.texture);
    gl.generateMipmap(gl.TEXTURE_2D);
  }
  _done(sync) {
    const { gl } = this, state = sync ? gl.clientWaitSync(sync, 0, 0) : gl.WAIT_FAILED;
    if (state !== gl.WAIT_FAILED) return state !== gl.TIMEOUT_EXPIRED;
    if (gl.isContextLost()) return false;
    throw Error('The graphics card did not finish a block slice');
  }
  // The encoder's own programs, targets and textures are no news from the page.
  _own(work) {
    this._seen();
    try { return work(); } finally { this._seen(true); }
  }
  // What the page has drawn so far, and what it has linked and uploaded.
  _seen(own) {
    const { render, memory, programs } = this.stage.renderer.info;
    const stock = [programs?.length, programs?.at(-1)?.id, memory?.textures, memory?.geometries].join();
    if (stock !== this.stock) { this.stock = stock; if (!own) this.changed = performance.now(); }
    return { drawn: render.frame, stock };
  }
  // Reading waits until the graphics process has carried out everything that the page has queued before, also if the
  // slice itself is finished: Chrome sends the request behind the rest. While a scene linked its programs, that took up
  // to 240 ms. So ask behind a frame, and return in the task that has the answer, while nothing newer is on its way. A
  // card that never rests answers too late for that. Then a normal frame may be in between, but no fresh program or
  // upload.
  async _turn(job) {
    const { gl } = this, { signal, stopped } = job;
    await frame();
    signal?.throwIfAborted();
    for (let began = performance.now(); ;) {
      if (await this._pause(job)) began = performance.now();
      if (stopped()) return 'context lost';
      const { drawn, stock } = this._seen(), sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      gl.flush();
      try {
        for (let last = performance.now(), now; ; last = now) {
          await nap(1);
          signal?.throwIfAborted();
          if (stopped()) return 'context lost';
          now = performance.now();
          if (job.sync && this._done(job.sync)) { gl.deleteSync(job.sync); job.sync = null; }
          // Without a graphics card, a slice takes far too long. Only its own time counts, and not the sleep of a page.
          // One such picture can meet a card that compiles, two in a row are the device.
          if (job.sync && now - job.sent > 50 && (job.waited += Math.min(100, now - last)) > this.limitMs) {
            if (++this.slow > 1) this.kinds.clear();
            return 'too slow';
          }
          const seen = this._seen(), late = now - began > this.patience && now - this.changed > this.settle;
          if (seen.stock !== stock || seen.drawn !== drawn && !late || !this._budget()) break;
          if (!this._done(sync)) continue;
          // Chrome updates each fence for itself. The older one can still look open here.
          gl.deleteSync(job.sync); job.sync = null;
          return null;
        }
      } finally { gl.deleteSync(sync); }
    }
  }
  _collect(job, images, kind, loss) {
    const { gl } = this, { slices } = job, last = slices.at(-1), size = last.at + last.sums * 16 + last.count * kind.bytes;
    if (!(this.copy?.length >= size)) this.copy = new Uint8Array(size);
    this._pack(() => gl.getBufferSubData(gl.PIXEL_PACK_BUFFER, 0, this.copy, 0, size));
    for (const { face, level, row, rows, count, texels, sums, at } of slices) {
      const from = at + sums * 16, bytes = count * kind.bytes;
      images[face].mipmaps[level].data.set(this.copy.subarray(from, from + bytes), row * (count / rows) * kind.bytes);
      if (level) continue;
      let drawn = 0;
      const errors = new Uint32Array(this.copy.buffer, at, sums * 4);
      for (let i = 0; i < errors.length; i += 4) {
        loss.sum += errors[i]; loss.max = Math.max(loss.max, errors[i + 1] & 0x3fffff); loss.over += errors[i + 2]; loss.clear ||= errors[i + 3] > 0;
        drawn += errors[i + 1] >>> 22;
      }
      loss.blank ||= drawn !== texels;
    }
    job.slices = null;
  }
  _face(texture, { mipmaps }, face, format) {
    const { gl } = this;
    if (!face) {
      // Three allocates the six faces and sets the filters. Later uploads read the kept blocks.
      texture.source.dataReady = false;
      this.stage.renderer.initTexture(texture);
      texture.source.dataReady = true;
    }
    this._bind(gl.TEXTURE_CUBE_MAP, texture);
    mipmaps.forEach(({ width, height, data }, level) =>
      gl.compressedTexSubImage2D(gl.TEXTURE_CUBE_MAP_POSITIVE_X + face, level, 0, 0, width, height, format, data));
  }
  // Only one timer query can run. Leave the clock alone if the Stage measures at this moment.
  _begin() {
    const { gl, timer } = this;
    if (!timer || this.query || gl.getQuery(timer.TIME_ELAPSED_EXT, gl.CURRENT_QUERY)) return null;
    const query = gl.createQuery();
    if (!query) return null;
    gl.beginQuery(timer.TIME_ELAPSED_EXT, query);
    return query;
  }
  _end(query, blocks) {
    if (query) { this.gl.endQuery(this.timer.TIME_ELAPSED_EXT); this.query = query; this.asked = blocks; }
  }
  _budget() {
    try {
      const ms = globalThis.document?.hidden ? 0 : +this.time();
      return ms === 0 ? 0 : Math.max(.25, ms || 2);
    } catch { return 2; }
  }
  // A page that nobody sees rests as well. Its timers fire once per second.
  async _pause({ signal, stopped }) {
    let paused = false;
    while (!this._budget() && !stopped()) {
      paused = true;
      await nap(50);
      signal?.throwIfAborted();
    }
    return paused;
  }
  // Blocks for the next frame at the present cost of the slower side.
  _room() {
    const budget = this._budget() || .25;
    return this.room = Math.round(Math.min(ROW * ROWS * 2, Math.max(4096, budget / Math.max(this.costs.cpu, this.costs.gpu))));
  }
  // A flat part is quick, and the next rows can be difficult: the cost of a block rises fast and falls slowly.
  _learn(side, ms, blocks) {
    const { costs } = this;
    if (blocks >= 2048) costs[side] = Math.min(costs[side] * 3, Math.max(costs[side] * .85, ms / blocks));
  }
  _clock(log) {
    const { gl, query } = this;
    if (!query || !gl.getQueryParameter(query, gl.QUERY_RESULT_AVAILABLE)) return;
    // Reading GPU_DISJOINT_EXT clears it for the whole context, and the Stage needs it. A wrong time does little harm here.
    const ms = gl.getQueryParameter(query, gl.QUERY_RESULT) / 1e6;
    gl.deleteQuery(query); this.query = null;
    this._learn('gpu', ms, this.asked);
    log.gpuMs += ms; log.worstGpuMs = Math.max(log.worstGpuMs, ms);
  }
  // After a rest the programs stay for the next picture. To link them again would stop the page each time.
  _free(programs = true) {
    clearTimeout(this.idle);
    const { gl } = this;
    this.draft?.dispose(); this.blocks?.depthTexture.dispose(); this.blocks?.dispose(); this.sums?.dispose(); this.half?.dispose(); this.strip?.dispose();
    if (this.buffer) gl.deleteBuffer(this.buffer);
    if (this.query) gl.deleteQuery(this.query);
    this.draft = this.blocks = this.sums = this.half = this.strip = this.buffer = this.copy = this.query = null;
    if (!programs) return;
    for (const material of Object.values(this.materials ?? {})) material.dispose();
    this.mesh?.geometry.dispose(); this.mesh = this.materials = null; this.sound.clear();
  }
  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.canvas?.removeEventListener?.('webglcontextlost', this._lost);
    this.canvas?.removeEventListener?.('webglcontextrestored', this._restored);
    // Also in the middle of a picture. A Stage disposes the renderer next, which then forgets every handle.
    this._free(); this._quit();
  }
}
