import { Box3, Vector3 } from 'three';
import { bakeSource } from './probes.js';

// Pure JavaScript light probe baker for Node and workers. It traces the same static proxy as
// native/bake.cpp (bakeSource decides which triangles count), with the same estimator, random
// sequence and file layout, so fetchField/decodeField and Lighting({ probes }) read its result
// unchanged. Use the native baker for large production grids and this one for code-mode previews,
// tests and machines without a compiler.
//
// SLT1 layout: "SLT1", uint32 nx, ny, nz, float32 min xyz, max xyz, then RGBA8 for 6 axis directions
// (+X, -X, +Y, -Y, +Z, -Z), each a full nx*ny*nz block. RGB = sqrt(indirect / 2), A = sky visibility.

const AXES = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];
const EPS = 0.002;
const LEAF = 4;
const BINS = 8;

/** Parse the text that bakeSource() writes. Throws on anything the native baker would refuse. */
export function parseBakeSource(text) {
  if (typeof text !== 'string') throw TypeError('Expected bakeSource() text');
  const words = text.trim().split(/\s+/);
  if (words[0] !== 'SALT1') throw Error('Missing SALT1 header');
  const num = i => { const x = Number(words[i]); if (!Number.isFinite(x)) throw Error('Invalid SALT1 number'); return x; };
  const size = [num(1), num(2), num(3)];
  const at = k => [num(k), num(k + 1), num(k + 2)];
  const min = at(4), max = at(7), sun = at(10), energy = at(13), sky = at(16), n = num(19);
  if (!size.every(a => Number.isInteger(a) && a >= 2 && a <= 256) || size[0] * size[1] * size[2] > 2000000 ||
    !Number.isInteger(n) || n < 1 || n > 2500000 || Math.hypot(...sun) < 0.00316 || !min.every((x, i) => x < max[i])) {
    throw Error('Invalid SALT1 header');
  }
  if (words.length < 20 + n * 12) throw Error('Incomplete triangles');
  const positions = new Float32Array(n * 9), albedo = new Float32Array(n * 3);
  for (let t = 0, k = 20; t < n; t++, k += 12) {
    for (let j = 0; j < 9; j++) positions[t * 9 + j] = num(k + j);
    for (let j = 0; j < 3; j++) albedo[t * 3 + j] = num(k + 9 + j);
  }
  const len = Math.hypot(...sun);
  return { size, min, max, sun: sun.map(x => x / len), energy, sky, positions, albedo };
}

