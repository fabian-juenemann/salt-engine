import {
  DataTexture, LinearFilter, LinearMipmapLinearFilter, RepeatWrapping, RGBAFormat, UnsignedByteType
} from 'three';
import { random } from './math.js';

// One shared, tileable wave texture for every Salt water surface.
//
// Each texel stores the first two moments of the surface slope and the height:
//   R = 0.5 + 0.5 * dh/dx, G = 0.5 + 0.5 * dh/dz, B = moment * |slope|^2, A = height.
// The field is a sum of plane waves whose wave numbers are whole numbers of
// cycles per tile, so it is periodic by construction: the last column flows
// into the first one exactly like any two neighbours. GPU mipmaps then average
// slopes and squared slopes separately, and B - |mean slope|^2 is the slope
// variance a pixel footprint hides. Shaders add it to the roughness instead of
// letting distant wavelets flicker (LEAN mapping, Olano and Baker 2010;
// Toksvig 2005). Everything here is written from those papers.
//
// Profiles reproduce the textures the engine already shipped byte for byte:
// 'open' (open-water.js), 'storm' (storm-sea.js), plus 'ocean' for water-plane.js.

const PROFILES = {
  open: {
    name: 'Sea slope moments', count: 23, mix: seed => seed,
    angle: r => r * 2.2 - 1,
    reach: (k, size) => 2 + Math.pow(k / 22, 1.52) * size * .32,
    // The shipped open sea normalises by the nominal wave number, not by the rounded vector.
    vector(f, angle) {
      const dx = Math.round(Math.cos(angle) * f), dz = Math.round(Math.sin(angle) * f);
      return [dx, dz, f];
    },
    scale: len => .205 / (1 + .012 * len), phase: r => r * 6.28, height: 3.4,
    clampSlopes: false, moment: 255, heightGain: .63
  },
  storm: {
    name: '', count: 18, mix: seed => seed ^ 0x6d2b79f5,
    angle: r => (r - 0.5) * 1.9,
    reach: (k, size) => 2 + Math.pow(k / 17, 1.45) * size * 0.34,
    vector(f, angle) {
      const dx = Math.max(1, Math.round(Math.cos(angle) * f)), dz = Math.round(Math.sin(angle) * f);
      return [dx, dz, Math.hypot(dx, dz)];
    },
    scale: len => 0.23 / (1 + 0.014 * len), phase: r => r * 6.283185, height: 3.1,
    clampSlopes: true, moment: 127.5, heightGain: 0.65
  },
  // Broad directional spread for near-shore and pond-scale water. The plane
  // samples it at two or three scales and angles, so one spread looks isotropic.
  ocean: {
    name: 'Salt ocean slopes', count: 24, mix: seed => seed ^ 0x2c1b3c6d,
    angle: r => (r - 0.5) * 2.6,
    reach: (k, size) => 2 + Math.pow(k / 23, 1.5) * size * 0.3,
    vector(f, angle) {
      const dx = Math.max(1, Math.round(Math.cos(angle) * f)), dz = Math.round(Math.sin(angle) * f);
      return [dx, dz, Math.hypot(dx, dz)];
    },
    scale: len => 0.22 / (1 + 0.013 * len), phase: r => r * 6.283185307179586, height: 3.2,
    clampSlopes: true, moment: 127.5, heightGain: 0.62
  }
};

/** Names of the built-in slope map profiles. */
export const SLOPE_PROFILES = Object.freeze(Object.keys(PROFILES));

const CACHE = new Map(); // key -> { texture, refs }
const KEYS = new WeakMap(); // texture -> key

function settings({ profile = 'ocean', size = 256, seed = 1 } = {}) {
  const p = PROFILES[profile];
  if (!p) throw RangeError(`Unknown slope map profile "${profile}". Use one of ${SLOPE_PROFILES.join(', ')}.`);
  if (!Number.isInteger(size) || size < 16 || size > 1024 || (size & (size - 1))) {
    throw RangeError('Slope map size must be a power of two from 16 to 1024');
  }
  if (!Number.isFinite(seed)) throw RangeError('Slope map seed must be a finite number');
  return { p, profile, size, seed: Math.trunc(seed) | 0 };
}

/**
 * Bake a slope map on the CPU without caching. Deterministic for equal settings.
 * Returns the RGBA8 texels, the size, the integer wave list and the time it took.
 */
