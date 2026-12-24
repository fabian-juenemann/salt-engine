// Modular, multi-spectral, physically grounded 3D Star & Stellar Phenomenon Asset Library
// for Salt Engine (saltkit-webgl/stellar), first deployed in "When Stars Grow Dark".
//
// Built on Salt 2.0's shared periodic 3D turbulenceVolume + exact 27-neighbour Voronoi
// convection field (computed ONCE and shared across every star) with:
// - 12 ACES-Filmic HDR-calibrated spectral & morphological archetypes (O/B blue supergiant
//   through carbon star & white dwarf), deterministically varied per Gaia source_id.
// - Indexed geodesic icosahedron photosphere (zero pole pinching) with vertex-shader
//   deformations locked to the 3D Voronoi field: oblateness, boiling giant convection
//   blisters, radial + non-radial pulsation, and tidal Roche-lobe teardrop elongation,
//   plus tangent-frame perturbed normals.
// - 12-slot bipolar/clustered starspots with fractal umbra, radial Evershed filamentary
//   penumbra, bright light bridges, and limb-enhanced magnetic plage/faculae.
// - Localized erupting magnetic flare ribbons & Moreton shock rings.
// - 3D ray-marched volumetric tangent-column coronal streamers (zero muddy 2D fog quads,
//   zero 1 px sticker-cutout outlines), oblate-aware.
// - Single-draw-call view-aligned 3D magnetic prominence arcades (with sub-pixel brightness
//   conservation + eruptive CME arches) and chromospheric spicules anchored directly to the
//   deformed photosphere silhouette.
// - Reusable astrophysical phenomenon props: ballistic L1 mass-transfer plasma stream,
//   expanding atmospheric/CME shock shell, and tilted multi-gap ringed companion.

import * as T from 'three';
import { inverseStarBody, refreshStarFrame, faceEye, coverStar, starEye, starOutline, starPixels } from './stellar-pose.js';
import { ImprovedNoise } from 'three/addons/math/ImprovedNoise.js';
import { turbulenceVolume } from './turbulence.js';
import { random, TAU } from './math.js';

const { PI, sin, cos, sqrt, pow, min, max, abs, floor, round } = Math;
const DEG = PI / 180;
const WORLD_UP = new T.Vector3(0, 1, 0);
const TMP_Q = new T.Quaternion();
const TMP_V = new T.Vector3();
const TMP_MAT = new T.Matrix4();

export const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
export const lerp = (a, b, t) => a + (b - a) * t;
export const smoothstep = (e0, e1, x) => {
  const t = clamp((x - e0) / (e1 - e0 || 1e-6), 0, 1);
  return t * t * (3 - 2 * t);
};

export function hashString(str) {
  const s = String(str ?? '0');
  let h = 2166136261 >>> 0;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h || 1;
}

// ---------------------------------------------------------------------------
// 1. Shared 3D Voronoi Convection Field + Pole-Free Geodesic Geometry + Loops
// ---------------------------------------------------------------------------

function buildConvectionField(size, seed = 917) {
  const field = turbulenceVolume(size, seed);
  const bytes = field.image.data;
  const rand = random(seed ^ 0x20bb41);
  const n = size / 8;
  const stride = n + 2;
  const slab = stride * stride;
  const centers = new Float32Array(3 * n ** 3);
  const points = new Float32Array(3 * stride ** 3);
  for (let i = 0; i < centers.length; i++) centers[i] = 0.08 + 0.84 * rand();
  for (let z = -1, k = 0; z <= n; z++) {
    for (let y = -1; y <= n; y++) {
      for (let x = -1; x <= n; x++) {
        const i = 3 * (((x + n) % n) + n * (((y + n) % n) + n * ((z + n) % n)));
        points[k++] = x + centers[i];
        points[k++] = y + centers[i + 1];
        points[k++] = z + centers[i + 2];
      }
    }
  }
  const first = new Float64Array(size);
  const second = new Float64Array(size);
  const offsets = [1, 0, 2];
  const a = new Float64Array(size);
  for (let x = 0; x < size; x++) a[x] = (x + 0.5) / 8;
  for (let z = 0, j = 3; z < size; z++) {
    for (let y = 0; y < size; y++) {
      first.fill(9);
      second.fill(9);
      const b = (y + 0.5) / 8;
      const c = (z + 0.5) / 8;
      for (let k = 0; k < 3; k++) {
        for (let l = 0; l < 3; l++) {
          let m = 3 * (slab * ((z >> 3) + offsets[k]) + stride * ((y >> 3) + offsets[l]));
          for (let i = 0; i < stride; i++, m += 3) {
            const py = points[m + 1] - b;
            const pz = points[m + 2] - c;
            const base = py * py + pz * pz;
            const px = points[m];
            const end = min(size, 8 * (i + 1));
            for (let x = max(0, 8 * (i - 2)); x < end; x++) {
              if (base >= second[x]) continue;
              const dx = px - a[x];
              const d = base + dx * dx;
              if (d < first[x]) {
                second[x] = first[x];
                first[x] = d;
              } else if (d < second[x]) {
                second[x] = d;
              }
            }
          }
        }
      }
      for (let x = 0; x < size; x++, j += 4) {
        bytes[j] = min(255, round((sqrt(second[x]) - sqrt(first[x])) * 668));
      }
    }
  }
  field.name = 'StarAssets Voronoi Convection 3D';
  field.generateMipmaps = true;
  field.minFilter = T.LinearMipmapLinearFilter;
  field.magFilter = T.LinearFilter;
  field.wrapS = field.wrapT = field.wrapR = T.RepeatWrapping;
  field.needsUpdate = true;
  return field;
}

/** Build an indexed unit geodesic icosahedron (zero pole pinching, uniform triangles). */
function buildGeodesicSphere(detail) {
  const phi = (1 + sqrt(5)) / 2;
  const rawVerts = [
    [-1, phi, 0], [1, phi, 0], [-1, -phi, 0], [1, -phi, 0],
    [0, -1, phi], [0, 1, phi], [0, -1, -phi], [0, 1, -phi],
    [phi, 0, -1], [phi, 0, 1], [-phi, 0, -1], [-phi, 0, 1]
  ];
  const verts = [];
  const pushNorm = (x, y, z) => {
    const inv = 1 / sqrt(x * x + y * y + z * z);
    verts.push(x * inv, y * inv, z * inv);
    return verts.length / 3 - 1;
  };
  for (const v of rawVerts) pushNorm(v[0], v[1], v[2]);

  let tris = [
    0, 11, 5,  0, 5, 1,  0, 1, 7,  0, 7, 10,  0, 10, 11,
    1, 5, 9,   5, 11, 4, 11, 10, 2, 10, 7, 6, 7, 1, 8,
    3, 9, 4,   3, 4, 2,  3, 2, 6,  3, 6, 8,   3, 8, 9,
    4, 9, 5,   2, 4, 11, 6, 2, 10, 8, 6, 7,   9, 8, 1
  ];

  for (let d = 0; d < detail; d++) {
    const cache = new Map();
    const mid = (i, j) => {
      const a = i < j ? i : j;
      const b = i < j ? j : i;
      const key = a * 1000003 + b;
      const hit = cache.get(key);
      if (hit !== undefined) return hit;
      const idx = pushNorm(
        (verts[a * 3] + verts[b * 3]) * 0.5,
        (verts[a * 3 + 1] + verts[b * 3 + 1]) * 0.5,
        (verts[a * 3 + 2] + verts[b * 3 + 2]) * 0.5
      );
      cache.set(key, idx);
      return idx;
    };
    const next = [];
    for (let i = 0; i < tris.length; i += 3) {
      const a = tris[i], b = tris[i + 1], c = tris[i + 2];
      const ab = mid(a, b), bc = mid(b, c), ca = mid(c, a);
      next.push(a, ab, ca, b, bc, ab, c, ca, bc, ab, bc, ca);
    }
    tris = next;
  }

  const geo = new T.BufferGeometry();
  geo.setAttribute('position', new T.BufferAttribute(new Float32Array(verts), 3));
  const idxArr = verts.length / 3 > 65535 ? new Uint32Array(tris) : new Uint16Array(tris);
  geo.setIndex(new T.BufferAttribute(idxArr, 1));
  geo.boundingSphere = new T.Sphere(new T.Vector3(), 1.35);
  return geo;
}

// Distributed magnetic prominence belts: [x, y, z, span, rise, angle, count, eruptFlag]
// Physically restrained active-region arcades (shown ONLY in H-alpha 656.3 nm & Coronagraph modes;
// broadband visible True Color hides optically thin prominences because they are ~10^-3..10^-6 of photosphere).
const BELTS_SOLAR = [
  [ 0.94,  0.18,  0.16, 0.115, 0.138,  0.28, 16, 0],
  [ 0.92, -0.28, -0.14, 0.098, 0.112, -0.56, 13, 0],
  [-0.93,  0.26,  0.14, 0.112, 0.132,  0.50, 15, 0],
  [-0.90, -0.32,  0.12, 0.092, 0.102, -0.44, 12, 0],
  [ 0.62,  0.74, -0.10, 0.088, 0.095,  0.88, 10, 0],
  [-0.58, -0.76,  0.12, 0.086, 0.092, -0.82, 10, 0],
  [ 0.42,  0.30,  0.85, 0.072, 0.068,  0.38,  9, 0]
];

// Active flare-star H-alpha/coronagraph arcades (e.g. Proxima Centauri, UV Ceti, RS CVn):
// localized to a few strong active regions (never 16 simultaneous arches wrapped 360 deg around the limb).
const BELTS_ACTIVE = [
  [ 0.90,  0.30,  0.16, 0.185, 0.245,  0.42, 19, 1],
  [-0.92, -0.24,  0.16, 0.145, 0.185, -0.52, 15, 1],
  [ 0.88, -0.38, -0.16, 0.108, 0.125, -0.32, 11, 0],
  [ 0.22,  0.46,  0.86, 0.155, 0.215,  0.48, 16, 1],
  [-0.24, -0.36, -0.90, 0.125, 0.155, -0.44, 13, 0],
  [ 0.28,  0.88, -0.12, 0.095, 0.108,  1.05, 10, 0]
];

// Minimal placeholder for cool giants/supergiants (kept at 0 intensity in both True Color and H-alpha:
// stars right of the Linsky-Haisch dividing line lack hot solar-like coronal magnetic prominence loops).
const BELTS_GIANT = [
  [ 0.94,  0.18,  0.16, 0.08, 0.055,  0.42, 4, 0],
  [-0.92, -0.24,  0.20, 0.08, 0.055, -0.55, 4, 0]
];

/**
 * Build view-aligned 3D magnetic prominence arcade + radial spicule strip geometry.
 * Each vertex stores:
 * - position: unit-sphere direction (so vertex shader applies deformStar() to the root!)
 * - aHeight:  radial height above the deformed surface (in star radii)
 * - aRail:    local strand tangent for view-aligned cross-section expansion
 * - aStrand:  (signedWidth, energy, alongT, phaseTag)
 *   phaseTag < 0       -> chromospheric spicule (phase = -phaseTag - 1)
 *   0 <= phaseTag <= 1 -> regular magnetic prominence loop
 *   phaseTag > 1       -> eruptive CME loop (phase = phaseTag - 2)
 */
function buildFilamentGeometry(belts, spiculeCount, widthMul, spiculeLenMul, seed, lean) {
  const rand = random(seed);
  const noise = new ImprovedNoise();
  const spicules = lean ? Math.floor(spiculeCount * 0.48) : spiculeCount;
  const samples = (count) => count > 17 ? (lean ? 34 : 58) : (lean ? 22 : 36);

  let pairs = 2 * spicules;
  let quads = spicules;
  for (const belt of belts) {
    const count = belt[6];
    const kept = lean ? count - Math.floor(count / 3) : count;
    pairs += kept * (samples(count) + 1);
    quads += kept * samples(count);
  }

  const pos = new Float32Array(pairs * 6);
  const heights = new Float32Array(pairs * 2);
  const rails = new Float32Array(pairs * 6);
  const strands = new Float32Array(pairs * 8);
  const indices = pairs * 2 > 65535 ? new Uint32Array(quads * 6) : new Uint16Array(quads * 6);

  let next = 0;
  let index = 0;
  const north = new T.Vector3(0, 1, 0);
  const tangent = new T.Vector3();
  const dirA = new T.Vector3();

  function strip(dirs, hs, pts, width, power, phaseTag) {
    const steps = pts.length - 1;
    for (let i = 0; i <= steps; i++) {
      const d = dirs[i];
      const h = hs[i];
      const j = next;
      const t = i / steps;
      tangent.subVectors(pts[min(i + 1, steps)], pts[max(i - 1, 0)]).normalize();
      const ph = abs(phaseTag);
      const w = width * (phaseTag < 0
        ? (1 - t * 0.78)
        : (0.78 + 0.34 * sin(t * PI) + 0.16 * sin(t * 17 + ph * 17)));
      for (let edge = -1; edge <= 1; edge += 2, next++) {
        pos[3 * next] = d.x; pos[3 * next + 1] = d.y; pos[3 * next + 2] = d.z;
        heights[next] = h;
        rails[3 * next] = tangent.x; rails[3 * next + 1] = tangent.y; rails[3 * next + 2] = tangent.z;
        const k = 4 * next;
        strands[k] = w * edge;
        strands[k + 1] = power;
        strands[k + 2] = t;
        strands[k + 3] = phaseTag;
      }
      if (i < steps) {
        indices[index++] = j; indices[index++] = j + 1; indices[index++] = j + 2;
        indices[index++] = j + 1; indices[index++] = j + 3; indices[index++] = j + 2;
      }
    }
  }

  for (const [bx, by, bz, span, rise, angle, count, erupt] of belts) {
    const center = new T.Vector3(bx, by, bz).normalize();
    const around = new T.Vector3().crossVectors(north, center);
    if (around.lengthSq() < 1e-4) around.set(1, 0, 0);
    else around.normalize();
    const axis = new T.Vector3().crossVectors(center, around).multiplyScalar(cos(angle)).addScaledVector(around, sin(angle));
    const across = new T.Vector3().crossVectors(center, axis);
    const steps = samples(count);
    const origin = rand() * 121;
    for (let k = 0; k < count; k++) {
      const t = k / count;
      const frac = 0.48 + 0.58 * t + 0.08 * rand();
      const skew = 0.48 * (rand() - 0.5);
      const drift = 0.36 * (rand() - 0.5);
      const phase = rand();
      const wide = k % 3 === 0;
      const width = rise * widthMul * (wide ? 0.028 + 0.044 * rand() : 0.005 + 0.012 * rand());
      const power = (wide ? 0.16 : 0.52) * (0.65 + 0.80 * rand());
      if (lean && k % 3 === 2) continue;

      const dirs = [];
      const hs = [];
      const pts = [];
      for (let j = 0; j <= steps; j++) {
        const s = j / steps;
        const lift = sin(PI * s);
        const crossing = cos(PI * s);
        const kink = noise.noise(origin + t * 0.7, s * 3.2, phase * 0.24);
        const fine = noise.noise(phase * 7.0, origin, s * 9.7) * (wide ? 0.14 : 0.72);
        const a = span * (crossing * (0.72 + 0.40 * t) + 0.18 * skew + lift * (0.20 * lift + 0.21 * kink + 0.06 * fine));
        const b = span * (drift * 0.86 + crossing * skew * 0.46 + lift * (0.31 * sin(s * 5 + t * 5) + 0.47 * skew + 0.09 * fine));
        const h = -0.003 + rise * frac * lift * (1 + 0.11 * crossing + 0.14 * kink + 0.045 * fine);
        const d = center.clone().addScaledVector(axis, a).addScaledVector(across, b).normalize();
        dirs.push(d);
        hs.push(h);
        pts.push(d.clone().multiplyScalar(1 + h));
      }
      strip(dirs, hs, pts, width, power * (lean ? 1.25 : 1.0), erupt ? 2.0 + phase : phase);
    }
  }

  for (let i = 0; i < spicules; i++) {
    const y = rand() * 2 - 1;
    const hr = sqrt(max(0, 1 - y * y));
    const a = rand() * TAU;
    dirA.set(cos(a) * hr, y, sin(a) * hr);
    const len = (0.006 + 0.018 * pow(rand(), 1.9)) * spiculeLenMul;
    const tipDir = dirA.clone();
    tipDir.x += len * sin(a) * 0.42;
    tipDir.y += len * (rand() - 0.5) * 0.55;
    tipDir.normalize();
    const d0 = dirA.clone();
    strip(
      [d0, tipDir],
      [-0.002, len],
      [d0.clone().multiplyScalar(0.998), tipDir.clone().multiplyScalar(1 + len)],
      (0.00065 + 0.0017 * rand()) * widthMul,
      0.38 + 0.72 * rand(),
      -1.0 - rand()
    );
  }

  const g = new T.BufferGeometry();
  g.setIndex(new T.BufferAttribute(indices, 1));
  g.setAttribute('position', new T.BufferAttribute(pos, 3));
  g.setAttribute('aHeight', new T.BufferAttribute(heights, 1));
  g.setAttribute('aRail', new T.BufferAttribute(rails, 3));
  g.setAttribute('aStrand', new T.BufferAttribute(strands, 4));
  g.boundingSphere = new T.Sphere(new T.Vector3(), 2.8);
  return g;
}

const sharedCache = new Map();

export function getSharedStarResources(lean = false) {
  const key = lean ? 'lean' : 'full';
  let res = sharedCache.get(key);
  if (res) {
    res.refs++;
    return res;
  }
  const fieldSize = lean ? 48 : 64;
  const field = buildConvectionField(fieldSize, 917);
  const unitSphere = buildGeodesicSphere(lean ? 4 : 5);
  const coronaSphere = new T.SphereGeometry(2.15, lean ? 44 : 72, lean ? 28 : 44)
    .deleteAttribute('uv')
    .deleteAttribute('normal');
  const loopsSolar = buildFilamentGeometry(BELTS_SOLAR, 820, 1.38, 0.68, 917, lean);
  const loopsActive = buildFilamentGeometry(BELTS_ACTIVE, 760, 1.48, 0.78, 1943, lean);
  const loopsGiant = buildFilamentGeometry(BELTS_GIANT, 0, 1.0, 0.5, 4211, lean);
  const glintQuad = new T.PlaneGeometry(2, 2);

  res = {
    key,
    refs: 1,
    field,
    fieldFreq: 64 / fieldSize,
    unitSphere,
    coronaSphere,
    loops: { solar: loopsSolar, active: loopsActive, giant: loopsGiant },
    glintQuad,
    release() {
      this.refs--;
      if (this.refs > 0) return;
      sharedCache.delete(key);
      field.dispose();
      unitSphere.dispose();
      coronaSphere.dispose();
      loopsSolar.dispose();
      loopsActive.dispose();
      loopsGiant.dispose();
      glintQuad.dispose();
    }
  };
  sharedCache.set(key, res);
  return res;
}

// ---------------------------------------------------------------------------
// 2. 12 ACES-Filmic HDR-Calibrated Spectral & Morphological Star Archetypes
// ---------------------------------------------------------------------------
// Every ramp is linear HDR radiance tuned for Salt 2.0 LensPass (threshold 0.56,
// ACESFilmicToneMapping):
// - cLow  (~0.03-0.25): deep rich intergranular lanes (never muddy grey!)
// - cMid  (~0.45-1.15): vivid saturated mid-photosphere under ACES
// - cHigh (~1.35-2.65): glowing convective crests
// - cPeak (~2.80-6.50): ONLY top ~8% bright knots -> incandescent white-hot bloom!

