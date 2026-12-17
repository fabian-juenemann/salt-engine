import {
  Color, DataTexture, EquirectangularReflectionMapping, HalfFloatType,
  LinearFilter, LinearMipmapLinearFilter, LinearSRGBColorSpace, PMREMGenerator, RGBAFormat, RepeatWrapping, Vector3
} from 'three';

// HDR environment light for Salt 2.0 (M2 Light Core).
//
// The CPU stages (RGBE decode, solar disc extraction and removal, SH9, horizon ring and the
// half-float conversion) are plain self-contained functions. The inline Blob worker is built
// from their source text, so the worker and the main-thread fallback run the same code.
//
// Direction convention: Three's equirectUv, u = atan(z, x) / 2pi + 0.5 and v = asin(y) / pi + 0.5.
// Decoded rows are top-first (row 0 looks up), so for column x and row y:
// theta = pi (y + 0.5) / H, phi = 2 pi (x + 0.5) / W and
// dir = (-sin(theta) cos(phi), cos(theta), -sin(theta) sin(phi)).

/**
 * Decode a Radiance RGBE (.hdr) file. Returns linear RGBA float data with rows top-first.
 * @param {ArrayBuffer|Uint8Array} buffer
 */
export function decodeRGBE(buffer) {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  const n = bytes.length;
  let pos = 0, line = '', first = true;
  for (;;) {
    if (pos >= n) throw Error('RGBE: header has no end');
    let end = pos;
    while (end < n && bytes[end] !== 10) end++;
    line = '';
    for (let k = pos; k < end; k++) line += String.fromCharCode(bytes[k]);
    pos = end + 1;
    line = line.replace(/\r$/, '');
    if (first && !/^#\?/.test(line)) throw Error('RGBE: missing #? signature');
    first = false;
    if (/^FORMAT=/.test(line) && line !== 'FORMAT=32-bit_rle_rgbe') throw Error('RGBE: unsupported ' + line);
    if (line === '') break;
  }
  let end = pos;
  while (end < n && bytes[end] !== 10) end++;
  line = '';
  for (let k = pos; k < end; k++) line += String.fromCharCode(bytes[k]);
  pos = end + 1;
  const match = /^-Y\s+(\d+)\s+\+X\s+(\d+)/.exec(line.replace(/\r$/, ''));
  if (!match) throw Error('RGBE: unsupported resolution line ' + line);
  const height = +match[1], width = +match[2];
  if (!(width > 0 && height > 0)) throw Error('RGBE: empty image');
  const data = new Float32Array(width * height * 4);
  const row = new Uint8Array(width * 4);
  for (let y = 0; y < height; y++) {
    if (width >= 8 && width <= 32767 && pos + 4 <= n && bytes[pos] === 2 && bytes[pos + 1] === 2 &&
        bytes[pos + 2] === (width >> 8 & 255) && bytes[pos + 3] === (width & 255)) {
      pos += 4;
      for (let c = 0; c < 4; c++) {
        let x = 0;
        while (x < width) {
          if (pos >= n) throw Error('RGBE: truncated scanline');
          let code = bytes[pos++];
          if (code > 128) {
            code -= 128;
            if (x + code > width) throw Error('RGBE: run overflows scanline');
            if (pos >= n) throw Error('RGBE: truncated scanline');
            const v = bytes[pos++];
            while (code--) row[(x++) * 4 + c] = v;
          } else {
            if (code === 0 || x + code > width) throw Error('RGBE: bad literal run');
            if (pos + code > n) throw Error('RGBE: truncated scanline');
            while (code--) row[(x++) * 4 + c] = bytes[pos++];
          }
        }
      }
    } else {
      if (pos + width * 4 > n) throw Error('RGBE: truncated flat scanline');
      for (let k = 0; k < width * 4; k++) row[k] = bytes[pos++];
    }
    let o = y * width * 4;
    for (let x = 0; x < width; x++, o += 4) {
      const e = row[x * 4 + 3];
      if (e) {
        const s = Math.pow(2, e - 136);
        data[o] = row[x * 4] * s; data[o + 1] = row[x * 4 + 1] * s; data[o + 2] = row[x * 4 + 2] * s;
      }
      data[o + 3] = 1;
    }
  }
  return {data, width, height};
}

/**
 * Order-2 spherical harmonics (9 RGB radiance projections, Three's SphericalHarmonics3 basis and
 * order) of an equirectangular float image with rows top-first. The result feeds a Three
 * LightProbe directly; irradiance is sum(c_i A_l Y_i(n)) with A = pi, 2pi/3, pi/4.
 * @returns {Float32Array} 27 floats [R0,G0,B0, R1,G1,B1, ...]
 */
export function computeSH9(data, width, height, options) {
  const stride = options && options.stride || 4;
  const W = width, H = height, dT = Math.PI / H, dP = 2 * Math.PI / W;
  const cp = new Float64Array(W), sp = new Float64Array(W);
  for (let x = 0; x < W; x++) { const p = dP * (x + 0.5); cp[x] = -Math.cos(p); sp[x] = -Math.sin(p); }
  const acc = new Float64Array(27);
  let wsum = 0;
  for (let y = 0; y < H; y++) {
    const t = dT * (y + 0.5), st = Math.sin(t), dy = Math.cos(t), dw = st * dT * dP;
    let r0 = 0, g0 = 0, b0 = 0, r1 = 0, g1 = 0, b1 = 0, r2 = 0, g2 = 0, b2 = 0, r3 = 0, g3 = 0, b3 = 0;
    let r4 = 0, g4 = 0, b4 = 0, r5 = 0, g5 = 0, b5 = 0, r6 = 0, g6 = 0, b6 = 0, r7 = 0, g7 = 0, b7 = 0;
    let r8 = 0, g8 = 0, b8 = 0;
    let i = y * W * stride;
    for (let x = 0; x < W; x++, i += stride) {
      let r = data[i], g = data[i + 1], b = data[i + 2];
      if (!(r >= 0 && r < 1e30)) r = 0;
      if (!(g >= 0 && g < 1e30)) g = 0;
      if (!(b >= 0 && b < 1e30)) b = 0;
      const dx = st * cp[x], dz = st * sp[x];
      const y1 = 0.488602511902920 * dy, y2 = 0.488602511902920 * dz, y3 = 0.488602511902920 * dx;
      const y4 = 1.092548430592079 * dx * dy, y5 = 1.092548430592079 * dy * dz;
      const y6 = 0.315391565252520 * (3 * dz * dz - 1), y7 = 1.092548430592079 * dx * dz;
      const y8 = 0.546274215296040 * (dx * dx - dy * dy);
      r0 += r; g0 += g; b0 += b;
      r1 += r * y1; g1 += g * y1; b1 += b * y1; r2 += r * y2; g2 += g * y2; b2 += b * y2;
      r3 += r * y3; g3 += g * y3; b3 += b * y3; r4 += r * y4; g4 += g * y4; b4 += b * y4;
      r5 += r * y5; g5 += g * y5; b5 += b * y5; r6 += r * y6; g6 += g * y6; b6 += b * y6;
      r7 += r * y7; g7 += g * y7; b7 += b * y7; r8 += r * y8; g8 += g * y8; b8 += b * y8;
    }
    const k0 = 0.282094791773878 * dw;
    acc[0] += r0 * k0; acc[1] += g0 * k0; acc[2] += b0 * k0;
    acc[3] += r1 * dw; acc[4] += g1 * dw; acc[5] += b1 * dw; acc[6] += r2 * dw; acc[7] += g2 * dw; acc[8] += b2 * dw;
    acc[9] += r3 * dw; acc[10] += g3 * dw; acc[11] += b3 * dw; acc[12] += r4 * dw; acc[13] += g4 * dw; acc[14] += b4 * dw;
    acc[15] += r5 * dw; acc[16] += g5 * dw; acc[17] += b5 * dw; acc[18] += r6 * dw; acc[19] += g6 * dw; acc[20] += b6 * dw;
    acc[21] += r7 * dw; acc[22] += g7 * dw; acc[23] += b7 * dw; acc[24] += r8 * dw; acc[25] += g8 * dw; acc[26] += b8 * dw;
    wsum += dw * W;
  }
  const out = new Float32Array(27), norm = 4 * Math.PI / wsum;
  for (let k = 0; k < 27; k++) out[k] = acc[k] * norm;
  return out;
}

/**
 * Find the brightest compact emitter of an equirectangular float image (rows top-first) and
 * decide whether it is a sun.
 *
 * The disc is defined as the cap of sunRadius degrees around its own excess-weighted centroid.
 * The background is the per-channel median over the annulus background[0]..background[1]
 * degrees around the same centre. Irradiance is the normal irradiance of the excess,
 * integral of max(0, C - background) over the cap, so removing the excess from the image and
 * adding a directional light of that irradiance conserves energy. The centre starts at the
 * brightest pixel and is refined until it moves less than 0.005 degrees (at most 8 passes).
 *
 * visible is true for a sun: above -1 degree elevation, a half-maximum core between coreMin
 * (2e-5 sr, a quarter of the 0.53 degree disc) and coreMax (4e-4 sr) steradians, a peak at
 * least minDominance (600) times the background and at least minShare (0.012) of the whole
 * sphere's luminous flux. A point lamp fails the core floor, a softbox the core cap, a window
 * or an overcast sky the dominance and share; their result still describes the brightest
 * emitter.
 *
 * direction is a unit vector toward the emitter, color is the irradiance divided by its
 * luminance (so color * intensity is the RGB irradiance) and intensity is the luminance of
 * that irradiance.
 */
export function extractSun(data, width, height, options) {
  const o = options || {}, stride = o.stride || 4;
  const D = Math.PI / 180, R = (o.sunRadius || 2.5) * D;
  const bgIn = (o.background ? o.background[0] : 4) * D, bgOut = (o.background ? o.background[1] : 8) * D;
  const coreMin = o.coreMin ?? 2e-5, coreMax = o.coreMax ?? 4e-4;
  const minDominance = o.minDominance ?? 600, minShare = o.minShare ?? 0.012;
  const W = width, H = height, dT = Math.PI / H, dP = 2 * Math.PI / W;
  const cp = new Float64Array(W), sp = new Float64Array(W), st = new Float64Array(H), ct = new Float64Array(H);
  for (let x = 0; x < W; x++) { const p = dP * (x + 0.5); cp[x] = -Math.cos(p); sp[x] = -Math.sin(p); }
  for (let y = 0; y < H; y++) { const t = dT * (y + 0.5); st[y] = Math.sin(t); ct[y] = Math.cos(t); }
  let peak = 0, pi = -1, flux = 0;
  for (let y = 0; y < H; y++) {
    let i = y * W * stride, row = 0;
    for (let x = 0; x < W; x++, i += stride) {
      const l = 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2];
      if (!(l > 0 && l < 1e30)) continue;
      row += l;
      if (l > peak) { peak = l; pi = y * W + x; }
    }
    flux += row * st[y] * dT * dP;
  }
  const none = {direction: [0, 1, 0], color: [1, 1, 1], intensity: 0, irradiance: [0, 0, 0],
    background: [0, 0, 0], visible: false, peak: 0, dominance: 0, share: 0, coreSolidAngle: 0,
    elevation: 90, radius: R / D, iterations: 0};
  if (pi < 0) return none;
  let py = Math.floor(pi / W), px = pi % W;
  let cx = st[py] * cp[px], cy = ct[py], cz = st[py] * sp[px];
  const maxRows = Math.min(H, Math.ceil(2 * bgOut / dT) + 4);
  const sr = new Float32Array(maxRows * W), sg = new Float32Array(maxRows * W), sb = new Float32Array(maxRows * W);
  const sl = new Float32Array(maxRows * W);
  const cIn = Math.cos(bgIn), cOut = Math.cos(bgOut), cR = Math.cos(R);
  const median = (a, k) => { const s = a.subarray(0, k).sort(); return k ? (k & 1 ? s[k >> 1] : 0.5 * (s[k / 2 - 1] + s[k / 2])) : 0; };
  let bgR = 0, bgG = 0, bgB = 0, bgL = 0, er = 0, eg = 0, eb = 0, core = 0, iterations = 0;
  // Fixed point of centre -> annulus background -> excess centroid of the cap, from the peak.
  for (let it = 0; it < 8; it++) {
    iterations = it + 1;
    const tc = Math.acos(Math.max(-1, Math.min(1, cy)));
    const y0 = Math.max(0, Math.floor((tc - bgOut) / dT) - 1), y1 = Math.min(H - 1, Math.ceil((tc + bgOut) / dT) + 1);
    let k = 0;
    for (let y = y0; y <= y1 && k < sr.length; y++) {
      const a = st[y] * cx, b = st[y] * cz, c = ct[y] * cy;
      let i = y * W * stride;
      for (let x = 0; x < W; x++, i += stride) {
        const d = a * cp[x] + c + b * sp[x];
        if (d > cIn || d < cOut || k >= sr.length) continue;
        sr[k] = data[i]; sg[k] = data[i + 1]; sb[k] = data[i + 2];
        sl[k] = 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2]; k++;
      }
    }
    bgR = Math.max(0, median(sr, k)); bgG = Math.max(0, median(sg, k)); bgB = Math.max(0, median(sb, k));
    bgL = Math.max(0, median(sl, k));
    const z0 = Math.max(0, Math.floor((tc - R) / dT) - 1), z1 = Math.min(H - 1, Math.ceil((tc + R) / dT) + 1);
    let mx = 0, my = 0, mz = 0;
    er = eg = eb = core = 0;
    for (let y = z0; y <= z1; y++) {
      const a = st[y] * cx, b = st[y] * cz, c = ct[y] * cy, dw = st[y] * dT * dP;
      let i = y * W * stride;
      for (let x = 0; x < W; x++, i += stride) {
        const d = a * cp[x] + c + b * sp[x];
        if (d < cR) continue;
        const r = data[i], g = data[i + 1], bl = data[i + 2];
        if (!(r < 1e30 && g < 1e30 && bl < 1e30)) continue;
        const l = 0.2126 * r + 0.7152 * g + 0.0722 * bl, e = l - bgL;
        if (r > bgR) er += (r - bgR) * dw;
        if (g > bgG) eg += (g - bgG) * dw;
        if (bl > bgB) eb += (bl - bgB) * dw;
        if (l >= 0.5 * peak) core += dw;
        if (e > 0) { const w = e * dw; mx += st[y] * cp[x] * w; my += ct[y] * w; mz += st[y] * sp[x] * w; }
      }
    }
    const m = Math.hypot(mx, my, mz);
    if (!(m > 0)) break;
    const dot = (mx * cx + my * cy + mz * cz) / m;
    cx = mx / m; cy = my / m; cz = mz / m;
    // Converged once the centre moves less than 0.005 degrees.
    if (dot > 0.9999999962) break;
  }
  const el = 0.2126 * er + 0.7152 * eg + 0.0722 * eb;
  const elevation = Math.asin(Math.max(-1, Math.min(1, cy))) / D;
  const dominance = bgL > 0 ? peak / bgL : Infinity, share = flux > 0 ? el / flux : 0;
  const visible = el > 0 && elevation >= -1 && core >= coreMin && core <= coreMax &&
    dominance >= minDominance && share >= minShare;
  const inv = el > 0 ? 1 / el : 0;
  return {direction: [cx, cy, cz], color: el > 0 ? [er * inv, eg * inv, eb * inv] : [1, 1, 1], intensity: el,
    irradiance: [er, eg, eb], background: [bgR, bgG, bgB], visible, peak, dominance, share,
    coreSolidAngle: core, elevation, radius: R / D, iterations};
}