export function bakeSlopeMap(options = {}) {
  const start = performance.now();
  const { p, size, seed } = settings(options);
  const n = size * size, field = new Float32Array(3 * n), texels = new Uint8Array(4 * n);
  const sx = new Float32Array(size), cx = new Float32Array(size), step = (Math.PI * 2) / size;
  const rand = random(p.mix(seed)), waves = [];
  for (let k = 0; k < p.count; k++) {
    const angle = p.angle(rand());
    const [dx, dz, len] = p.vector(p.reach(k, size), angle);
    const scale = p.scale(len), phase = p.phase(rand());
    const gx = scale * dx / len, gz = scale * dz / len, amp = scale * p.height / len;
    waves.push({ kx: dx, kz: dz, phase, slope: [gx, gz], height: amp });
    for (let i = 0; i < size; i++) { sx[i] = Math.sin(i * dx * step); cx[i] = Math.cos(i * dx * step); }
    for (let j = 0, t = 0; j < size; j++) {
      const sin = Math.sin(j * dz * step + phase), cos = Math.cos(j * dz * step + phase);
      for (let i = 0; i < size; i++, t += 3) {
        const slope = cx[i] * cos - sx[i] * sin;
        field[t] += slope * gx; field[t + 1] += slope * gz;
        field[t + 2] += (sx[i] * cos + cx[i] * sin) * amp;
      }
    }
  }
  const limit = 255 / p.moment, gain = p.heightGain;
  for (let i = 0; i < n; i++) {
    let x = field[3 * i] * 0.72, z = field[3 * i + 1] * 0.72;
    if (p.clampSlopes) { x = x < -1 ? -1 : x > 1 ? 1 : x; z = z < -1 ? -1 : z > 1 ? 1 : z; }
    const r = 0.5 + 0.5 * x, g = 0.5 + 0.5 * z, s2 = x * x + z * z, a = 0.5 + gain * field[3 * i + 2];
    texels[4 * i] = Math.round(255 * (r < 0 ? 0 : r > 1 ? 1 : r));
    texels[4 * i + 1] = Math.round(255 * (g < 0 ? 0 : g > 1 ? 1 : g));
    texels[4 * i + 2] = Math.round(p.moment * (s2 > limit ? limit : s2));
    texels[4 * i + 3] = Math.round(255 * (a < 0 ? 0 : a > 1 ? 1 : a));
  }
  return { data: texels, size, profile: options.profile ?? 'ocean', seed, waves, ms: performance.now() - start };
}

/**
 * The shared mipmapped slope texture for one profile, size and seed.
 * Built once on the first call and reference counted: every call needs one releaseSlopeMap().
 */
export function slopeMap(options = {}) {
  const { p, profile, size, seed } = settings(options);
  const key = `${profile}:${size}:${seed}`;
  let entry = CACHE.get(key);
  if (!entry) {
    const { data } = bakeSlopeMap({ profile, size, seed });
    const texture = new DataTexture(data, size, size, RGBAFormat, UnsignedByteType);
    texture.name = p.name;
    texture.minFilter = LinearMipmapLinearFilter; texture.magFilter = LinearFilter;
    texture.wrapS = texture.wrapT = RepeatWrapping;
    texture.generateMipmaps = true; texture.needsUpdate = true;
    texture.userData.saltSlope = { profile, size, seed };
    CACHE.set(key, entry = { texture, refs: 0 });
    KEYS.set(texture, key);
  }
  entry.refs++;
  return entry.texture;
}

/** Give one reference back. The texture is disposed when the last user released it. Returns false for unknown textures. */
export function releaseSlopeMap(texture) {
  const key = KEYS.get(texture), entry = key && CACHE.get(key);
  if (!entry || entry.texture !== texture) return false;
  if (--entry.refs <= 0) {
    CACHE.delete(key);
    KEYS.delete(texture);
    texture.dispose();
  }
  return true;
}

/** Live shared slope maps and their reference counts, for inspection and tests. */
export function slopeMapStats() {
  let bytes = 0;
  const maps = [...CACHE].map(([key, { texture, refs }]) => {
    const size = texture.image.width, own = Math.round(size * size * 4 * 4 / 3);
    bytes += own;
    return { key, refs, bytes: own };
  });
  return { count: maps.length, bytes, maps };
}