// A compact bounding volume hierarchy over triangles: binned surface area heuristic, flat arrays,
// two-sided Moller-Trumbore. Closest hit for bounces, any hit for the sun.
class Accel {
  constructor(positions, keep) {
    const all = positions.length / 9;
    const tri = [];
    for (let t = 0; t < all; t++) if (keep[t]) tri.push(t);
    const n = this.count = tri.length;
    const v0 = this.v0 = new Float64Array(n * 3), e1 = this.e1 = new Float64Array(n * 3), e2 = this.e2 = new Float64Array(n * 3);
    const lo = new Float64Array(n * 3), hi = new Float64Array(n * 3), c = new Float64Array(n * 3);
    this.source = Uint32Array.from(tri);
    for (let i = 0; i < n; i++) {
      const o = tri[i] * 9;
      for (let a = 0; a < 3; a++) {
        const p0 = positions[o + a], p1 = positions[o + 3 + a], p2 = positions[o + 6 + a];
        v0[i * 3 + a] = p0; e1[i * 3 + a] = p1 - p0; e2[i * 3 + a] = p2 - p0;
        lo[i * 3 + a] = Math.min(p0, p1, p2); hi[i * 3 + a] = Math.max(p0, p1, p2);
        c[i * 3 + a] = (p0 + p1 + p2) / 3;
      }
    }
    const order = this.order = new Uint32Array(n);
    for (let i = 0; i < n; i++) order[i] = i;
    const cap = Math.max(1, 2 * n);
    const box = this.box = new Float64Array(cap * 6);
    const link = this.link = new Uint32Array(cap * 2); // inner: [left, 0]; leaf: [first, count]
    this.axis = new Uint8Array(cap);
    let used = 1;
    const bound = (node, first, count) => {
      let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity;
      for (let k = first; k < first + count; k++) {
        const i = order[k] * 3;
        x0 = Math.min(x0, lo[i]); y0 = Math.min(y0, lo[i + 1]); z0 = Math.min(z0, lo[i + 2]);
        x1 = Math.max(x1, hi[i]); y1 = Math.max(y1, hi[i + 1]); z1 = Math.max(z1, hi[i + 2]);
      }
      box.set([x0, y0, z0, x1, y1, z1], node * 6);
    };
    const area = (dx, dy, dz) => dx * dy + dy * dz + dz * dx;
    const binCount = new Uint32Array(BINS), binBox = new Float64Array(BINS * 6);
    const stack = [[0, 0, n]];
    while (stack.length) {
      const [node, first, count] = stack.pop();
      bound(node, first, count);
      if (count <= LEAF) { link[node * 2] = first; link[node * 2 + 1] = count; continue; }
      // Split along the widest centroid axis where the binned cost is lowest.
      let cx0 = Infinity, cx1 = -Infinity, axis = 0, cmin = 0, extent = 0;
      for (let a = 0; a < 3; a++) {
        let m0 = Infinity, m1 = -Infinity;
        for (let k = first; k < first + count; k++) { const v = c[order[k] * 3 + a]; if (v < m0) m0 = v; if (v > m1) m1 = v; }
        if (m1 - m0 > extent) { extent = m1 - m0; axis = a; cmin = m0; cx0 = m0; cx1 = m1; }
      }
      let split = -1;
      if (extent > 1e-12) {
        binCount.fill(0);
        for (let b = 0; b < BINS; b++) binBox.set([Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity], b * 6);
        const scale = BINS / (cx1 - cx0) * 0.999999;
        for (let k = first; k < first + count; k++) {
          const i = order[k] * 3, b = Math.min(BINS - 1, ((c[i + axis] - cmin) * scale) | 0);
          binCount[b]++;
          for (let a = 0; a < 3; a++) {
            binBox[b * 6 + a] = Math.min(binBox[b * 6 + a], lo[i + a]);
            binBox[b * 6 + 3 + a] = Math.max(binBox[b * 6 + 3 + a], hi[i + a]);
          }
        }
        let best = Infinity;
        for (let s = 1; s < BINS; s++) {
          let nl = 0, nr = 0;
          const L = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity], R = L.slice();
          for (let b = 0; b < BINS; b++) {
            const target = b < s ? L : R;
            if (!binCount[b]) continue;
            if (b < s) nl += binCount[b]; else nr += binCount[b];
            for (let a = 0; a < 3; a++) { target[a] = Math.min(target[a], binBox[b * 6 + a]); target[3 + a] = Math.max(target[3 + a], binBox[b * 6 + 3 + a]); }
          }
          if (!nl || !nr) continue;
          const cost = nl * area(L[3] - L[0], L[4] - L[1], L[5] - L[2]) + nr * area(R[3] - R[0], R[4] - R[1], R[5] - R[2]);
          if (cost < best) { best = cost; split = s; }
        }
      }
      let mid = first;
      if (split > 0) {
        const scale = BINS / (cx1 - cx0) * 0.999999;
        let a = first, b = first + count - 1;
        while (a <= b) {
          const bin = Math.min(BINS - 1, ((c[order[a] * 3 + axis] - cmin) * scale) | 0);
          if (bin < split) a++;
          else { const t = order[a]; order[a] = order[b]; order[b] = t; b--; }
        }
        mid = a;
      }
      if (mid === first || mid === first + count) mid = first + (count >> 1);
      const left = used; used += 2;
      link[node * 2] = left; link[node * 2 + 1] = 0; this.axis[node] = axis;
      stack.push([left, first, mid - first], [left + 1, mid, first + count - mid]);
    }
    this.nodes = used;
    this.stack = new Uint32Array(128);
    this.t = Infinity; this.prim = -1;
  }

  // Closest hit (any = false) or the first hit at all (any = true). Sets this.t and this.prim.
  cast(ox, oy, oz, dx, dy, dz, any) {
    const { box, link, order, v0, e1, e2, axis } = this;
    // A zero component would turn 0 * Infinity into NaN on a slab boundary.
    const ix = 1 / (dx || 1e-30), iy = 1 / (dy || 1e-30), iz = 1 / (dz || 1e-30);
    const flip = [dx < 0, dy < 0, dz < 0];
    let stack = this.stack, t = Infinity, prim = -1, top = 0;
    stack[top++] = 0;
    while (top) {
      const node = stack[--top], b = node * 6;
      let t0 = (box[b] - ox) * ix, t1 = (box[b + 3] - ox) * ix;
      let near = Math.min(t0, t1), far = Math.max(t0, t1);
      t0 = (box[b + 1] - oy) * iy; t1 = (box[b + 4] - oy) * iy;
      near = Math.max(near, Math.min(t0, t1)); far = Math.min(far, Math.max(t0, t1));
      t0 = (box[b + 2] - oz) * iz; t1 = (box[b + 5] - oz) * iz;
      near = Math.max(near, Math.min(t0, t1)); far = Math.min(far, Math.max(t0, t1));
      if (!(far >= Math.max(near, 0)) || near >= t) continue;
      const count = link[node * 2 + 1];
      if (!count) {
        if (top + 2 > stack.length) { const grown = new Uint32Array(stack.length * 2); grown.set(stack); stack = this.stack = grown; }
        // Visit the child on the near side of the split first.
        const left = link[node * 2], far = flip[axis[node]];
        stack[top++] = far ? left : left + 1; stack[top++] = far ? left + 1 : left;
        continue;
      }
      for (let k = link[node * 2], end = k + count; k < end; k++) {
        const i = order[k] * 3;
        const ax = e1[i], ay = e1[i + 1], az = e1[i + 2], bx = e2[i], by = e2[i + 1], bz = e2[i + 2];
        const px = dy * bz - dz * by, py = dz * bx - dx * bz, pz = dx * by - dy * bx;
        const det = ax * px + ay * py + az * pz;
        if (det > -1e-12 && det < 1e-12) continue;
        const inv = 1 / det, sx = ox - v0[i], sy = oy - v0[i + 1], sz = oz - v0[i + 2];
        const u = (sx * px + sy * py + sz * pz) * inv;
        if (u < 0 || u > 1) continue;
        const qx = sy * az - sz * ay, qy = sz * ax - sx * az, qz = sx * ay - sy * ax;
        const v = (dx * qx + dy * qy + dz * qz) * inv;
        if (v < 0 || u + v > 1) continue;
        const d = (bx * qx + by * qy + bz * qz) * inv;
        if (d > 0 && d < t) {
          t = d; prim = order[k];
          if (any) { this.t = t; this.prim = prim; return true; }
        }
      }
    }
    this.t = t; this.prim = prim;
    return prim >= 0;
  }
}

