// Volumetric Milky Way. One local unit spans 50,000 light-years.
// The bar and stellar populations are modelled. The near-side arm tracks
// are fitted to maser parallaxes. Synthetic stars never carry catalogue IDs.
import { KPC_PER_UNIT, makeArmTable } from './galactic-structure.js';
import {
  AdditiveBlending, BufferAttribute, BufferGeometry, CustomBlending, Data3DTexture, DataTexture,
  Group, HalfFloatType, LinearFilter, LinearMipmapLinearFilter, Matrix4, Mesh, NoBlending, OneFactor,
  OneMinusSrcAlphaFactor, PlaneGeometry, Points, RepeatWrapping, ShaderMaterial, Vector3,
  Vector4, WebGLRenderTarget
} from 'three';
import { clamp, lerp, random, smooth, TAU } from './math.js';
import { MARCH_FRAGMENT, MARCH_VERTEX, VolumeHistory } from './volume-history.js';
import { WorldInverse } from './world-inverse.js';

const { abs, atan2, cos, exp, floor, log, max, min, sin, sqrt } = Math;
const sq = x => x * x;
const band = x => 1 / sq(1 + x * x);
const quantize = x => Math.round(clamp(x, 0, 1) * 255);
const uniform = value => ({ value });

export { buildStellarDisc } from './galaxy-volume.js';
export const GALAXY_RENDERER_REVISION = 1;
const solarX = 0.53;
const solarY = 0.0013;
// 27.0 deg triaxial bar angle (near end in +X, +Z = Galactic Quadrant I)
const BAR_COS = 0.8910065;
const BAR_SIN = 0.4539905;

// Poggio et al., The Great Wave, equations 6 and 7 and Table 2 (Cepheids).
// https://arxiv.org/pdf/2407.18659#page=8
// The fit starts at 7.7 kpc. Keep the solar neighbourhood flat by blending
// it in from 0.60 radii (9.20 kpc). Custom onsets stretch the same profile.
export const DEFAULT_WARP_ONSET = 0.60;
const warpStart = DEFAULT_WARP_ONSET * KPC_PER_UNIT;
const warpSpan = KPC_PER_UNIT - warpStart;

// Keep this projection in step with warpAtRadius in the shared shader.
export function warpHeight(x, z, onset = DEFAULT_WARP_ONSET) {
  const r = sqrt(x * x + z * z);
  if (r <= onset) return 0;
  // Continue smoothly past the rim for sparse stars and guide lines.
  let u = min(1.25, (r - onset) / (1 - onset));
  u -= 2 * sq(max(0, u - 1));
  const radius = warpStart + warpSpan * u;
  const height = 0.057 * (radius - 7.7) ** 1.3;
  // Round the change of slope over 12.5 to 12.7 kpc.
  const twist = max(0, radius - 12.7) + 2.5 * sq(clamp(radius - 12.5, 0, 0.2));
  const node = (0.9 + 8 * twist) * (Math.PI / 180);
  const invR = 1 / max(r, 1e-5);
  const sinAz = z * invR, cosAz = x * invR;
  const warp = height * (sinAz * cos(node) - cosAz * sin(node));
  // Illustrate the positive residual near the anticentre (figures 8 to 10).
  const offset = (radius * (1 - 0.25 * sinAz) - 12) / 1.4;
  const wave = 0.16 * smooth(0.82, 0.95, cosAz) * sq(max(0, 1 - offset * offset));
  return (warp + wave) * smooth(0, 0.16, u) / KPC_PER_UNIT;
}

// Outer disc flare multiplier (subtle 1.0 -> 1.36 so edge-on tips stay sleek and tapered like ESA Gaia).
function flareFactor(r) {
  return 1.0 + 0.36 * smooth(0.62, 1.0, r);
}

// Relative surface brightness of the young stars, declineAt().y in the shader.
const youngDecline = r => 2 ** (-3.4 * max(0, r - .28)) * (1 - smooth(.87, 1, r));

// Projected atlas of the gas and of star formation in the galaxy's own frame.
// R = young stars: a broad arm component below clumpy associations
// G = dust: soft lanes on the inner side of the arms and a web of threads
// B = compact H II regions
// A = older stars gathered in the arms, broad and smooth
// The radial decline of the light is not in here, so eight bits resolve the
// faint outer arms as finely as the inner ones. The shader applies it. The
// decline of the dust is part of G.
function nursery(seed, size) {
  const next = random(seed);
  const source = new Float32Array(256 * 256);
  for (let i = 0; i < source.length; i++) source[i] = next() * 2 - 1;
  function noise(x, z) {
    const i = floor(x);
    const j = floor(z);
    const a = i & 255;
    const b = (i + 1) & 255;
    const c = (j & 255) << 8;
    const d = ((j + 1) & 255) << 8;
    const fx = x - i, fz = z - j;
    const u = fx * fx * (3 - 2 * fx);
    const v = fz * fz * (3 - 2 * fz);
    return lerp(lerp(source[c + a], source[c + b], u), lerp(source[d + a], source[d + b], u), v);
  }
  // Noise drawn out along a trailing spiral. Azimuth and the logarithm of the
  // radius form a conformal plane, so every cloud keeps its proportions and
  // its pitch at all radii. A turn moves the lattice by whole cells (m, n).
  function stream(cells, aspect, pitch, salt) {
    const n = Math.round(cells * TAU * sin(pitch * Math.PI / 180));
    const m = Math.round(cells * TAU * cos(pitch * Math.PI / 180) / aspect);
    const tan = Math.tan(pitch * Math.PI / 180);
    const ax = m / TAU, bx = -ax * tan, ay = n / TAU, by = ay / tan;
    return (phi, depth) => {
      const x = ax * phi + bx * depth + salt, y = ay * phi + by * depth + salt;
      const i = floor(x), j = floor(y), fx = x - i, fy = y - j;
      const u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy);
      const t = floor(j / n), s = floor((j + 1) / n);
      const c = ((j - t * n) & 255) << 8, d = ((j + 1 - s * n) & 255) << 8;
      const p = i - t * m, q = i - s * m;
      return lerp(lerp(source[c + (p & 255)], source[c + ((p + 1) & 255)], u),
        lerp(source[d + (q & 255)], source[d + ((q + 1) & 255)], u), v);
    };
  }
  const reach = stream(5.2, 2.2, 13, 31);
  const cloud = stream(11, 1.9, 17, 7);
  const thread = stream(14, 3.8, 14, 90);
  const feather = stream(33, 2.8, 24, 143);
  const barb = stream(66, 2.1, 33, 201);

  const bytes = new Uint8Array(size * size * 4);
  const invHalf = 2 / size;
  const sampleArms = makeArmTable();
  const profile = new Float32Array(3);
  function writeRow(row) {
    let k = row * size * 4;
    const z = (row + 0.5) * invHalf - 1;
    for (let col = 0; col < size; col++, k += 4) {
      const x = (col + 0.5) * invHalf - 1;
      const r2 = x * x + z * z;
      if (r2 >= 1) {
        continue;
      }
      const r = sqrt(r2);
      const phi = atan2(z, x);
      const depth = log(max(r, .03));
      // Displacements from large to small bend arms, clouds and dust alike.
      const macro = noise(2.1 * x + 19, 2.7 * z - 14);
      const bend = noise(5 * x + 47, 5 * z + 23);
      const split = noise(13 * x + 80, 14 * z - 7);
      const broken = noise(31 * x - 12, 33 * z - 24);
      const fine = noise(71 * x - 11, 69 * z + 67);
      const grit = noise(149 * x + 5, 152 * z - 9);
      const grain = noise(307 * x + 17, 303 * z - 29);
      const turn = phi + .05 * bend + .045 * split + .016 * broken;
      const sink = depth + .06 * macro + .05 * split + .022 * broken + .007 * fine;
      const group = reach(turn, sink), clump = cloud(turn, sink);
      sampleArms(phi, r, .016 * bend + .012 * split + .007 * broken + .003 * fine,
        .8 * clump + .5 * broken, profile);
      const association = profile[0], lane = profile[1], broad = profile[2];
      // Clear an oval around the bar, whose own dust lanes follow below.
      const along = BAR_COS * x + BAR_SIN * z, cross = -BAR_SIN * x + BAR_COS * z;
      const edge = 1 - smooth(.85, 1, r + .08 * macro + .06 * bend + .03 * split);
      const tapered = smooth(.15, .30, sqrt(sq(along) + 3.2 * sq(cross)) + .02 * split) * edge;

      // Star formation multiplies over the scales, as turbulent gas does:
      // few bright groups, many faint ones and nothing repeated.
      // Outwards the groups thin out into a smooth, faint light.
      const calm = smooth(.60, .90, r), rough = 1 - .52 * calm;
      const lump = exp(rough * (.50 * group + .55 * clump + .45 * split + .55 * broken + .70 * fine + .85 * grit + .75 * grain - .30 * rough));
      const blue = tapered * (1 - .30 * calm) * (.09 * broad + .13 * association + .05 * calm + (.022 + .28 * association * (1 - .42 * calm)) * lump);
      const crowd = lerp(.44, broad * (.34 + .40 * broad), smooth(.15, .36, r)) * (1 + .25 * group + .16 * split + .10 * broken);

      // Dust follows the same rule. Its threads, feathers and barbs multiply,
      // so a small part of the area holds most of the column. The thinner gas
      // outside the inner disc is more broken up.
      const outer = smooth(.34, .54, r), sharp = 1 + .42 * outer;
      const patch = smooth(-.45, .40, .7 * reach(turn + 1.9, sink - .7) + .6 * bend + .35 * split);
      const t1 = thread(turn, sink) + .30 * broken, t2 = feather(turn, sink) + .30 * fine, t3 = barb(turn, sink) + .30 * grit;
      const column = exp(sharp * (1.35 * t1 + 1.35 * t2 + 1.15 * t3 + .6 * grit + .6 * grain - .88 * sharp)) * (.55 + .8 * band(3.2 * t1) + .7 * band(2.6 * t2));
      const web = column / (1 + .16 * column);

      // Luminous ends of the bar and two broken, leading dust lanes.
      let barDust = 0;
      if (r < .31) {
        const shock = cross - .041 * along / sqrt(.00105 + sq(along)) + .53 * along * abs(along)
          + .006 * split + .004 * broken + .003 * fine;
        const offset = shock / (.004 + .024 * abs(along));
        const spur = (shock + .008 * clump + .005 * broken) / (.003 + .013 * abs(along));
        barDust = (.14 + .28 * min(web, 1.8)) * (.35 + .75 * smooth(-.5, .4, broken + .6 * clump))
          * (band(offset) + .45 * band(spur)) * smooth(.030, .10, r) * (1 - smooth(.17, .31, r));
      }
      const gasFall = exp(-1.5 * max(0, r - .33) - 4.2 * max(0, r - .56));
      const dust = tapered * gasFall * (.03 + .11 * lane + web * (.06 + .10 * outer + .13 * patch + .48 * lane * (.45 + .55 * patch))) + barDust;
      const hii = .8 * blue * sq(clamp((.55 * fine + .5 * broken + .9 * grit + .55 * grain - .98) * 1.9, 0, 1)) * smooth(.22, .34, r);

      bytes[k] = quantize(blue);
      bytes[k + 1] = quantize(dust);
      bytes[k + 2] = quantize(hii);
      bytes[k + 3] = quantize(crowd * edge);
    }
  }

  for (let row = 0; row < size; row++) writeRow(row);

  // Uncatalogued H II associations. The seed fixes their positions in the gas frame.
  const complexes = random(seed ^ 0xb13612);
  const nComplex = size >= 1024 ? 520 : 280;
  for (let n = 0; n < nComplex; n++) {
    let i = 0;
    let j = 0;
    let placed = false;
    for (let attempt = 0; attempt < 96; attempt++) {
      i = floor(complexes() * size);
      j = floor(complexes() * size);
      const r = Math.hypot(2 * i / size - 1, 2 * j / size - 1);
      if (bytes[(j * size + i) * 4] * youngDecline(r) > 30 + 110 * complexes()) {
        placed = true;
        break;
      }
    }
    if (!placed) continue;
    const scale = size * (0.00048 + 0.00175 * complexes() ** 3);
    const power = 0.10 + 0.36 * complexes();
    for (let s = 0; s < 5; s++) {
      const radius = scale * (s ? 0.28 + 0.52 * complexes() : 1);
      const cx = i + (s ? scale * (complexes() - 0.5) * 3.4 : 0);
      const cz = j + (s ? scale * (complexes() - 0.5) * 3.4 : 0);
      const strength = power * (s ? 0.24 + 0.26 * complexes() : 1);
      const y0 = max(0, floor(cz - 3 * radius));
      const y1 = min(size - 1, cz + 3 * radius);
      const x0 = max(0, floor(cx - 3 * radius));
      const x1 = min(size - 1, cx + 3 * radius);
      const invR2 = 1 / max(0.09, sq(radius));
      for (let y = y0; y <= y1; y++) {
        const dy2 = sq(cz - y);
        for (let x = x0; x <= x1; x++) {
          const idx = (y * size + x) * 4;
          const d = (sq(cx - x) + dy2) * invR2;
          const glow = strength * (0.10 + bytes[idx] / 196) / sq(1 + d);
          bytes[idx + 2] = min(255, bytes[idx + 2] + Math.round(255 * glow));
          // Model local clearing and a broken rim of swept-up dust around
          // the main association. Its satellites retain their finer detail.
          if (s === 0 && d < 8) {
            const distance = d * (.85 + .30 * bytes[idx] / 255);
            const rim = .82 * band((distance - 2.8) / 1.4) - 1.25 / (1 + distance);
            const factor = 1 + power * rim * (1 - smooth(5, 8, d));
            bytes[idx + 1] = min(255, Math.round(bytes[idx + 1] * factor));
          }
        }
      }
    }
  }

  const texture = new DataTexture(bytes, size, size);
  texture.name = 'Milky Way / warped stellar associations and dust lanes';
  texture.minFilter = LinearMipmapLinearFilter;
  texture.magFilter = LinearFilter;
  texture.generateMipmaps = true;
  texture.needsUpdate = true;
  return texture;
}