export const STAR_ARCHETYPES = {
  'blue-supergiant': {
    label: 'O/B Blue Supergiant',
    cLow: [0.09, 0.22, 0.62],
    cMid: [0.36, 0.72, 1.68],
    cHigh: [1.05, 1.72, 3.10],
    cPeak: [3.4, 4.1, 5.8],
    cLimb: [0.16, 0.36, 0.82],
    cRim: [0.32, 0.76, 2.15],
    cPoleTint: [1.26, 1.32, 1.48],
    cEqTint: [0.72, 0.82, 1.06],
    cCoronaInner: [0.28, 0.72, 1.92],
    cCoronaOuter: [0.11, 0.34, 1.02],
    cLoopA: [0.18, 0.48, 1.48],
    cLoopB: [0.68, 1.32, 2.72],
    cLoopHot: [2.2, 2.8, 4.0],
    cPlage: [1.1, 1.85, 3.4],
    cFlare: [2.4, 3.6, 6.8],
    granuleScale: 1.55,
    giantMix: 0.0,
    radiative: 0.82,
    contrast: 0.82,
    flowSpeed: 1.15,
    oblateXZ: 1.03,
    oblateY: 0.98,
    gravityDark: 0.42,
    bulgeAmp: 0.004,
    bulgeFreq: 1.1,
    spotActivity: 0.04,
    spotCount: 1,
    spotSizeMul: 0.45,
    spotPolar: false,
    loopSet: 'solar',
    loopIntensity: 0.28,
    loopHeight: 0.92,
    spiculeIntensity: 0.62,
    coronaIntensity: 0.96,
    coronaScale: 1.12,
    diffraction: 0.13,
    outerGlow: 0.20,
    radiusMul: 1.22,
    rotSpeed: 0.13,
    intensity: 0.88
  },
  'blue-rapid': {
    label: 'O/B Hot Blue Star',
    cLow: [0.08, 0.22, 0.64],
    cMid: [0.34, 0.74, 1.72],
    cHigh: [1.08, 1.78, 3.12],
    cPeak: [3.2, 3.9, 5.5],
    cLimb: [0.15, 0.36, 0.84],
    cRim: [0.34, 0.80, 2.10],
    cPoleTint: [1.34, 1.38, 1.54],
    cEqTint: [0.64, 0.76, 1.02],
    cCoronaInner: [0.26, 0.70, 1.82],
    cCoronaOuter: [0.10, 0.30, 0.90],
    cLoopA: [0.18, 0.48, 1.42],
    cLoopB: [0.68, 1.36, 2.65],
    cLoopHot: [2.0, 2.7, 3.8],
    cPlage: [1.0, 1.80, 3.2],
    cFlare: [2.2, 3.4, 6.6],
    granuleScale: 1.65,
    giantMix: 0.0,
    radiative: 0.88,
    contrast: 0.78,
    flowSpeed: 1.05,
    oblateXZ: 1.04,
    oblateY: 0.97,
    gravityDark: 0.48,
    bulgeAmp: 0.0,
    bulgeFreq: 1.2,
    spotActivity: 0.03,
    spotCount: 1,
    spotSizeMul: 0.40,
    spotPolar: false,
    loopSet: 'solar',
    loopIntensity: 0.20,
    loopHeight: 0.72,
    spiculeIntensity: 0.52,
    coronaIntensity: 0.86,
    coronaScale: 1.05,
    diffraction: 0.09,
    outerGlow: 0.16,
    radiusMul: 1.0,
    rotSpeed: 0.22,
    intensity: 0.88
  },
  'white-a': {
    label: 'A-Type Blue-White Star',
    cLow: [0.16, 0.26, 0.48],
    cMid: [0.64, 0.86, 1.38],
    cHigh: [1.56, 1.88, 2.58],
    cPeak: [3.4, 3.9, 5.0],
    cLimb: [0.30, 0.44, 0.72],
    cRim: [0.62, 0.92, 1.82],
    cPoleTint: [1.20, 1.23, 1.30],
    cEqTint: [0.82, 0.84, 0.92],
    cCoronaInner: [0.48, 0.76, 1.50],
    cCoronaOuter: [0.18, 0.34, 0.78],
    cLoopA: [0.36, 0.62, 1.32],
    cLoopB: [0.95, 1.42, 2.35],
    cLoopHot: [2.2, 2.6, 3.6],
    cPlage: [1.4, 1.9, 2.8],
    cFlare: [2.6, 3.4, 6.0],
    granuleScale: 1.52,
    giantMix: 0.0,
    radiative: 0.65,
    contrast: 0.82,
    flowSpeed: 0.95,
    oblateXZ: 1.02,
    oblateY: 0.98,
    gravityDark: 0.22,
    bulgeAmp: 0.0,
    bulgeFreq: 1.2,
    spotActivity: 0.08,
    spotCount: 2,
    spotSizeMul: 0.55,
    spotPolar: false,
    loopSet: 'solar',
    loopIntensity: 0.24,
    loopHeight: 0.72,
    spiculeIntensity: 0.55,
    coronaIntensity: 0.82,
    coronaScale: 1.02,
    diffraction: 0.07,
    outerGlow: 0.14,
    radiusMul: 1.0,
    rotSpeed: 0.12,
    intensity: 0.84
  },
  'yellow-white-f': {
    label: 'F-Type Yellow-White Star',
    cLow: [0.22, 0.10, 0.025],
    cMid: [1.05, 0.62, 0.22],
    cHigh: [2.45, 1.82, 0.92],
    cPeak: [4.2, 3.8, 2.8],
    cLimb: [0.48, 0.32, 0.16],
    cRim: [1.28, 0.58, 0.18],
    cPoleTint: [1.08, 1.08, 1.10],
    cEqTint: [0.94, 0.92, 0.88],
    cCoronaInner: [1.08, 0.68, 0.28],
    cCoronaOuter: [0.44, 0.28, 0.12],
    cLoopA: [0.92, 0.32, 0.06],
    cLoopB: [2.25, 1.08, 0.28],
    cLoopHot: [3.2, 2.9, 2.0],
    cPlage: [2.2, 1.65, 0.82],
    cFlare: [3.6, 3.4, 5.2],
    granuleScale: 1.18,
    giantMix: 0.0,
    contrast: 1.08,
    flowSpeed: 0.88,
    oblateXZ: 1.01,
    oblateY: 0.99,
    gravityDark: 0.06,
    bulgeAmp: 0.0,
    bulgeFreq: 1.2,
    spotActivity: 0.62,
    spotCount: 6,
    spotSizeMul: 0.85,
    spotPolar: false,
    loopSet: 'solar',
    loopIntensity: 0.72,
    loopHeight: 0.92,
    spiculeIntensity: 0.95,
    coronaIntensity: 0.88,
    coronaScale: 1.0,
    diffraction: 0.0,
    outerGlow: 0.12,
    radiusMul: 1.0,
    rotSpeed: 0.10,
    intensity: 0.88
  },
  'solar-g': {
    label: 'G-Type Solar Star',
    cLow: [0.92, 0.70, 0.48],
    cMid: [1.82, 1.66, 1.48],
    cHigh: [2.92, 2.80, 2.66],
    cPeak: [4.10, 4.00, 3.90],
    cLimb: [0.84, 0.60, 0.38],
    cRim: [1.34, 1.18, 0.98],
    cPoleTint: [1.01, 1.01, 1.01],
    cEqTint: [0.99, 0.98, 0.97],
    cCoronaInner: [1.00, 0.97, 0.92],
    cCoronaOuter: [0.64, 0.74, 0.90],
    cLoopA: [0.95, 0.08, 0.14],
    cLoopB: [2.25, 0.28, 0.42],
    cLoopHot: [3.4, 1.35, 1.70],
    cPlage: [2.8, 2.65, 2.45],
    cFlare: [3.8, 4.0, 6.2],
    granuleScale: 1.56,
    giantMix: 0.0,
    contrast: 0.86,
    flowSpeed: 0.68,
    oblateXZ: 1.0,
    oblateY: 1.0,
    gravityDark: 0.0,
    bulgeAmp: 0.0,
    bulgeFreq: 1.2,
    spotActivity: 0.56,
    spotCount: 6,
    spotSizeMul: 0.78,
    spotPolar: false,
    loopSet: 'solar',
    loopIntensity: 0.0,
    loopHeight: 0.92,
    spiculeIntensity: 0.0,
    coronaIntensity: 0.58,
    coronaScale: 1.0,
    diffraction: 0.08,
    outerGlow: 0.12,
    radiusMul: 1.0,
    rotSpeed: 0.055,
    intensity: 0.92
  },
  'orange-k': {
    label: 'K-Type Active Orange Star',
    cLow: [0.16, 0.014, 0.002],
    cMid: [1.18, 0.19, 0.016],
    cHigh: [2.75, 0.96, 0.11],
    cPeak: [4.0, 2.85, 0.95],
    cLimb: [0.36, 0.14, 0.05],
    cRim: [1.15, 0.18, 0.02],
    cPoleTint: [1.0, 1.0, 1.0],
    cEqTint: [1.0, 1.0, 1.0],
    cCoronaInner: [1.02, 0.20, 0.028],
    cCoronaOuter: [0.40, 0.12, 0.025],
    cLoopA: [0.98, 0.075, 0.008],
    cLoopB: [2.55, 0.56, 0.05],
    cLoopHot: [3.2, 2.3, 0.9],
    cPlage: [2.1, 0.68, 0.09],
    cFlare: [3.2, 3.2, 5.8],
    granuleScale: 0.92,
    giantMix: 0.08,
    contrast: 1.18,
    flowSpeed: 0.72,
    oblateXZ: 1.0,
    oblateY: 1.0,
    gravityDark: 0.0,
    bulgeAmp: 0.0,
    bulgeFreq: 1.2,
    spotActivity: 1.08,
    spotCount: 10,
    spotSizeMul: 1.18,
    spotPolar: false,
    loopSet: 'active',
    loopIntensity: 0.84,
    loopHeight: 0.98,
    spiculeIntensity: 1.08,
    coronaIntensity: 0.88,
    coronaScale: 1.04,
    diffraction: 0.0,
    outerGlow: 0.14,
    radiusMul: 0.98,
    rotSpeed: 0.085,
    intensity: 0.94
  },
  'spotted-active': {
    label: 'Magnetically Active Spotted Star',
    cLow: [0.09, 0.006, 0.002],
    cMid: [0.94, 0.125, 0.011],
    cHigh: [2.28, 0.68, 0.075],
    cPeak: [3.4, 2.2, 0.72],
    cLimb: [0.28, 0.10, 0.035],
    cRim: [1.12, 0.15, 0.024],
    cPoleTint: [1.0, 1.0, 1.0],
    cEqTint: [1.0, 1.0, 1.0],
    cCoronaInner: [1.05, 0.19, 0.032],
    cCoronaOuter: [0.40, 0.10, 0.028],
    cLoopA: [0.92, 0.065, 0.012],
    cLoopB: [2.25, 0.48, 0.06],
    cLoopHot: [2.8, 2.0, 0.95],
    cPlage: [2.35, 0.78, 0.12],
    cFlare: [2.8, 3.6, 7.2],
    granuleScale: 0.88,
    giantMix: 0.12,
    contrast: 1.24,
    flowSpeed: 0.82,
    oblateXZ: 1.01,
    oblateY: 0.99,
    gravityDark: 0.0,
    bulgeAmp: 0.005,
    bulgeFreq: 0.8,
    spotActivity: 1.48,
    spotCount: 12,
    spotSizeMul: 1.78,
    spotPolar: true,
    loopSet: 'active',
    loopIntensity: 0.0,
    loopHeight: 1.0,
    spiculeIntensity: 0.0,
    coronaIntensity: 0.42,
    coronaScale: 1.0,
    diffraction: 0.0,
    outerGlow: 0.14,
    radiusMul: 1.0,
    rotSpeed: 0.095,
    intensity: 0.94
  },
  'red-dwarf-m': {
    label: 'M-Type Red Dwarf',
    cLow: [0.34, 0.095, 0.018],
    cMid: [1.34, 0.42, 0.078],
    cHigh: [2.36, 1.12, 0.30],
    cPeak: [3.20, 2.02, 0.96],
    cLimb: [0.32, 0.085, 0.016],
    cRim: [1.18, 0.36, 0.072],
    cPoleTint: [1.0, 1.0, 1.0],
    cEqTint: [1.0, 1.0, 1.0],
    cCoronaInner: [0.92, 0.36, 0.095],
    cCoronaOuter: [0.38, 0.14, 0.042],
    cLoopA: [0.95, 0.08, 0.14],
    cLoopB: [2.25, 0.28, 0.42],
    cLoopHot: [3.4, 1.45, 1.85],
    cPlage: [2.35, 0.92, 0.32],
    cFlare: [2.6, 4.2, 8.8],
    granuleScale: 1.18,
    giantMix: 0.08,
    contrast: 1.02,
    flowSpeed: 0.62,
    oblateXZ: 1.0,
    oblateY: 1.0,
    gravityDark: 0.0,
    bulgeAmp: 0.0,
    bulgeFreq: 1.0,
    spotActivity: 1.12,
    spotCount: 10,
    spotSizeMul: 1.48,
    spotPolar: true,
    loopSet: 'active',
    loopIntensity: 0.0,
    loopHeight: 1.05,
    spiculeIntensity: 0.0,
    coronaIntensity: 0.38,
    coronaScale: 1.0,
    diffraction: 0.0,
    outerGlow: 0.10,
    radiusMul: 0.80,
    rotSpeed: 0.085,
    intensity: 0.94
  },
  'red-giant': {
    label: 'Convective Red/Orange Giant',
    cLow: [0.038, 0.003, 0.001],
    cMid: [0.78, 0.125, 0.010],
    cHigh: [1.88, 0.52, 0.055],
    cPeak: [2.35, 1.18, 0.24],
    cLimb: [0.22, 0.065, 0.018],
    cRim: [0.92, 0.13, 0.018],
    cPoleTint: [1.0, 1.0, 1.0],
    cEqTint: [1.0, 1.0, 1.0],
    cCoronaInner: [0.88, 0.16, 0.028],
    cCoronaOuter: [0.34, 0.08, 0.022],
    cLoopA: [0.72, 0.055, 0.008],
    cLoopB: [1.65, 0.34, 0.038],
    cLoopHot: [2.1, 1.15, 0.38],
    cPlage: [1.45, 0.42, 0.06],
    cFlare: [3.0, 1.9, 0.8],
    granuleScale: 0.28,
    giantMix: 0.88,
    contrast: 1.26,
    flowSpeed: 0.30,
    oblateXZ: 1.0,
    oblateY: 1.0,
    gravityDark: 0.0,
    bulgeAmp: 0.032,
    bulgeFreq: 0.22,
    spotActivity: 0.58,
    spotCount: 6,
    spotSizeMul: 1.75,
    spotPolar: false,
    loopSet: 'giant',
    loopIntensity: 0.0,
    loopHeight: 0.0,
    spiculeIntensity: 0.0,
    coronaIntensity: 0.42,
    coronaScale: 1.12,
    diffraction: 0.0,
    outerGlow: 0.18,
    radiusMul: 1.18,
    rotSpeed: 0.055,
    intensity: 0.90
  },
  'red-supergiant': {
    label: 'Boiling Red Supergiant',
    cLow: [0.024, 0.0015, 0.001],
    cMid: [0.68, 0.068, 0.007],
    cHigh: [1.68, 0.34, 0.028],
    cPeak: [2.15, 0.86, 0.15],
    cLimb: [0.16, 0.038, 0.010],
    cRim: [0.88, 0.095, 0.014],
    cPoleTint: [1.0, 1.0, 1.0],
    cEqTint: [1.0, 1.0, 1.0],
    cCoronaInner: [0.84, 0.11, 0.018],
    cCoronaOuter: [0.30, 0.055, 0.015],
    cLoopA: [0.68, 0.038, 0.006],
    cLoopB: [1.55, 0.26, 0.028],
    cLoopHot: [2.0, 0.95, 0.28],
    cPlage: [1.35, 0.32, 0.04],
    cFlare: [3.0, 1.6, 0.6],
    granuleScale: 0.22,
    giantMix: 1.0,
    contrast: 1.32,
    flowSpeed: 0.24,
    oblateXZ: 1.0,
    oblateY: 1.0,
    gravityDark: 0.0,
    bulgeAmp: 0.048,
    bulgeFreq: 0.17,
    spotActivity: 0.65,
    spotCount: 5,
    spotSizeMul: 1.95,
    spotPolar: false,
    loopSet: 'giant',
    loopIntensity: 0.0,
    loopHeight: 0.0,
    spiculeIntensity: 0.0,
    coronaIntensity: 0.46,
    coronaScale: 1.16,
    diffraction: 0.0,
    outerGlow: 0.20,
    radiusMul: 1.24,
    rotSpeed: 0.038,
    intensity: 0.88
  },
  'white-dwarf': {
    label: 'Compact White Dwarf',
    cLow: [0.18, 0.34, 0.68],
    cMid: [0.78, 1.18, 1.98],
    cHigh: [1.85, 2.38, 3.45],
    cPeak: [4.2, 4.8, 6.4],
    cLimb: [0.32, 0.54, 0.96],
    cRim: [0.62, 1.18, 2.65],
    cPoleTint: [1.0, 1.0, 1.0],
    cEqTint: [1.0, 1.0, 1.0],
    cCoronaInner: [0.52, 0.98, 2.15],
    cCoronaOuter: [0.18, 0.44, 1.12],
    cLoopA: [0.42, 0.85, 1.95],
    cLoopB: [1.15, 1.85, 3.25],
    cLoopHot: [2.8, 3.4, 4.8],
    cPlage: [1.6, 2.2, 3.6],
    cFlare: [3.0, 4.0, 7.2],
    granuleScale: 1.95,
    giantMix: 0.0,
    radiative: 0.92,
    contrast: 0.65,
    flowSpeed: 1.45,
    oblateXZ: 1.0,
    oblateY: 1.0,
    gravityDark: 0.0,
    bulgeAmp: 0.0,
    bulgeFreq: 1.5,
    spotActivity: 0.06,
    spotCount: 1,
    spotSizeMul: 0.45,
    spotPolar: false,
    loopSet: 'solar',
    loopIntensity: 0.22,
    loopHeight: 0.55,
    spiculeIntensity: 0.40,
    coronaIntensity: 0.92,
    coronaScale: 0.94,
    diffraction: 0.28,
    outerGlow: 0.22,
    radiusMul: 0.72,
    rotSpeed: 0.12,
    intensity: 0.94
  },
  'carbon-star': {
    label: 'Deep-Red Carbon / Extreme Red Star',
    cLow: [0.016, 0.001, 0.003],
    cMid: [0.54, 0.022, 0.009],
    cHigh: [1.38, 0.115, 0.018],
    cPeak: [1.85, 0.38, 0.075],
    cLimb: [0.14, 0.018, 0.010],
    cRim: [0.84, 0.048, 0.018],
    cPoleTint: [1.0, 1.0, 1.0],
    cEqTint: [1.0, 1.0, 1.0],
    cCoronaInner: [0.76, 0.058, 0.020],
    cCoronaOuter: [0.24, 0.026, 0.016],
    cLoopA: [0.58, 0.022, 0.010],
    cLoopB: [1.38, 0.14, 0.022],
    cLoopHot: [1.85, 0.62, 0.16],
    cPlage: [1.15, 0.16, 0.03],
    cFlare: [2.4, 0.85, 0.28],
    granuleScale: 0.24,
    giantMix: 0.96,
    contrast: 1.32,
    flowSpeed: 0.22,
    oblateXZ: 1.0,
    oblateY: 1.0,
    gravityDark: 0.0,
    bulgeAmp: 0.038,
    bulgeFreq: 0.19,
    spotActivity: 0.72,
    spotCount: 6,
    spotSizeMul: 1.85,
    spotPolar: false,
    loopSet: 'giant',
    loopIntensity: 0.26,
    loopHeight: 0.98,
    spiculeIntensity: 1.26,
    coronaIntensity: 1.08,
    coronaScale: 1.20,
    diffraction: 0.0,
    outerGlow: 0.18,
    radiusMul: 1.20,
    rotSpeed: 0.032,
    intensity: 0.86
  }
};

export const ARCHETYPE_NAMES = Object.keys(STAR_ARCHETYPES);

/** Generate 12 realistic bipolar/clustered starspot vectors vec4(nx, ny, nz, radius). */
export function buildStarspotArray(seed, count = 8, {
  sizeMul = 1.0,
  polar = false,
  frontBiased = false,
  custom = null
} = {}) {
  const arr = [];
  const rand = random(seed >>> 0);
  if (custom && custom.length) {
    for (let i = 0; i < 12; i++) {
      if (custom[i]) {
        const [latDeg, lonDeg, rad] = custom[i];
        const lat = latDeg * DEG;
        const lon = lonDeg * DEG;
        const cl = cos(lat);
        arr.push(new T.Vector4(cl * sin(lon), sin(lat), cl * cos(lon), rad * sizeMul));
      } else {
        arr.push(new T.Vector4(0, 1, 0, 0));
      }
    }
    return arr;
  }

  let placed = 0;
  // Optional dramatic polar mega-spot for active M-dwarfs / RS CVn giants.
  if (polar && count >= 4) {
    const hemi = rand() < 0.5 ? 1 : -1;
    const lat = hemi * (1.02 + rand() * 0.28);
    const lon = frontBiased ? (rand() - 0.5) * 0.9 : rand() * TAU;
    const cl = cos(lat);
    arr.push(new T.Vector4(cl * sin(lon), sin(lat), cl * cos(lon), (0.20 + rand() * 0.09) * sizeMul));
    placed++;
  }

  // Place bipolar active-region pairs (leading larger umbra + trailing smaller spot + tiny pore).
  while (placed < min(12, count)) {
    const hemi = (placed % 4 < 2) ? 1 : -1;
    const lat = hemi * (0.14 + rand() * 0.44);
    // Keep at least the first two pairs visible near the +Z front hemisphere on arrival.
    const lon = frontBiased
      ? (rand() - 0.5) * 1.45
      : (placed < 4 ? (rand() - 0.5) * 1.95 : rand() * TAU);
    const rLead = (0.068 + rand() * 0.072) * sizeMul;
    const cl = cos(lat);
    arr.push(new T.Vector4(cl * sin(lon), sin(lat), cl * cos(lon), rLead));
    placed++;

    if (placed < min(12, count)) {
      const lat2 = lat + (rand() - 0.5) * 0.09;
      const lon2 = lon + (0.11 + rand() * 0.14) * (rand() < 0.5 ? 1 : -1);
      const cl2 = cos(lat2);
      arr.push(new T.Vector4(cl2 * sin(lon2), sin(lat2), cl2 * cos(lon2), rLead * (0.52 + rand() * 0.30)));
      placed++;
    }
    if (frontBiased && placed < min(12, count) && rand() < 0.65) {
      const lat3 = lat + (rand() - 0.5) * 0.14;
      const lon3 = lon + (rand() - 0.5) * 0.22;
      const cl3 = cos(lat3);
      arr.push(new T.Vector4(cl3 * sin(lon3), sin(lat3), cl3 * cos(lon3), rLead * (0.34 + rand() * 0.22)));
      placed++;
    }
  }
  while (arr.length < 12) arr.push(new T.Vector4(0, 1, 0, 0));
  return arr;
}

// ---------------------------------------------------------------------------
// 2B. Continuous Empirical Gaia BP-RP -> Teff / BC_G / Radius / Spectral Ramp
// ---------------------------------------------------------------------------
// Pecaut & Mamajek empirical Gaia DR3 (BP-RP)_0 -> [Teff_K, BC_G] anchors.
// NOTE: Apparent (un-dereddened) BP-RP and M_G are used when extinction is
// unknown; UI labels explicitly state "apparent · not dust-corrected".
const PM_TEMP_STOPS = [
  [-0.45, 40000, -3.60],
  [-0.37, 31000, -2.95],
  [-0.22, 16500, -1.45],
  [-0.10, 12500, -0.78],
  [-0.03,  9800, -0.22],
  [ 0.12,  8600, -0.02],
  [ 0.30,  7600,  0.06],
  [ 0.50,  6800,  0.08],
  [ 0.70,  6150,  0.07],
  [ 0.82,  5772,  0.06],
  [ 1.00,  5250,  0.02],
  [ 1.25,  4750, -0.06],
  [ 1.50,  4360, -0.18],
  [ 1.85,  3860, -0.42],
  [ 2.25,  3500, -0.82],
  [ 2.80,  3180, -1.48],
  [ 3.50,  2850, -2.40]
];