/**
 * Remove an extracted disc in place: inside the cap every channel is clamped to the
 * background, which removes exactly the irradiance extractSun reported.
 * @returns {number} pixels changed
 */
export function removeSun(data, width, height, sun, options) {
  const stride = options && options.stride || 4;
  if (!sun || !(sun.intensity > 0)) return 0;
  const W = width, H = height, dT = Math.PI / H, dP = 2 * Math.PI / W, R = sun.radius * Math.PI / 180;
  const cx = sun.direction[0], cy = sun.direction[1], cz = sun.direction[2], cR = Math.cos(R);
  const br = sun.background[0], bg = sun.background[1], bb = sun.background[2];
  const tc = Math.acos(Math.max(-1, Math.min(1, cy)));
  const y0 = Math.max(0, Math.floor((tc - R) / dT) - 1), y1 = Math.min(H - 1, Math.ceil((tc + R) / dT) + 1);
  let changed = 0;
  for (let y = y0; y <= y1; y++) {
    const t = dT * (y + 0.5), s = Math.sin(t), c = Math.cos(t) * cy;
    let i = y * W * stride;
    for (let x = 0; x < W; x++, i += stride) {
      const p = dP * (x + 0.5);
      if (-s * Math.cos(p) * cx + c - s * Math.sin(p) * cz < cR) continue;
      let hit = false;
      if (data[i] > br) { data[i] = br; hit = true; }
      if (data[i + 1] > bg) { data[i + 1] = bg; hit = true; }
      if (data[i + 2] > bb) { data[i + 2] = bb; hit = true; }
      if (hit) changed++;
    }
  }
  return changed;
}