function cirrus(seed, lean) {
  const size = 64;
  const next = random(seed ^ 0x966f15);
  const n = size * size * size;
  const samples = new Float32Array(n);
  const field = new Float32Array(n);
  const bytes = new Uint8Array(4 * n);
  for (let i = 0; i < n; i++) samples[i] = next() * 2 - 1;
  for (let m = 4, weight = 0.64; m <= size; m *= 2, weight *= 0.62) {
    const mask = m - 1;
    const ratio = m / size;
    for (let k = 0, i = 0; k < size; k++) {
      const z = k * ratio, iz = z | 0, fz = smooth(0, 1, z - iz), z0 = iz * m * m, z1 = ((iz + 1) & mask) * m * m;
      for (let j = 0; j < size; j++) {
        const y = j * ratio, iy = y | 0, fy = smooth(0, 1, y - iy), y0 = iy * m, y1 = ((iy + 1) & mask) * m;
        const a = z0 + y0, b = z0 + y1, c = z1 + y0, d = z1 + y1;
        for (let l = 0; l < size; l++, i++) {
          const x = l * ratio, p = x | 0, q = (p + 1) & mask, fx = smooth(0, 1, x - p);
          const near = lerp(lerp(samples[a + p], samples[a + q], fx), lerp(samples[b + p], samples[b + q], fx), fy);
          const far = lerp(lerp(samples[c + p], samples[c + q], fx), lerp(samples[d + p], samples[d + q], fx), fy);
          field[i] += lerp(near, far, fz) * weight;
        }
      }
    }
  }
  for (let i = 0; i < n; i++) {
    const a = field[i];
    const b = field[(i + (n >> 1) + 31 * size + 17) % n];
    const c = field[(i + 11 * size * size + 9 * size + 27) % n];
    bytes[4 * i] = quantize(0.14 + 0.72 * band((a + 0.13 * b) / 0.225) + 0.24 * c);
    bytes[4 * i + 1] = quantize(0.5 + 0.82 * b + 0.22 * a);
    bytes[4 * i + 2] = quantize(0.5 + 0.74 * c);
    bytes[4 * i + 3] = quantize(0.5 + 0.80 * a + 0.22 * b);
  }
  const length = lean ? size / 2 : size;
  const pixels = lean ? new Uint8Array(4 * length ** 3) : bytes;
  if (lean) {
    const row = 4 * size;
    const plane = row * size;
    for (let z = 0, j = 0; z < size; z += 2) {
      for (let y = 0; y < size; y += 2) {
        for (let x = 0; x < size; x += 2) {
          let i = z * plane + y * row + x * 4;
          for (let k = 0; k < 4; k++, i++) {
            const a = i + row, b = i + plane, c = a + plane;
            pixels[j++] = (bytes[i] + bytes[i + 4] + bytes[a] + bytes[a + 4] + bytes[b] + bytes[b + 4] + bytes[c] + bytes[c + 4] + 4) >> 3;
          }
        }
      }
    }
  }
  const texture = new Data3DTexture(pixels, length, length, length);
  texture.name = 'Milky Way / three-dimensional cirrus';
  texture.minFilter = texture.magFilter = LinearFilter;
  texture.wrapS = texture.wrapT = texture.wrapR = RepeatWrapping;
  texture.needsUpdate = true;
  return texture;
}

// Synthetic stellar populations, including nested samples for close views.
function population(seed, lean, survey, warpOnset) {
  const next = random(seed ^ 0xc9482c);
  const global = lean ? 42000 : 155000;
  const local = lean ? 1000 : 2800;
  const layers = 5;
  const reach = new Float64Array(layers);
  const count = global + layers * local;
  const positions = new Float32Array(3 * count);
  const properties = new Uint8Array(4 * count);
  const { data, width } = survey.image;
  const bell = () => next() + next() + next() + next() - 2;

  for (let i = 0; i < count; i++) {
    const nearby = i >= global;
    const layer = nearby ? 1 + floor((i - global) / local) : 0;
    let x = 0, y = 0, z = 0;
    let heat = 0.5;
    // Preserve the random draw for global stars, which use their own magnitudes.
    let mag = next();

    if (nearby) {
      mag **= 4.2;
      const size = 0.105 * 0.225 ** (layer - 1);
      x = solarX + size * bell();
      z = size * bell();
      y = warpHeight(x, z, warpOnset) + solarY + min(0.020, size) * bell();
      heat = next() < 0.20 ? 0.06 + 0.42 * next() : 0.24 + 0.72 * next();
    } else {
      const u = i / global;
      if (u < 0.46) {
        // Draw young stars from the same associations as the volume.
        let j = 0;
        let hit = false;
        for (let a = 0; a < 18; a++) {
          x = 2 * next() - 1;
          z = 2 * next() - 1;
          if (x * x + z * z >= 0.99) continue;
          const ix = clamp(floor((x + 1) * width * 0.5), 0, width - 1);
          const iz = clamp(floor((z + 1) * width * 0.5), 0, width - 1);
          j = (ix + width * iz) * 4;
          if (data[j] * youngDecline(sqrt(x * x + z * z)) > 1.5 + next() * 86) { hit = true; break; }
        }
        if (!hit) {
          const th = TAU * next();
          const rr = 0.20 + 0.68 * sqrt(next());
          x = rr * cos(th);
          z = rr * sin(th);
          j = 0;
        }
        const r = sqrt(x * x + z * z);
        y = warpHeight(x, z, warpOnset) + 0.0085 * flareFactor(r) * bell();
        // A larger share of luminous blue stars in the brightest knots.
        // Sparse interarm draws contribute mostly warm, fainter stars.
        const activity = j ? min(1, data[j] / 144) : 0;
        heat = next() < .32+.45*activity ? .025+.32*next() : .34+.45*next();
        mag = next() ** 3.8 * (.64+.36*activity);
      } else if (u < 0.59) {
        // Triaxial central bar & boxy/peanut bulge granular stars (27 deg)
        const along = bell() * 0.157;
        const cross = bell() * (0.056 + 0.030 * exp(-sq(along / 0.08)));
        const peanut = 1.0 + 0.24 * exp(-sq((abs(along) - 0.075) / 0.045));
        x = BAR_COS * along - BAR_SIN * cross;
        z = BAR_SIN * along + BAR_COS * cross;
        y = bell() * 0.028 * peanut;
        heat = 0.46 + 0.42 * next();
        mag = next() ** 4.8 * 0.62;
      } else if (u < 0.91) {
        // Continuous exponential warm-ivory thin/old stellar disc (reaches full 50 kly perimeter)
        const th = TAU * next();
        // Ease the sparse tail towards the rim. A hard clamp piles stars
        // onto a single circle that remains visible from outside the disc.
        const share = next();
        const radius = -0.26 * log(1 - 0.965 * share) + 0.05 * next();
        const rr = radius + .24 * sq(smooth(.90, 1, share));
        x = rr * cos(th);
        z = rr * sin(th);
        y = warpHeight(x, z, warpOnset) + bell() * 0.0155 * flareFactor(rr);
        heat = 0.38 + 0.56 * next();
        mag = next() ** 4.5 * 0.78;
      } else {
        // Thick disc & subtle inner stellar halo (gives authentic vertical depth edge-on)
        const th = TAU * next();
        const isHalo = next() < 0.42;
        const rr = isHalo
          ? min(1.08, 0.06 + 0.92 * next() ** 1.35)
          : min(1.02, 0.10 + 0.90 * sqrt(next()) * (0.45 + 0.55 * next()));
        x = rr * cos(th);
        z = rr * sin(th);
        y = (isHalo ? 0 : warpHeight(x, z, warpOnset) * 0.78) + bell() * (isHalo ? 0.078 : 0.036);
        heat = 0.48 + 0.48 * next();
        mag = next() ** 5.0 * 0.58;
      }
    }

    const p = i * 3;
    const a = i * 4;
    positions[p] = x;
    positions[p + 1] = y;
    positions[p + 2] = z;
    if (nearby) {
      // Measure the stored positions, including any warp, from the Sun.
      const distance2 = sq(positions[p] - solarX) + sq(positions[p + 1] - solarY) + sq(positions[p + 2]);
      reach[layer - 1] = max(reach[layer - 1], distance2);
    }
    properties[a] = quantize(mag);
    properties[a + 1] = quantize(heat);
    properties[a + 2] = layer;
    properties[a + 3] = floor(256 * next());
  }

  // Neighbours in the disc follow each other in memory, so that the atlas reads of
  // consecutive points stay close together. Their light adds up in any order.
  const cells = 64, first = new Uint32Array(cells * cells + 1), place = new Uint16Array(global);
  for (let i = 0; i < global; i++) {
    const a = clamp(floor((positions[3 * i] / OUTER_RIM + 1) * .5 * cells), 0, cells - 1);
    const b = clamp(floor((positions[3 * i + 2] / OUTER_RIM + 1) * .5 * cells), 0, cells - 1);
    // Every second row runs backwards.
    place[i] = b * cells + (b & 1 ? cells - 1 - a : a);
    first[place[i] + 1]++;
  }
  for (let i = 0; i < cells * cells; i++) first[i + 1] += first[i];
  const sortedPositions = positions.slice(), sortedProperties = properties.slice();
  for (let i = 0; i < global; i++) {
    const j = first[place[i]]++;
    for (let k = 0; k < 3; k++) sortedPositions[3 * j + k] = positions[3 * i + k];
    for (let k = 0; k < 4; k++) sortedProperties[4 * j + k] = properties[4 * i + k];
  }

  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(sortedPositions, 3));
  geometry.setAttribute('stellar', new BufferAttribute(sortedProperties, 4));
  // Local points have zero visibility at 2.4 layer radii. Round outwards
  // for shader precision, even on a device with reduced vertex precision.
  for (let i = 0; i < layers; i++) {
    reach[i] = sq(sqrt(reach[i]) + 2.5 * .105 * .225 ** i + .002);
  }
  return { geometry, global, local, reach };
}