// Apparent MK spectral subtype anchors keyed to Gaia BP-RP.
const SPECTRAL_SUBTYPES = [
  [-0.42, 'O6'], [-0.38, 'O9'], [-0.35, 'B0'], [-0.30, 'B2'], [-0.22, 'B5'],
  [-0.14, 'B7'], [-0.09, 'B9'], [-0.02, 'A0'], [ 0.06, 'A2'], [ 0.17, 'A5'],
  [ 0.28, 'A8'], [ 0.38, 'F0'], [ 0.50, 'F3'], [ 0.60, 'F5'], [ 0.70, 'F8'],
  [ 0.77, 'G0'], [ 0.82, 'G2'], [ 0.89, 'G5'], [ 0.94, 'G8'], [ 1.00, 'K0'],
  [ 1.18, 'K2'], [ 1.38, 'K4'], [ 1.52, 'K5'], [ 1.72, 'K7'], [ 1.88, 'M0'],
  [ 2.08, 'M1'], [ 2.28, 'M2'], [ 2.55, 'M3'], [ 2.85, 'M4'], [ 3.25, 'M5'],
  [ 3.70, 'M6']
];

// ACES-Filmic HDR-calibrated linear True-Color photosphere/corona ramp keyed to Gaia BP-RP.
// Calibrated to Harre & Heller (2021, Astron. Nachr., "Digital color codes of stars", PHOENIX/TLUSTY
// spectra convolved with CIE human colour-matching functions) & Neckel & Labs / Claret limb darkening:
// - O5V (bp=-0.32, ~40,000 K): #5b7bff | B5V (bp=-0.14, ~15,700 K): #6988ff | A0V (bp=0.00): #cadcff
// - G2V (bp=0.82, 5,772 K Sun): #ffede6 warm-white (matches applyCanonicalSun everywhere!)
// - K5V (bp=1.52, 4,400 K):     #ffb177 warm peach-orange
// - M2-M5.5V (bp=2.25-3.15):    #ffa153 / #ffa349 warm tangerine-orange (tuned for ACES: no lemon-butter blowout!)
// Radiances stay strictly below ACES desaturation knee (~1.2-2.1 linear) so limb darkening & hues remain rich.
const SPECTRAL_HDR_STOPS = [
  {
    bp: -0.32,
    swatch: '#5b7bff',
    cLow: [0.18, 0.30, 0.80], cMid: [0.46, 0.68, 1.56], cHigh: [0.84, 1.12, 2.05], cPeak: [1.38, 1.62, 2.35],
    cLimb: [0.32, 0.42, 0.64], cRim: [0.0, 0.0, 0.0],
    cCoronaInner: [0.42, 0.66, 1.48], cCoronaOuter: [0.18, 0.34, 0.92],
    cLoopA: [1.25, 0.10, 0.20], cLoopB: [2.8, 0.34, 0.56], cLoopHot: [3.8, 1.55, 1.95], cPlage: [1.1, 1.45, 2.2]
  },
  {
    bp: -0.14,
    swatch: '#6988ff',
    cLow: [0.24, 0.36, 0.78], cMid: [0.58, 0.78, 1.48], cHigh: [1.02, 1.24, 1.96], cPeak: [1.52, 1.72, 2.28],
    cLimb: [0.34, 0.44, 0.62], cRim: [0.0, 0.0, 0.0],
    cCoronaInner: [0.54, 0.74, 1.44], cCoronaOuter: [0.24, 0.40, 0.88],
    cLoopA: [1.25, 0.10, 0.20], cLoopB: [2.8, 0.34, 0.56], cLoopHot: [3.8, 1.55, 1.95], cPlage: [1.25, 1.55, 2.15]
  },
  {
    bp: 0.00,
    swatch: '#cadcff',
    cLow: [0.42, 0.50, 0.72], cMid: [0.92, 1.06, 1.42], cHigh: [1.40, 1.52, 1.86], cPeak: [1.85, 1.94, 2.18],
    cLimb: [0.38, 0.44, 0.56], cRim: [0.0, 0.0, 0.0],
    cCoronaInner: [0.76, 0.86, 1.18], cCoronaOuter: [0.40, 0.52, 0.82],
    cLoopA: [1.25, 0.10, 0.20], cLoopB: [2.8, 0.34, 0.56], cLoopHot: [3.8, 1.55, 1.95], cPlage: [1.55, 1.68, 2.0]
  },
  {
    bp: 0.32,
    swatch: '#e8f0ff',
    cLow: [0.52, 0.56, 0.66], cMid: [1.14, 1.18, 1.28], cHigh: [1.58, 1.62, 1.72], cPeak: [1.98, 2.02, 2.12],
    cLimb: [0.40, 0.40, 0.44], cRim: [0.0, 0.0, 0.0],
    cCoronaInner: [0.88, 0.92, 1.06], cCoronaOuter: [0.52, 0.60, 0.80],
    cLoopA: [1.25, 0.10, 0.20], cLoopB: [2.8, 0.34, 0.56], cLoopHot: [3.8, 1.55, 1.95], cPlage: [1.75, 1.80, 1.95]
  },
  {
    bp: 0.60,
    swatch: '#fff6ee',
    cLow: [0.54, 0.44, 0.34], cMid: [1.20, 1.14, 1.06], cHigh: [1.64, 1.58, 1.52], cPeak: [2.04, 2.00, 1.94],
    cLimb: [0.42, 0.32, 0.22], cRim: [0.0, 0.0, 0.0],
    cCoronaInner: [0.96, 0.94, 0.92], cCoronaOuter: [0.60, 0.70, 0.86],
    cLoopA: [1.25, 0.10, 0.20], cLoopB: [2.8, 0.34, 0.56], cLoopHot: [3.8, 1.55, 1.95], cPlage: [1.95, 1.88, 1.78]
  },
  {
    bp: 0.82,
    swatch: '#ffede6',
    cLow: [0.46, 0.30, 0.18], cMid: [1.18, 1.06, 0.94], cHigh: [1.62, 1.54, 1.44], cPeak: [2.02, 1.96, 1.88],
    cLimb: [0.38, 0.24, 0.14], cRim: [0.0, 0.0, 0.0],
    cCoronaInner: [1.00, 0.97, 0.92], cCoronaOuter: [0.66, 0.76, 0.92],
    cLoopA: [1.25, 0.10, 0.20], cLoopB: [2.8, 0.34, 0.56], cLoopHot: [3.8, 1.55, 1.95], cPlage: [1.95, 1.82, 1.65]
  },
  {
    bp: 1.22,
    swatch: '#ffd2a6',
    cLow: [0.38, 0.19, 0.075], cMid: [1.16, 0.76, 0.38], cHigh: [1.66, 1.22, 0.72], cPeak: [2.08, 1.68, 1.18],
    cLimb: [0.36, 0.18, 0.068], cRim: [0.0, 0.0, 0.0],
    cCoronaInner: [1.00, 0.80, 0.54], cCoronaOuter: [0.56, 0.44, 0.32],
    cLoopA: [1.25, 0.10, 0.20], cLoopB: [2.8, 0.34, 0.56], cLoopHot: [3.8, 1.55, 1.95], cPlage: [1.85, 1.38, 0.86]
  },
  {
    bp: 1.72,
    swatch: '#ffb177',
    cLow: [0.30, 0.11, 0.026], cMid: [1.14, 0.50, 0.135], cHigh: [1.68, 0.86, 0.28], cPeak: [2.10, 1.28, 0.56],
    cLimb: [0.34, 0.12, 0.028], cRim: [0.0, 0.0, 0.0],
    cCoronaInner: [1.00, 0.68, 0.38], cCoronaOuter: [0.56, 0.32, 0.18],
    cLoopA: [1.25, 0.10, 0.20], cLoopB: [2.8, 0.34, 0.56], cLoopHot: [3.8, 1.55, 1.95], cPlage: [1.80, 0.96, 0.36]
  },
  {
    bp: 2.25,
    swatch: '#ffa153',
    cLow: [0.22, 0.062, 0.011], cMid: [1.08, 0.34, 0.058], cHigh: [1.64, 0.62, 0.125], cPeak: [2.04, 0.96, 0.26],
    cLimb: [0.32, 0.082, 0.015], cRim: [0.0, 0.0, 0.0],
    cCoronaInner: [1.00, 0.62, 0.32], cCoronaOuter: [0.58, 0.26, 0.12],
    cLoopA: [1.25, 0.10, 0.20], cLoopB: [2.8, 0.34, 0.56], cLoopHot: [3.8, 1.55, 1.95], cPlage: [1.75, 0.72, 0.20]
  },
  {
    bp: 3.15,
    swatch: '#ffa349',
    cLow: [0.20, 0.052, 0.009], cMid: [1.08, 0.32, 0.050], cHigh: [1.66, 0.60, 0.115], cPeak: [2.06, 0.94, 0.24],
    cLimb: [0.30, 0.072, 0.012], cRim: [0.0, 0.0, 0.0],
    cCoronaInner: [1.00, 0.74, 0.52], cCoronaOuter: [0.72, 0.38, 0.22],
    cLoopA: [1.25, 0.10, 0.20], cLoopB: [2.8, 0.34, 0.56], cLoopHot: [3.8, 1.55, 1.95], cPlage: [1.75, 0.68, 0.18]
  }
];

function lerpRgb3(a, b, t) {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}