/**
 * Horizon ring colour profile for horizon-matched clouds (O-02): the mean linear radiance of
 * bins azimuth slices between minElevation and maxElevation degrees. Bin k covers
 * atan(z, x) from -pi + 2 pi k / bins to -pi + 2 pi (k + 1) / bins, which is u from k / bins to
 * (k + 1) / bins in Three's equirectUv.
 * @returns {Float32Array} bins * 3 floats
 */
export function horizonRing(data, width, height, options) {
  const o = options || {}, stride = o.stride || 4, bins = o.bins || 16;
  const lo = (o.minElevation === undefined ? 0 : o.minElevation), hi = o.maxElevation ?? 12;
  const W = width, H = height, dT = Math.PI / H;
  const acc = new Float64Array(bins * 4), out = new Float32Array(bins * 3);
  for (let y = 0; y < H; y++) {
    const t = dT * (y + 0.5), e = 90 - t * 180 / Math.PI;
    if (e < lo || e > hi) continue;
    const w = Math.sin(t);
    let i = y * W * stride;
    for (let x = 0; x < W; x++, i += stride) {
      const k = Math.min(bins - 1, Math.floor((x + 0.5) * bins / W)) * 4;
      const r = data[i], g = data[i + 1], b = data[i + 2];
      if (!(r < 1e30 && g < 1e30 && b < 1e30)) continue;
      acc[k] += r * w; acc[k + 1] += g * w; acc[k + 2] += b * w; acc[k + 3] += w;
    }
  }
  for (let k = 0; k < bins; k++) {
    const w = acc[k * 4 + 3] || 1;
    out[k * 3] = acc[k * 4] / w; out[k * 3 + 1] = acc[k * 4 + 1] / w; out[k * 3 + 2] = acc[k * 4 + 2] / w;
  }
  return out;
}