const farDepth = `
  #ifdef USE_REVERSED_DEPTH_BUFFER
    gl_Position.z=0.;
  #else
    gl_Position.z=gl_Position.w;
  #endif
`;
const output = `
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
`;
const volumeVertex = `
varying vec3 vSight;
#ifdef INTERLEAVED
${MARCH_VERTEX}
#else
#define marchedPoint(ndc) (ndc)
#endif
void main(){
  vec2 slope=(marchedPoint(position.xy)+projectionMatrix[2].xy)/vec2(projectionMatrix[0][0],projectionMatrix[1][1]);
  vSight=transpose(mat3(modelViewMatrix))*vec3(slope,-1.);
  gl_Position=vec4(position.xy,0.,1.);
  ${farDepth}
}`;

const discWarp = `
float warpAtRadius(vec2 xz,float r){
  if(r<=uWarpOnset)return 0.;
  float u=min(1.25,(r-uWarpOnset)/(1.-uWarpOnset));
  float excess=max(0.,u-1.);
  u-=2.*excess*excess;
  float radius=${warpStart}+${warpSpan}*u;
  float height=.057*pow(radius-7.7,1.3);
  float joinWidth=clamp(radius-12.5,0.,.2);
  float twist=max(0.,radius-12.7)+2.5*joinWidth*joinWidth;
  float node=radians(.9+8.*twist);
  vec2 az=xz/max(r,.00001);
  float warp=height*(az.y*cos(node)-az.x*sin(node));
  float offset=(radius*(1.-.25*az.y)-12.)/1.4;
  float ridge=max(0.,1.-offset*offset);
  float wave=.16*smoothstep(.82,.95,az.x)*ridge*ridge;
  return (warp+wave)*smoothstep(0.,.16,u)/${KPC_PER_UNIT};
}
float warpHeight(vec2 xz){
  return warpAtRadius(xz,length(xz));
}
`;

const medium = `
uniform sampler2D uLanes;
uniform highp sampler3D uCloud;
uniform vec3 uEye;
uniform float uAtlas,uNear,uInside,uWarpOnset;
const vec3 sunLocation=vec3(.53,.0013,0.);
// Relative optical depths in the three display channels.
const vec3 reddening=vec3(1.,1.48,2.24);
float sq(float x){return x*x;}
float peak(float y){return 1./sq(1.+y*y);}
// The gas layer is Gaussian. Its column equals that of peak(y).
float gasLayer(float y){return 1.15*exp2(-2.43*y*y);}
// Seen from outside, the sightline crosses so much gas that even its faint upper layers
// are opaque. A thinner layer with the same column keeps the lane narrow.
float layerScale(){return mix(215.,158.,uInside);}
${discWarp}
float flareAt(float r){
  return 1.+.36*smoothstep(.62,1.,r);
}
// Relative light of the old disc and of its young stars at a radius.
vec2 declineAt(float r){
  float fade=1.-smoothstep(.87,1.,r);
  return exp2(-vec2(6.2*r*r/(r+.3),3.4*max(0.,r-.28)))*fade;
}
vec3 drift(vec3 p){
  return vec3(2.15*p.x-1.22*p.z,1.48*p.x+2.30*p.z,6.10*p.y);
}
vec4 wisps(vec3 p,vec4 cloud){
  vec3 folded=vec3(39.*(p.x-p.z),56.*p.y-5.2*(p.x+p.z),7.*p.z+3.*p.x);
  return textureLod(uCloud,folded+cloud.bga*.48,0.);
}
float folds(vec3 p,vec4 cloud,vec4 small){
  vec3 v=p-sunLocation;
  float shell=1.-smoothstep(.0025,.013,dot(v,v));
  float slope=v.y-.002-.011*(cloud.b-.5)-.086*v.z-.003*(small.a-.5);
  return shell*peak(slope*147.);
}
// How far the fine noise rises into a thread.
float strand(vec4 clouds,vec4 small){return sq(max(0.,small.r+.32*clouds.r+.46*small.g-.72));}
float density(vec3 p,float gas,vec4 slab,vec4 clouds,vec4 small,float wall){
  float fine=(small.r-.32)*1.25;
  float local=smoothstep(.000012,.00021,dot(p-sunLocation,p-sunLocation));
  float fluff=.18+1.62*clouds.r+.36*clouds.a+fine;
  float tendrils=1120.*wall*strand(clouds,small);
  return (203.*slab.g*gas*sq(max(.04,fluff))+tendrils)*local;
}
`;