function hexToRgb3(hex) {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function lerpHex(h0, h1, t) {
  const a = hexToRgb3(h0), b = hexToRgb3(h1);
  const to = v => clamp(round(v), 0, 255).toString(16).padStart(2, '0');
  return '#' + to(a[0] + (b[0] - a[0]) * t) + to(a[1] + (b[1] - a[1]) * t) + to(a[2] + (b[2] - a[2]) * t);
}

function lookupTeffBc(bpRp) {
  const bp = Number.isFinite(bpRp) ? bpRp : 0.90;
  if (bp <= PM_TEMP_STOPS[0][0]) return [PM_TEMP_STOPS[0][1], PM_TEMP_STOPS[0][2]];
  for (let i = 0; i < PM_TEMP_STOPS.length - 1; i++) {
    const [b0, t0, c0] = PM_TEMP_STOPS[i];
    const [b1, t1, c1] = PM_TEMP_STOPS[i + 1];
    if (bp <= b1) {
      const f = (bp - b0) / (b1 - b0);
      return [t0 + (t1 - t0) * f, c0 + (c1 - c0) * f];
    }
  }
  const last = PM_TEMP_STOPS[PM_TEMP_STOPS.length - 1];
  return [last[1], last[2]];
}

function lookupSpectralSubtype(bpRp) {
  const bp = Number.isFinite(bpRp) ? bpRp : 0.90;
  let best = SPECTRAL_SUBTYPES[0][1];
  let bestD = Infinity;
  for (let i = 0; i < SPECTRAL_SUBTYPES.length; i++) {
    const d = abs(bp - SPECTRAL_SUBTYPES[i][0]);
    if (d < bestD) { bestD = d; best = SPECTRAL_SUBTYPES[i][1]; }
  }
  return best;
}

export function sampleSpectralRamp(bpRp) {
  const bp = clamp(Number.isFinite(bpRp) ? bpRp : 0.90, SPECTRAL_HDR_STOPS[0].bp, SPECTRAL_HDR_STOPS[SPECTRAL_HDR_STOPS.length - 1].bp);
  let s0 = SPECTRAL_HDR_STOPS[0], s1 = SPECTRAL_HDR_STOPS[0], f = 0;
  for (let i = 0; i < SPECTRAL_HDR_STOPS.length - 1; i++) {
    if (bp <= SPECTRAL_HDR_STOPS[i + 1].bp) {
      s0 = SPECTRAL_HDR_STOPS[i];
      s1 = SPECTRAL_HDR_STOPS[i + 1];
      f = (bp - s0.bp) / (s1.bp - s0.bp || 1e-6);
      break;
    }
  }
  const out = { swatch: lerpHex(s0.swatch, s1.swatch, f) };
  for (const k of ['cLow', 'cMid', 'cHigh', 'cPeak', 'cLimb', 'cRim', 'cCoronaInner', 'cCoronaOuter', 'cLoopA', 'cLoopB', 'cLoopHot', 'cPlage']) {
    out[k] = lerpRgb3(s0[k], s1[k], f);
  }
  return out;
}

/** Convert Gaia BP-RP colour index to a single Harre & Heller calibrated sRGB hex swatch. */
export function bpRpToHex(bpRp) {
  return sampleSpectralRamp(bpRp).swatch;
}

/**
 * Single authoritative estimator for apparent spectral class, temperature, bolometric-corrected
 * radius (R / R_sun), luminosity class, plain-language category, swatch hex, and visual framing
 * scale. Shared by 3D star shaders, camera scale framing, the top-left scale badge, and Data tab.
 */
export function estimateStarPhysics(rc, { bpRpOverride = null, absGOverride = undefined } = {}) {
  const raw = rc?.raw || rc || {};
  const st = rc?.stageType || raw.stageType || '';
  const isHome = !!(raw.isHome || rc?.isHome || st === 'solar-home');
  const bp = Number.isFinite(bpRpOverride) ? bpRpOverride
    : (Number.isFinite(raw.bp_rp) ? raw.bp_rp : (Number.isFinite(rc?.bp_rp) ? rc.bp_rp : 0.90));
  const ramp = sampleSpectralRamp(bp);

  if (isHome) {
    return {
      bpRp: 0.82,
      teff: 5772,
      bcG: 0.06,
      absG: 4.67,
      rSun: 1.0,
      sizeKnown: true,
      sizeNote: 'exact solar reference',
      spectral: 'G2',
      lumClass: 'V',
      archKey: 'solar-g',
      category: 'Sun-like Star',
      fullCategory: 'G2V · Our Sun',
      swatchHex: sampleSpectralRamp(0.82).swatch,
      radiusMul: 1.0,
      camZoom: 1.0,
      giantness: 0.0
    };
  }

  const [teffRaw, bcG] = lookupTeffBc(bp);
  const teff = round(teffRaw / 10) * 10;
  const spectral = lookupSpectralSubtype(bp);
  const reg = String(raw.lmc_smc_region || '').toUpperCase();
  const distUncertain = !!raw.distUncertain || !!rc?.distUncertain;
  const candidateMg = (absGOverride !== undefined && absGOverride !== null) ? absGOverride
    : (absGOverride === null ? null : raw.abs_g);
  const hasMg = !distUncertain && Number.isFinite(candidateMg);
  const absG = hasMg ? candidateMg : null;

  let rSun = null;
  let sizeKnown = false;
  if (hasMg) {
    const mBol = absG + bcG;
    const lum = pow(10, 0.4 * (4.74 - mBol));
    const r = sqrt(max(1e-8, lum)) * pow(5772 / teffRaw, 2);
    if (Number.isFinite(r)) {
      rSun = clamp(r, 0.006, 600);
      sizeKnown = true;
    }
  }

  const colourWord = bp < -0.05 ? 'Hot Blue'
    : bp < 0.22 ? 'Blue-White'
    : bp < 0.45 ? 'White'
    : bp < 0.68 ? 'Yellow-White'
    : bp < 0.96 ? 'Yellow'
    : bp < 1.38 ? 'Gold-Orange'
    : bp < 1.85 ? 'Orange'
    : bp < 2.65 ? 'Red-Orange'
    : 'Deep-Red';

  let lumClass = '';
  let category = `${colourWord} Star`;
  let archKey = bp < -0.05 ? 'blue-rapid'
    : bp < 0.28 ? 'white-a'
    : bp < 0.68 ? 'yellow-white-f'
    : bp < 0.98 ? 'solar-g'
    : 'orange-k';
  let sizeNote = 'apparent BP-RP · not dust-corrected';

  if (sizeKnown) {
    if (absG > 8.2 && bp < 1.55) {
      lumClass = 'WD';
      category = 'White Dwarf';
      archKey = 'white-dwarf';
    } else if (absG >= 7.2 && bp >= 1.72 && rSun < 0.78) {
      lumClass = 'V';
      category = 'Red Dwarf';
      archKey = 'red-dwarf-m';
    } else if ((rSun >= 20 && absG < -1.0) || (absG < -1.8 && rSun >= 12)) {
      lumClass = 'Ib';
      if (bp < 0.0) { category = 'Blue Supergiant'; archKey = 'blue-supergiant'; }
      else if (bp < 0.45) { category = 'Blue-White Supergiant'; archKey = 'blue-supergiant'; }
      else if (bp < 0.68) { category = 'Yellow-White Supergiant'; archKey = 'yellow-white-f'; }
      else if (bp < 0.98) { category = 'Yellow Supergiant'; archKey = 'solar-g'; }
      else if (bp < 1.55) { category = 'Orange Supergiant'; archKey = 'red-supergiant'; }
      else if (bp >= 2.85 && absG < 1.5) { category = 'Deep-Red Carbon Giant'; archKey = 'carbon-star'; lumClass = 'II'; }
      else { category = 'Red Supergiant'; archKey = 'red-supergiant'; }
    } else if (rSun >= 4.5 || (absG < 2.2 && bp >= 1.10 && rSun >= 3.8)) {
      lumClass = 'III';
      if (bp < 0.0) { category = 'Blue Giant'; archKey = 'blue-supergiant'; }
      else if (bp < 0.45) { category = 'Blue-White Giant'; archKey = 'blue-supergiant'; }
      else if (bp < 0.68) { category = 'Yellow-White Giant'; archKey = 'yellow-white-f'; }
      else if (bp < 0.98) { category = 'Yellow Giant'; archKey = 'solar-g'; }
      else if (bp < 1.65) { category = 'Orange Giant'; archKey = 'red-giant'; }
      else if (bp >= 2.85 && absG < 3.0) { category = 'Deep-Red Giant'; archKey = 'carbon-star'; }
      else { category = 'Red Giant'; archKey = 'red-giant'; }
    } else if (rSun >= 2.0 && bp >= 0.65) {
      lumClass = 'IV';
      category = bp >= 1.25 ? 'Orange Subgiant' : 'Yellow Subgiant';
      archKey = bp >= 1.00 ? 'orange-k' : 'solar-g';
    } else {
      lumClass = 'V';
      if (bp < -0.05) { category = 'Hot Blue Star'; archKey = 'blue-rapid'; }
      else if (bp < 0.28) { category = 'Blue-White Star'; archKey = 'white-a'; }
      else if (bp < 0.68) { category = 'Yellow-White Star'; archKey = 'yellow-white-f'; }
      else if (bp < 0.98) { category = 'Sun-like Star'; archKey = 'solar-g'; }
      else if (bp < 1.75) { category = 'Orange Dwarf'; archKey = 'orange-k'; }
      else if (rSun < 0.85) { category = 'Red Dwarf'; archKey = 'red-dwarf-m'; }
      else { category = 'Red-Orange Star'; archKey = 'orange-k'; }
    }
  } else {
    sizeNote = reg === 'LMC' ? 'LMC footprint · parallax neg.'
      : reg === 'SMC' ? 'SMC footprint · parallax neg.'
      : raw.has_acc ? 'Accel. solution · not dust-corrected'
      : (raw.parallax == null || !Number.isFinite(raw.parallax)) ? 'No 5-param parallax · not dust-corrected'
      : 'Weak/non-pos. parallax · not dust-corrected';
  }

  const fullCategory = lumClass === 'WD'
    ? 'White Dwarf'
    : (lumClass ? `${spectral} ${category} (${lumClass})` : `${spectral} ${category}`);

  // Smooth, monotonic log10(R/Rsun) -> visual scale progression across 0.01 .. 300 R_sun
  // (~5.3x apparent diameter jump from tiny White Dwarf to towering Supergiant, zero hard cliffs).
  let radiusMul = 1.0;
  let camZoom = 1.0;
  let giantness = 0.0;
  if (sizeKnown) {
    const lr = Math.log10(clamp(rSun, 0.008, 300)); // -2.10 .. +2.48 (0.0 = Sun)
    if (lr >= 0) {
      const t = clamp(lr / 2.0, 0, 1); // 1 -> 100 R_sun
      const te = pow(t, 0.78);
      radiusMul = lerp(1.00, 1.38, te);
      camZoom = lerp(1.00, 0.66, te);
      giantness = smoothstep(0.45, 1.70, lr); // 2.8 -> 50 R_sun
    } else {
      const t = clamp(-lr / 2.0, 0, 1); // 1 -> 0.01 R_sun
      const te = pow(t, 0.72);
      radiusMul = lerp(1.00, 0.56, te);
      camZoom = lerp(1.00, 1.62, te);
    }
  }

  return {
    bpRp: bp,
    teff,
    bcG,
    absG,
    rSun,
    sizeKnown,
    sizeNote,
    spectral,
    lumClass,
    archKey,
    category,
    fullCategory,
    swatchHex: ramp.swatch,
    radiusMul,
    camZoom,
    giantness
  };
}

/** Deterministically classify any Gaia DR4 case into a cohesive, continuous star profile. */
export function classifyStarProfile(rc, {
  isCompanion = false,
  bpRpOverride = null,
  absGOverride = undefined,
  forceArchetype = null,
  frontBiasedSpots = false,
  customSpots = null,
  seedSalt = 0
} = {}) {
  const raw = rc?.raw || rc || {};
  const idStr = String(raw.source_id || raw.id || rc?.id || '0');
  const seed = (hashString(idStr) ^ Math.imul((seedSalt + (isCompanion ? 7919 : 0)) | 0, 2654435761)) >>> 0;
  const rand = random(seed);

  const st = rc?.stageType || raw.stageType || '';
  const flags = String(raw.triage_flags || '').toUpperCase() + ' ' + String(raw.gaia_and_vsx_flags || '').toUpperCase();
  const explicit = forceArchetype || (isCompanion ? raw.companionArchetype : raw.starArchetype);
  const phys = estimateStarPhysics(rc, { bpRpOverride, absGOverride });
  const bp = phys.bpRp;
  const mg = phys.absG;

  if (explicit && !STAR_ARCHETYPES[explicit] && !warnedArchetypes.has(explicit)) {
    warnedArchetypes.add(explicit);
    console.warn(`[saltkit/stellar] Unknown star archetype "${explicit}". Valid keys: ${ARCHETYPE_NAMES.join(', ')}`);
  }
  let archKey = explicit && STAR_ARCHETYPES[explicit] ? explicit : phys.archKey;
  if (!explicit && !isCompanion) {
    if (st === 'white-dwarf-debris') archKey = 'white-dwarf';
    else if (st === 'starspot-rotation' || flags.includes('RS_CVN')) {
      if (phys.lumClass === 'V' || phys.lumClass === 'IV' || !phys.sizeKnown) archKey = 'spotted-active';
    }
  }

  const base = STAR_ARCHETYPES[archKey];
  const isCarbon = archKey === 'carbon-star';
  const ramp = isCarbon
    ? {
        ...sampleSpectralRamp(3.15),
        cLow: [0.09, 0.008, 0.004], cMid: [0.84, 0.068, 0.014], cHigh: [1.38, 0.20, 0.038], cPeak: [1.82, 0.44, 0.10],
        cLimb: [0.22, 0.022, 0.008], cRim: [0.0, 0.0, 0.0],
        cCoronaInner: [0.92, 0.24, 0.08], cCoronaOuter: [0.46, 0.08, 0.03]
      }
    : sampleSpectralRamp(bp);
  // Subtle +/-3% temperature nuance so neighbours feel organic without contradicting measured BP-RP.
  const jitter = (rand() - 0.5) * 0.06;
  const shiftCol = (rgb) => {
    const r = clamp(rgb[0] * (1 + jitter * 0.7), 0, 12);
    const g = clamp(rgb[1] * (1 + jitter * 0.15), 0, 12);
    const b = clamp(rgb[2] * (1 - jitter * 0.7), 0, 12);
    return new T.Color(r, g, b);
  };

  // Smooth, physically consistent morphology from (Teff, R/R_sun, luminosity class) - zero random
  // giant/dwarf flips and zero giant bloating when parallax/radius is uncertain!
  const isWD = archKey === 'white-dwarf' || phys.lumClass === 'WD';
  const radiative = isWD ? 0.92 : smoothstep(5900, 8600, phys.teff) * 0.88;
  const coolFactor = 1.0 - radiative * 0.86;
  const giantMix = (!phys.sizeKnown || isWD)
    ? 0.0
    : clamp(smoothstep(2.0, 22.0, phys.rSun) * 0.96 * coolFactor + (phys.lumClass === 'V' && bp >= 1.8 ? 0.06 : 0.0), 0, 1.0);
  // Real granules scale as T/g: tiny on main-sequence dwarfs (~1,000 km on the Sun), huge on red supergiants.
  const granuleScale = isWD ? 2.15
    : lerp(lerp(1.48, 1.88, radiative), 0.24, giantMix) * (0.94 + rand() * 0.12);
  const bulgeAmp = (!phys.sizeKnown || isWD)
    ? 0.0
    : clamp(smoothstep(3.2, 32.0, phys.rSun) * 0.044 * coolFactor + (bp < 0.25 && phys.rSun >= 12 ? 0.004 : 0.0), 0, 0.048);
  const bulgeFreq = lerp(1.1, 0.18, giantMix);
  const isRedDwarf = phys.lumClass === 'V' && bp >= 1.72 && (phys.rSun ?? 1) < 0.85;
  const isSpotted = archKey === 'spotted-active' || isRedDwarf;
  const spotCountBase = isWD ? 1 : radiative > 0.55 ? 1 : isSpotted ? 11 : lerp(8, 5, giantMix);
  const spotCount = clamp(round(spotCountBase * (0.85 + rand() * 0.30)), 0, 12);
  const spotSizeMul = (isWD ? 0.40 : isSpotted ? 1.55 : lerp(0.95, 1.78, giantMix)) * (0.90 + rand() * 0.20);
  const spotActivity = (isWD ? 0.04 : radiative > 0.55 ? 0.06 : isSpotted ? 1.32 : lerp(0.85, 0.58, giantMix)) * (0.88 + rand() * 0.24);
  const spots = buildStarspotArray(seed ^ 0x9e3779b9, spotCount, {
    sizeMul: spotSizeMul,
    polar: isSpotted || base.spotPolar,
    frontBiased: frontBiasedSpots,
    custom: customSpots
  });

  // Hot O/B/A stars spin rapidly (subtle gravity darkening & equatorial oblateness); Be stages boost it.
  const forceRapidOblate = !isCompanion && (st === 'be-star-envelope' || st === 'known-emission-star');
  const hotSpin = isWD ? 0.0 : smoothstep(7200, 14000, phys.teff);
  const oblateXZ = forceRapidOblate ? max(1.13 + rand() * 0.03, base.oblateXZ) : lerp(1.0, 1.045, hotSpin);
  const oblateY = forceRapidOblate ? min(0.88 - rand() * 0.02, base.oblateY) : lerp(1.0, 0.96, hotSpin);
  const gravityDark = forceRapidOblate ? 0.72 : lerp(0.0, 0.44, hotSpin);
  // Linsky-Haisch dividing line (~K1-K2 III, Teff < 4,800 K, BP-RP >= 1.25): cool giants/supergiants
  // lack hot solar-like coronal magnetic loops (even when rSun is 4.5-11 R_sun and giantMix < 0.45!).
  const isEvolvedGiant = phys.lumClass === 'III' || phys.lumClass === 'II' || phys.lumClass === 'Ib' || phys.lumClass === 'Ia';
  const isCoolGiant = giantMix > 0.45 || isCarbon || (isEvolvedGiant && phys.teff < 4800 && bp >= 1.25);
  const isNoCorona = isWD || radiative > 0.55 || isCoolGiant;
  const isActiveFlare = !isCoolGiant && (archKey === 'red-dwarf-m' || archKey === 'spotted-active' || isRedDwarf);
  const loopSet = isCoolGiant ? 'giant' : isActiveFlare ? 'active' : 'solar';
  // True Color (broadband visible): optically thin prominences & spicules are drowned out (~10^-3..10^-6 of photosphere).
  const loopIntensity = 0.0;
  const loopHeight = isActiveFlare ? 1.12 : 0.98;
  const spiculeIntensity = 0.0;
  // Narrowband H-alpha (656.3 nm) chromosphere filter intensities (toggled explicitly by the user).
  const halphaLoopIntensity = isNoCorona ? 0.0 : isActiveFlare ? 2.05 : lerp(1.18, 1.45, clamp((bp - 0.55) / 0.85, 0, 1));
  const halphaSpiculeIntensity = isNoCorona ? 0.0 : isActiveFlare ? 0.78 : 0.68;
  // Coronagraph regime: 2=Sun/FGK helmet streamers, 3=Active M dwarf + CME, 4=Cool giant dust, 5=O/B/A wind, 6=WD
  const coronaRegime = isWD ? 6 : isCoolGiant ? 4 : radiative > 0.55 ? 5 : isActiveFlare ? 3 : 2;
  // In True Color, corona is strictly a subtle silky optical glare (NO spiky eclipse streamers!).
  const coronaIntensity = isWD ? 0.24 : isCoolGiant ? 0.30 : radiative > 0.55 ? 0.34 : lerp(0.30, 0.38, clamp((1.2 - bp) / 1.0, 0, 1));
  const coronaScale = isWD ? 0.92 : lerp(1.0, 1.14, phys.giantness);
  const diffraction = isWD ? 0.22 : (radiative * 0.07 + (phys.sizeKnown && phys.rSun >= 12 && radiative > 0.5 ? 0.05 : 0.0));
  const outerGlow = isWD ? 0.14 : lerp(0.06, 0.11, max(radiative * 0.7, phys.giantness * 0.5));
  const flowSpeed = isWD ? 1.35 : lerp(lerp(0.68, 0.96, radiative), 0.22, giantMix);
  const rotSpeed = (isWD ? 0.10 : lerp(lerp(0.055, 0.10, radiative), 0.028, giantMix)) * (0.85 + rand() * 0.28);
  const contrast = isWD ? 0.52 : lerp(lerp(0.86, 0.48, radiative), 1.18, giantMix);
  const intensity = isWD ? 0.94 : lerp(0.90, 0.88, giantMix);
  const radiusMul = isCompanion ? base.radiusMul : phys.radiusMul;

  return {
    archetype: archKey,
    label: phys.fullCategory,
    physics: phys,
    seed,
    rand,
    bp_rp: bp,
    abs_g: mg,
    noiseOffset: new T.Vector3(rand() * 3.0, rand() * 3.0, rand() * 3.0),
    cLow: shiftCol(ramp.cLow),
    cMid: shiftCol(ramp.cMid),
    cHigh: shiftCol(ramp.cHigh),
    cPeak: shiftCol(ramp.cPeak),
    cLimb: shiftCol(ramp.cLimb),
    cRim: shiftCol(ramp.cRim),
    cPoleTint: new T.Color(...base.cPoleTint),
    cEqTint: new T.Color(...base.cEqTint),
    cCoronaInner: shiftCol(ramp.cCoronaInner),
    cCoronaOuter: shiftCol(ramp.cCoronaOuter),
    cLoopA: shiftCol(ramp.cLoopA),
    cLoopB: shiftCol(ramp.cLoopB),
    cLoopHot: shiftCol(ramp.cLoopHot),
    cPlage: shiftCol(ramp.cPlage),
    cFlare: new T.Color(...base.cFlare),
    granuleScale,
    giantMix,
    radiative,
    contrast,
    flowSpeed,
    oblateXZ,
    oblateY,
    gravityDark,
    bulgeAmp,
    bulgeFreq,
    spotActivity,
    spots,
    loopSet,
    loopIntensity,
    loopHeight,
    spiculeIntensity,
    halphaLoopIntensity,
    halphaSpiculeIntensity,
    coronaRegime,
    isCoolGiant,
    isActiveFlare,
    coronaIntensity,
    coronaScale,
    diffraction,
    outerGlow,
    radiusMul,
    camZoom: phys.camZoom,
    rotSpeed,
    intensity,
    // Backwards-compatible palette aliases for stage dust/disk tinting
    mid: new T.Color(clamp(ramp.cMid[0] * 0.65, 0, 1), clamp(ramp.cMid[1] * 0.65, 0, 1), clamp(ramp.cMid[2] * 0.65, 0, 1)),
    hot: new T.Color(clamp(ramp.cHigh[0] * 0.55, 0, 1), clamp(ramp.cHigh[1] * 0.55, 0, 1), clamp(ramp.cHigh[2] * 0.55, 0, 1)),
    rim: new T.Color(clamp(ramp.cRim[0] * 0.65, 0, 1), clamp(ramp.cRim[1] * 0.65, 0, 1), clamp(ramp.cRim[2] * 0.65, 0, 1)),
    corona: new T.Color(clamp(ramp.cCoronaInner[0] * 0.65, 0, 1), clamp(ramp.cCoronaInner[1] * 0.65, 0, 1), clamp(ramp.cCoronaInner[2] * 0.65, 0, 1))
  };
}

// ---------------------------------------------------------------------------
// 3. GLSL Shaders (Shared Deform + Voronoi Photosphere + 3D Corona + Loops)
// ---------------------------------------------------------------------------

const GLSL_DEFORM = /* glsl */ `
uniform highp sampler3D uField;
uniform float uTime;
uniform float uFlowSpeed;
uniform float uFieldFreq;
uniform vec3 uNoiseOffset;
uniform float uOblateXZ;
uniform float uOblateY;
uniform float uBulgeAmp;
uniform float uBulgeFreq;
uniform float uPulseAmp;
uniform float uPulsePhase;
uniform float uPulseNonRad;
uniform float uTidalAmp;
uniform vec3 uTidalDir;

vec3 deformStar(vec3 n, out float cellLift) {
  float r = 1.0;
  cellLift = 0.5;

  // Giant boiling convective lobes (broad, smooth ESO VLTI Betelgeuse domes, zero popcorn knobbiness).
  if (uBulgeAmp > 0.0005) {
    vec3 drift = vec3(0.0045, -0.0032, 0.0028) * (uTime * uFlowSpeed);
    vec4 cBig = textureLod(uField, n * (uBulgeFreq * uFieldFreq) + uNoiseOffset + drift, 1.0);
    vec4 cBroad = textureLod(uField, n.yzx * (uBulgeFreq * 0.62 * uFieldFreq) + uNoiseOffset * 0.7 - drift.yzx, 1.0);
    float swell = (cBroad.r - 0.5) * 1.15 + (cBig.g - 0.5) * 0.78 + (smoothstep(0.08, 0.85, cBig.a) - 0.48) * 0.45;
    r += swell * uBulgeAmp;
    cellLift = clamp(0.5 + swell * 0.65, 0.0, 1.0);
  }

  // Radial + optional non-radial (quadrupole Y_2^2 + Y_2^0) stellar pulsation.
  if (uPulseAmp > 0.0005) {
    float radP = sin(uPulsePhase);
    float nr = 0.0;
    if (uPulseNonRad > 0.001) {
      float y20 = 0.5 * (3.0 * n.y * n.y - 1.0);
      float y22 = (n.x * n.x - n.z * n.z);
      nr = (y20 * sin(uPulsePhase * 1.5) + y22 * cos(uPulsePhase * 2.0)) * uPulseNonRad;
    }
    r *= 1.0 + uPulseAmp * radP + nr;
  }

  // Tidal Roche-lobe teardrop elongation pointing toward the companion star (L1 nose).
  if (uTidalAmp > 0.0005) {
    float cd = dot(n, normalize(uTidalDir));
    float toward = max(cd, 0.0);
    float away = max(-cd, 0.0);
    float nose = pow(toward, 3.6) * 0.82 + pow(toward, 1.8) * 0.18;
    float back = pow(away, 2.2) * 0.28;
    float waist = (1.0 - cd * cd) * 0.14;
    r += uTidalAmp * (nose + back - waist);
  }

  vec3 p = n * r;
  p.xz *= uOblateXZ;
  p.y *= uOblateY;
  return p;
}
`;

const BODY_VS = /* @__PURE__ */ (() => /* glsl */ `
${GLSL_DEFORM}
varying vec3 vUnitDir;
varying vec3 vLocalPos;
varying vec3 vLocalNormal;
varying vec3 vWorldNormal;
varying float vCellLift;

void main() {
  vec3 n = normalize(position);
  float lift = 0.5;
  vec3 p = deformStar(n, lift);
  vCellLift = lift;
  vUnitDir = n;
  vLocalPos = p;

  vec3 ln;
  if (uBulgeAmp > 0.0005 || uTidalAmp > 0.0005 || uPulseNonRad > 0.001) {
    vec3 up = abs(n.y) < 0.92 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0);
    vec3 t1 = normalize(cross(up, n));
    vec3 t2 = cross(n, t1);
    float eps = 0.018;
    float dummy;
    vec3 p1 = deformStar(normalize(n + t1 * eps), dummy);
    vec3 p2 = deformStar(normalize(n + t2 * eps), dummy);
    ln = normalize(cross(p1 - p, p2 - p));
    if (dot(ln, n) < 0.0) ln = -ln;
  } else {
    ln = normalize(vec3(n.x / max(0.01, uOblateXZ), n.y / max(0.01, uOblateY), n.z / max(0.01, uOblateXZ)));
  }

  vLocalNormal = ln;
  vWorldNormal = normalize(mat3(modelMatrix) * ln);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
}
`)();

const BODY_FS = /* glsl */ `
uniform highp sampler3D uField;
uniform vec3 uEye;
uniform float uTime;
uniform float uFlowSpeed;
uniform float uFieldFreq;
uniform vec3 uNoiseOffset;
uniform float uGranuleScale;
uniform float uGiantMix;
uniform float uRadiative;
uniform float uContrast;
uniform float uIntensity;
uniform float uBaseIntensity;
uniform float uGravityDark;
uniform float uTempShift;
uniform float uSpotActivity;
uniform vec4 uSpots[12];
uniform vec3 uFlareDir;
uniform float uFlareStrength;
uniform float uFlareWave;
uniform vec3 uHotspotDir;
uniform float uHotspotStrength;
uniform vec3 uSecondaryDir;
uniform vec3 uSecondaryTint;
uniform vec3 uTransmitTint;
uniform vec3 uPoleTint;
uniform vec3 uEqTint;
uniform vec3 uColorLow;
uniform vec3 uColorMid;
uniform vec3 uColorHigh;
uniform vec3 uColorPeak;
uniform vec3 uColorLimb;
uniform vec3 uColorRim;
uniform vec3 uColorPlage;
uniform vec3 uColorFlare;
uniform float uFilterMode;
uniform bool uLean;

varying vec3 vUnitDir;
varying vec3 vLocalPos;
varying vec3 vLocalNormal;
varying vec3 vWorldNormal;
varying float vCellLift;

float stellarProfile(float offset) { return exp(-offset * offset); }

void main() {
  // Coronagraph mode: keep body opaque matte near-black for zero HDR bloom bleed across the occulter rim
  // (while keeping child corona & loops visible and rotated with body).
  if (uFilterMode > 1.5) {
    gl_FragColor = vec4(0.0005, 0.0007, 0.0014, 1.0);
    return;
  }
  bool isHa = uFilterMode > 0.5;
  vec3 n = normalize(vUnitDir);
  vec3 ln = normalize(vLocalNormal);
  vec3 vd = normalize(uEye - vLocalPos);
  float mu = clamp(dot(ln, vd), 0.0, 1.0);

  float t = uTime * uFlowSpeed;
  float freq = uFieldFreq * uGranuleScale;
  vec3 p = n * freq + uNoiseOffset;
  vec3 drift = vec3(0.0081, -0.0052, 0.0047) * t;

  // 5-octave domain-warped 3D Voronoi convection (mipmapped, zero aliasing, razor sharp).
  vec4 a = texture(uField, p.yzx * 0.84 + drift);
  vec3 warp = a.rgb - 0.5;
  vec4 b = texture(uField, p.zxy * 2.53 + warp * 0.45 - drift.yzx);
  vec3 deep = p + warp * 0.032 + (b.rgb - 0.5) * 0.022;
  vec4 c0 = texture(uField, deep * 6.87 + drift.yzx * 1.8);
  vec3 flow = (b.brg - 0.5) * 0.44 + (c0.rgb - 0.5) * 0.29;
  vec4 cells = texture(uField, deep.yzx * 21.5 + flow - drift * 2.1);
  vec4 fine = texture(uField, p.zxy * 66.0 + flow.zxy + (cells.rgb - 0.5) * 0.32 + drift.zxy * 3.1);
  float grit = 0.0;
  if (!uLean) {
    vec4 dust = texture(uField, p * 138.0 + (fine.gbr - 0.5) * 0.42 - drift * 3.4);
    grit = (dust.a - 0.43) * 0.09 + (dust.r - 0.5) * 0.20;
  }

  float heatSolar = 0.48
    + dot(warp, vec3(0.50, -0.18, 0.22))
    + 0.48 * (b.g - 0.5)
    + 0.44 * (c0.b - 0.5)
    + 0.14 * (b.a - 0.43)
    + 0.22 * (c0.a - 0.43)
    + 0.28 * (cells.a - 0.43)
    + 0.30 * (fine.a - 0.43)
    + grit;
  float knots = smoothstep(0.56, 0.82, fine.r) * smoothstep(0.46, 0.78, cells.g);
  float lanes = 1.0 - smoothstep(0.05, 0.25, cells.a);
  heatSolar += 0.36 * knots - 0.12 * lanes;

  // Giant boiling super-cell regime (CO5BOLD RSG models, Chiavassa et al.; VLTI/SPHERE images of Betelgeuse,
  // Antares, R Doradus): only a handful of very large convective cells across the disc, with smaller
  // sub-structure, all seen through an extended, partly opaque molecular atmosphere. So the giant regime is
  // built from smooth FBM channels; Voronoi (.a) only weakly shapes the big-cell borders, and the fine
  // 21.5x/66x granulation layers are faded out as uGiantMix -> 1 (they read as cracked crust otherwise).
  float heat = heatSolar;
  if (uGiantMix > 0.01) {
    float gSoft = smoothstep(0.55, 1.0, uGiantMix);
    float bigCell = mix(a.a * 0.42 + b.a * 0.24 + a.r * 0.34, a.r * 0.46 + b.g * 0.26 + a.a * 0.14 + b.a * 0.06, gSoft);
    float gCanyon = smoothstep(mix(0.02, 0.16, gSoft), mix(0.86, 0.92, gSoft), bigCell);
    float subCell = (c0.a - 0.44) * mix(0.20, 0.05, gSoft) + (cells.a - 0.44) * mix(0.12, 0.0, gSoft)
                  + (c0.r - 0.5) * 0.14 * gSoft + (b.g - 0.5) * mix(0.36, 0.22, gSoft);
    float heatGiant = mix(mix(0.10, 0.24, gSoft), 0.72, gCanyon) + subCell + (vCellLift - 0.5) * 0.22 + grit * mix(0.38, 0.08, gSoft);
    heatGiant += 0.18 * smoothstep(0.66, 0.92, c0.r) * gCanyon * (1.0 - 0.5 * gSoft);
    heat = mix(heatSolar, heatGiant, uGiantMix);
  }
  // Radiative hot-star envelope (O/B/A/WD): silky, fine subsurface-iron-convection shimmer (no heavy marbled blotches).
  if (uRadiative > 0.01) {
    float fineRipple = 0.52 + (c0.b - 0.5) * 0.26 + (cells.g - 0.5) * 0.22 + (fine.r - 0.5) * 0.20 + grit * 0.35;
    float macroWave = (a.r - 0.5) * 0.14 + (b.g - 0.5) * 0.14;
    float heatRad = fineRipple + macroWave + 0.12 * knots;
    heat = mix(heat, heatRad, uRadiative);
  }

  // Contrast centered around mid-photosphere + pulsation temperature shift.
  heat = 0.48 + (heat - 0.48) * uContrast + uTempShift * 0.28;

  // 12-slot bipolar/clustered starspots with fractal umbra, radial Evershed penumbra & light bridges.
  float spotDark = 0.0;
  float penMask = 0.0;
  float plage = 0.0;
  float bridge = 0.0;
  float act = clamp(uSpotActivity, 0.0, 1.65);
  if (act > 0.005) {
    vec3 qn = normalize(n + (b.rgb - 0.5) * 0.028 + (c0.bgr - 0.5) * 0.016 + (cells.rgb - 0.5) * 0.008);
    for (int i = 0; i < 12; i++) {
      float sr = uSpots[i].w;
      if (sr <= 0.001) continue;
      float slotVis = smoothstep(float(i) * 0.10 - 0.08, float(i) * 0.10 + 0.10, act);
      if (slotVis <= 0.002) continue;
      vec3 sc = uSpots[i].xyz;
      float cd = dot(qn, sc);
      if (cd < cos(sr * 2.6)) continue;
      float ang = acos(clamp(cd, -1.0, 1.0));
      float q = ang / sr;

      // Local radial Evershed fibril angle for crisp filamentary penumbrae.
      vec3 dvec = qn - sc * cd;
      vec3 refU = abs(sc.y) < 0.9 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0);
      vec3 tu = normalize(cross(refU, sc));
      vec3 tv = cross(sc, tu);
      float phi = atan(dot(dvec, tv), dot(dvec, tu));
      float fibrils = sin(phi * 28.0 + (c0.r - 0.5) * 7.5 + float(i) * 1.9) * 0.5 + 0.5;
      float fibrils2 = sin(phi * 52.0 - (cells.g - 0.5) * 9.0) * 0.5 + 0.5;
      float penStreak = 0.45 + 0.35 * fibrils + 0.20 * fibrils2;

      // Realistic white-light contrast: dark umbra (~10-18% photosphere), softer Evershed penumbra (~65-76%).
      float umbra = 1.0 - smoothstep(0.18, 0.46, q + (cells.a - 0.44) * 0.14);
      float pen = (1.0 - smoothstep(0.42, 1.12, q + (cells.a - 0.44) * 0.26 + (fibrils - 0.5) * 0.14)) * (1.0 - umbra * 0.88);

      // Rare, subtle granular light bridge (~20% of mega-spots only, never bright cat-eye/coffee-bean slashes!).
      float lb = 0.0;
      if (sr > 0.185 && mod(float(i) * 3.17, 5.0) < 1.0) {
        float slash = abs(dot(dvec, tu * cos(float(i) * 1.3) + tv * sin(float(i) * 1.3)) + (c0.g - 0.5) * sr * 0.38);
        lb = (1.0 - smoothstep(0.0, sr * 0.065, slash)) * umbra * (0.28 + 0.72 * cells.a * fine.r) * 0.55;
      }

      float localDark = clamp(umbra * 0.90 + pen * (0.44 - 0.18 * penStreak) - lb * 0.32, 0.0, 0.92) * slotVis;
      // Supergiants have no sunspot umbra/penumbra; their dark patches are broad cool downflow / dust-veiled regions.
      if (uGiantMix > 0.55) {
        float softDark = exp(-q * q * 0.9) * 0.46 * slotVis;
        localDark = mix(localDark, softDark, smoothstep(0.55, 0.95, uGiantMix));
      }
      spotDark = max(spotDark, localDark);
      penMask = max(penMask, pen * slotVis);
      bridge = max(bridge, lb * slotVis);

      float halo = stellarProfile((q - 1.32) / 0.56) * slotVis;
      plage += halo * (0.42 + 0.78 * c0.g) * (0.55 + 0.45 * cells.b);
    }
    spotDark = clamp(spotDark, 0.0, 0.93);
    plage *= clamp(act, 0.0, 1.25) * (0.36 + 0.88 * (1.0 - mu));
    heat += plage * 0.14;
  }

  heat = clamp(heat, 0.0, 1.28);

  // 4-stop HDR plasma blackbody ramp (keeps midtones vivid under ACES, only top knots blow white-hot!).
  vec3 c = mix(uColorLow, uColorMid, smoothstep(0.04, 0.52, heat));
  c = mix(c, uColorHigh, smoothstep(0.46, 0.88, heat));
  c += uColorPeak * smoothstep(0.79, 1.18, heat);

  // Pulsation cool/hot spectral shift (scalar intensity only in monochrome H-alpha narrowband).
  if (abs(uTempShift) > 0.005) {
    if (isHa) {
      c *= clamp(1.0 + uTempShift * 0.24, 0.72, 1.32);
    } else {
      vec3 warmBias = vec3(1.14, 0.78, 0.48);
      vec3 hotBias = vec3(0.92, 1.06, 1.28);
      c *= mix(vec3(1.0), uTempShift > 0.0 ? hotBias : warmBias, clamp(abs(uTempShift) * 0.65, 0.0, 0.65));
    }
  }

  // Apply dark fractal starspots (residual dim ember glow in umbra) + subtle rare light bridges + plage.
  c *= (1.0 - spotDark);
  c += uColorMid * bridge * 0.34;
  c += uColorPlage * plage * (1.0 - spotDark) * (0.24 + 0.68 * knots);

  // Soft dark velvety H-alpha (656.3 nm) absorption filaments across convective chromospheres (GONG/Lunt style).
  // Built from low-frequency warped zero-crossings so they read as broad organic ribbons, not thin ink scribbles.
  if (isHa && uRadiative < 0.55) {
    float filRidge = abs((a.g - 0.5) + (b.r - 0.5) * 0.28 + (c0.b - 0.5) * 0.06);
    float filPatch = smoothstep(0.55, 0.80, a.r + (b.b - 0.5) * 0.18) * smoothstep(-0.84, -0.34, -abs(n.y));
    float filMask = (1.0 - smoothstep(0.012, 0.068, filRidge)) * filPatch * (1.0 - spotDark) * (1.0 - smoothstep(0.28, 0.68, plage));
    c *= mix(vec3(1.0), vec3(0.32, 0.14, 0.16), filMask * 0.86);
  }

  // Localized jagged serpentine two-ribbon magnetic flare & subtle Moreton chromospheric ripple!
  if (uFlareStrength > 0.005) {
    vec3 fd = normalize(uFlareDir);
    float fCd = clamp(dot(n, fd), -1.0, 1.0);
    float fAng = acos(fCd);
    vec3 fRef = abs(fd.y) < 0.9 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0);
    vec3 fu = normalize(cross(fRef, fd));
    vec3 fv = cross(fd, fu);
    vec3 fp = n - fd * fCd;
    float ux = dot(fp, fu);
    float uy = dot(fp, fv);
    float bend = (c0.r - 0.5) * 0.085 + (cells.g - 0.5) * 0.035;
    float r1 = stellarProfile((uy - 0.026 - bend) / 0.013);
    float r2 = stellarProfile((uy + 0.026 - bend * 0.8) / 0.014);
    float span = stellarProfile(ux / 0.145);
    float knot = smoothstep(0.28, 0.78, cells.r * 0.6 + fine.g * 0.4);
    float ribbon = (r1 + r2 * 0.85) * span * (0.45 + 0.95 * knot);
    float glowHalo = stellarProfile(fAng / 0.16) * (0.35 + 0.65 * c0.b) * 0.28;
    float waveR = 0.08 + uFlareWave * 1.15;
    float wave = stellarProfile((fAng - waveR) / 0.032) * (1.0 - uFlareWave) * smoothstep(0.42, 0.82, c0.g);
    c += uColorFlare * (ribbon * 2.4 + glowHalo + wave * 0.35) * uFlareStrength;
  }

  // von Zeipel gravity darkening (bright incandescent poles, cooler equator; scalar only in H-alpha).
  if (uGravityDark > 0.005) {
    float pole = abs(n.y);
    float gFac = mix(1.0 - 0.42 * uGravityDark, 1.0 + 0.34 * uGravityDark, pow(pole, 1.15));
    vec3 gTint = isHa ? vec3(1.0) : mix(uEqTint, uPoleTint, smoothstep(0.08, 0.86, pole));
    c *= gFac * mix(vec3(1.0), gTint, uGravityDark * 0.85);
  }

  // Wavelength-dependent quadratic Claret-style limb darkening (blue drops faster than red; never brightens rim).
  float om = 1.0 - mu;
  vec3 ldFloor = clamp(uColorLimb, vec3(0.04), vec3(1.0));
  vec3 u1 = (vec3(1.0) - ldFloor) * 0.68;
  vec3 u2 = (vec3(1.0) - ldFloor) * 0.32;
  c *= clamp(vec3(1.0) - u1 * om - u2 * om * om, ldFloor, vec3(1.0));

  // Mutual illumination from a close binary companion + optional ballistic stream accretion hotspot.
  float secDiff = max(dot(normalize(vWorldNormal), normalize(uSecondaryDir)), 0.0);
  vec3 secCol = isHa ? vec3(1.0, 0.22, 0.28) * dot(uSecondaryTint, vec3(0.3, 0.6, 0.1)) : uSecondaryTint;
  c += secCol * pow(secDiff, 1.9) * 0.36;
  if (uHotspotStrength > 0.005) {
    float hs = pow(max(dot(n, normalize(uHotspotDir)), 0.0), 34.0);
    vec3 hsCol = isHa ? vec3(2.8, 0.65, 0.82) : vec3(1.6, 2.5, 4.8);
    c += hsCol * hs * uHotspotStrength * (0.75 + 0.45 * cells.r);
  }

  // Crisp glowing chromospheric rim ONLY when uColorRim > 0 (H-alpha narrowband; zero in True Color!).
  if (max(uColorRim.r, max(uColorRim.g, uColorRim.b)) > 0.005) {
    float rim = exp2(-mu * mu * 78.0) * (0.45 + 0.85 * b.r + 0.35 * c0.a);
    float giantVeil = exp2(-mu * mu * 18.0) * (0.18 + 0.14 * a.g) * uGiantMix;
    c += uColorRim * (rim * (0.58 + 0.18 * uGiantMix) + giantVeil);
  }

  c = max(c * uBaseIntensity * uIntensity * uTransmitTint, vec3(0.0));
  gl_FragColor = vec4(min(c, vec3(18.0)), 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

// Volumetric BackSide tangent-column 3D coronal streamers (oblate-aware, zero muddy flat billboard!).
const CORONA_VS = /* glsl */ `
uniform float uMeshScale;
varying vec3 vLocalPoint;
void main() {
  // Transform coronaSphere vertices into parent body's local unit-sphere space so ray height matches uEye!
  vLocalPoint = position * uMeshScale;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const CORONA_FS = /* glsl */ `
uniform highp sampler3D uField;
uniform vec3 uEye;
uniform float uTime;
uniform float uFlowSpeed;
uniform float uFieldFreq;
uniform vec3 uNoiseOffset;
uniform float uOblateXZ;
uniform float uOblateY;
uniform float uPulseAmp;
uniform float uPulsePhase;
uniform float uCoronaScale;
uniform float uMeshScale;
uniform float uIntensity;
uniform float uBaseIntensity;
uniform vec3 uColorInner;
uniform vec3 uColorOuter;
uniform vec3 uTransmitTint;
uniform float uCoronaMode;
uniform float uFadeOut;
uniform float uCmePhase;
uniform vec3 uCmeDir;
uniform bool uLean;

varying vec3 vLocalPoint;

float stellarProfile(float offset) { return exp(-offset * offset); }

void main() {
  vec3 ray = normalize(vLocalPoint - uEye);
  float offset = -dot(uEye, ray);
  vec3 closest = uEye + ray * max(offset, 0.0);

  float pScale = 1.0 + uPulseAmp * sin(uPulsePhase);
  vec3 invEll = 1.0 / (vec3(uOblateXZ, uOblateY, uOblateXZ) * pScale);
  float h = max(0.0, length(closest * invEll) - 1.0) / max(0.45, uCoronaScale);
  // Always fade smoothly to zero well inside the coronaSphere geometry (radius 2.15 * uMeshScale)
  // regardless of oblateness, pulsation, or coronaScale (zero hard circular boundary!).
  float maxAxis = max(uOblateXZ, uOblateY) * pScale;
  float hCap = max(0.28, (2.15 * uMeshScale / maxAxis - 1.0) / max(0.45, uCoronaScale) * 0.92);
  float effFadeOut = min(uFadeOut, hCap);
  if (h >= effFadeOut) discard;

  float column = 0.5 + 0.5 * offset * inversesqrt(0.047 + offset * offset);
  float fadeOut = 1.0 - smoothstep(effFadeOut * 0.34, effFadeOut, h);
  float edgeFade = fadeOut * fadeOut;

  // Mode 0: True Color (unocculted broadband) - whisper-soft silky optical glare only (NO spiky eclipse streamers!).
  if (uCoronaMode < 0.5) {
    float g1 = exp2(-h * 20.0) * 0.28;
    float g2 = exp2(-h * 6.0) * 0.055;
    vec3 c = mix(uColorInner, uColorOuter, clamp(h * 1.4, 0.0, 1.0)) * (g1 + g2);
    c *= column * edgeFade * uBaseIntensity * uIntensity * uTransmitTint;
    gl_FragColor = vec4(max(c, vec3(0.0)), 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    return;
  }

  // Mode 6: Coronagraph - White Dwarf (virtually zero corona; clean black sky + whisper instrumental rim).
  if (uCoronaMode >= 5.5) {
    float rim = exp2(-max(0.0, h - 0.04) * 22.0) * 0.14;
    vec3 c = vec3(0.68, 0.80, 1.0) * rim * column * fadeOut * uIntensity;
    gl_FragColor = vec4(max(c, vec3(0.0)), 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    return;
  }

  float path = 0.5 * (offset + sqrt(offset * offset + 0.138));
  vec3 strandCentre = uEye + ray * path;
  vec3 radial = normalize(strandCentre * invEll);
  float t = uTime * uFlowSpeed;
  vec3 drift = vec3(0.009, 0.004, -0.007) * t;
  vec4 bank = texture(uField, radial.zxy * (uFieldFreq * 1.12) + uNoiseOffset + drift);

  // Mode 1: H-alpha (656.3 nm narrowband) - pitch-black sky + razor-thin crisp glowing ruby chromospheric rim.
  if (uCoronaMode < 1.5) {
    vec4 fine = texture(uField, radial.yzx * (uFieldFreq * 14.0) + uNoiseOffset + drift * 2.0);
    float rim = exp2(-h * 58.0) * (0.72 + 0.48 * fine.r + 0.25 * bank.g);
    vec3 c = uColorInner * rim * 0.58 * column * fadeOut * uBaseIntensity * uIntensity;
    gl_FragColor = vec4(max(c, vec3(0.0)), 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    return;
  }

  // Mode 4: Coronagraph - Cool Giants / Supergiants / Carbon Stars (VLT/SPHERE & VISIR silky billowing 3D dust nebula;
  // uses smooth FBM .rgb channels, NEVER Voronoi .a, so there are zero honeycomb tiles or radial spokes!).
  if (uCoronaMode >= 3.5 && uCoronaMode < 4.5) {
    vec3 q3 = strandCentre * invEll;
    vec3 pD = q3 * (uFieldFreq * 0.16) + uNoiseOffset + drift * 0.14;
    vec4 d1 = texture(uField, pD);
    vec4 d2 = texture(uField, pD.yzx * 2.15 + (d1.rgb - 0.5) * 0.92 - drift * 0.12);
    vec4 d3 = texture(uField, pD.zxy * 4.45 + (d2.rgb - 0.5) * 0.58 + drift * 0.08);
    // Asymmetric Great-Dimming-style mass-loss cloud lobes + billowing warped dust shells.
    vec3 lobeDir1 = normalize(vec3(-0.62, -0.44, 0.42));
    vec3 lobeDir2 = normalize(vec3(0.56, 0.34, -0.32));
    float asym = 0.22
      + 0.92 * smoothstep(-0.20, 0.88, dot(radial, lobeDir1))
      + 0.36 * smoothstep(0.14, 0.92, dot(radial, lobeDir2));
    float fbm = d1.r * 0.52 + d2.g * 0.30 + d3.b * 0.18;
    float clump = smoothstep(0.32, 0.78, fbm);
    float wisp = smoothstep(0.34, 0.82, d2.r * 0.60 + d3.g * 0.40);
    float arcR1 = 0.65 + (d1.g - 0.5) * 0.72;
    float arcR2 = 1.55 + (d2.b - 0.5) * 0.95;
    float shellArc = stellarProfile((h - arcR1) / 0.34) * 0.62 * (0.35 + 0.65 * wisp)
                   + stellarProfile((h - arcR2) / 0.54) * 0.32 * clump;
    float innerHaze = exp2(-h * 2.65) * (0.34 + 0.66 * clump);
    float outerCloud = clump * exp2(-h * 1.18) * 0.62;
    float cloud = (outerCloud + shellArc + innerHaze) * asym;
    vec3 c = mix(uColorInner, uColorOuter, smoothstep(0.18, 2.4, h)) * cloud;
    c += vec3(1.0, 0.68, 0.36) * exp2(-h * 7.2) * (0.38 + 0.62 * clump);
    c *= column * edgeFade * uBaseIntensity * uIntensity;
    gl_FragColor = vec4(min(max(c, vec3(0.0)), vec3(4.0)), 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    return;
  }

  // Mode 5: Coronagraph - Hot O/B/A radiative stars (smooth spherical blue-white line-driven wind + gentle CIR spiral arcs).
  if (uCoronaMode >= 4.5 && uCoronaMode < 5.5) {
    float twist = h * 0.32;
    float ct = cos(twist), st = sin(twist);
    vec3 swDir = vec3(radial.x * ct - radial.z * st, radial.y, radial.x * st + radial.z * ct);
    vec4 w = texture(uField, swDir.zxy * (uFieldFreq * 1.85) + uNoiseOffset + drift * 1.2);
    float cir = 0.72 + 0.38 * smoothstep(0.28, 0.80, w.g * 0.65 + bank.r * 0.35);
    float ripple = 0.90 + 0.10 * sin(h * 5.8 - t * 2.2 + bank.b * 3.5);
    float fall = 1.0 / pow(1.0 + h * 1.38, 2.45);
    float innerRim = exp2(-h * 7.5) * 0.58;
    vec3 c = mix(uColorInner, uColorOuter, smoothstep(0.12, 2.4, h)) * (fall * cir * ripple * 0.92 + innerRim);
    c *= column * edgeFade * uBaseIntensity * uIntensity;
    gl_FragColor = vec4(min(max(c, vec3(0.0)), vec3(4.5)), 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    return;
  }

  // Modes 2 (Sun/FGK) & 3 (Active Flare M Dwarf): ESA Proba-3 ASPIICS / SOHO LASCO C2 / Druckmueller white-light coronagraph!
  bool isFlareStar = uCoronaMode >= 2.5;
  vec3 sweep = (bank.rgb - 0.5) * (0.08 + 0.34 * h) + drift.yzx * 0.20;
  vec3 p = radial * uFieldFreq + vec3(-radial.z, 0.06, radial.x) * ((bank.g - 0.46) * 0.52 * min(h, 2.5));
  vec4 wind = texture(uField, p * 3.8 + uNoiseOffset + sweep);
  vec4 fine = texture(uField, p.zxy * 15.0 + uNoiseOffset + sweep);

  // Tangent-footpoint azimuthal coherence for crisp feathery radial streamer & polar-plume fibers.
  vec3 eyeE = uEye * invEll;
  vec3 rayE = normalize(ray * invEll);
  float horizon = inversesqrt(max(1.0, dot(eyeE, eyeE)));
  vec3 axis = eyeE * horizon;
  vec3 azimuth = rayE - dot(rayE, axis) * axis;
  float arc = 1.0 - horizon * horizon;
  vec3 foot = horizon * axis + azimuth * sqrt(arc / max(1e-7, dot(azimuth, azimuth)));
  // Gently bend polar plume footpoints outward like dipole field lines exiting a coronal hole.
  vec3 pFoot = normalize(foot + vec3(foot.x, 0.0, foot.z) * (abs(radial.y) * 0.16 * min(h, 2.0)));
  vec3 winds = texture(uField, pFoot * (uFieldFreq * 6.8) + uNoiseOffset + drift + (0.5 - bank.gbr) * (0.03 + 0.20 * h)).rgb;
  float streak = smoothstep(0.24, 0.82, winds.g + 0.40 * (winds.r - 0.5) + 0.16 * (winds.b - 0.5));
  float stalk = smoothstep(0.32, 0.78, bank.r + 0.42 * (bank.g - 0.5));

  // Subtle magnetic dipole tilt + 3-4 sculpted asymmetric equatorial helmet-streamer lobes (not uniform bicycle spokes!).
  float az = atan(radial.z, radial.x) + uNoiseOffset.x * 6.2831;
  float lobe = 0.44 + 0.36 * cos(az * 2.0 + 0.38) + 0.24 * cos(az * 3.0 - 1.12) + 0.14 * cos(az + 2.05);
  lobe = smoothstep(0.12, 0.90, lobe);
  float tilt = radial.x * 0.16 + radial.z * 0.11;
  float lat = abs(radial.y - tilt);

  vec3 c;
  if (isFlareStar) {
    // Mode 3 (active M dwarf): extended, puffy, weakly structured corona (unchanged).
    float beltW = mix(1.02, 0.52, clamp(h * 0.30, 0.0, 1.0));
    float belt = stellarProfile(lat / beltW);
    float helmet = belt * (0.48 + 0.72 * lobe) * (0.36 + 0.64 * stalk) * (0.46 + 0.78 * streak);
    float polar = smoothstep(0.56, 0.88, lat) * (0.16 + 0.84 * pow(streak, 1.35)) * (0.58 + 0.42 * fine.g) * 0.42;
    float kInner = exp2(-h * 3.8) * 1.18 * (0.76 + 0.34 * wind.a);
    float kStream = helmet * exp2(-h * (0.96 - 0.28 * stalk)) * 0.96;
    float kPolar = polar * exp2(-h * 1.50) * 0.46;
    float fCorona = exp2(-h * 0.92) * 0.036;
    c = uColorInner * (kInner + kStream * 0.72 + kPolar * 0.58)
      + uColorOuter * (kStream * 0.48 + kPolar * 0.64 + fCorona * 1.15);
  } else {
    // Mode 2 (Sun / FGK white-light corona), physically structured:
    // radial envelope = Baumbach-Allen K-corona electron-scattering profile
    //   I/I_sun = 1e-6 (0.0532 r^-2.5 + 1.425 r^-7 + 2.565 r^-17),
    // shown with a radial-gradient compression (power 0.34), the same idea as the radial filters used for
    // eclipse composites and coronagraph products, so angular structure stays readable from 1.05 to ~5 R*.
    // Angular structure: tilted streamer belt with cusped helmet streamers (wide closed-arch base that pinches
    // into narrow stalks above ~2-2.5 R*), dark coronal holes at mid/high latitude, thin radial polar plumes.
    float rr = 1.0 + h * max(0.45, uCoronaScale);   // true radius in stellar radii
    float kBA = 0.0532 * pow(rr, -2.5) + 1.425 * pow(rr, -7.0) + 2.565 * pow(rr, -17.0);
    float envelope = pow(kBA * 0.4878, 0.34);              // normalised to 1 at the 1.055 R* occulter edge
    float arch = stellarProfile((rr - 1.55) / 0.42);          // bulbous closed-field helmet base
    float streamW = mix(0.44, 0.075, smoothstep(1.35, 2.8, rr)) + 0.09 * arch;
    float belt = stellarProfile(lat / streamW);
    // Secondary mid-latitude streamers (declining-phase corona), cusped the same way, weaker.
    float wingLat = abs(radial.y + tilt * 0.8) - 0.40;
    float wing = stellarProfile(wingLat / (mix(0.20, 0.05, smoothstep(1.35, 2.8, rr)) + 0.05 * arch))
               * smoothstep(0.45, 0.90, cos(az * 2.0 - 2.2) * 0.5 + 0.5) * 0.40;
    float helmet = (belt + wing) * (0.30 + 0.90 * lobe) * (0.55 + 0.45 * stalk) * (0.50 + 0.70 * streak);
    // Polar plumes: thin, ray-like, fading faster than streamers (visible to ~2-2.5 R*).
    float plume = smoothstep(0.70, 0.94, lat) * pow(streak, 1.7) * (0.55 + 0.45 * fine.g) * exp2(-(rr - 1.0) * 1.6);
    // Coronal-hole floor: density is roughly 3x lower than in streamers; a little extra near the limb.
    float holeFloor = 0.055 + 0.17 * exp(-(rr - 1.055) * 9.0) * (0.80 + 0.20 * wind.a);
    float angular = holeFloor + helmet * 1.05 + plume * 0.26;
    // F-corona (dust-scattered photospheric light): very flat, slightly redder, dominates only far out.
    float fCorona = 0.022 * pow(rr, -1.2);
    vec3 kCol = uColorInner;
    vec3 fCol = uColorOuter;
    c = kCol * envelope * angular * 1.55 + fCol * fCorona;
  }

  // Classical Three-Part Coronal Mass Ejection (CME): bright leading edge, dark flux-rope cavity, bright rose-white core!
  if (uCmePhase > 0.01 && uCmePhase < 0.99) {
    float cmeEnv = sin(uCmePhase * 3.14159265);
    float cmeR = 0.22 + uCmePhase * (isFlareStar ? 3.9 : 3.0);
    float cmeAng = acos(clamp(dot(radial, normalize(uCmeDir)), -1.0, 1.0));
    float cmeCone = exp(-pow(cmeAng / (0.34 + uCmePhase * 0.22), 2.1));
    float leadFront = stellarProfile((h - cmeR) / (0.12 + 0.13 * uCmePhase)) * cmeCone;
    float cavity = stellarProfile((h - (cmeR - 0.38 - 0.14 * uCmePhase)) / (0.22 + 0.09 * uCmePhase)) * cmeCone;
    float core = stellarProfile((h - (cmeR - 0.64 - 0.16 * uCmePhase)) / 0.14) * stellarProfile(cmeAng / 0.18);
    // Sun/FGK: ejecta brightness dilutes as the CME expands (density ~ r^-2), so the front fades with height.
    float cmeStr = (isFlareStar ? 1.48 : 0.68 * (0.28 + 0.72 * exp2(-h * 0.85))) * cmeEnv;
    c *= (1.0 - cavity * 0.80 * cmeEnv);
    vec3 frontCol = mix(uColorInner, vec3(1.0, 0.97, 0.94), 0.52);
    vec3 coreCol = isFlareStar ? vec3(1.0, 0.44, 0.52) : vec3(1.0, 0.58, 0.66);
    c += (frontCol * leadFront * 1.15 + coreCol * core * 1.05) * (0.72 + 0.48 * wind.r) * cmeStr;
  }

  // Note: monochrome tint ignored in coronagraph white-light so Thomson K-corona keeps true starlight tint.
  c *= column * edgeFade * uBaseIntensity * uIntensity;
  gl_FragColor = vec4(min(max(c, vec3(0.0)), vec3(4.5)), 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

// Analytic anti-aliased Coronagraph Occulting Disc (ESA Proba-3 ASPIICS / SOHO LASCO C2 style)
// with crisp dashed 1.00 R* hairline ring marking the hidden photosphere.
const OCCULTER_VS = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = position.xy;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;
const OCCULTER_FS = /* glsl */ `
varying vec2 vUv;
uniform float uReach;
uniform float uDistance;
uniform mat3 uFrame;
uniform vec3 uToward;
// How far the star departs from an ellipsoid: a teardrop towards a companion, and two waves of a pulsation.
uniform vec3 uDepart;
// The outline of deformStar() in one direction of the disc, as the eye sees it.
float outline(vec2 way) {
  vec3 edge = uFrame * vec3(way, 0.0);
  float far = 0.5;
  for (int i = 0; i < 15; i++) {
    float a = (float(i) - 7.0) * 0.14, c = cos(a), s = sin(a);
    vec3 n = edge * c + uFrame[2] * s;
    float cd = dot(n, uToward), toward = max(cd, 0.0), away = max(-cd, 0.0);
    float r = 1.0 + uDepart.y * 0.5 * (3.0 * n.y * n.y - 1.0) + uDepart.z * (n.x * n.x - n.z * n.z)
      + uDepart.x * (pow(toward, 3.6) * 0.82 + pow(toward, 1.8) * 0.18 + pow(away, 2.2) * 0.28 - (1.0 - cd * cd) * 0.14);
    far = max(far, r * c * (uDistance > 0.0 ? sqrt(max(0.25, uDistance * uDistance - 1.0)) / max(0.05, uDistance - r * s) : 1.0));
  }
  return far;
}
void main() {
  vec2 qe = vUv * uReach; // The unit circle is the outline of a round star, see coverStar().
  float r = length(qe);
  if (r > 0.5 && any(greaterThan(abs(uDepart), vec3(0.0005)))) r /= outline(qe / r);
  float aa = max(fwidth(r), 0.004);
  const float OCC_R = 1.055;
  if (r > OCC_R + aa) discard;
  vec3 col = vec3(0.0005, 0.0007, 0.0014);
  // Subtle machined charcoal bevel at occulter rim (1.055 R*)
  float bevel = 1.0 - smoothstep(0.0, aa * 1.5, abs(r - OCC_R + aa * 0.55));
  col += vec3(0.042, 0.054, 0.078) * bevel;
  // Crisp faint dashed circle at exact hidden photosphere (1.00 R*); soften when disc is small on screen.
  float ringVis = smoothstep(-0.065, -0.015, -aa);
  float ang = atan(qe.y, qe.x);
  float dash = step(0.45, fract(ang * 44.0 / 6.2831853));
  float ring = (1.0 - smoothstep(0.0, aa * 1.25, abs(r - 1.0))) * dash * ringVis;
  col += vec3(0.32, 0.30, 0.27) * ring * 0.58;
  float alpha = 1.0 - smoothstep(OCC_R - aa, OCC_R + aa, r);
  gl_FragColor = vec4(col, alpha);
}
`;

// Single-draw-call view-aligned 3D magnetic prominence arcades + radial spicules (anchored to deformStar!).
const FILAMENT_VS = /* @__PURE__ */ (() => /* glsl */ `
${GLSL_DEFORM}
attribute float aHeight;
attribute vec3 aRail;
attribute vec4 aStrand;
uniform vec3 uEye;
uniform float uAnglePerPixel;
uniform float uLoopHeight;
uniform float uErupt;
varying vec4 vFibre;

void main() {
  float along = aStrand.z;
  float tag = aStrand.w;
  bool isSpicule = tag < 0.0;
  bool isEruptive = tag > 1.5;
  float phase = isSpicule ? (-tag - 1.0) : (isEruptive ? (tag - 2.0) : tag);

  vec3 n = normalize(position);
  float dummy;
  vec3 rootPos = deformStar(n, dummy);
  vec3 outDir = normalize(rootPos);

  float h = aHeight;
  if (!isSpicule) {
    h *= uLoopHeight;
    if (isEruptive) {
      float lift = sin(3.14159265 * along);
      h *= mix(0.38, 1.58, uErupt) * (1.0 + lift * uErupt * 0.35);
    }
    float swell = sin(3.14159265 * along);
    float wave = sin(uTime * 0.85 + phase * 6.0 + along * 8.0)
               + 0.42 * sin(uTime * 1.31 + phase * 15.0 + along * 21.0);
    h += wave * swell * 0.0042 * uLoopHeight;
  }

  vec3 p = rootPos + outDir * h;
  vec3 line = uEye - p;
  float distToEye = max(length(line), 1e-5);
  vec3 view = line / distToEye;
  vec3 rail = normalize(vec3(aRail.x * uOblateXZ, aRail.y * uOblateY, aRail.z * uOblateXZ));
  vec3 wing = cross(rail, view);
  float facing = dot(wing, wing);
  wing *= inversesqrt(max(1e-10, facing));

  float width = abs(aStrand.x) * (isEruptive ? mix(0.9, 2.15, uErupt) : 1.0);
  float visible = max(width, distToEye * uAnglePerPixel);
  float energy = aStrand.y * (width / visible) * smoothstep(0.002, 0.135, facing);
  float limb = 1.0 - min(1.0, abs(dot(outDir, view)));
  energy *= isSpicule ? (limb * limb) : (0.38 + 0.62 * limb);
  if (isEruptive) energy *= mix(0.14, 1.35, uErupt);

  p += wing * visible * sign(aStrand.x);
  vFibre = vec4(sign(aStrand.x), along, energy, tag);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
}
`)();

const FILAMENT_FS = /* glsl */ `
uniform highp sampler3D uField;
uniform float uTime;
uniform float uFlowSpeed;
uniform float uLoopIntensity;
uniform float uSpiculeIntensity;
uniform float uIntensity;
uniform vec3 uColorA;
uniform vec3 uColorB;
uniform vec3 uColorHot;
uniform vec3 uTransmitTint;
uniform bool uLean;
varying vec4 vFibre;

void main() {
  float q = vFibre.x;
  float t = vFibre.y;
  float tag = vFibre.w;
  bool isSpicule = tag < 0.0;
  bool isEruptive = tag > 1.5;
  float phase = isSpicule ? (-tag - 1.0) : (isEruptive ? (tag - 2.0) : tag);

  float core = exp2(-5.6 * q * q);
  float energy = vFibre.z * core * uIntensity;
  float fire = 0.45;
  float tm = uTime * max(0.35, uFlowSpeed);

  if (isSpicule) {
    energy *= uSpiculeIntensity * (1.0 - smoothstep(0.04, 1.0, t)) * (0.78 + 0.22 * sin(tm * 1.7 + phase * 37.0));
  } else {
    float fall = abs(2.0 * t - 1.0);
    vec3 uv = vec3(fall * 1.34 - tm * (0.17 + 0.08 * phase), phase * 2.7 + 0.082 * q, 0.071 * tm + t);
    vec4 gas = texture(uField, uv);
    float grain = uLean ? gas.r : texture(uField, uv.yzx * 3.1 + vec3(0.0, q * 0.13, 0.0)).b;
    float strandLight = smoothstep(0.26, 0.74, gas.g + 0.27 * (gas.a - 0.45) + 0.46 * (grain - 0.5));
    float flow = 0.22 + 1.92 * strandLight * strandLight;
    float foot = smoothstep(0.68, 0.98, fall);
    fire = clamp(0.24 + 0.54 * strandLight + 0.32 * foot + (isEruptive ? 0.18 : 0.0), 0.0, 1.0);
    energy *= uLoopIntensity * flow * (0.74 + 0.26 * sin(tm + phase * 53.0) + 0.65 * foot);
  }

  vec3 c = mix(uColorA, uColorB, fire) * energy;
  c += uColorHot * energy * core * pow(fire, 5.2);
  c = max(c * uTransmitTint, vec3(0.0));
  gl_FragColor = vec4(min(c, vec3(isSpicule ? 4.0 : 14.0)), 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

// Crisp subtle 4-point Hubble diffraction glint + restrained outer glow (no muddy wide fog!).
const GLINT_VS = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const GLINT_FS = /* glsl */ `
uniform vec3 uColor;
uniform vec3 uCoreColor;
uniform float uDiffraction;
uniform float uOuterGlow;
uniform float uIntensity;
uniform vec3 uTransmitTint;
varying vec2 vUv;

void main() {
  vec2 q = vUv * 2.0 - 1.0;
  float r = length(q);
  if (r > 1.0) discard;
  float edge = 1.0 - smoothstep(0.55, 1.0, r);
  edge *= edge;

  vec3 col = vec3(0.0);
  // Restrained tight outer atmospheric bloom around the star limb (never a foggy wash!).
  float h = max(0.0, r - 0.22);
  float glow = exp(-h * 9.5) * uOuterGlow * edge;
  col += uColor * glow;

  if (uDiffraction > 0.002) {
    vec2 qr = vec2(q.x * 0.996 - q.y * 0.087, q.x * 0.087 + q.y * 0.996);
    float sx = exp(-abs(qr.y) * 230.0) * exp(-abs(qr.x) * 4.8);
    float sy = exp(-abs(qr.x) * 230.0) * exp(-abs(qr.y) * 4.8);
    vec2 qd = vec2(q.x + q.y, q.x - q.y) * 0.7071;
    float diag = (exp(-abs(qd.y) * 300.0) * exp(-abs(qd.x) * 10.5)
                + exp(-abs(qd.x) * 300.0) * exp(-abs(qd.y) * 10.5)) * 0.22;
    float mask = smoothstep(0.28, 0.42, r) * edge;
    float spike = (sx + sy + diag) * mask * uDiffraction;
    col += mix(uColor, uCoreColor, 0.72) * spike * 2.4;
  }

  col = max(col * uIntensity * uTransmitTint, vec3(0.0));
  if (dot(col, col) < 1e-7) discard;
  gl_FragColor = vec4(min(col, vec3(8.0)), 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

// ---------------------------------------------------------------------------
// 4. Global Spectral Filter ('true' | 'halpha' | 'coronagraph') + Canonical Sun + makeStarAsset
// ---------------------------------------------------------------------------

const warnedArchetypes = new Set();
let globalStarFilter = 'true';
const liveStarAssets = new Set();
const filterListeners = new Set();

// Single deterministic bipolar active-region sunspot map (mid-latitudes +/-10..25 deg, realistic small radii)
// so our Sun has the EXACT same spots and granulation everywhere in the app.
const CANONICAL_SUN_OFFSET = new T.Vector3(1.42, 0.58, 1.94);
const CANONICAL_SUN_SPOTS = new Array(12);
{
  const raw = [
    [ 0.22,  0.22,  0.95, 0.064],
    [ 0.34,  0.20,  0.92, 0.044],
    [-0.28, -0.26,  0.92, 0.072],
    [-0.18, -0.29,  0.94, 0.046],
    [ 0.48, -0.18,  0.86, 0.052],
    [-0.62,  0.24, -0.75, 0.066],
    [ 0.55, -0.28, -0.78, 0.058]
  ];
  for (let i = 0; i < 12; i++) {
    if (i < raw.length) {
      const v = new T.Vector3(raw[i][0], raw[i][1], raw[i][2]).normalize();
      CANONICAL_SUN_SPOTS[i] = new T.Vector4(v.x, v.y, v.z, raw[i][3]);
    } else {
      CANONICAL_SUN_SPOTS[i] = new T.Vector4(0, 1, 0, 0);
    }
  }
}

export function getGlobalStarFilter() {
  return globalStarFilter;
}

export function setGlobalStarFilter(mode) {
  const next = (mode === 'halpha' || mode === 'coronagraph') ? mode : 'true';
  if (next === globalStarFilter) return next;
  globalStarFilter = next;
  for (const a of liveStarAssets) a.refreshFilter?.();
  for (const cb of filterListeners) {
    try { cb(next); } catch {}
  }
  return next;
}

/** Subscribe external scene FX (dust shells, flare shocks, lens glare) to global spectral filter changes. */
export function onStarFilterChange(cb) {
  if (typeof cb !== 'function') return () => {};
  filterListeners.add(cb);
  return () => filterListeners.delete(cb);
}

/**
 * Apply the single canonical 5,772 K Sun (Sol, G2V, Harre & Heller 2021 #ffede6)
 * everywhere in the app (Solar System, Top 20 Giants #03, solar-home stage).
 * Uses identical canonical sunspots & noiseOffset and respects globalStarFilter
 * ('true' broadband visible light, 'halpha' 656.3 nm narrowband, or 'coronagraph' white-light eclipse).
 */
export function applyCanonicalSun(asset, { near = 0.92, filter = null } = {}) {
  if (!asset) return;
  const n = clamp(near, 0, 1);
  const mode = (filter === 'halpha' || filter === 'coronagraph' || filter === 'true') ? filter : globalStarFilter;
  asset._setSunNear?.(n);
  const bu = asset.bodyMat?.uniforms;
  const cu = asset.coronaMat?.uniforms;
  const lu = asset.loopsMat?.uniforms;
  const gu = asset.glintMat?.uniforms;
  if (!bu) return;

  // Crisp hydrostatic sphere + exact same canonical granulation offset & bipolar sunspots everywhere.
  if (bu.uBulgeAmp) bu.uBulgeAmp.value = 0.0;
  if (bu.uGiantMix) bu.uGiantMix.value = 0.0;
  if (bu.uOblateXZ) bu.uOblateXZ.value = 1.0;
  if (bu.uOblateY) bu.uOblateY.value = 1.0;
  if (bu.uGravityDark) bu.uGravityDark.value = 0.0;
  if (bu.uPulseAmp) bu.uPulseAmp.value = 0.0;
  if (bu.uTidalAmp) bu.uTidalAmp.value = 0.0;
  if (bu.uNoiseOffset) bu.uNoiseOffset.value.copy(CANONICAL_SUN_OFFSET);
  if (bu.uSpots) {
    for (let i = 0; i < 12; i++) bu.uSpots.value[i].copy(CANONICAL_SUN_SPOTS[i]);
  }
  if (bu.uGranuleScale) bu.uGranuleScale.value = lerp(1.52, 1.72, n);
  if (bu.uBaseIntensity) bu.uBaseIntensity.value = 0.92;
  if (bu.uPoleTint) bu.uPoleTint.value.setRGB(1.0, 1.0, 1.0);
  if (bu.uEqTint) bu.uEqTint.value.setRGB(1.0, 1.0, 1.0);
  if (bu.uFilterMode) bu.uFilterMode.value = mode === 'coronagraph' ? 2.0 : mode === 'halpha' ? 1.0 : 0.0;

  if (mode === 'halpha') {
    bu.uRadiative.value = lerp(0.45, 0.08, n);
    bu.uContrast.value = lerp(0.78, 1.24, n);
    bu.uSpotActivity.value = lerp(0.0, 0.62, n);
    bu.uColorLow.value.setRGB(0.14, 0.008, 0.008);
    bu.uColorMid.value.setRGB(0.92, 0.085, 0.055);
    bu.uColorHigh.value.setRGB(1.62, 0.24, 0.15);
    bu.uColorPeak.value.setRGB(2.45, 0.72, 0.56);
    bu.uColorLimb.value.setRGB(0.28, 0.025, 0.028);
    bu.uColorRim.value.setRGB(1.65, 0.18, 0.26);
    if (bu.uColorPlage) bu.uColorPlage.value.setRGB(2.65, 0.68, 0.52);
    if (bu.uColorFlare) bu.uColorFlare.value.setRGB(3.6, 1.6, 2.0);
    if (cu) {
      cu.uCoronaMode.value = 1.0;
      cu.uFadeOut.value = 0.22;
      cu.uColorInner.value.setRGB(1.05, 0.14, 0.22);
      cu.uColorOuter.value.setRGB(0.42, 0.04, 0.10);
      cu.uBaseIntensity.value = 0.34;
      cu.uCoronaScale.value = 1.0;
      if (cu.uMeshScale) cu.uMeshScale.value = 1.0;
      cu.uDiffraction.value = 0.0;
    }
    if (asset.corona) asset.corona.scale.setScalar(1.0);
    if (lu) {
      asset._useLoopSet?.('solar');
      lu.uLoopIntensity.value = lerp(0.28, 1.48, n);
      lu.uLoopHeight.value = 0.98;
      lu.uSpiculeIntensity.value = lerp(0.18, 0.74, n);
      lu.uColorA.value.setRGB(1.25, 0.10, 0.20);
      lu.uColorB.value.setRGB(2.8, 0.34, 0.56);
      lu.uColorHot.value.setRGB(3.8, 1.55, 1.95);
    }
    if (gu) { gu.uColor.value.setRGB(0.96, 0.20, 0.26); gu.uCoreColor.value.setRGB(1.9, 0.36, 0.28); gu.uOuterGlow.value = 0.04; }
  } else if (mode === 'coronagraph') {
    // Keep True Color photosphere loaded as fallback if viewed from afar (apparentPx < 16).
    bu.uColorLow.value.setRGB(0.88, 0.72, 0.56);
    bu.uColorMid.value.setRGB(1.58, 1.48, 1.38);
    bu.uColorHigh.value.setRGB(2.08, 2.00, 1.92);
    bu.uColorPeak.value.setRGB(2.55, 2.48, 2.40);
    bu.uColorLimb.value.setRGB(0.72, 0.56, 0.42);
    bu.uColorRim.value.setRGB(0.0, 0.0, 0.0);
    if (cu) {
      cu.uCoronaMode.value = 2.0;
      cu.uFadeOut.value = 5.0;
      cu.uColorInner.value.setRGB(1.00, 0.97, 0.92);
      cu.uColorOuter.value.setRGB(1.00, 0.90, 0.78);
      cu.uBaseIntensity.value = 0.86;
      cu.uCoronaScale.value = 1.0;
      if (cu.uMeshScale) cu.uMeshScale.value = 3.0;
      cu.uDiffraction.value = 0.0;
    }
    if (asset.corona) asset.corona.scale.setScalar(3.0);
    if (lu) {
      asset._useLoopSet?.('solar');
      // Eclipse/coronagraph limb prominences (Balmer + He I emission) read pink just outside the 1.055 R* occulter.
      lu.uLoopIntensity.value = 1.90;
      lu.uLoopHeight.value = 1.08;
      lu.uSpiculeIntensity.value = 0.0;
      lu.uColorA.value.setRGB(1.25, 0.10, 0.22);
      lu.uColorB.value.setRGB(2.9, 0.34, 0.58);
      lu.uColorHot.value.setRGB(3.9, 1.65, 2.05);
    }
    if (gu) { gu.uOuterGlow.value = 0.0; }
  } else {
    // True Color broadband visible light (Harre & Heller 2021 #ffede6, Claret limb darkening, crisp dark sunspots).
    bu.uRadiative.value = lerp(0.84, 0.20, n);
    bu.uContrast.value = lerp(0.32, 0.86, n);
    bu.uSpotActivity.value = lerp(0.0, 0.88, smoothstep(0.12, 0.82, n));
    bu.uColorLow.value.setRGB(lerp(0.88, 0.46, n), lerp(0.72, 0.30, n), lerp(0.56, 0.18, n));
    bu.uColorMid.value.setRGB(lerp(1.58, 1.18, n), lerp(1.48, 1.06, n), lerp(1.38, 0.94, n));
    bu.uColorHigh.value.setRGB(lerp(2.08, 1.62, n), lerp(2.00, 1.54, n), lerp(1.92, 1.44, n));
    bu.uColorPeak.value.setRGB(lerp(2.55, 2.02, n), lerp(2.48, 1.96, n), lerp(2.40, 1.88, n));
    bu.uColorLimb.value.setRGB(lerp(0.72, 0.38, n), lerp(0.56, 0.24, n), lerp(0.42, 0.14, n));
    bu.uColorRim.value.setRGB(0.0, 0.0, 0.0);
    if (bu.uColorPlage) bu.uColorPlage.value.setRGB(1.95, 1.82, 1.65);
    if (bu.uColorFlare) bu.uColorFlare.value.setRGB(3.2, 3.6, 5.8);
    if (cu) {
      cu.uCoronaMode.value = 0.0;
      cu.uFadeOut.value = 0.95;
      cu.uColorInner.value.setRGB(1.00, 0.97, 0.92);
      cu.uColorOuter.value.setRGB(0.68, 0.78, 0.94);
      cu.uBaseIntensity.value = 0.38;
      cu.uCoronaScale.value = 1.0;
      if (cu.uMeshScale) cu.uMeshScale.value = 1.0;
      cu.uDiffraction.value = 0.08;
    }
    if (asset.corona) asset.corona.scale.setScalar(1.0);
    if (lu) {
      lu.uLoopIntensity.value = 0.0;
      lu.uSpiculeIntensity.value = 0.0;
      lu.uIntensity.value = 0.0;
    }
    if (asset.loops) asset.loops.visible = false;
    if (gu) { gu.uColor.value.setRGB(1.00, 0.96, 0.90); gu.uCoreColor.value.setRGB(1.62, 1.54, 1.44); gu.uOuterGlow.value = 0.10; }
  }
}

export function makeStarAsset({
  radius = 1.0,
  bpRp = 0.85,
  absG = null,
  archetype = null,
  lean = false,
  name = 'Star',
  spotActivity = null,
  customSpots = null,
  seed = 17,
  oblateXZ = null,
  oblateY = null,
  gravityDark = null,
  diffraction = null,
  starOrder = 2,
  coronaOrder = 3,
  track
} = {}) {
  const shared = getSharedStarResources(lean);
  if (track) track({ dispose: () => shared.release() });

  const root = new T.Group();
  root.name = name;

  const initProfile = classifyStarProfile(
    { id: String(seed), bp_rp: bpRp, abs_g: absG },
    { forceArchetype: archetype, customSpots, bpRpOverride: bpRp, absGOverride: absG }
  );

  const sharedTime = { value: 0 };
  const sharedEye = { value: new T.Vector3(0, 0, 8) };
  const sharedFlow = { value: initProfile.flowSpeed };
  const sharedOffset = { value: initProfile.noiseOffset.clone() };
  const sharedOblXZ = { value: oblateXZ ?? initProfile.oblateXZ };
  const sharedOblY = { value: oblateY ?? initProfile.oblateY };
  const sharedBulgeAmp = { value: initProfile.bulgeAmp };
  const sharedBulgeFreq = { value: initProfile.bulgeFreq };
  const sharedPulseAmp = { value: 0.0 };
  const sharedPulsePhase = { value: 0.0 };
  const sharedPulseNonRad = { value: 0.0 };
  const sharedTidalAmp = { value: 0.0 };
  const sharedTidalDir = { value: new T.Vector3(1, 0, 0) };

  const bodyMat = track(new T.ShaderMaterial({
    name: `${name} Photosphere`,
    uniforms: {
      uField: { value: shared.field },
      uFieldFreq: { value: shared.fieldFreq },
      uTime: sharedTime,
      uEye: sharedEye,
      uFlowSpeed: sharedFlow,
      uNoiseOffset: sharedOffset,
      uOblateXZ: sharedOblXZ,
      uOblateY: sharedOblY,
      uBulgeAmp: sharedBulgeAmp,
      uBulgeFreq: sharedBulgeFreq,
      uPulseAmp: sharedPulseAmp,
      uPulsePhase: sharedPulsePhase,
      uPulseNonRad: sharedPulseNonRad,
      uTidalAmp: sharedTidalAmp,
      uTidalDir: sharedTidalDir,
      uGranuleScale: { value: initProfile.granuleScale },
      uGiantMix: { value: initProfile.giantMix },
      uRadiative: { value: initProfile.radiative ?? 0.0 },
      uContrast: { value: initProfile.contrast },
      uBaseIntensity: { value: initProfile.intensity },
      uIntensity: { value: 1.0 },
      uGravityDark: { value: gravityDark ?? initProfile.gravityDark },
      uTempShift: { value: 0.0 },
      uSpotActivity: { value: spotActivity ?? initProfile.spotActivity },
      uSpots: { value: initProfile.spots },
      uFlareDir: { value: new T.Vector3(0.45, 0.25, 0.85).normalize() },
      uFlareStrength: { value: 0.0 },
      uFlareWave: { value: 0.0 },
      uHotspotDir: { value: new T.Vector3(1, 0, 0) },
      uHotspotStrength: { value: 0.0 },
      uSecondaryDir: { value: new T.Vector3(1, 0, 0) },
      uSecondaryTint: { value: new T.Color(0, 0, 0) },
      uTransmitTint: { value: new T.Color(1, 1, 1) },
      uPoleTint: { value: initProfile.cPoleTint.clone() },
      uEqTint: { value: initProfile.cEqTint.clone() },
      uColorLow: { value: initProfile.cLow.clone() },
      uColorMid: { value: initProfile.cMid.clone() },
      uColorHigh: { value: initProfile.cHigh.clone() },
      uColorPeak: { value: initProfile.cPeak.clone() },
      uColorLimb: { value: initProfile.cLimb.clone() },
      uColorRim: { value: initProfile.cRim.clone() },
      uColorPlage: { value: initProfile.cPlage.clone() },
      uColorFlare: { value: initProfile.cFlare.clone() },
      uFilterMode: { value: 0.0 },
      uLean: { value: !!lean }
    },
    vertexShader: BODY_VS,
    fragmentShader: BODY_FS
  }));

  const body = new T.Mesh(shared.unitSphere, bodyMat);
  body.name = `${name} Body`;
  body.scale.setScalar(radius);
  body.renderOrder = starOrder;
  root.add(body);

  const uDiffraction = { value: diffraction ?? initProfile.diffraction };
  const uCoronaInt = { value: 1.0 };
  const uCoronaTransmit = { value: new T.Color(1, 1, 1) };

  const coronaMat = track(new T.ShaderMaterial({
    name: `${name} Corona`,
    side: T.BackSide,
    transparent: true,
    depthWrite: false,
    depthTest: true,
    blending: T.AdditiveBlending,
    forceSinglePass: true,
    uniforms: {
      uField: { value: shared.field },
      uFieldFreq: { value: shared.fieldFreq },
      uTime: sharedTime,
      uEye: sharedEye,
      uFlowSpeed: sharedFlow,
      uNoiseOffset: sharedOffset,
      uOblateXZ: sharedOblXZ,
      uOblateY: sharedOblY,
      uPulseAmp: sharedPulseAmp,
      uPulsePhase: sharedPulsePhase,
      uCoronaScale: { value: initProfile.coronaScale },
      uMeshScale: { value: 1.0 },
      uBaseIntensity: { value: initProfile.coronaIntensity },
      uIntensity: uCoronaInt,
      uDiffraction, // alias so legacy callers setting coronaMat.uniforms.uDiffraction work seamlessly
      uColorInner: { value: initProfile.cCoronaInner.clone() },
      uColorOuter: { value: initProfile.cCoronaOuter.clone() },
      uTransmitTint: uCoronaTransmit,
      uCoronaMode: { value: 0.0 },
      uFadeOut: { value: 0.95 },
      uCmePhase: { value: 0.0 },
      uCmeDir: { value: new T.Vector3(0.86, 0.34, 0.38).normalize() },
      uLean: { value: !!lean }
    },
    vertexShader: CORONA_VS,
    fragmentShader: CORONA_FS
  }));

  const corona = new T.Mesh(shared.coronaSphere, coronaMat);
  corona.name = `${name} Corona`;
  corona.renderOrder = coronaOrder;
  corona.raycast = () => {};
  body.add(corona);

  const loopsMat = track(new T.ShaderMaterial({
    name: `${name} Magnetic Arcades`,
    side: T.DoubleSide,
    transparent: true,
    depthWrite: false,
    depthTest: true,
    blending: T.AdditiveBlending,
    forceSinglePass: true,
    uniforms: {
      uField: { value: shared.field },
      uFieldFreq: { value: shared.fieldFreq },
      uTime: sharedTime,
      uEye: sharedEye,
      uFlowSpeed: sharedFlow,
      uNoiseOffset: sharedOffset,
      uOblateXZ: sharedOblXZ,
      uOblateY: sharedOblY,
      uBulgeAmp: sharedBulgeAmp,
      uBulgeFreq: sharedBulgeFreq,
      uPulseAmp: sharedPulseAmp,
      uPulsePhase: sharedPulsePhase,
      uPulseNonRad: sharedPulseNonRad,
      uTidalAmp: sharedTidalAmp,
      uTidalDir: sharedTidalDir,
      uAnglePerPixel: { value: 0.0009 },
      uLoopIntensity: { value: initProfile.loopIntensity },
      uLoopHeight: { value: initProfile.loopHeight },
      uSpiculeIntensity: { value: initProfile.spiculeIntensity },
      uErupt: { value: 0.0 },
      uIntensity: { value: 1.0 },
      uColorA: { value: initProfile.cLoopA.clone() },
      uColorB: { value: initProfile.cLoopB.clone() },
      uColorHot: { value: initProfile.cLoopHot.clone() },
      uTransmitTint: uCoronaTransmit,
      uLean: { value: !!lean }
    },
    vertexShader: FILAMENT_VS,
    fragmentShader: FILAMENT_FS
  }));

  const loops = new T.Mesh(shared.loops[initProfile.loopSet] || shared.loops.solar, loopsMat);
  loops.name = `${name} Prominences`;
  loops.renderOrder = coronaOrder;
  loops.frustumCulled = false;
  loops.raycast = () => {};
  body.add(loops);

  const glintMat = track(new T.ShaderMaterial({
    name: `${name} Optical Glint`,
    transparent: true,
    depthWrite: false,
    depthTest: true,
    blending: T.AdditiveBlending,
    uniforms: {
      uColor: { value: initProfile.cCoronaInner.clone() },
      uCoreColor: { value: initProfile.cHigh.clone() },
      uDiffraction,
      uOuterGlow: { value: initProfile.outerGlow },
      uIntensity: uCoronaInt,
      uTransmitTint: uCoronaTransmit
    },
    vertexShader: GLINT_VS,
    fragmentShader: GLINT_FS
  }));
  const glint = new T.Mesh(shared.glintQuad, glintMat);
  glint.name = `${name} Glint`;
  glint.scale.setScalar(radius * 4.2);
  glint.renderOrder = coronaOrder;
  glint.raycast = () => {};
  root.add(glint);

  // Analytic anti-aliased Coronagraph black occulting disc (1.055 R* matte black + 1.00 R* dashed photosphere ring).
  // Rendered AFTER additive corona & loops (depthWrite: false, depthTest: true) so it cleanly masks both front-side
  // coronal glow and front-hemisphere prominence loops while letting foreground planets/spacecraft pass in front!
  const occulterMat = track(new T.ShaderMaterial({
    name: `${name} Coronagraph Occulter`,
    transparent: true,
    depthWrite: false,
    depthTest: true,
    blending: T.NormalBlending,
    uniforms: { uReach: { value: 1.14 }, uDistance: { value: 0 }, uFrame: { value: new T.Matrix3() },
      uToward: sharedTidalDir, uDepart: { value: new T.Vector3() } },
    vertexShader: OCCULTER_VS,
    fragmentShader: OCCULTER_FS
  }));
  const shape = { rise: 0, frame: occulterMat.uniforms.uFrame.value, distance: 0, reach: 1.14 };
  const occulter = new T.Mesh(shared.glintQuad, occulterMat);
  occulter.name = `${name} Occulter`;
  occulter.renderOrder = coronaOrder + 2;
  occulter.raycast = () => {};
  occulter.visible = false;
  root.add(occulter);

  // Compatibility shim so legacy shell/shellMat references never throw.
  const shell = new T.Group();
  shell.visible = false;
  root.add(shell);
  const shellMat = coronaMat;

  let currentProfile = initProfile;
  let baseRadius = radius;
  let overrides = { oblateXZ, oblateY, gravityDark, spotActivity, diffraction, customSpots };
  let lastProfileOpts = {};
  let sunNear = null;
  let manualCme = false;
  const _toCam = new T.Vector3();
  const _facing = new T.Quaternion();

  function applyFilterColors(profile, opts) {
    const mode = globalStarFilter;
    const isHa = mode === 'halpha';
    const isCor = mode === 'coronagraph';
    const effGiantMix = opts.giantMix ?? profile.giantMix;
    const effRadiative = opts.radiative ?? profile.radiative ?? 0.0;
    const isCoolGiant = !!profile.isCoolGiant || (effGiantMix ?? 0) > 0.45;
    const isWD = profile.archetype === 'white-dwarf';
    const isRadiative = isWD || effRadiative > 0.55;
    const isNoCorona = isWD || isRadiative || isCoolGiant;
    const regime = isWD ? 6 : isCoolGiant ? 4 : isRadiative ? 5 : (profile.isActiveFlare ? 3 : 2);
    const bu = bodyMat.uniforms;
    const cu = coronaMat.uniforms;
    const lu = loopsMat.uniforms;
    const gu = glintMat.uniforms;

    bu.uFilterMode.value = isCor ? 2.0 : isHa ? 1.0 : 0.0;
    bu.uGiantMix.value = effGiantMix;
    bu.uRadiative.value = isHa && !isRadiative ? min(effRadiative, 0.14) : effRadiative;
    bu.uContrast.value = isHa && !isRadiative ? max(profile.contrast, 1.14) : profile.contrast;
    const rawSpot = opts.spotActivity ?? overrides.spotActivity ?? profile.spotActivity;
    bu.uSpotActivity.value = isHa ? rawSpot * 0.62 : rawSpot;

    if (isHa) {
      bu.uColorLow.value.setRGB(0.14, 0.008, 0.008);
      bu.uColorMid.value.setRGB(0.92, 0.085, 0.055);
      bu.uColorHigh.value.setRGB(1.62, 0.24, 0.15);
      bu.uColorPeak.value.setRGB(2.45, 0.72, 0.56);
      bu.uColorLimb.value.setRGB(0.28, 0.025, 0.028);
      bu.uColorRim.value.setRGB(1.65, 0.18, 0.26);
      bu.uColorPlage.value.setRGB(2.65, 0.68, 0.52);
      bu.uColorFlare.value.setRGB(3.6, 1.6, 2.0);
      cu.uCoronaMode.value = 1.0;
      cu.uFadeOut.value = 0.22;
      cu.uCoronaScale.value = profile.coronaScale;
      cu.uMeshScale.value = 1.0;
      cu.uBaseIntensity.value = isCoolGiant ? 0.22 : 0.34;
      cu.uColorInner.value.setRGB(1.05, 0.14, 0.22);
      cu.uColorOuter.value.setRGB(0.42, 0.04, 0.10);
      corona.scale.setScalar(1.0);
      gu.uColor.value.setRGB(0.96, 0.20, 0.26);
      gu.uCoreColor.value.setRGB(1.9, 0.36, 0.28);
      gu.uOuterGlow.value = 0.03;
      uDiffraction.value = 0.0;
    } else if (isCor) {
      // Keep True Color photosphere palette loaded in case star drops below apparentPx < 16 (distant overview)
      bu.uColorLow.value.copy(profile.cLow);
      bu.uColorMid.value.copy(profile.cMid);
      bu.uColorHigh.value.copy(profile.cHigh);
      bu.uColorPeak.value.copy(profile.cPeak);
      bu.uColorLimb.value.copy(profile.cLimb);
      bu.uColorRim.value.setRGB(0.0, 0.0, 0.0);
      cu.uCoronaMode.value = regime;
      cu.uFadeOut.value = 5.0;
      cu.uCoronaScale.value = profile.coronaScale;
      cu.uMeshScale.value = 3.0;
      cu.uBaseIntensity.value = regime === 3 ? 0.96 : regime === 4 ? 0.84 : regime === 5 ? 0.68 : regime === 6 ? 0.08 : 0.86;
      if (regime === 2) {
        // K-corona: Thomson scattering is grey, so it keeps the photospheric tint; F-corona (dust) slightly redder.
        const cm = profile.cMid;
        const cMax = cm ? Math.max(cm.r, cm.g, cm.b, 1e-3) : 1.0;
        const kr = cm ? (cm.r / cMax) * 0.65 + 0.35 : 1.00;
        const kg = cm ? (cm.g / cMax) * 0.65 + 0.35 * 0.97 : 0.97;
        const kb = cm ? (cm.b / cMax) * 0.65 + 0.35 * 0.92 : 0.92;
        cu.uColorInner.value.setRGB(kr, kg, kb);
        cu.uColorOuter.value.setRGB(kr, kg * 0.93, kb * 0.85);
      } else if (regime === 3) {
        cu.uColorInner.value.setRGB(1.00, 0.84, 0.70);
        cu.uColorOuter.value.setRGB(0.86, 0.48, 0.34);
      } else if (regime === 4) {
        cu.uColorInner.value.setRGB(0.98, 0.46, 0.16);
        cu.uColorOuter.value.setRGB(0.52, 0.12, 0.05);
      } else if (regime === 5) {
        cu.uColorInner.value.setRGB(0.64, 0.84, 1.32);
        cu.uColorOuter.value.setRGB(0.22, 0.42, 0.96);
      } else {
        cu.uColorInner.value.setRGB(0.70, 0.82, 1.0);
        cu.uColorOuter.value.setRGB(0.35, 0.48, 0.72);
      }
      corona.scale.setScalar(3.0);
      gu.uOuterGlow.value = 0.0;
      uDiffraction.value = 0.0;
    } else {
      bu.uColorLow.value.copy(profile.cLow);
      bu.uColorMid.value.copy(profile.cMid);
      bu.uColorHigh.value.copy(profile.cHigh);
      bu.uColorPeak.value.copy(profile.cPeak);
      bu.uColorLimb.value.copy(profile.cLimb);
      bu.uColorRim.value.setRGB(0.0, 0.0, 0.0);
      bu.uColorPlage.value.copy(profile.cPlage);
      bu.uColorFlare.value.copy(profile.cFlare);
      cu.uCoronaMode.value = 0.0;
      cu.uFadeOut.value = 0.95;
      cu.uCoronaScale.value = profile.coronaScale;
      cu.uMeshScale.value = 1.0;
      cu.uBaseIntensity.value = profile.coronaIntensity;
      cu.uColorInner.value.copy(profile.cCoronaInner);
      cu.uColorOuter.value.copy(profile.cCoronaOuter);
      corona.scale.setScalar(1.0);
      gu.uColor.value.copy(profile.cCoronaInner);
      gu.uCoreColor.value.copy(profile.cHigh);
      gu.uOuterGlow.value = opts.outerGlow ?? profile.outerGlow;
      uDiffraction.value = opts.diffraction ?? overrides.diffraction ?? profile.diffraction;
    }

    const targetGeo = shared.loops[profile.loopSet] || shared.loops.solar;
    if (loops.geometry !== targetGeo) loops.geometry = targetGeo;
    const haLoop = isNoCorona ? 0.0 : (opts.halphaLoopIntensity ?? profile.halphaLoopIntensity ?? 0.0);
    const haSpic = isNoCorona ? 0.0 : (opts.halphaSpiculeIntensity ?? profile.halphaSpiculeIntensity ?? 0.0);
    lu.uLoopIntensity.value = isHa ? haLoop : isCor ? haLoop * (regime === 2 ? 1.3 : 1.0) : 0.0;
    lu.uLoopHeight.value = (opts.loopHeight ?? profile.loopHeight) * (isCor ? 1.06 : 1.0);
    lu.uSpiculeIntensity.value = isHa ? haSpic : 0.0;
    lu.uColorA.value.setRGB(1.25, 0.10, 0.20);
    lu.uColorB.value.setRGB(2.8, 0.34, 0.56);
    lu.uColorHot.value.setRGB(3.8, 1.55, 1.95);
    loops.visible = (isHa || isCor) && (lu.uLoopIntensity.value > 0.002 || lu.uSpiculeIntensity.value > 0.002);
    glint.visible = !isCor && (gu.uOuterGlow.value > 0.002 || uDiffraction.value > 0.002);
  }

  function applyProfile(profile, opts = {}) {
    currentProfile = profile;
    lastProfileOpts = opts || {};
    sunNear = null;
    manualCme = false;
    const bu = bodyMat.uniforms;
    const lu = loopsMat.uniforms;

    sharedFlow.value = profile.flowSpeed;
    sharedOffset.value.copy(profile.noiseOffset);
    sharedOblXZ.value = opts.oblateXZ ?? overrides.oblateXZ ?? profile.oblateXZ;
    sharedOblY.value = opts.oblateY ?? overrides.oblateY ?? profile.oblateY;
    sharedBulgeAmp.value = opts.bulgeAmp ?? profile.bulgeAmp;
    sharedBulgeFreq.value = opts.bulgeFreq ?? profile.bulgeFreq;
    sharedPulseAmp.value = opts.pulseAmp ?? 0.0;
    sharedPulseNonRad.value = opts.pulseNonRad ?? 0.0;
    sharedTidalAmp.value = opts.tidalAmp ?? 0.0;

    bu.uGranuleScale.value = profile.granuleScale;
    bu.uBaseIntensity.value = profile.intensity;
    bu.uIntensity.value = 1.0;
    bu.uGravityDark.value = opts.gravityDark ?? overrides.gravityDark ?? profile.gravityDark;
    bu.uTempShift.value = 0.0;
    for (let i = 0; i < 12; i++) bu.uSpots.value[i].copy(profile.spots[i]);
    bu.uFlareStrength.value = 0.0;
    bu.uFlareWave.value = 0.0;
    bu.uHotspotStrength.value = 0.0;
    bu.uTransmitTint.value.setRGB(1, 1, 1);
    bu.uPoleTint.value.copy(profile.cPoleTint);
    bu.uEqTint.value.copy(profile.cEqTint);
    uCoronaInt.value = 1.0;
    uCoronaTransmit.value.setRGB(1, 1, 1);
    lu.uErupt.value = 0.0;
    lu.uIntensity.value = 1.0;
    coronaMat.uniforms.uCmePhase.value = 0.0;

    applyFilterColors(profile, lastProfileOpts);
    return profile;
  }

  function applyCase(rc, opts = {}) {
    const prof = classifyStarProfile(rc, {
      ...opts,
      customSpots: opts.customSpots ?? overrides.customSpots
    });
    return applyProfile(prof, opts);
  }

  function setBpRp(newBpRp, opts = {}) {
    const prof = classifyStarProfile(
      opts.rc || { id: String(opts.seed ?? seed), bp_rp: newBpRp, abs_g: opts.absG ?? absG },
      {
        bpRpOverride: newBpRp,
        absGOverride: opts.absG !== undefined ? opts.absG : (opts.rc ? undefined : absG),
        forceArchetype: opts.archetype ?? archetype,
        customSpots: overrides.customSpots
      }
    );
    return applyProfile(prof, opts);
  }

  function setRadius(r) {
    baseRadius = r;
    body.scale.setScalar(r);
    glint.scale.setScalar(r * 4.2);
  }

  function setRenderOrder(bodyOrd, coronaOrd = bodyOrd + 1) {
    body.renderOrder = bodyOrd;
    corona.renderOrder = coronaOrd;
    loops.renderOrder = coronaOrd;
    glint.renderOrder = coronaOrd;
    occulter.renderOrder = coronaOrd + 2;
  }

  function setPulsation(amp, phase, { nonRadial = 0, tempShift = 0 } = {}) {
    sharedPulseAmp.value = amp;
    sharedPulsePhase.value = phase;
    sharedPulseNonRad.value = nonRadial;
    bodyMat.uniforms.uTempShift.value = tempShift;
  }

  function setTidalWorldDir(amp, worldDir) {
    sharedTidalAmp.value = amp;
    if (amp > 0.0005 && worldDir) {
      inverseStarBody(body, TMP_Q);
      sharedTidalDir.value.copy(worldDir).applyQuaternion(TMP_Q).normalize();
    }
  }

  function setHotspotWorldDir(strength, worldDir) {
    bodyMat.uniforms.uHotspotStrength.value = strength;
    if (strength > 0.005 && worldDir) {
      inverseStarBody(body, TMP_Q);
      bodyMat.uniforms.uHotspotDir.value.copy(worldDir).applyQuaternion(TMP_Q).normalize();
    }
  }

  function setFlare(strength, { wave = 0, dir = null, erupt = null } = {}) {
    bodyMat.uniforms.uFlareStrength.value = strength;
    bodyMat.uniforms.uFlareWave.value = wave;
    if (dir) bodyMat.uniforms.uFlareDir.value.copy(dir).normalize();
    if (erupt !== null) loopsMat.uniforms.uErupt.value = erupt;
  }

  function setErupt(val) {
    loopsMat.uniforms.uErupt.value = val;
  }

  function setCmePhase(phase, dir = null) {
    manualCme = true;
    coronaMat.uniforms.uCmePhase.value = clamp(phase, 0, 1);
    if (dir) coronaMat.uniforms.uCmeDir.value.copy(dir).normalize();
  }

  function update(time, camera, height = 1080) {
    sharedTime.value = time;
    const isCor = globalStarFilter === 'coronagraph';
    const isTrue = globalStarFilter === 'true';
    let camDistLocal = 10.0;
    let projY = 2.8;
    let covers = false;
    if (camera) {
      refreshStarFrame(root, body, camera);
      camDistLocal = starEye(sharedEye.value, body, camera);
      projY = camera.projectionMatrix?.elements?.[5] || 2.8;
      loopsMat.uniforms.uAnglePerPixel.value = 2.15 / (camera.isOrthographicCamera
        ? starPixels(body, camera, camDistLocal, height) * camDistLocal : max(1, height) * projY);
      faceEye(root, camera, _facing, _toCam);
      glint.quaternion.copy(_facing);
      if (isCor) {
        // The disc covers the star as deformStar() draws it, up to the slow lobes of a giant.
        const pulse = sharedPulseAmp.value > 0.0005, phase = sharedPulsePhase.value;
        const swell = 1 + (pulse ? sharedPulseAmp.value * sin(phase) : 0);
        const waves = pulse && sharedPulseNonRad.value > 0.001 ? sharedPulseNonRad.value / swell : 0;
        const depart = occulterMat.uniforms.uDepart.value;
        depart.set(sharedTidalAmp.value > 0.0005 ? sharedTidalAmp.value / swell : 0, waves * sin(phase * 1.5), waves * cos(phase * 2));
        shape.rise = depart.x + 1.5 * waves;
        // The star at the height of its pulsation, so that the disc does not come and go with it.
        const peak = 1 + (pulse ? sharedPulseAmp.value + 1.5 * sharedPulseNonRad.value : 0) + (sharedTidalAmp.value > 0.0005 ? sharedTidalAmp.value : 0);
        // Closer in, the eye would stand too close to the edge for a disc.
        if (camDistLocal > 1.35 * peak * max(sharedOblXZ.value, sharedOblY.value)) {
          covers = coverStar(occulter, root, body, camera, sharedOblXZ.value * swell, sharedOblY.value * swell, 1.14, shape)
            && starOutline(body, camera, sharedOblXZ.value * peak, sharedOblY.value * peak, height) >= 16;
          occulterMat.uniforms.uReach.value = shape.reach;
          occulterMat.uniforms.uDistance.value = shape.distance;
        }
      }
    }
    const vis = uCoronaInt.value > 0.002 && bodyMat.uniforms.uIntensity.value > 0.002;
    const showOcc = isCor && vis && covers;
    occulter.visible = showOcc;
    if (bodyMat.uniforms.uFilterMode) {
      bodyMat.uniforms.uFilterMode.value = showOcc ? 2.0 : (globalStarFilter === 'halpha' ? 1.0 : 0.0);
    }
    if (isCor && !manualCme) {
      const reg = coronaMat.uniforms.uCoronaMode.value;
      if (reg >= 1.5 && reg < 3.5) {
        // Gentle periodic Three-Part CME on quiet Sun/FGK (~26 s cycle), faster on active flare M dwarfs (~13 s).
        const rate = reg >= 2.5 ? 0.077 : 0.038;
        const cyc = (time * rate) % 1.0;
        coronaMat.uniforms.uCmePhase.value = cyc < 0.42 ? cyc / 0.42 : 0.0;
      } else {
        coronaMat.uniforms.uCmePhase.value = 0.0;
      }
    }
    // Next to an uncovered disc no camera sees the corona or the prominences.
    corona.visible = vis && (!isCor || showOcc) && coronaMat.uniforms.uBaseIntensity.value > 0.002;
    loops.visible = !isTrue && (!isCor || showOcc) && vis && (loopsMat.uniforms.uLoopIntensity.value > 0.002 || loopsMat.uniforms.uSpiculeIntensity.value > 0.002);
    loopsMat.uniforms.uIntensity.value = isTrue ? 0.0 : uCoronaInt.value;
    glint.visible = !showOcc && vis && (glintMat.uniforms.uOuterGlow.value > 0.002 || uDiffraction.value > 0.002);
  }

  const api = {
    root,
    body,
    corona,
    loops,
    glint,
    shell,
    bodyMat,
    coronaMat,
    loopsMat,
    glintMat,
    shellMat,
    get profile() { return currentProfile; },
    get baseRadius() { return baseRadius; },
    applyProfile,
    applyCase,
    setBpRp,
    setRadius,
    setRenderOrder,
    setPulsation,
    setTidalWorldDir,
    setHotspotWorldDir,
    setFlare,
    setErupt,
    setCmePhase,
    setOverrides(next) { overrides = { ...overrides, ...next }; },
    _setSunNear(n) { sunNear = n; },
    _useLoopSet(name) { const g = shared.loops[name]; if (g && loops.geometry !== g) loops.geometry = g; },
    refreshFilter() {
      if (sunNear !== null) applyCanonicalSun(api, { near: sunNear });
      else if (currentProfile) applyFilterColors(currentProfile, lastProfileOpts);
    },
    update
  };
  applyProfile(initProfile);
  liveStarAssets.add(api);
  if (track) track({ dispose: () => liveStarAssets.delete(api) });
  return api;
}

// ---------------------------------------------------------------------------
// 5. Reusable Phenomenon Props (Mass-Transfer Stream, Shock Shell, Ringed Body)
// ---------------------------------------------------------------------------

/** Curved ballistic L1 plasma mass-transfer stream ribbon for semi-detached Algol binaries. */
export function makeMassTransferStream(lean, track) {
  const shared = getSharedStarResources(lean);
  if (track) track({ dispose: () => shared.release() });
  const segs = lean ? 36 : 64;
  const verts = new Float32Array((segs + 1) * 2 * 3);
  const uvs = new Float32Array((segs + 1) * 2 * 2);
  const idx = [];
  for (let i = 0; i <= segs; i++) {
    const t = i / segs;
    uvs[i * 4] = t; uvs[i * 4 + 1] = -1;
    uvs[i * 4 + 2] = t; uvs[i * 4 + 3] = 1;
    if (i < segs) {
      const a = i * 2;
      idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
  }
  const geo = track(new T.BufferGeometry());
  const posAttr = new T.BufferAttribute(verts, 3);
  geo.setAttribute('position', posAttr);
  geo.setAttribute('uv', new T.BufferAttribute(uvs, 2));
  geo.setIndex(idx);

  const mat = track(new T.ShaderMaterial({
    name: 'L1 Mass Transfer Stream',
    side: T.DoubleSide,
    transparent: true,
    depthWrite: false,
    blending: T.AdditiveBlending,
    uniforms: {
      uField: { value: shared.field },
      uTime: { value: 0 },
      uOpacity: { value: 0.85 },
      uColDonor: { value: new T.Color(1.4, 0.55, 0.16) },
      uColImpact: { value: new T.Color(1.4, 2.3, 4.4) }
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform highp sampler3D uField;
      uniform float uTime;
      uniform float uOpacity;
      uniform vec3 uColDonor;
      uniform vec3 uColImpact;
      varying vec2 vUv;
      void main() {
        float t = vUv.x;
        float q = vUv.y;
        float core = exp(-q * q * 9.0);
        vec4 n = texture(uField, vec3(t * 2.4 - uTime * 0.52, q * 0.55, uTime * 0.08));
        vec4 n2 = texture(uField, vec3(t * 6.2 - uTime * 0.95, q * 1.1 + n.r * 0.25, uTime * 0.14));
        float fil = smoothstep(0.24, 0.78, n.g * 0.58 + n2.b * 0.42);
        float ends = smoothstep(0.0, 0.08, t) * (1.0 - smoothstep(0.92, 1.0, t));
        float accel = mix(0.62, 1.45, t * t);
        float e = core * (0.28 + 1.35 * fil) * ends * accel * uOpacity;
        vec3 col = mix(uColDonor, uColImpact, smoothstep(0.32, 0.96, t)) * e;
        float impactOffset = (t - 0.94) / 0.08;
        col += uColImpact * exp(-impactOffset * impactOffset) * core * uOpacity * 1.6;
        gl_FragColor = vec4(min(col, vec3(10.0)), 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `
  }));

  const mesh = new T.Mesh(geo, mat);
  mesh.name = 'L1 Mass Transfer Stream';
  mesh.frustumCulled = false;
  mesh.renderOrder = 4;

  const p0 = new T.Vector3(), p1 = new T.Vector3(), p2 = new T.Vector3();
  const pt = new T.Vector3(), ptNext = new T.Vector3(), tan = new T.Vector3();
  const side = new T.Vector3(), toCam = new T.Vector3(), camLocal = new T.Vector3();
  const invMat = new T.Matrix4(), perp = new T.Vector3();

  function update(donorPos, donorR, accPos, accR, time, camera, width = 0.16, curveMul = 0.19) {
    mat.uniforms.uTime.value = time;
    TMP_V.subVectors(accPos, donorPos);
    const sep = max(0.01, TMP_V.length());
    TMP_V.divideScalar(sep);
    perp.set(-TMP_V.z, 0, TMP_V.x).normalize();

    // Start at donor L1 nose, curve sideways via Coriolis deflection, strike accretor's leading limb.
    p0.copy(donorPos).addScaledVector(TMP_V, donorR * 0.92);
    p1.copy(donorPos).lerp(accPos, 0.54).addScaledVector(perp, sep * curveMul).addScaledVector(WORLD_UP, curveMul > 0.01 ? 0.05 : 0.0);
    p2.copy(accPos).addScaledVector(TMP_V, -accR * 0.88).addScaledVector(perp, accR * curveMul * 2.1);

    if (camera && mesh.parent) {
      mesh.parent.updateWorldMatrix(true, false);
      invMat.copy(mesh.parent.matrixWorld).invert();
      camLocal.setFromMatrixPosition(camera.matrixWorld).applyMatrix4(invMat);
    } else {
      camLocal.set(0, 1, 9);
    }

    const evalBez = (t, out) => {
      const it = 1 - t;
      out.set(
        it * it * p0.x + 2 * it * t * p1.x + t * t * p2.x,
        it * it * p0.y + 2 * it * t * p1.y + t * t * p2.y,
        it * it * p0.z + 2 * it * t * p1.z + t * t * p2.z
      );
    };

    for (let i = 0; i <= segs; i++) {
      const t = i / segs;
      evalBez(t, pt);
      evalBez(min(1, t + 0.015), ptNext);
      tan.subVectors(ptNext, pt).normalize();
      toCam.subVectors(camLocal, pt).normalize();
      side.crossVectors(tan, toCam);
      if (side.lengthSq() < 1e-5) side.copy(WORLD_UP);
      else side.normalize();
      const w = width * (0.42 + 0.72 * sin(t * PI) + 0.35 * (1 - t));
      const k = i * 6;
      verts[k] = pt.x - side.x * w; verts[k + 1] = pt.y - side.y * w; verts[k + 2] = pt.z - side.z * w;
      verts[k + 3] = pt.x + side.x * w; verts[k + 4] = pt.y + side.y * w; verts[k + 5] = pt.z + side.z * w;
    }
    posAttr.needsUpdate = true;
    return p2;
  }

  return { mesh, mat, update };
}

