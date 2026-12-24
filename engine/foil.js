import {
  DataTexture, LinearFilter, LinearMipmapLinearFilter, RepeatWrapping, RGBAFormat, UnsignedByteType
} from 'three';

// Creased foil and thin periodic lines, both filtered by their size on screen.
//
// A creased foil is a surface of many small flat facets. Each octave of the map is a height field on a lattice of
// triangles, linear inside every triangle, so its slope is constant on a facet and jumps at a crease. The lattices are
// turned against each other and still repeat with the tile: their basis vectors are the whole numbers (a, b) and
// (-b, a) per tile. A texel holds the first two moments of the slope, as in slope-map.js, and the height:
//   R = 0.5 + 0.5 * dh/du, G = 0.5 + 0.5 * dh/dv, B = |slope|^2, A = height.
// A mipmap averages both moments. B - |mean slope|^2 is the variance of the facets that one pixel no longer
// shows. A shader adds it to the roughness, so distant foil keeps its brightness and does not flicker (LEAN mapping,
// Olano and Baker 2010).
//
// Lines use the exact mean of a periodic line over the footprint of a pixel. A line thinner than a pixel becomes
// a fainter one of the right brightness. A row of lines about as fine as the pixels still beats with them, because a box
// is not a perfect filter. docs/foil.md shows the fade to the even tone that ends this.

// [a, b, height]. The heights fall with the size of the facets, so that every octave has about the same slope.
const OCTAVES = [[4, 1, 1], [7, -4, .52], [15, 8, .25], [33, -14, .11]];
const GOLD = 0x9e3779b9;

function hash(i, j, seed) {
  let x = Math.imul(i, 0x1f123bb5) ^ Math.imul(j, 0x5f356495) ^ seed;
  x = Math.imul(x ^ (x >>> 16), 0x7feb352d);
  x = Math.imul(x ^ (x >>> 15), 0x846ca68b);
  return ((x ^ (x >>> 16)) >>> 0) / 4294967296 - .5;
}

function settings({ size = 512, seed = 1 } = {}) {
  if (!Number.isInteger(size) || size < 32 || size > 1024 || (size & (size - 1))) {
    throw RangeError('Foil map size must be a power of two from 32 to 1024');
  }
  if (!Number.isFinite(seed)) throw RangeError('Foil map seed must be a finite number');
  return { size, seed: Math.trunc(seed) | 0 };
}

// Returns a function that adds one row of an octave. Two lattice points that differ by a whole tile get the same height.
function octaveRow(out, size, [a, b, gain], seed) {
  const n = a * a + b * b, wrap = v => ((v % n) + n) % n;
  const corner = new Map(), at = (i, j) => {
    const key = wrap(a * i - b * j) * n + wrap(b * i + a * j);
    let h = corner.get(key);
    if (h === undefined) corner.set(key, h = hash(key % n, (key / n) | 0, seed) * gain);
    return h;
  };
  return y => {
    const v = y / size;
    let ci = NaN, cj = NaN, h00 = 0, h10 = 0, h01 = 0, h11 = 0, way = false;
    for (let x = 0, t = y * size; x < size; x++, t++) {
      const u = x / size, p = a * u + b * v, q = a * v - b * u, i = Math.floor(p), j = Math.floor(q);
      if (i !== ci || j !== cj) {
        ci = i; cj = j;
        h00 = at(i, j); h10 = at(i + 1, j); h01 = at(i, j + 1); h11 = at(i + 1, j + 1);
        way = Math.abs(h00 - h11) < Math.abs(h10 - h01); // The crease follows the flatter diagonal.
      }
      const f = p - i, g = q - j;
      out[t] += way
        ? (f > g ? h00 + (h10 - h00) * f + (h11 - h10) * g : h00 + (h11 - h01) * f + (h01 - h00) * g)
        : (f + g < 1 ? h00 + (h10 - h00) * f + (h01 - h00) * g : h11 + (h01 - h11) * (1 - f) + (h10 - h11) * (1 - g));
    }
  };
}