// Radius at which the faint light outside the gas ends, 18 kpc.
const OUTER_RIM = 1.18;
const volumeFragment = medium + `
#define OUTER_RIM ${OUTER_RIM}
varying vec3 vSight;
uniform float uVolume,uQuality;
uniform vec2 uBudget;
#ifdef INTERLEAVED
${MARCH_FRAGMENT}
// The sum of light / distance. Whatever dims the light behind it has to dim this sum as well.
vec3 reached=vec3(0.);
void reach(vec3 light,float t){reached+=light/max(t,.0005);}
#else
#define ditherTexel() gl_FragCoord.xy
#define reach(light,t)
#endif

float glow(vec3 ro,vec3 rd,vec3 widths){
  vec3 o=ro/widths,d=rd/widths;
  float m=inversesqrt(dot(d,d));
  vec3 n=d*m;
  float t=-dot(o,n);
  vec3 h=o+n*t;
  return exp2(-dot(h,h))*(m/widths.y)*smoothstep(-2.,2.,t);
}
// Triaxial bar at 27 degrees and a thicker pair of inner lobes.
vec3 heart(vec3 o,vec3 d){
  mat2 bar=mat2(.8910065,-.4539905,.4539905,.8910065);
  o.xz=bar*o.xz;
  d.xz=bar*d.xz;
  float veil=glow(o,d,vec3(.150,.088,.138));
  float oval=glow(o,d,vec3(.158,.024,.062));
  float bridge=glow(o,d,vec3(.250,.013,.052));
  float peanutL=glow(o-vec3(.082,0.,0.),d,vec3(.052,.056,.040));
  float peanutR=glow(o+vec3(.082,0.,0.),d,vec3(.052,.056,.040));
  float bulge=glow(o,d,vec3(.074,.050,.048));
  float central=glow(o,d,vec3(.028,.018,.022));
  float nucleus=glow(o,d,vec3(.006,.004,.006));
  return vec3(.060,.0350,.0182)*veil
    +vec3(.345,.232,.132)*oval
    +vec3(.105,.078,.053)*bridge
    +vec3(.102,.066,.035)*(peanutL+peanutR)
    +vec3(.530,.366,.202)*bulge
    +vec3(.83,.64,.41)*central
    +vec3(1.36,1.17,.94)*nucleus;
}

float concentrate(float u,float mid,float nearWeight){
  float fourth=sq(u*u);
  float closeUp=u*(.045+fourth*(.29+fourth*.665));
  if(nearWeight>=1.)return closeUp;
  float offset=u-mid;
  float relative=offset/max(.0001,offset<0.?mid:1.-mid);
  float settled=mid+offset*(.265+.735*relative*relative);
  return mix(settled,closeUp,nearWeight);
}
#ifdef INTERLEAVED
// The steps of an averaged march in the dust around the Sun: shorter where the dust is dense, longer
// right before the eye and far behind the dust.
float amidDust(float u){
  float fourth=sq(u*u);
  return u*(.06+fourth*(.12+fourth*.82));
}
#endif
void main(){
  vec3 o=uEye,d=normalize(vSight);
  float centre=-dot(o,d);
  float impact=dot(o,o)-sq(max(0.,centre));
  float coreGain=(1.-smoothstep(.72,1.,impact))*(1.-.10*uInside);
  vec3 nucleus=impact<1.?heart(o,d)*coreGain:vec3(0.);
  float dy=abs(d.y)<.00001?.00001:d.y;
  // Keep the flared thick disc and the warped outer rim inside both caps.
  vec2 bounds=(vec2(-.21,.21)-o.y)/dy;
  float a=max(.0000001,dot(d.xz,d.xz)),b=dot(o.xz,d.xz),c=dot(o.xz,o.xz)-1.;
  float discriminant=b*b-a*c;
  float chord=sqrt(max(0.,discriminant));
  float start=max(0.,max(min(bounds.x,bounds.y),(-b-chord)/a));
  float end=min(max(bounds.x,bounds.y),(-b+chord)/a);
  float span=end-start;
  vec3 light=vec3(0.),rim=vec3(0.);
  float veil=0.,opticalDepth=0.,rimAt=1.;
  float grazing=1.-smoothstep(.05,.34,abs(d.y));
  // The diffuse old population has a much longer path through the disc
  // at a grazing angle. Limit the added light along those sightlines.
  float discLight=mix(mix(1.80,.54,grazing),1.42,uInside);
  // A texel taller than the thin layers meets them only by chance, and an edge-on disc breaks up into
  // dashes. So each layer grows with the texel and keeps its light. The thinned dust hides less of it,
  // which the last factor makes up for. The growth is two texels of the whole picture, also while only
  // some of its rows are marched.
  #ifdef INTERLEAVED
    float rows=2./uCell.y;
  #else
    float rows=2.;
  #endif
  float texel=grazing*(1.-uInside)*max(0.,length(dFdy(d))*rows*max(0.,-b/a)-.002);
  vec3 wide=inversesqrt(1.+sq(min(.09,texel))*vec3(25900.,6400.,722.));
  float unhidden=1.-.2*(1.-wide.x);
  float gasHeight=layerScale()*wide.x;
  float gasFall=-2.43*sq(gasHeight),gasPeak=1.15/158.*gasHeight;
  // The young stars share this layer, which keeps their clouds compact in an inclined
  // view. Near the Sun they fill the layer of the thin disc, with the same column.
  float youngGas=1.398*(1.-uInside);
  vec3 armLight=mix(vec3(4.6,3.82,3.85),vec3(4.6,4.05,3.72),uInside);
  vec3 youngLight=vec3(8.7,9.7,17.)*(1.+.15*uInside);
  // Small clouds modulate the starlight near the Sun and hardly at all from far away.
  float grainy=mix(.30,1.,uInside);
  vec2 cloudWeight=grainy*vec2(.77,.33);
  float evenWeight=.96-.55*grainy;
  float intersection=-1.;
  // Where the sightline meets the faint outskirts, on the warped midplane.
  // That one can lie ahead while the flat plane is already behind the eye.
  float outskirts=(1.-uInside)*smoothstep(.12,.30,abs(d.y));
  if(outskirts>0.){
    float t=max(0.,-o.y/dy);
    vec2 hit=o.xz+d.xz*t;
    float r2=dot(hit,hit);
    if(r2>.45&&r2<2.4){
      t=(warpHeight(hit)-o.y)/dy;hit=o.xz+d.xz*t;
      t=(warpHeight(hit)-o.y)/dy;hit=o.xz+d.xz*t;
      float r=length(hit);
      outskirts*=exp2(-5.4*(r-1.))*smoothstep(.74,1.02,r)*(1.-smoothstep(.98,OUTER_RIM,r));
      if(outskirts>0.&&t>0.){
        // A logarithmic spiral looks the same after a turn and a change of scale. The
        // arms further in, turned by their pitch of 12 degrees, thus carry on past the rim.
        vec4 arm=textureLod(uLanes,.5+.37*vec2(.154*hit.x-.988*hit.y,.988*hit.x+.154*hit.y),3.4+log2(uAtlas/1024.));
        vec4 wisp=textureLod(uCloud,hit.x*vec3(.71,.37,.52)+hit.y*vec3(-.44,.83,.29),0.);
        rim=(vec3(.0052,.0045,.0050)+vec3(.022,.0195,.0215)*arm.a+vec3(.020,.024,.040)*arm.r)
          *(outskirts*inversesqrt(abs(d.y))*(.45+1.1*wisp.g));
        rimAt=t;
      }
    }
  }
  if(discriminant>0.&&span>.000001){
    float tMid=-o.y/dy;
    if(abs(d.y)>.12){
      tMid=(warpHeight(o.xz+d.xz*clamp(tMid,start,end))-o.y)/dy;
      tMid=(warpHeight(o.xz+d.xz*clamp(tMid,start,end))-o.y)/dy;
      tMid=(warpHeight(o.xz+d.xz*clamp(tMid,start,end))-o.y)/dy;
      intersection=tMid;
      tMid=mix(.5*(start+end),tMid,smoothstep(.12,.25,abs(d.y)));
    }else{
      tMid=.5*(start+end);
    }
    float mid=clamp((tMid-start)/span,0.,1.);
    float focus=uNear*(1.-smoothstep(.0,.12,start));
    float extent=mix(span,2.1,focus);
    // Boost step count along grazing edge-on sightlines so the thin warped dust lane never aliases.
    float baseSteps=mix(uBudget.x,uBudget.y,smoothstep(.10,.95,extent));
    float steps=clamp(uQuality*(baseSteps+grazing*(14.*(1.-focus))),10.,52.);
    // Rays above or below the dust see only smooth starlight. The outer warp
    // stays within .078 at the rim, so clearance never overstates the gap.
    vec3 first=o+d*start,last=o+d*end;
    float outer=sqrt(max(dot(first.xz,first.xz),dot(last.xz,last.xz)));
    float lift=.078*clamp((outer-uWarpOnset)/(1.-uWarpOnset),0.,1.);
    float clearance=first.y*last.y>0.?min(abs(first.y),abs(last.y))-lift:0.;
    steps=max(6.,steps*(1.-.67*smoothstep(.017,.042,clearance)));
    float localGas=1.-smoothstep(.26,.39,length(uEye-sunLocation));
    float seen=1.;
  #ifdef INTERLEAVED
    // One march has to fade the small local gas out where its steps are longer than the clumps. Averaged marches
    // sample a step at several places and can keep it. Shorter steps near dust hold their noise down.
    float amid=0.;
    if(uCell.x>1.){seen=.25;amid=focus*localGas;steps=min(72.,steps*(1.+.7*amid));}
  #endif
    float inv=1./steps;
    float spread=grazing*(1.-focus)*.68;
    float projectedWidth=sqrt(a)*uAtlas*mix(.34,.44,uNear);
    float noise=fract(52.982*fract(dot(ditherTexel(),vec2(.06711,.005837))));
    float dither=.30-.21*focus;
  #ifdef INTERLEAVED
    noise=fract(noise+uPhase);
    dither=mix(dither,1.,uRefine);
  #endif
    float jitter=.5+dither*(noise-.5);
    float t=start;
  #ifdef INTERLEAVED
    for(int i=0;i<72;i++){
  #else
    for(int i=0;i<52;i++){
  #endif
      float u=min(1.,float(i+1)*inv);
      float su=mix(concentrate(u,mid,focus),u,spread);
  #ifdef INTERLEAVED
      su=mix(su,amidDust(u),amid);
  #endif
      float nextT=min(end,start+extent*su);
      float ds=max(0.,nextT-t),at=t+ds*jitter;
      vec3 p=o+d*at;
      float radius=length(p.xz);
      float flare=flareAt(radius);
      float dyWarp=p.y-warpAtRadius(p.xz,radius);
      // Nothing is lit past the trim below, even at the largest undulation.
      if(abs(dyWarp)>.007+.105*(.5+.5*flare)){
        t=nextT;
        if(u>=1.||t>=end)break;
        continue;
      }
      float lod=clamp(log2(max(1.,ds*projectedWidth)),0.,4.2);
      vec4 lane=textureLod(uLanes,p.xz*.5+.5,lod);
      vec4 cloud=textureLod(uCloud,drift(p),0.);
      vec4 small=vec4(.32,.5,.5,.5);
      float wall=0.;
      vec3 nearby=vec3(0.);
      if(localGas>0.&&at<.25&&ds*seen<.022){
        float k=localGas*(1.-smoothstep(.075,.25,at))*(1.-smoothstep(.004,.022,ds*seen));
        small=mix(small,wisps(p,cloud),k);
        cloud.y+=.62*(small.y-.5);cloud.z+=.28*(small.a-.5);
        wall=k*folds(p,cloud,small);
        // The small-scale dust still modulates the disc outside the local
        // shell. Only the two emission profiles vanish with its envelope.
        if(wall>0.){
          vec3 local=p-sunLocation+.009*(cloud.yzw-.5)+.0045*(small.agr-.5);
          vec3 nebula=(local-vec3(.019,.004,.032))*vec3(104.,147.,92.);
          vec3 cluster=(local-vec3(.035,.001,.012))*vec3(94.,133.,83.);
          float excitation=sq(max(.02,small.a+small.y*.65+cloud.g*.41-.67));
          nearby=(vec3(195.,48.,76.)*exp2(-dot(nebula,nebula))+
              vec3(54.,92.,168.)*exp2(-dot(cluster,cluster)))*excitation*wall;
        }
      }
      float y=dyWarp-.010*(cloud.z-.5);
      float invFlare=1./flare;
      float height=y*invFlare;
      float thin=wide.y*peak(height*113.*wide.y);
      float thick=wide.z*peak(y*38.*wide.z*mix(1.,invFlare,.45));
      // The dust and compact H II regions share the thin gas layer.
      float gas=gasPeak*exp2(gasFall*sq(height));
      float fresh=youngGas*gas+uInside*thin;
      vec2 decline=declineAt(radius);
      float textureWeight=evenWeight+dot(cloudWeight,cloud.ga);
      // Old stars between the arms are the reddest light. Younger ones crowd in the arms.
      vec3 old=(decline.x*textureWeight*discLight*(1.05*thick+thin))*(vec3(3.40,2.42,1.92)*(.24+.52*decline.x)+armLight*lane.a);
      vec3 young=youngLight*(lane.r*decline.y*fresh*(.12+1.22*sq(textureWeight)));
      vec3 emission=vec3(33.,7.2,13.)*(lane.b*decline.y*gas*(.16+1.5*sq(cloud.g)));
      float tau=wide.x*density(p,gas,lane,cloud,small,wall)*ds;
      float resolved=.11+.89*smoothstep(.009,.17,at);
      // Sum the optical depth once. All three channels use the same path,
      // with the current source attenuated to the midpoint of this step.
      vec3 transmission=exp2(-(opticalDepth+.5*tau)*reddening);
      // Trim relative to the warped & flared midplane so the outer rim never clips flat
      float trim=1.-smoothstep(.062,.105,abs(y)*mix(1.,invFlare,.5));
      vec3 shone=transmission*((old+young)*resolved+emission+nearby)*(trim*ds*unhidden);
      light+=shone;
      reach(shone,at);
      opticalDepth+=tau;
      veil+=tau*smoothstep(-.064,.064,centre-at);
      t=nextT;
      // The reddest channel transmits less than 0.003 beyond this depth.
      if(u>=1.||t>=end||opticalDepth>8.380822)break;
    }
  }
  vec3 through=exp2(-opticalDepth*reddening);
  // High-frequency crisp midplane star-cloud & H II sheet integral (anchored to warped midplane)
  if(intersection>=0.&&start<end){
    float tn=intersection;
    if(tn>=start&&tn<=end){
      vec2 hit=o.xz+d.xz*tn;
      float r2=dot(hit,hit);
      if(r2<.995){
        vec2 uv=hit*.5+.5;
        // Use the geometric mean of the projected footprint axes on the
        // thin layer. The longer path through the volume is filtered above.
        float footprint=clamp(log2(max(1.,uAtlas*tn*.00063*inversesqrt(abs(d.y)))),0.,5.);
        vec4 young=textureLod(uLanes,uv,footprint);
        // From nearby the volume steps are longer than the clouds, so compare over a wider area.
        float nearby=uInside*smoothstep(.01,.06,tn);
        vec4 average=textureLod(uLanes,uv,footprint+1.55+1.25*nearby);
        // Resolve compact clouds against the surrounding material using
        // two scales of the same field, stable in galactocentric coordinates.
        vec2 fine=max(vec2(0.),young.rg+vec2(.76,.88)*(young.rg-average.rg));
        float r=sqrt(r2);
        float narrow=smoothstep(.12,.34,abs(d.y))*.58/sqrt(abs(d.y));
        // Blue-white associations and a smaller contribution from warm emission.
        vec3 filigree=vec3(.115,.104,.130)*fine.r*smoothstep(.16,.40,r);
        vec3 clusters=vec3(.17,.20,.34)*young.r*fine.r+vec3(.47,.092,.17)*young.b;
        vec3 sheet=(filigree+clusters)*sqrt(through)*(narrow*declineAt(r).y);
        light+=sheet;
        reach(sheet,tn);
        // Narrow dust spines are fixed in the disc, with area-filtered sampling.
        vec3 spine=exp2(-(.62+.33*uInside+.40*nearby)*reddening*fine.g*narrow);
        // Nearby starlight takes the relief of the disc as well.
        spine*=1.+nearby*min(1.,narrow)*clamp(1.2*(young.r-average.r)+1.1*(young.a-average.a),-.40,.55);
        // The atlas is coarser than a pixel here. Threads of dust continue its lanes at a finer scale.
        // They shrink with the radius, so they end where a pixel would skip parts of them.
        float close=nearby*(1.-uNear)*(1.-smoothstep(.55,1.45,tn*inversesqrt(abs(d.y))/max(r,.001)));
        if(close>0.){
          // They trail along the arms at 14 degrees, five times as long as wide. Whole
          // periods around the circle close without a seam.
          float turn=atan(hit.y,hit.x),depth=.5*log(r2);
          vec4 fibre=textureLod(uCloud,vec3(3.1831*turn+12.767*depth+.85*average.g,2.5465*turn-.6349*depth+.55*average.a,1.6*average.r),0.);
          float thread=smoothstep(.50,.95,fibre.r)*smoothstep(.31,.63,fibre.g)*(.15+.85*smoothstep(.03,.26,young.g));
          spine*=exp2(-(1.5*close*min(1.4,narrow*1.6)*thread)*reddening);
        }
        light*=spine;
      #ifdef INTERLEAVED
        reached*=spine;
      #endif
        veil+=.82*fine.g*narrow*smoothstep(-.075,.075,centre-tn);
      }
    }
  }
  rim*=through;
  light+=rim;
  reach(rim,rimAt);
  nucleus*=exp2(-reddening*veil);
  light+=nucleus;
  float exposure=1.-.46*uInside-.22*uNear;
  light*=exposure;
#ifdef INTERLEAVED
  // Half of the light that remains when the centre lies beside or behind the eye comes from within .03.
  reach(nucleus,max(centre,.03));
  nearness=brightness(reached)*exposure;
  // The composite applies the opacity, so a fade leaves the history valid.
  gl_FragColor=vec4(light,1.-through.g);
#else
  gl_FragColor=uVolume*vec4(light,1.-through.g);
#endif
  ${output}
}`;