/**
 * Convert top-first RGBA float data into bottom-first RGBA half floats (flipY already applied,
 * so the texture keeps flipY false). Channels clamp to [0, 65504]; NaN becomes 0.
 * @returns {Uint16Array}
 */
export function toHalfRGBA(data, width, height, options) {
  const stride = options && options.stride || 4;
  const out = new Uint16Array(width * height * 4), f = new Float32Array(1), u = new Uint32Array(f.buffer);
  const half = v => {
    if (!(v > 0)) return 0;
    f[0] = v > 65504 ? 65504 : v;
    const b = u[0], e = b >>> 23 & 255, m = b & 0x7fffff;
    if (e < 103) return 0;
    if (e < 113) { const M = m | 0x800000, s = 126 - e; return (M >>> s) + (M >>> (s - 1) & 1); }
    return ((e - 112) << 10 | m >>> 13) + (m >>> 12 & 1);
  };
  for (let y = 0; y < height; y++) {
    let i = y * width * stride, j = (height - 1 - y) * width * 4;
    for (let x = 0; x < width; x++, i += stride, j += 4) {
      out[j] = half(data[i]); out[j + 1] = half(data[i + 1]); out[j + 2] = half(data[i + 2]); out[j + 3] = 0x3c00;
    }
  }
  return out;
}