/** Expanding delicate turbulent gaseous shock mist (BackSide, heavily shredded - zero soap-bubble edge!). */
export function makeShockShell(lean, track) {
  const shared = getSharedStarResources(lean);
  if (track) track({ dispose: () => shared.release() });
  const geo = track(new T.SphereGeometry(1, lean ? 36 : 64, lean ? 24 : 40));
  const mat = track(new T.ShaderMaterial({
    name: 'Atmospheric Shock Shell',
    side: T.BackSide,
    transparent: true,
    depthWrite: false,
    blending: T.AdditiveBlending,
    uniforms: {
      uField: { value: shared.field },
      uTime: { value: 0 },
      uOpacity: { value: 0 },
      uColor: { value: new T.Color(1.2, 0.85, 0.55) }
    },
    vertexShader: /* glsl */ `
      varying vec3 vN;
      varying vec3 vV;
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vN = normalize(normalMatrix * normal);
        vV = normalize(-mv.xyz);
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform highp sampler3D uField;
      uniform float uTime;
      uniform float uOpacity;
      uniform vec3 uColor;
      varying vec3 vN;
      varying vec3 vV;
      varying vec3 vDir;
      void main() {
        if (uOpacity < 0.002) discard;
        float ndv = clamp(dot(-normalize(vN), normalize(vV)), 0.0, 1.0);
        // Wide silky fade at both outer limb (zero bubble circle!) and dead center.
        float shell = smoothstep(0.06, 0.62, ndv) * pow(1.0 - ndv, 2.2);
        vec4 n1 = texture(uField, vDir * 1.45 + vec3(uTime * 0.04, -uTime * 0.03, 0.2));
        vec4 n2 = texture(uField, vDir.yzx * 3.8 + (n1.rgb - 0.5) * 0.65 - vec3(0.0, uTime * 0.06, 0.0));
        float asym = 0.25 + 0.95 * smoothstep(-0.2, 0.85, dot(vDir, normalize(vec3(0.76, 0.44, 0.18))));
        float wisp = pow(smoothstep(0.30, 0.78, n1.g * 0.55 + n2.b * 0.45), 2.3) * asym;
        vec3 col = uColor * shell * wisp * uOpacity * 1.35;
        if (dot(col, col) < 1e-6) discard;
        gl_FragColor = vec4(min(col, vec3(4.0)), 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `
  }));
  const mesh = new T.Mesh(geo, mat);
  mesh.renderOrder = 5;
  mesh.raycast = () => {};
  return { mesh, mat };
}