/** Collect the proxy of a scene the way bakeSource() does and derive a grid when none is given. */
function sourceOf(scene, o) {
  if (typeof scene === 'string') return scene;
  if (!scene?.isObject3D) throw TypeError('bakeField expects an Object3D or bakeSource() text');
  const gap = o.spacing ?? 1;
  if (!(gap > 0)) throw RangeError('Probe spacing must be positive');
  let { min, max, size } = o;
  if (!min || !max) {
    const box = new Box3(), part = new Box3();
    const include = o.include ?? (x => x.isMesh && !x.isSkinnedMesh && !x.userData.noBake);
    scene.updateWorldMatrix(true, true);
    scene.traverseVisible(x => {
      if (!include(x) || !x.geometry) return;
      if (x.isInstancedMesh) { x.computeBoundingBox(); part.copy(x.boundingBox); }
      else { if (!x.geometry.boundingBox) x.geometry.computeBoundingBox(); part.copy(x.geometry.boundingBox); }
      box.union(part.applyMatrix4(x.matrixWorld));
    });
    if (box.isEmpty()) throw Error('The bake proxy contains no triangles');
    // Probes sit just inside the geometry so that floors and walls are not exactly on a probe.
    const pad = new Vector3().subVectors(box.max, box.min).multiplyScalar(0.02).max(new Vector3(0.05, 0.05, 0.05));
    min = min ? [...min] : box.min.clone().add(pad).toArray();
    max = max ? [...max] : box.max.clone().sub(pad).toArray();
    // A flat axis (a lone floor) gets one layer of probes just above it.
    for (let a = 0; a < 3; a++) if (!(min[a] < max[a])) { const m = (box.min.getComponent(a) + box.max.getComponent(a)) / 2; min[a] = m + 0.05; max[a] = m + 0.05 + gap; }
  }
  size ??= [0, 1, 2].map(a => Math.max(2, Math.min(256, Math.round((max[a] - min[a]) / gap) + 1)));
  const { spacing, samples, bounces, onProgress, seed, ...rest } = o;
  return bakeSource(scene, { ...rest, min: [...min], max: [...max], size: [...size] });
}