const starVertex = medium + `
attribute vec4 stellar;
uniform float uPointScale,uStars,uStarDust;
varying vec3 vLight;
varying vec2 vShape;
// Height above the warped midplane in units of the gas layer.
float layerHeight(vec3 p,float scale){
  float r=length(p.xz);
  return scale*(p.y-warpAtRadius(p.xz,r))/flareAt(r);
}
// Integral of gasLayer from the midplane, with an error below one percent of the layer, and its inverse.
float gasBelow(float y){return .7853*sign(y)*sqrt(max(0.,1.-exp2(-3.094*y*y)));}
vec3 heightOf(vec3 gas){
  vec3 u=clamp(gas/.7853,-.9999,.9999);
  return sign(u)*sqrt(max(vec3(0.),-log2(1.-u*u)/3.094));
}
// Mean of clouds that are too small for a share, with the red of their mean density.
const vec4 haze=vec4(.478,.5,.5,.5);
const float cloudSize=.06;
// The gas is far thinner than the distance between a few samples, and in the warped disc a
// sightline can cross it twice or skim it. The height of the sightline is therefore followed
// in short pieces first, which costs no texture. The atlas and the clouds are then read at
// three places, each in the middle of a third of the gas.
float column(vec3 delta,float localGas){
  // Inside the cylinder and the slab that hold the gas.
  float dy=abs(delta.y)<.000001?.000001:delta.y;
  float flat2=max(.000000001,dot(delta.xz,delta.xz));
  float middle=-dot(uEye.xz,delta.xz)/flat2,reach=middle*middle-(dot(uEye.xz,uEye.xz)-1.)/flat2;
  if(reach<=0.)return 0.;
  reach=sqrt(reach);
  vec2 limits=(vec2(-.0835,.0835)-uEye.y)/dy;
  float lo=max(max(0.,min(limits.x,limits.y)),middle-reach),hi=min(min(1.,max(limits.x,limits.y)),middle+reach);
  if(hi<=lo)return 0.;
  // The warp grows outwards, so the largest radius on the way allows a thinner slab.
  float outer=max(length(uEye.xz+delta.xz*lo),length(uEye.xz+delta.xz*hi));
  float slab=.0255+.058*clamp((outer-uWarpOnset)/(1.-uWarpOnset),0.,1.);
  limits=(vec2(-slab,slab)-uEye.y)/dy;
  lo=max(lo,min(limits.x,limits.y));hi=min(hi,max(limits.x,limits.y));
  if(hi<=lo)return 0.;
  // A steep sightline is through before the warp can bend its height, so one piece will do.
  float way=(hi-lo)*sqrt(flat2);
  bool steep=way<.1;
  float count=steep?1.:float(STAR_PIECES),piece=(hi-lo)/count,across=max(.000001,way/count);
  // As in the volume, the layer is thinner for an eye outside the disc and holds the same column.
  float scale=layerScale(),thinner=scale/158.;
  float y=layerHeight(uEye+delta*lo,scale),last=layerHeight(uEye+delta*hi,scale);
  // The undulation has .39 of the variance of the thicker layer. It widens the gas where it is finer than a piece.
  float spread=inversesqrt(1.+.39*sq(thinner)*(1.-min(1.,sq(cloudSize*max(1.,abs(last-y)/count)/across))));
  float below=gasBelow(y*spread),total=0.;
  // Place, height at the start of a piece, rise, and the gas below the start less the gas before it.
  vec4 a,b,c;
  if(steep){
    if(abs(last-y)<.01)last=y+.01;
    total=max(0.,(gasBelow(last*spread)-below)/(last-y));
    a=b=c=vec4(0.,y,last-y,below);
  }else{
    vec4 parts[STAR_PIECES];
    float passed[STAR_PIECES];
    for(int k=0;k<STAR_PIECES;k++){
      float next=k<STAR_PIECES-1?layerHeight(uEye+delta*(lo+piece*float(k+1)),scale):last;
      if(abs(next-y)<.01)next=y+.01;
      float above=gasBelow(next*spread);
      parts[k]=vec4(float(k),y,next-y,below-total*(next-y));
      passed[k]=total;
      total+=max(0.,(above-below)/(next-y));
      y=next;below=above;
    }
    a=b=c=parts[0];
    for(int k=1;k<STAR_PIECES;k++){
      if(passed[k]<=total/6.)a=parts[k];
      if(passed[k]<=total*.5)b=parts[k];
      if(passed[k]<=total*5./6.)c=parts[k];
    }
  }
  float far=length(delta),amount=total*piece*far*thinner;
  if(amount<.00005)return 0.;
  vec3 height=vec3(a.y,b.y,c.y),rise=vec3(a.z,b.z,c.z);
  vec3 within=clamp((heightOf(vec3(a.w,b.w,c.w)+total*vec3(1.,3.,5.)/6.*rise)/spread-height)/rise,0.,1.);
  vec3 at=vec3(a.x,b.x,c.x)+within;
  height+=rise*within;
  vec3 size=max(vec3(.000001),across*vec3(at.y-at.x,.5*(at.z-at.x),at.z-at.y));
  float sum=0.;
  for(int i=0;i<3;i++){
    float place=lo+piece*at[i];
    vec3 p=uEye+delta*place;
    vec4 lane=textureLod(uLanes,p.xz*.5+.5,clamp(log2(max(1.,size[i]*uAtlas*.39)),0.,4.));
    vec4 cloud=mix(haze,textureLod(uCloud,drift(p),0.),min(1.,cloudSize/size[i]));
    // Only an eye near the Sun sees the small local clouds. A third of the gas holds many, so their mean will do.
    vec4 small=vec4(.32+.106*localGas*(1.-smoothstep(.075,.25,place*far)),.5,.5,.5);
    // Shifting the layer changes the gas around the height that halves this share.
    float lift=.01*scale*(cloud.z-.5)/flareAt(length(p.xz));
    sum+=density(p,min(12.,exp2(2.43*lift*(2.3*height[i]-.8*lift))),lane,cloud,small,0.);
  }
  return sum*amount/3.;
}
// Integral of peak from the midplane.
float peakBelow(float y){return .5*(y/(1.+y*y)+atan(y));}
// The threads around the Sun hang in a thin wall beside most of the gas, so the places above miss
// them. The sightline through the wall is cut in two. Each part has the exact mean of the wall's
// profile. Two places say little about the fine noise, so its usual value counts for one half.
float threads(vec3 ray,float far,float localGas){
  vec3 o=uEye-sunLocation;
  float middle=-dot(o,ray),reach=middle*middle-dot(o,o)+.013;
  if(reach<=0.)return 0.;
  reach=sqrt(reach);
  float slope=147.*(ray.y-.086*ray.z),offset=147.*(o.y-.002-.086*o.z);
  if(abs(slope)<.001)slope=slope<0.?-.001:.001;
  // The noise bends the wall by up to one of its widths and its flanks are long. Ending closer makes stars jump.
  vec2 wall=(vec2(-4.5,4.5)-offset)/slope;
  float lo=max(max(0.,middle-reach),min(wall.x,wall.y)),hi=min(min(min(far,.25),middle+reach),max(wall.x,wall.y));
  if(hi<=lo)return 0.;
  float part=.5*(hi-lo),rise=slope*part,sum=0.;
  for(int i=0;i<2;i++){
    float from=lo+part*float(i),at=from+.5*part;
    vec3 p=uEye+ray*at,v=p-sunLocation;
    float shell=dot(v,v),near=localGas*(1.-smoothstep(.075,.25,at));
    if(shell<=.000012||shell>=.013||near<=0.)continue;
    vec4 cloud=textureLod(uCloud,drift(p),0.);
    vec4 small=mix(vec4(.32,.5,.5,.5),wisps(p,cloud),near);
    float y=offset+slope*from-1.617*(cloud.b-.5);
    float profile=abs(rise)<.02?peak(y+.5*rise):(peakBelow(y+rise)-peakBelow(y))/rise;
    float usual=.022+cloud.r*(.045+.06*cloud.r);
    sum+=near*profile*mix(strand(cloud,small),usual,.5*near)*(1.-smoothstep(.0025,.013,shell))*smoothstep(.000012,.00021,shell);
  }
  return 1120.*sum*part;
}
void main(){
  vec3 delta=position-uEye;
  float distanceToEye=length(delta);
  vec3 view=mat3(modelViewMatrix)*delta;
  float localScale=stellar.z<.5?1.:.105*pow(.225,stellar.z-1.);
  float d=distanceToEye/localScale;
  float m=stellar.x/255.,heat=stellar.y/255.;
  float flux=.038+.24*m+1.18*m*m*m+2.85*pow(m,12.);
  float distant=stellar.z<.5?smoothstep(.34,1.64,d):0.;
  flux+=distant*(.006+.012*stellar.w/255.);
  float farFade=stellar.z<.5?(1.-smoothstep(5.5,24.,d)):1.;
  float visibility=stellar.z<.5?(.34+.66/(1.+2.6*d*d))*farFade:(1.-smoothstep(.38,2.4,d));
  float strength=visibility*(.74+1.65/(1.+7.0*d*d))*flux;
  if(stellar.z>.5)strength*=.38;
  if(strength<.0018||view.z>=0.||d<.00001){
    gl_Position=vec4(2.,2.,2.,1.);gl_PointSize=1.;vLight=vec3(0.);vShape=vec2(1.);return;
  }
  gl_Position=projectionMatrix*vec4(view,1.);
  ${farDepth}
  if(any(greaterThan(abs(gl_Position.xy),vec2(gl_Position.w*1.04)))){
    gl_PointSize=1.;vLight=vec3(0.);vShape=vec2(1.);return;
  }
  // Restrained ESA Gaia stellar temperatures: pale periwinkle-white -> warm ivory -> soft amber
  vec3 hue=mix(vec3(.70,.81,1.),vec3(1.,.96,.90),smoothstep(.0,.50,heat));
  hue=mix(hue,vec3(1.,.78,.58),smoothstep(.50,1.,heat));
  float depth=0.;
  if(uStarDust>0.){
    // Like the volume, only an eye near the Sun sees the small local clouds.
    float localGas=1.-smoothstep(.26,.39,length(uEye-sunLocation));
    depth=column(delta,localGas);
    if(localGas>0.)depth+=threads(delta/distanceToEye,distanceToEye,localGas);
    depth*=uStarDust;
  }
  // Keep the faintest distant stars wide enough to cross pixel boundaries
  // smoothly. Their fixed luminosities provide fine grain in the old disc.
  float nearBoost=1.-smoothstep(.25,2.,d);
  float extent=.50+.12*stellar.w/255.+.15*m+.36*smoothstep(.08,2.2,strength)+.26*nearBoost/(1.+45.*d);
  float radius=max(.55*distant,extent*uPointScale);
  float maxPx=stellar.z<.5?mix(3.9,7.6,nearBoost):9.5;
  gl_PointSize=clamp(radius*(2.45+2.3*smoothstep(.20,1.2,strength)),1.05,maxPx);
  vShape=vec2(gl_PointSize/max(.30,radius),smoothstep(.18,1.4,strength));
  vLight=uStars*strength*hue*exp2(-reddening*depth)*mix(.83,1.34,nearBoost);
}`;