// The bake stops after every few rows, so that a caller can spread it over several frames.
const SLICE = 16;
function* bake(size, seed) {
  const n = size * size;
  const height = new Float32Array(n), slope = new Float32Array(2 * n), data = new Uint8Array(4 * n), last = size - 1;
  for (const [k, octave] of OCTAVES.entries()) {
    const row = octaveRow(height, size, octave, seed ^ Math.imul(k + 1, GOLD));
    for (let y = 0; y < size; y++) { row(y); if (y % SLICE === SLICE - 1) yield; }
  }
  let sum = 0, low = Infinity, high = -Infinity;
  for (let y = 0, t = 0; y < size; y++) {
    const up = ((y + 1) & last) * size, down = ((y - 1) & last) * size;
    for (let x = 0; x < size; x++, t++) {
      const sx = (height[y * size + ((x + 1) & last)] - height[y * size + ((x - 1) & last)]) * size * .5;
      const sy = (height[up + x] - height[down + x]) * size * .5;
      slope[2 * t] = sx; slope[2 * t + 1] = sy; sum += sx * sx + sy * sy;
      if (height[t] < low) low = height[t];
      if (height[t] > high) high = height[t];
    }
    if (y % SLICE === SLICE - 1) yield;
  }
  // The root mean square of the slope is FOIL_SLOPE, a third of the range. Steeper facets end at 1.
  const scale = FOIL_SLOPE / Math.sqrt(sum / n);
  for (let t = 0; t < n; t++) {
    let sx = slope[2 * t] * scale, sy = slope[2 * t + 1] * scale;
    const cut = Math.min(1, 1 / Math.max(1e-9, Math.hypot(sx, sy)));
    sx *= cut; sy *= cut;
    data[4 * t] = Math.round(127.5 + 127.5 * sx);
    data[4 * t + 1] = Math.round(127.5 + 127.5 * sy);
    data[4 * t + 2] = Math.round(255 * (sx * sx + sy * sy));
    data[4 * t + 3] = Math.round(255 * (height[t] - low) / (high - low));
    if (t % (SLICE * size) === SLICE * size - 1) yield;
  }
  return data;
}
const finish = steps => { for (;;) { const { done, value } = steps.next(); if (done) return value; } };

/** Bake a foil map on the CPU without caching. The same settings always give the same map. */
export function bakeFoilMap(options = {}) {
  const start = performance.now(), { size, seed } = settings(options), data = finish(bake(size, seed));
  return { data, size, seed, ms: performance.now() - start };
}

/** Root mean square of the slope that a foil map stores. Multiply it in the shader by the depth of the creases. */
export const FOIL_SLOPE = 1 / 3;

const CACHE = new Map(), KEYS = new WeakMap();

/** The shared, tileable, mipmapped foil texture. Every call needs one releaseFoilMap(). */
export function foilMap(options = {}) { return finish(foilMapSteps(options)); }

/**
 * The same as a generator that stops after a millisecond or so of work, for a page that keeps drawing meanwhile. The
 * value of its last step is the texture. One that is not run to its end holds nothing and needs no release.
 */
export function* foilMapSteps(options = {}) {
  const { size, seed } = settings(options), key = size + ':' + seed;
  const data = CACHE.has(key) ? null : yield* bake(size, seed);
  let entry = CACHE.get(key); // Another caller may have been faster.
  if (!entry) {
    const texture = new DataTexture(data, size, size, RGBAFormat, UnsignedByteType);
    texture.name = 'Salt foil slopes';
    texture.minFilter = LinearMipmapLinearFilter; texture.magFilter = LinearFilter;
    texture.wrapS = texture.wrapT = RepeatWrapping;
    texture.generateMipmaps = true; texture.needsUpdate = true;
    CACHE.set(key, entry = { texture, refs: 0 });
    KEYS.set(texture, key);
  }
  entry.refs++;
  return entry.texture;
}

/** Give one reference back. The last one disposes the texture. False for a texture this module did not make. */
export function releaseFoilMap(texture) {
  const key = KEYS.get(texture), entry = key && CACHE.get(key);
  if (!entry || entry.texture !== texture) return false;
  if (--entry.refs <= 0) {
    CACHE.delete(key); KEYS.delete(texture);
    texture.dispose();
  }
  return true;
}

/**
 * Share of a footprint covered by lines of `width` centred on every multiple of `period`, with `x` in its middle.
 * All four in the same unit. The same function as saltLines() in the shader.
 */
export function lineShare(x, period, width, footprint) {
  const w = Math.max(footprint, period * 1e-5);
  const area = e => { const i = Math.floor(e / period); return i * width + Math.min(e - i * period, width); };
  return Math.min(1, Math.max(0, (area(x + (w + width) / 2) - area(x + (width - w) / 2)) / w));
}

/**
 * GLSL for a fragment shader.
 * vec3 saltFoil(sampler2D map, vec2 at): mean slope in xy, variance of the slope that the pixel hides in z.
 * float saltLines(float x, float period, float width, float footprint): see lineShare().
 */
export const FOIL_GLSL = `#ifndef SALT_FOIL
#define SALT_FOIL
vec3 saltFoil(sampler2D map, vec2 at) {
  vec4 m = texture(map, at);
  vec2 slope = m.xy * 2. - 1.;
  return vec3(slope, max(m.z - dot(slope, slope), 0.));
}
float saltLines(float x, float period, float width, float footprint) {
  float w = max(footprint, period * 1e-5);
  vec2 e = x + .5 * vec2(width - w, width + w), i = floor(e / period);
  vec2 area = i * width + min(e - i * period, vec2(width));
  return clamp((area.y - area.x) / w, 0., 1.);
}
#endif
`;