/**
 * Bake an SLT1 irradiance field in JavaScript, compatible with decodeField(), fetchField() and Lighting({ probes }).
 * scene is an Object3D (its proxy is collected like bakeSource()) or the text bakeSource() wrote.
 * Without min/max the grid spans the bounds of the included meshes; without size it follows spacing (default 1 m).
 */
export function bakeField(scene, options = {}) {
  const o = { ...options };
  const samples = o.samples ?? 64, depth = o.bounces ?? 3;
  if (!Number.isInteger(samples) || samples < 1 || samples > 8192) throw RangeError('samples must be an integer from 1 to 8192');
  if (!Number.isInteger(depth) || depth < 1 || depth > 12) throw RangeError('bounces must be an integer from 1 to 12');
  const src = parseBakeSource(sourceOf(scene, o));
  const { size: [nx, ny, nz], min: lo, max: hi, sun, energy, sky, positions, albedo } = src;
  const tris = positions.length / 9;
  const normal = new Float64Array(tris * 3), keep = new Uint8Array(tris);
  for (let t = 0; t < tris; t++) {
    const p = t * 9;
    const ax = positions[p + 3] - positions[p], ay = positions[p + 4] - positions[p + 1], az = positions[p + 5] - positions[p + 2];
    const bx = positions[p + 6] - positions[p], by = positions[p + 7] - positions[p + 1], bz = positions[p + 8] - positions[p + 2];
    const x = ay * bz - az * by, y = az * bx - ax * bz, z = ax * by - ay * bx, l2 = x * x + y * y + z * z;
    if (l2 < 1e-12) continue;
    const l = Math.sqrt(l2);
    keep[t] = 1; normal[t * 3] = x / l; normal[t * 3 + 1] = y / l; normal[t * 3 + 2] = z / l;
  }
  const accel = new Accel(positions, keep);
  if (!accel.count) throw Error('The bake proxy contains no triangles');
  const count = nx * ny * nz, out = new Uint8Array(40 + count * 24), view = new DataView(out.buffer);
  out.set([83, 76, 84, 49], 0);
  view.setUint32(4, nx, true); view.setUint32(8, ny, true); view.setUint32(12, nz, true);
  for (let a = 0; a < 3; a++) { view.setFloat32(16 + a * 4, lo[a], true); view.setFloat32(28 + a * 4, hi[a], true); }
  const vox = out.subarray(40);
  const [sx, sy, sz] = sun, [er, eg, eb] = energy, [kr, kg, kb] = sky;
  let s = 0;
  const next = () => { s ^= s << 13; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return (s >>> 8) / 16777216; };
  const salt = o.seed === undefined ? 0 : (Number(o.seed) >>> 0);
  const report = typeof o.onProgress === 'function' ? o.onProgress : null;
  const total = count * 6, step = Math.max(1, Math.floor(total / 100));
  const enc = x => Math.floor(255 * Math.sqrt(Math.min(1, Math.max(0, x / (samples * 2)))) + 0.5);
  for (let row = 0; row < total; row++) {
    const i = row % count, axis = AXES[(row / count) | 0];
    const px = lo[0] + (hi[0] - lo[0]) * ((i % nx) / (nx - 1));
    const py = lo[1] + (hi[1] - lo[1]) * ((((i / nx) | 0) % ny) / (ny - 1));
    const pz = lo[2] + (hi[2] - lo[2]) * (((i / (nx * ny)) | 0) / (nz - 1));
    s = (Math.imul(row + 111, 2654435761) ^ salt) >>> 0;
    let r = 0, g = 0, b = 0, open = 0;
    for (let n = 0; n < samples; n++) {
      // Cosine-weighted direction around the axis, exactly as Seed::scatter.
      let a = 6.283185307 * next(), c = 2 * next() - 1, q = Math.sqrt(Math.max(0, 1 - c * c));
      let dx = axis[0] + Math.cos(a) * q, dy = axis[1] + c, dz = axis[2] + Math.sin(a) * q;
      let l = 1 / Math.sqrt(Math.max(1e-20, dx * dx + dy * dy + dz * dz)); dx *= l; dy *= l; dz *= l;
      let ox = px, oy = py, oz = pz, wr = 1, wg = 1, wb = 1;
      for (let k = 0; k <= depth; k++) {
        if (!accel.cast(ox, oy, oz, dx, dy, dz, false)) {
          if (!k) open++;
          else { const f = 0.18 + 0.82 * Math.max(0, dy); r += wr * kr * f; g += wg * kg * f; b += wb * kb * f; }
          break;
        }
        if (k === depth) break;
        const t = accel.prim, f3 = t * 3;
        let nxv = normal[f3], nyv = normal[f3 + 1], nzv = normal[f3 + 2];
        if (nxv * dx + nyv * dy + nzv * dz >= 0) { nxv = -nxv; nyv = -nyv; nzv = -nzv; }
        const h = accel.t;
        ox += dx * h + nxv * EPS; oy += dy * h + nyv * EPS; oz += dz * h + nzv * EPS;
        wr *= albedo[f3]; wg *= albedo[f3 + 1]; wb *= albedo[f3 + 2];
        const mu = nxv * sx + nyv * sy + nzv * sz;
        if (mu > 0 && !accel.cast(ox, oy, oz, sx, sy, sz, true)) { r += wr * er * mu; g += wg * eg * mu; b += wb * eb * mu; }
        if (wr * wr + wg * wg + wb * wb < 0.00025) break;
        a = 6.283185307 * next(); c = 2 * next() - 1; q = Math.sqrt(Math.max(0, 1 - c * c));
        dx = nxv + Math.cos(a) * q; dy = nyv + c; dz = nzv + Math.sin(a) * q;
        l = 1 / Math.sqrt(Math.max(1e-20, dx * dx + dy * dy + dz * dz)); dx *= l; dy *= l; dz *= l;
      }
    }
    vox[row * 4] = enc(r); vox[row * 4 + 1] = enc(g); vox[row * 4 + 2] = enc(b);
    vox[row * 4 + 3] = Math.floor(255 * open / samples + 0.5);
    if (report && (row % step === 0 || row === total - 1)) report((row + 1) / total);
  }
  return out;
}