const starFragment = `
varying vec3 vLight;
varying vec2 vShape;
void main(){
  vec2 xy=(gl_PointCoord-.5)*vShape.x;
  float rr=dot(xy,xy);
  float psf=exp2(-4.3*rr)+.038*vShape.y*exp2(-.95*rr);
  gl_FragColor=vec4(vLight*psf,1.);
  ${output}
}`;

function factor(n) {
  if (!(n >= 0 && n <= 1 && Number.isFinite(n))) throw RangeError('Galaxy factors must be in [0,1]');
  return n;
}
const fractions = {};
function configure(object, name, order) {
  object.name = name;
  object.frustumCulled = false;
  object.renderOrder = order;
  object.raycast = () => {};
  object.userData.noBake = true;
  return object;
}

// Test the four side planes in galaxy space before dividing by w. This
// also rejects a galaxy entirely behind the camera. The unit gas cylinder
// reaches y = 0.41, the analytic core fits inside a unit sphere, and the
// resolved stars and the faint outskirts are inside BOUND. Allow the same 4% border as the star
// shader. Skip near and far as the background has its own depth policy.
const BOUND = OUTER_RIM + .02;
function outsideGalaxy(m) {
  for (let row = 0; row < 2; row++) {
    for (let side = -1; side <= 1; side += 2) {
      const w = 1.04 * m[15] + side * m[12 + row];
      if (w >= 0) continue;
      const x = 1.04 * m[3] + side * m[row];
      const y = 1.04 * m[7] + side * m[4 + row];
      const z = 1.04 * m[11] + side * m[8 + row];
      if (w < -BOUND * sqrt(x*x + y*y + z*z) - 1e-5) return true;
    }
  }
  return false;
}

// The volume vertex shader uses a transposed model-view basis for rays.
// Only use the tighter camera-plane bound when that is proportional to
// its inverse. Unusual projection matrices and stretched roots retain
// the full fallback. Recover the first two rows allowing a view offset.
function matchingRays(m, p, eye) {
  if (p[1] || p[3] || p[4] || p[7] || p[11] !== -1 || p[12] || p[13] || p[15]) return false;
  // A separately moved volume can have a different origin from its root.
  for (let i = 0; i < 4; i++) {
    if (i === 2) continue;
    if (abs(m[i]*eye.x + m[i+4]*eye.y + m[i+8]*eye.z + m[i+12]) > 1e-5) return false;
  }
  const x = m[3], y = m[7], z = m[11], n = x*x + y*y + z*z, eps = n * 1e-8;
  const a = (m[0] + p[8]*x)/p[0], b = (m[4] + p[8]*y)/p[0], c = (m[8] + p[8]*z)/p[0];
  const d = (m[1] + p[9]*x)/p[5], e = (m[5] + p[9]*y)/p[5], f = (m[9] + p[9]*z)/p[5];
  return abs(a*a+b*b+c*c-n) < eps && abs(d*d+e*e+f*f-n) < eps &&
    abs(a*d+b*e+c*f) < eps && abs(a*x+b*y+c*z) < eps && abs(d*x+e*y+f*z) < eps;
}

// The faint outskirts widen the cylinder of gas. Each cap projects to an ellipse. For a projected
// coordinate p, tangency on the cap satisfies (p*w-c)^2=(p*e-a)^2+(p*f-b)^2.
// Solve for both extrema, without estimating a projected radius from distance.
// The gas ends at |y|=.21. By .41 the analytic halo has fallen below the
// precision of the half-float integration target, even on a grazing ray.
function clipVolume(m, width, height, area, scissor, eye, projection) {
  const e = OUTER_RIM * m[3], f = OUTER_RIM * m[11], r = Math.hypot(e, f);
  let left = Infinity, right = -Infinity, bottom = Infinity, top = -Infinity;
  for (let side = -1; side <= 1; side += 2) {
    const y = .41 * side;
    const w = m[15] + m[7] * y;
    if (w <= r + 1e-5) {
      // Behind the eye, perspective division reverses inequalities.
      // Keep the full view inside the enclosing sphere. Otherwise clip
      // only at planes proven to exclude the entire sphere on one side.
      if (eye.lengthSq() <= BOUND * BOUND || !matchingRays(m, projection, eye)) {
        area.set(0, 0, 1, 1);
        scissor.set(0, 0, width, height);
        return;
      }
      left = bottom = -1;
      right = top = 1;
      for (let row = 0; row < 2; row++) {
        const side = m[12 + row] < 0 ? -1 : 1;
        let lo = -1, hi = 1;
        for (let j = 0; j < 6; j++) {
          // For every point with positive w, side * coordinate >= p*w.
          const p = (lo + hi) * .5;
          const x = side*m[row] - p*m[3], y = side*m[4 + row] - p*m[7], z = side*m[8 + row] - p*m[11];
          if (side*m[12 + row] - p*m[15] > BOUND*sqrt(x*x + y*y + z*z) + 1e-5) lo = p;
          else hi = p;
        }
        if (row === 0) { if (side > 0) left = lo; else right = -lo; }
        else { if (side > 0) bottom = lo; else top = -lo; }
      }
      break;
    }
    const aa = w * w - r * r;
    for (let i = 0; i < 2; i++) {
      const a = OUTER_RIM * m[i], b = OUTER_RIM * m[8 + i], c = m[12 + i] + m[4 + i] * y;
      const mid = c * w - a * e - b * f;
      const half = sqrt(max(0, mid * mid - aa * (c * c - a * a - b * b)));
      const lo = (mid - half) / aa, hi = (mid + half) / aa;
      if (i === 0) { left = min(left, lo); right = max(right, hi); }
      else { bottom = min(bottom, lo); top = max(top, hi); }
    }
  }
  const x0 = clamp(floor((left + 1) * width * .5) - 1, 0, width);
  const x1 = clamp(Math.ceil((right + 1) * width * .5) + 1, x0, width);
  const y0 = clamp(floor((bottom + 1) * height * .5) - 1, 0, height);
  const y1 = clamp(Math.ceil((top + 1) * height * .5) + 1, y0, height);
  area.set(x0 / width, y0 / height, (x1 - x0) / width, (y1 - y0) / height);
  // Refresh a guard texel outside all four edges. Bilinear sampling must never
  // fetch light left over from an earlier camera pose.
  const x = max(0, x0 - 1), y = max(0, y0 - 1);
  scissor.set(x, y, min(width, x1 + 1) - x, min(height, y1 + 1) - y);
}