/**
 * Run every CPU stage on an RGBE buffer: decode, extract the sun, remove a visible sun, SH9 and
 * the horizon ring of the sun-free image, and the half-float texture data.
 */
export function analyzeHDR(buffer, options) {
  const o = options || {}, now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());
  const t0 = now();
  const img = decodeRGBE(buffer);
  const t1 = now();
  const sun = extractSun(img.data, img.width, img.height, o.sun);
  const removed = sun.visible ? removeSun(img.data, img.width, img.height, sun) : 0;
  const t2 = now();
  const sh9 = computeSH9(img.data, img.width, img.height);
  const t3 = now();
  const horizon = horizonRing(img.data, img.width, img.height, o.horizon);
  const half = toHalfRGBA(img.data, img.width, img.height);
  const t4 = now();
  return {width: img.width, height: img.height, half, sh9, horizon, sun, removed,
    timing: {decode: t1 - t0, sun: t2 - t1, sh9: t3 - t2, pack: t4 - t3, total: t4 - t0}};
}

const STAGES = [decodeRGBE, computeSH9, extractSun, removeSun, horizonRing, toHalfRGBA, analyzeHDR];
const WORKER_SOURCE = `'use strict';\n${STAGES.map(String).join('\n')}
self.onmessage = function (e) {
  try {
    var r = ${analyzeHDR.name}(e.data.buffer, e.data.options);
    r.timing.thread = 'worker';
    self.postMessage(r, [r.half.buffer, r.sh9.buffer, r.horizon.buffer]);
  } catch (err) {
    self.postMessage({error: String(err && err.message || err)});
  }
};
`;