/** Dark substellar giant with a wide tilted multi-gap ring system (J1407b-like / ringed exoplanet). */
export function makeRingedCompanion({ bodyRadius = 0.22, ringInner = 0.36, ringOuter = 1.65, lean = false, track } = {}) {
  const group = new T.Group();
  group.name = 'Ringed Companion';
  const bodyGeo = track(new T.SphereGeometry(bodyRadius, lean ? 28 : 48, lean ? 20 : 32));
  const bodyMat = track(new T.ShaderMaterial({
    name: 'Ringed Companion Body',
    uniforms: { uStarPos: { value: new T.Vector3(0, 0, 0) } },
    vertexShader: /* glsl */ `
      varying vec3 vWP;
      varying vec3 vWN;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWP = wp.xyz;
        vWN = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uStarPos;
      varying vec3 vWP;
      varying vec3 vWN;
      void main() {
        vec3 wn = normalize(vWN);
        vec3 toCam = normalize(cameraPosition - vWP);
        vec3 toStar = normalize(uStarPos - vWP);
        float ndv = clamp(dot(wn, toCam), 0.0, 1.0);
        float ndl = dot(wn, toStar);
        vec3 col = vec3(0.002, 0.002, 0.003);
        float rim = pow(1.0 - ndv, 9.0) * smoothstep(-0.3, 0.5, ndl + 0.35);
        col += vec3(0.95, 0.58, 0.28) * rim * 0.9;
        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `
  }));
  const body = new T.Mesh(bodyGeo, bodyMat);
  body.renderOrder = 6;
  group.add(body);

  const ringGeo = track(new T.RingGeometry(ringInner, ringOuter, lean ? 96 : 160, 1));
  const ringMat = track(new T.ShaderMaterial({
    name: 'Companion Multi-Gap Rings',
    side: T.DoubleSide,
    transparent: true,
    depthWrite: false,
    blending: T.NormalBlending,
    uniforms: {
      uRIn: { value: ringInner },
      uROut: { value: ringOuter },
      uSeed: { value: 1.7 },
      uStarCol: { value: new T.Color(1.0, 0.68, 0.38) },
      uOpacity: { value: 0.92 }
    },
    vertexShader: /* glsl */ `
      varying vec3 vLP;
      varying vec3 vWP;
      void main() {
        vLP = position;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWP = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uRIn;
      uniform float uROut;
      uniform float uSeed;
      uniform vec3 uStarCol;
      uniform float uOpacity;
      varying vec3 vLP;
      varying vec3 vWP;
      void main() {
        float r = (length(vLP.xy) - uRIn) / max(0.01, uROut - uRIn);
        if (r < 0.0 || r > 1.0) discard;
        // Multi-frequency concentric absorbing ringlets with sharp Cassini-like gaps.
        float bands = 0.52 + 0.24 * sin(r * 46.0 + uSeed) + 0.16 * cos(r * 118.0 - uSeed * 2.1) + 0.08 * sin(r * 240.0);
        float gap1 = smoothstep(0.022, 0.048, abs(r - 0.31));
        float gap2 = smoothstep(0.018, 0.042, abs(r - 0.62));
        float gap3 = smoothstep(0.012, 0.028, abs(r - 0.81));
        float env = smoothstep(0.0, 0.06, r) * (1.0 - smoothstep(0.86, 1.0, r));
        float tau = clamp(bands * gap1 * gap2 * gap3 * env * 1.45, 0.0, 1.4);
        float alpha = (1.0 - exp(-tau)) * uOpacity;
        if (alpha < 0.01) discard;
        float rim = tau * exp(-tau * 1.9) * 1.85;
        vec3 col = vec3(0.008, 0.006, 0.005) + uStarCol * rim * 0.42;
        gl_FragColor = vec4(col, alpha);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `
  }));
  const rings = new T.Mesh(ringGeo, ringMat);
  rings.rotation.x = PI * 0.5;
  rings.renderOrder = 6;
  group.add(rings);

  return { group, body, rings, bodyMat, ringMat };
}