export function buildGalaxy({ scene, lean = false, seed = 173, warpOnset = DEFAULT_WARP_ONSET,
  temporal = false } = {}) {
  if (!Number.isFinite(warpOnset) || warpOnset < 0 || warpOnset > .9) throw RangeError('Galaxy warpOnset must be in [0, 0.9]');
  if (!Number.isSafeInteger(seed)) throw RangeError('Galaxy seed must be a safe integer');
  const root = new Group();
  const sun = new Vector3(solarX, solarY, 0);
  root.name = 'Milky Way (warped)';
  root.userData.noBake = true;
  const lanes = nursery(seed, lean ? 512 : 1024);
  const cloud = cirrus(seed, lean);
  const { geometry: field, global, local, reach } = population(seed, lean, lanes, warpOnset);
  const eye = new Vector3();
  const viewport = new Vector4();
  const clip = new Matrix4(), area = new Vector4(0, 0, 1, 1), box = new Vector4();
  const common = {
    uEye: uniform(eye),
    uLanes: uniform(lanes),
    uCloud: uniform(cloud),
    uAtlas: uniform(lanes.image.width),
    uNear: uniform(0),
    uInside: uniform(0),
    uWarpOnset: uniform(warpOnset)
  };
  const uVolume = uniform(1);
  const uStars = uniform(1);
  const uStarDust = uniform(1);
  const uQuality = uniform(1);
  const uPointScale = uniform(1);
  const minSamples = lean ? 12 : 18;
  const maxSamples = lean ? 24 : 38;
  const surface = new ShaderMaterial({
    name: 'Milky Way / warped stellar and dust volume',
    vertexShader: volumeVertex,
    fragmentShader: volumeFragment,
    uniforms: { ...common, uVolume, uQuality, uBudget: uniform([minSamples, maxSamples]) },
    depthWrite: false,
    blending: CustomBlending,
    blendSrc: OneFactor,
    blendDst: OneMinusSrcAlphaFactor
  });
  const pointMaterial = new ShaderMaterial({
    name: 'Milky Way / warped resolved sources',
    vertexShader: starVertex,
    fragmentShader: starFragment,
    uniforms: { ...common, uStars, uStarDust, uPointScale },
    defines: { STAR_PIECES: 5 },
    depthWrite: false,
    blending: AdditiveBlending
  });
  const volume = configure(new Mesh(new PlaneGeometry(2, 2), surface), 'Galactic volume', 10002);
  const stars = configure(new Points(field, pointMaterial), 'Resolved stars', 10003);
  stars.onBeforeRender = renderer => {
    uPointScale.value = clamp(sqrt(renderer.getCurrentViewport(viewport).w / 1080), 0.72, 1.48);
  };
  root.add(volume, stars);
  scene?.add(root);
  let closed = false;
  let time = 0;
  // The composite and the two ways to fill its image: one target marched whole, or VolumeHistory.
  let resolved = null;
  let interleaved = Boolean(temporal);
  // True when the last prepare() took its image from the history.
  let averaged = false;
  // Whether it may take more samples of a view at rest.
  let wanted = true;
  // Distance to the disc or its rim, the scale on which a step of the eye changes the view.
  let clearance = 1;
  // Everything the low-resolution march reads apart from its two fixed textures. The march has no time
  // input and its dither depends on the pixel alone, so while none of these values changes, the target
  // still holds exactly the image a new march would draw: a camera at rest (an Explore stop, a paused
  // film) then costs the volume nothing. Values are compared bit for bit; any change draws again.
  const VIEW_KEYS = 4 * 16 + 14; // four matrices and the 14 values of readView()
  const OPACITY = VIEW_KEYS - 8; // followed by the settings that do not follow the camera
  const viewNow = new Float64Array(VIEW_KEYS + 4);
  const viewLast = new Float64Array(VIEW_KEYS);
  const drawn = new Float64Array(VIEW_KEYS + 4);
  let culled = false;
  let starCount = field.drawRange.count;
  const inverseRoot = new WorldInverse();
  function locateEye(camera) {
    // Use the current parent transforms in both the one-pass and cached
    // renderer. A host may move the camera after sampling the scene.
    inverseRoot.apply(root.matrixWorld, eye.setFromMatrixPosition(camera.matrixWorld));
    const height = abs(eye.y - warpHeight(eye.x, eye.z, warpOnset));
    const vertical = max(height, sqrt(eye.x * eye.x + eye.z * eye.z) - 1);
    clearance = max(.03, vertical);
    common.uNear.value = 1 - smooth(0.022, 0.103, vertical);
    common.uInside.value = 1 - smooth(0.031, 0.437, vertical);
  }
  // A camera turn can restore an automatically hidden volume. Preserve
  // a direct visibility override between sample() and prepare().
  let autoHidden = false, autoHiddenStars = false;
  function applyVisibility(camera, crop = true, clientHidden = false, hideStars = false) {
    clip.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse).multiply(root.matrixWorld);
    culled = crop && outsideGalaxy(clip.elements);
    volume.visible = !clientHidden && !culled && uVolume.value > 0;
    autoHidden = !clientHidden && !volume.visible;
    stars.visible = !hideStars && !culled && uStars.value > 0 && eye.lengthSq() < 26 * 26;
    autoHiddenStars = !hideStars && !stars.visible;
    if (stars.visible && field.drawRange.start === 0 && field.drawRange.count === starCount) {
      // Only remove a contiguous suffix. The first potentially visible
      // layer and every point before it keep their original draw order.
      const distance2 = sq(eye.x - solarX) + sq(eye.y - solarY) + sq(eye.z);
      let count = reach.length;
      while (count && distance2 > reach[count - 1]) count--;
      starCount = global + local * count;
      field.setDrawRange(0, starCount);
    }
    // A completely culled view leaves the last integration untouched.
    // Reuse still requires an exact match of its full key and canvas.
  }
  let drawnValid = false;
  let stillFrames = 0;
  let reused = false;
  // True when the volume was ray-marched in the last frame: into the target, or in the main pass when
  // the low-resolution path is off.
  let marched = false;
  let host = null, contextCanvas = null;
  // Another renderer and a restored WebGL context have none of the images.
  const forgetMarch = () => {
    drawnValid = false;
    resolved?.history?.forget();
  };
  const putMatrix = (k, i, m) => {
    const e = m.elements;
    for (let j = 0; j < 16; j++) k[i + j] = e[j];
    return i + 16;
  };
  const same = (a, b, n) => {
    for (let j = 0; j < n; j++) if (a[j] !== b[j]) return false;
    return true;
  };
  function readView(camera) {
    const k = viewNow;
    let i = putMatrix(k, 0, camera.matrixWorld);
    i = putMatrix(k, i, camera.matrixWorldInverse);
    i = putMatrix(k, i, camera.projectionMatrix);
    i = putMatrix(k, i, volume.matrixWorld);
    const budget = surface.uniforms.uBudget.value;
    k[i++] = eye.x; k[i++] = eye.y; k[i++] = eye.z;
    k[i++] = common.uNear.value; k[i++] = common.uInside.value; k[i++] = common.uAtlas.value;
    k[i++] = uVolume.value; k[i++] = uQuality.value; k[i++] = budget[0]; k[i++] = budget[1];
    k[i++] = common.uWarpOnset.value;
    k[i++] = surface.version; k[i++] = lanes.version; k[i++] = cloud.version;
    return i;
  }

  function allocate(width, height) {
    resolved ??= { target: null, proxy: null, history: null, present: composite() };
    if (interleaved) {
      resolved.history ??= new VolumeHistory({
        geometry: volume.geometry, name: 'Milky Way', vertexShader: volumeVertex,
        fragmentShader: volumeFragment, uniforms: surface.uniforms, defines: surface.defines
      });
      return resolved;
    }
    if (!resolved.target) {
      resolved.target = new WebGLRenderTarget(width, height, { type: HalfFloatType, depthBuffer: false });
      resolved.target.texture.name = 'Milky Way / integrated light';
    }
    if (!resolved.proxy) {
      const proxy = new Mesh(volume.geometry, new ShaderMaterial({
        name: 'Milky Way / low resolution',
        uniforms: surface.uniforms,
        defines: surface.defines,
        vertexShader: volumeVertex,
        fragmentShader: volumeFragment,
        blending: NoBlending,
        depthWrite: false,
        depthTest: false
      }));
      proxy.frustumCulled = false;
      proxy.matrixAutoUpdate = false;
      resolved.proxy = proxy;
    }
    return resolved;
  }

  function composite() {
    return new ShaderMaterial({
      name: 'Milky Way / integrated sky',
      depthWrite: false,
      blending: CustomBlending,
      blendSrc: OneFactor,
      blendDst: OneMinusSrcAlphaFactor,
      uniforms: {
        uLight: uniform(null), uArea: uniform(area), uOpacity: uniform(1),
        uEye: common.uEye, uAtlas: common.uAtlas, uLanes: common.uLanes,
        uWarpOnset: common.uWarpOnset
      },
      vertexShader: `
        varying vec2 vUV;
        varying vec3 vSight;
        uniform vec4 uArea;
        void main(){
          vUV=uArea.xy+uv*uArea.zw;
          vec2 slope=(vUV*2.-1.+projectionMatrix[2].xy)/vec2(projectionMatrix[0][0],projectionMatrix[1][1]);
          vSight=transpose(mat3(modelViewMatrix))*vec3(slope,-1.);
          gl_Position=vec4(vUV*2.-1.,0.,1.);
          ${farDepth}
        }`,
      fragmentShader: `
        varying vec2 vUV;
        varying vec3 vSight;
        uniform sampler2D uLight,uLanes;
        uniform vec3 uEye;
        uniform float uAtlas,uWarpOnset,uOpacity;
        ${discWarp}
        void main(){
          vec4 colour=texture2D(uLight,vUV)*uOpacity;
          // Resolve the structure lost between the integration grid and
          // the display pixel. The field stays fixed in the warped disc.
          float scale=float(textureSize(uLight,0).y)*abs(dFdy(vUV.y));
          float slope=length(dFdy(vSight));
          float invRay=inversesqrt(dot(vSight,vSight));
          vec3 ray=vSight*invRay;
          float tilt=abs(ray.y);
          if(tilt>.18&&uEye.y*vSight.y<0.&&abs(uEye.y)>.05&&colour.g>.001){
            float t=-uEye.y/ray.y;
            vec2 hit=uEye.xz+t*ray.xz;
            if(dot(hit,hit)>uWarpOnset*uWarpOnset){
              // Keep the warp iterations inside the same cylinder as the
              // volume. All trial heights already lie between its two caps.
              float a=max(.0000001,dot(ray.xz,ray.xz));
              float b=dot(uEye.xz,ray.xz),c=dot(uEye.xz,uEye.xz)-1.;
              float chord=sqrt(max(0.,b*b-a*c));
              float start=max(0.,(-b-chord)/a);
              float end=max(start,(-b+chord)/a);
              for(int i=0;i<3;i++){
                t=(warpHeight(uEye.xz+clamp(t,start,end)*ray.xz)-uEye.y)/ray.y;
              }
              hit=uEye.xz+t*ray.xz;
            }
            float r2=dot(hit,hit);
            if(r2<.96&&t>0.){
              float depth=t*invRay;
              float span=.425*uAtlas*depth*slope*inversesqrt(tilt);
              float lod=clamp(log2(max(1.,span)),0.,5.);
              vec2 uv=hit*.5+.5;
              vec3 gas=textureLod(uLanes,uv,lod).rgb;
              vec3 meanGas=textureLod(uLanes,uv,lod+1.35).rgb;
              vec3 detail=gas-meanGas;
              vec3 contrast=vec3(.75,.80,1.12)*detail.r-vec3(.52,.68,.90)*detail.g
                +vec3(1.,.12,.37)*detail.b;
              float amount=(1.-smoothstep(.59,.96,r2))*smoothstep(.18,.46,tilt)
                *smoothstep(.05,.29,abs(uEye.y))*(1.-smoothstep(3.,6.,depth));
              float blend=amount*clamp(1.65*(1.-scale),0.,1.)*smoothstep(.001,.01,colour.g);
              colour.rgb*=1.+blend*clamp(contrast,vec3(-.48),vec3(.40));
            }
          }
          gl_FragColor=colour;
          ${output}
        }`
    });
  }

  // reuse = false draws every frame even when nothing changed, so the caller can measure the load of
  // a view at rest. refine = false keeps the first image of a view at rest without adding samples.
  function prepare(renderer, camera, width, height, scale = 0.625, reuse = true, crop = true, refine = true) {
    if (closed) return false;
    if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1 ||
      !Number.isFinite(scale) || scale < 0.25 || scale > 1) {
      throw RangeError('Expected positive integer dimensions and a scale in [.25,1]');
    }
    volume.material = surface;
    reused = marched = averaged = false;
    wanted = Boolean(refine);
    if (!camera?.isPerspectiveCamera) {
      // A skipped prepass never required a camera. Valid perspective
      // views must still refresh culling, even at full resolution.
      if (scale !== 1 && root.visible && volume.visible) throw TypeError('Expected a perspective camera');
      stillFrames = 0;
      return false;
    }
    // Keep sample-only rendering and the prepass in agreement, even when
    // the camera was moved or a diagnostic disables all clipping.
    if (camera.matrixWorldAutoUpdate) camera.updateWorldMatrix(true, false);
    volume.updateWorldMatrix(true, false);
    locateEye(camera);
    applyVisibility(camera, crop, !volume.visible && !autoHidden, !stars.visible && !autoHiddenStars);
    if (scale === 1 || !root.visible || !volume.visible) {
      stillFrames = 0;
      marched = root.visible && volume.visible;
      return false;
    }
    const n = readView(camera);
    stillFrames = same(viewNow, viewLast, n) ? stillFrames + 1 : 0;
    for (let j = 0; j < n; j++) viewLast[j] = viewNow[j];
    const w = Math.ceil(width * scale);
    const h = Math.ceil(height * scale);
    if (w > renderer.capabilities.maxTextureSize || h > renderer.capabilities.maxTextureSize ||
      !renderer.extensions.has('EXT_color_buffer_float') && !renderer.extensions.has('EXT_color_buffer_half_float')) {
      // The main pass marches the volume at full resolution instead.
      marched = true;
      return false;
    }
    const { target, proxy, present, history } = allocate(w, h);
    const canvas = renderer.domElement;
    if (renderer !== host || canvas !== contextCanvas) {
      contextCanvas?.removeEventListener?.('webglcontextrestored', forgetMarch);
      canvas?.addEventListener?.('webglcontextrestored', forgetMarch);
      host = renderer;
      contextCanvas = canvas;
      forgetMarch();
    }
    viewNow[n] = w; viewNow[n + 1] = h;
    viewNow[n + 2] = interleaved ? -1 - history.march.material.version : proxy.material.version;
    viewNow[n + 3] = Number(crop);
    // The composite applies the opacity of an interleaved image, so a fade alone draws nothing new.
    if (interleaved) viewNow[OPACITY] = 1;
    present.uniforms.uOpacity.value = interleaved ? uVolume.value : 1;
    const still = drawnValid && same(viewNow, drawn, n + 4);
    if (reuse && still && !(interleaved && refine && history.refining)) {
      reused = true;
      averaged = interleaved;
      volume.material = present;
      return true;
    }
    if (interleaved && !still) {
      // Movement keeps the history. A change of anything else the march reads starts again.
      for (let j = OPACITY; j < n + 4; j++) if (viewNow[j] !== drawn[j]) history.valid = false;
    }
    // Recorded only after the draw went through, so a failed draw is never reused.
    drawnValid = false;
    const scissor = interleaved ? box : target.scissor;
    if (!interleaved) target.setSize(w, h);
    clip.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse).multiply(volume.matrixWorld);
    if (crop) {
      clipVolume(clip.elements, w, h, area, scissor, eye, camera.projectionMatrix.elements);
      if (area.z === 0 || area.w === 0) {
        volume.visible = false;
        autoHidden = true;
        culled = !stars.visible;
        return false;
      }
    } else {
      scissor.set(0, 0, w, h);
      area.set(0, 0, 1, 1);
    }
    if (!interleaved) {
      target.scissorTest = scissor.z < w || scissor.w < h;
      proxy.matrix.copy(volume.matrixWorld);
      proxy.matrixWorldNeedsUpdate = true;
    }
    const last = renderer.getRenderTarget();
    const face = renderer.getActiveCubeFace();
    const mip = renderer.getActiveMipmapLevel();
    const auto = renderer.autoClear;
    const xr = renderer.xr.enabled;
    const shadows = renderer.shadowMap;
    const shadowAuto = shadows.autoUpdate;
    const shadowDirty = shadows.needsUpdate;
    try {
      renderer.autoClear = false;
      renderer.xr.enabled = false;
      shadows.autoUpdate = shadows.needsUpdate = false;
      if (interleaved) {
        history.draw(renderer, camera, {
          width: w, height: h, scissor, matrixWorld: volume.matrixWorld, eye, reach: clearance, still,
          gain: 1 - .46 * common.uInside.value - .22 * common.uNear.value,
          // From outside the disc is thin and a single march is clean. Near dust shows its steps.
          noise: .6 * common.uInside.value + .4 * common.uNear.value
        });
      } else {
        renderer.setRenderTarget(target);
        renderer.render(proxy, camera);
      }
      present.uniforms.uLight.value = interleaved ? history.texture : target.texture;
      for (let j = 0; j < n + 4; j++) drawn[j] = viewNow[j];
      drawnValid = marched = true;
      averaged = interleaved;
      volume.material = present;
      // An exported frame can be far larger than the view. Its image is not needed any more. The
      // next export allocates it again and keeps the compiled program.
      if (interleaved && target && (w < target.width || h < target.height)) {
        target.dispose();
        resolved.target = null;
      }
      return true;
    } finally {
      shadows.autoUpdate = shadowAuto;
      shadows.needsUpdate = shadowDirty;
      renderer.setRenderTarget(last, face, mip);
      renderer.autoClear = auto;
      renderer.xr.enabled = xr;
    }
  }

  function sample(seconds, camera, options = fractions) {
    if (closed) return;
    const { opacity = 1, stars: points = 1, volume: body = 1, quality = 1 } = options;
    if (!Number.isFinite(seconds) || !camera?.isPerspectiveCamera) {
      throw TypeError('Expected finite seconds and a perspective camera');
    }
    if (!Number.isFinite(quality) || quality < 0.25 || quality > 1.5) {
      throw RangeError('Galaxy quality must be in [.25,1.5]');
    }
    const a = factor(opacity);
    const b = factor(body);
    const c = factor(points);
    time = seconds;
    volume.material = surface;
    camera.updateWorldMatrix(true, false);
    root.updateWorldMatrix(true, false);
    locateEye(camera);
    uQuality.value = quality;
    uVolume.value = a * b;
    uStars.value = a * c;
    uStarDust.value = b;
    applyVisibility(camera);
  }

  // A hidden or culled volume has nothing to add, so a host that waits for the end can stop drawing.
  const refining = () => !closed && averaged && wanted && root.visible && volume.visible && resolved.history.refining;

  function report() {
    const atlas = lanes.image.data.byteLength;
    const noise = cloud.image.data.byteLength;
    const attributes = field.attributes;
    const points = attributes.position.array.byteLength + attributes.stellar.array.byteLength;
    const shown = !closed && root.visible;
    const prepared = shown && !!resolved && volume.visible && volume.material === resolved.present;
    const whole = resolved?.target, history = resolved?.history;
    const targetBytes = (whole ? whole.width * whole.height * 8 : 0) + (history?.bytes ?? 0);
    const image = averaged || !whole ? history?.image : whole;
    const passes = !prepared || reused ? 0 : averaged ? history.passes : 1;
    return {
      seed, lean, time, closed, prepared, targetBytes, stars: attributes.position.count,
      width: image?.width ?? 0, height: image?.height ?? 0, culled,
      draws: !shown ? 0 : Number(volume.visible) + Number(stars.visible) + passes,
      reused: shown && reused, stillFrames, marched: shown && marched,
      temporal: interleaved, refining: refining(),
      areaFraction: !shown || !volume.visible ? 0 : prepared ? area.z * area.w : 1,
      minSamples: max(10, minSamples * uQuality.value), maxSamples: clamp(maxSamples * uQuality.value, 10, 52),
      distanceToSun: eye.distanceTo(sun), atlasBytes: atlas, cloudBytes: noise, pointBytes: points
    };
  }

  // A new shot: the next image takes nothing from the last one.
  function cut() {
    drawnValid = false;
    resolved?.history?.cut();
  }

  function dispose() {
    if (closed) return;
    closed = true;
    contextCanvas?.removeEventListener?.('webglcontextrestored', forgetMarch);
    host = contextCanvas = null;
    root.removeFromParent();
    root.remove(volume, stars);
    volume.visible = stars.visible = false;
    if (resolved) {
      volume.material = surface;
      resolved.target?.dispose();
      resolved.proxy?.material.dispose();
      resolved.history?.dispose();
      resolved.present.dispose();
      resolved = null;
    }
    for (const obj of [lanes, cloud, volume.geometry, field, surface, pointMaterial]) obj.dispose();
  }

  return {
    root, group: root, sun, stars, volume, sample, prepare, cut, report, dispose,
    // True when the last prepare() kept the previous march because none of its inputs changed.
    get reused() { return reused; },
    // True when the last prepare() saw the same view as the frame before (camera and volume at rest).
    get resting() { return stillFrames > 0; },
    // True when the last prepare() ray-marched the volume (or left it to the main pass), false when it
    // reused the previous march or the volume is hidden.
    get marched() { return marched; },
    // True while more frames of the same view would still improve the last image, also right after the
    // first one at a new view. A host that stops drawing at rest waits for false.
    get refining() { return refining(); },
    // Interleaved marching with a moved history (true) or every texel in every frame (false).
    // Off, each image depends on its view alone, as exported frames need it.
    get temporal() { return interleaved; },
    set temporal(value) { interleaved = Boolean(value); }
  };
}