// One Blob URL shared by the running workers, revoked when the last one ends.
let workerURL = null, workerUsers = 0;
const acquireWorkerURL = () => { workerUsers++; return workerURL ??= URL.createObjectURL(new Blob([WORKER_SOURCE], {type: 'text/javascript'})); };
const releaseWorkerURL = () => {
  if (workerUsers > 0 && --workerUsers === 0 && workerURL) { URL.revokeObjectURL?.(workerURL); workerURL = null; }
};
const abortError = () => { const e = Error('EnvLight: aborted'); e.name = 'AbortError'; return e; };

/** The source text of the inline worker (for tests and CSP reviews). */
export function envWorkerSource() { return WORKER_SOURCE; }

/**
 * Analyse an RGBE buffer off the main thread. Uses an inline Blob worker when Worker exists
 * and worker is not false; the buffer is transferred to the worker and the half, SH9 and
 * horizon arrays are transferred back. Without Worker (Node, a strict CSP) the same stages run
 * on the calling thread and timing.thread says 'main'.
 * @param {ArrayBuffer|Uint8Array} buffer
 */
export function analyzeEnvironment(buffer, {worker = true, sun, horizon, signal = null} = {}) {
  const options = {sun, horizon};
  const main = () => {
    if (signal?.aborted) throw abortError();
    const r = analyzeHDR(buffer, options); r.timing.thread = 'main'; return r;
  };
  if (!worker || typeof Worker === 'undefined' || typeof Blob === 'undefined' || typeof URL?.createObjectURL !== 'function')
    return Promise.resolve().then(main);
  if (signal?.aborted) return Promise.reject(abortError());
  return new Promise((resolve, reject) => {
    let w;
    try { w = new Worker(acquireWorkerURL()); } catch { releaseWorkerURL(); Promise.resolve().then(main).then(resolve, reject); return; }
    let ended = false;
    const done = () => {
      if (ended) return;
      ended = true;
      w.onmessage = w.onerror = w.onmessageerror = null; w.terminate(); releaseWorkerURL();
      signal?.removeEventListener?.('abort', abort);
    };
    const abort = () => { done(); reject(abortError()); };
    w.onmessage = e => { done(); if (e.data?.error) reject(Error('EnvLight worker: ' + e.data.error)); else resolve(e.data); };
    w.onerror = e => { done(); e?.preventDefault?.(); reject(Error('EnvLight worker failed: ' + (e?.message ?? 'unknown'))); };
    w.onmessageerror = () => { done(); reject(Error('EnvLight worker: the result could not be received')); };
    signal?.addEventListener?.('abort', abort, {once: true});
    try {
      // An ArrayBuffer is transferred as is; a view is copied first (safe for SharedArrayBuffer views).
      let ab = buffer;
      if (!(buffer instanceof ArrayBuffer)) { const copy = new Uint8Array(buffer.byteLength); copy.set(buffer); ab = copy.buffer; }
      w.postMessage({buffer: ab, options}, [ab]);
    } catch (err) { done(); reject(err); }
  });
}

/**
 * HDR environment light. load() fetches a Radiance .hdr (or takes its bytes), analyses it off
 * the main thread, uploads the sun-free half-float equirect and builds the PMREM from it.
 * The extracted sun is reported separately (sunDirection, sunColor, sunIntensity,
 * sunVisible); a visible sun is removed from the PMREM, sh9 and horizon so it is lit once,
 * by the directional sun light.
 */
