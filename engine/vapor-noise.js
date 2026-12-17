import {
  Data3DTexture, LinearFilter, LinearMipmapLinearFilter,
  NoColorSpace, RedFormat, RepeatWrapping, UnsignedByteType,
} from 'three';

// Seamless 3D turbulent weather billows (WebGL2 R8 Data3DTexture, no #extension).
// 4-octave periodic isotropic gradient FBM with mild fine-octave intermittency.
// Range: normalized R8 in [0, 1], centered at 0.50, using a logistic transform for soft tails.
// GLSL (WebGL2 / GLSL 300 es):
//   uniform highp sampler3D uVapor;
//   float d = texture(uVapor, uvw).r;          // clouds/steam: smoothstep(0.42, 0.88, d)
//   float m = textureLod(uVapor, uvw, lod).r;  // hurricanes/fog via trilinear mipmaps
export function vaporNoise({ size = 48, seed = 421 } = {}) {
  if(!Number.isInteger(size)||size<4||size>128||!Number.isFinite(seed))throw new RangeError('Bad vapor noise options');
  const n = size;
  const total = n * n * n;
  const acc = new Float32Array(total);
  const data = new Uint8Array(total);

  // Deterministic splitmix32 PRNG (avalanche-safe for all integer seeds).
  let state = (Math.imul(seed | 0, 0x9e3779b1) ^ 0x85ebca6b) >>> 0;
  const nextU32 = () => {
    state = (state + 0x9e3779b9) | 0;
    let t = Math.imul(state ^ (state >>> 16), 0x85ebca6b);
    t = Math.imul(t ^ (t >>> 13), 0xc2b2ae35);
    return (t ^ (t >>> 16)) >>> 0;
  };

  // 256 isotropic unit-sphere gradients via Fibonacci lattice (no axis bias).
  const gxTab = new Float32Array(256), gyTab = new Float32Array(256), gzTab = new Float32Array(256);
  const golden = Math.PI * (3 - Math.sqrt(5));
  for (let i = 0; i < 256; i++) {
    const y = 1 - ((i + 0.5) * 2) / 256;
    const r = Math.sqrt(Math.max(0, 1 - y * y));
    const a = golden * i;
    gxTab[i] = Math.cos(a) * r;
    gyTab[i] = y;
    gzTab[i] = Math.sin(a) * r;
  }

  // Coprime Nyquist-safe periods prevent inter-octave lattice alignment.
  const scale = Math.min(1, n / 48);
  const periods = [4, 7, 13, 23].map((p) => Math.max(2, Math.round(p * scale)));
  const weights = [1.0, 0.52, 0.27, 0.14];
  const maxP = periods[3];

  // Scratch buffers allocated once; zero allocations inside voxel loops.
  const lat = new Uint8Array(maxP * maxP * maxP);
  const x0 = new Int32Array(n), x1 = new Int32Array(n), fx = new Float32Array(n), ux = new Float32Array(n);
  const y0 = new Int32Array(n), y1 = new Int32Array(n), fy = new Float32Array(n), uy = new Float32Array(n);
  const z0 = new Int32Array(n), z1 = new Int32Array(n), fz = new Float32Array(n), uz = new Float32Array(n);
  const rowA = new Float32Array(maxP), rowB = new Float32Array(maxP);

  const fillAxis = (p, off, i0, i1, frac, fade) => {
    const step = p / n;
    for (let i = 0; i < n; i++) {
      const c = i * step + off, cell = Math.floor(c), f = c - cell, c0 = cell % p;
      i0[i] = c0;
      i1[i] = c0 + 1 === p ? 0 : c0 + 1;
      frac[i] = f;
      fade[i] = f * f * f * (f * (f * 6 - 15) + 10);
    }
  };

  for (let o = 0; o < 4; o++) {
    const p = periods[o], p2 = p * p, p3 = p2 * p;
    const amp = weights[o], mod = o >= 2 ? 0.28 : 0;
    for (let i = 0; i < p3; i++) lat[i] = nextU32() & 255;
    fillAxis(p, (nextU32() / 4294967296) * p, x0, x1, fx, ux);
    fillAxis(p, (nextU32() / 4294967296) * p, y0, y1, fy, uy);
    fillAxis(p, (nextU32() / 4294967296) * p, z0, z1, fz, uz);

    // Pre-blend Y and Z gradients per row so the X inner loop needs only 4 FMAs.
    let base = 0;
    for (let z = 0; z < n; z++) {
      const k0 = z0[z] * p2, k1 = z1[z] * p2, fz0 = fz[z], fz1 = fz0 - 1, wz1 = uz[z], wz0 = 1 - wz1;
      for (let y = 0; y < n; y++) {
        const j0 = y0[y] * p, j1 = y1[y] * p, fy0 = fy[y], fy1 = fy0 - 1, wy1 = uy[y], wy0 = 1 - wy1;
        const w00 = wy0 * wz0, w01 = wy1 * wz0, w10 = wy0 * wz1, w11 = wy1 * wz1;
        const r00 = j0 + k0, r01 = j1 + k0, r10 = j0 + k1, r11 = j1 + k1;
        for (let ix = 0; ix < p; ix++) {
          const g00 = lat[r00 + ix], g01 = lat[r01 + ix], g10 = lat[r10 + ix], g11 = lat[r11 + ix];
          rowA[ix] = w00 * gxTab[g00] + w01 * gxTab[g01] + w10 * gxTab[g10] + w11 * gxTab[g11];
          rowB[ix] = w00 * (gyTab[g00] * fy0 + gzTab[g00] * fz0) + w01 * (gyTab[g01] * fy1 + gzTab[g01] * fz0)
            + w10 * (gyTab[g10] * fy0 + gzTab[g10] * fz1) + w11 * (gyTab[g11] * fy1 + gzTab[g11] * fz1);
        }
        for (let x = 0; x < n; x++) {
          const i0 = x0[x], i1 = x1[x], f = fx[x];
          const n0 = rowA[i0] * f + rowB[i0], n1 = rowA[i1] * (f - 1) + rowB[i1];
          const idx = base + x;
          acc[idx] += amp * (1 + mod * acc[idx]) * (n0 + (n1 - n0) * ux[x]);
        }
        base += n;
      }
    }
  }

  // Standardize by exact mean/std then shape via logistic sigmoid for stable R8 contrast.
  let sum = 0, sumSq = 0;
  for (let i = 0; i < total; i++) { const v = acc[i]; sum += v; sumSq += v * v; }
  const mean = sum / total;
  const variance = Math.max(0, sumSq / total - mean * mean);
  const invStd = variance > 1e-12 ? 1.44 / Math.sqrt(variance) : 0;
  for (let i = 0; i < total; i++) data[i] = ((255 / (1 + Math.exp((mean - acc[i]) * invStd))) + 0.5) | 0;

  const tex = new Data3DTexture(data, n, n, n);
  tex.format = RedFormat; tex.internalFormat = 'R8'; tex.type = UnsignedByteType;
  tex.colorSpace = NoColorSpace; tex.unpackAlignment = 1;
  tex.wrapS = tex.wrapT = tex.wrapR = RepeatWrapping;
  tex.magFilter = LinearFilter; tex.minFilter = LinearMipmapLinearFilter;
  tex.generateMipmaps = true; tex.needsUpdate = true;
  return tex;
}