export class EnvLight {
  constructor({renderer}) {
    if (!renderer?.isWebGLRenderer) throw TypeError('EnvLight needs a WebGLRenderer');
    this._renderer = renderer;
    this._pmrem = new PMREMGenerator(renderer);
    this._texture = null;
    this._pmremTarget = null;
    this._abort = null;
    this._sh9 = null;
    this._horizon = null;
    this._sun = null;
    this._sunDirection = new Vector3(0, 1, 0);
    this._sunColor = new Color(1, 1, 1);
    this._sunIntensity = 0;
    this._sunVisible = false;
    this._equirect = null;
    this._timing = null;
    this._serial = 0;
    this._disposed = false;
  }

  get texture() { return this._texture; }
  get equirect() { return this._equirect; }
  get sh9() { return this._sh9; }
  get horizon() { return this._horizon; }
  get sun() { return this._sun; }
  get sunDirection() { return this._sunDirection; }
  get sunColor() { return this._sunColor; }
  get sunIntensity() { return this._sunIntensity; }
  get sunVisible() { return this._sunVisible; }
  get timing() { return this._timing; }
  get disposed() { return this._disposed; }

  async load(source, {worker = true, sun, horizon, mipmaps = false, keepEquirect = true} = {}) {
    if (this._disposed) throw Error('EnvLight is disposed');
    if (!(typeof source === 'string' || source instanceof URL || source instanceof ArrayBuffer || source instanceof Uint8Array))
      throw TypeError('EnvLight.load expects a URL, an ArrayBuffer or a Uint8Array');
    const serial = ++this._serial;
    // A newer load or dispose() wins: it aborts the fetch and terminates the worker of this one.
    this._abort?.abort();
    const control = this._abort = typeof AbortController === 'function' ? new AbortController() : null;
    const signal = control?.signal ?? null;
    const stale = () => this._disposed || serial !== this._serial;
    let result;
    try {
      let buffer = source;
      if (typeof source === 'string' || source instanceof URL) {
        const response = await fetch(source, signal ? {signal} : undefined);
        if (stale()) return this;
        if (!response.ok) throw Error('EnvLight: fetch failed for ' + source + ' (' + response.status + ')');
        buffer = await response.arrayBuffer();
        if (stale()) return this;
      }
      result = await analyzeEnvironment(buffer, {worker, sun, horizon, signal});
    } catch (err) {
      if (stale()) return this;
      throw err;
    } finally {
      if (this._abort === control) this._abort = null;
    }
    if (stale()) return this;
    return this._apply(result, {mipmaps, keepEquirect});
  }

  _apply(result, {mipmaps = false, keepEquirect = true} = {}) {
    const {width, height, half, sh9, horizon, sun, timing} = result;
    this._sun = sun;
    this._sunDirection.set(sun.direction[0], sun.direction[1], sun.direction[2]);
    this._sunColor.setRGB(sun.color[0], sun.color[1], sun.color[2]);
    this._sunIntensity = sun.visible ? sun.intensity : 0;
    this._sunVisible = !!sun.visible;
    this._sh9 = sh9;
    this._horizon = horizon;
    this._timing = timing;
    const tex = new DataTexture(half, width, height, RGBAFormat, HalfFloatType);
    tex.mapping = EquirectangularReflectionMapping;
    tex.colorSpace = LinearSRGBColorSpace;
    tex.minFilter = mipmaps ? LinearMipmapLinearFilter : LinearFilter;
    tex.magFilter = LinearFilter;
    tex.generateMipmaps = !!mipmaps;
    tex.flipY = false;
    // Longitude wraps: no filtering seam at -X in the PMREM.
    tex.wrapS = RepeatWrapping;
    tex.name = 'Salt env-light equirect';
    tex.needsUpdate = true;
    this._equirect?.dispose();
    // The render target owns the cube texture and its framebuffers: dispose the target, not the texture.
    const old = this._pmremTarget;
    this._pmremTarget = this._pmrem.fromEquirectangular(tex);
    this._texture = this._pmremTarget.texture;
    this._texture.name = 'Salt env-light PMREM';
    old?.dispose();
    if (keepEquirect) {
      this._equirect = tex;
    } else {
      tex.dispose();
      this._equirect = null;
    }
    return this;
  }

  dispose() {
    if (this._disposed) return;
    this._disposed = true;
    this._abort?.abort();
    this._abort = null;
    this._pmremTarget?.dispose();
    this._pmremTarget = null;
    this._texture = null;
    this._equirect?.dispose();
    this._equirect = null;
    this._sh9 = null;
    this._horizon = null;
    this._pmrem.dispose();
  }
}
