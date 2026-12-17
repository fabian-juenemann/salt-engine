// Detail levels for sculpted figures. One vertex buffer per mesh, three index buffers over the same vertices.
// Changing the level is a geometry.setIndex() call: no allocation, no second vertex buffer, no popping normals.
import { BufferAttribute, BufferGeometry, Vector3, Vector4 } from 'three';
import { LodQueue } from './instance-stream.js';

export const HIGH = 0, MID = 1, LOW = 2;

const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);

// Index lists per geometry

const levels = new WeakMap();

/** The [HIGH, MID, LOW] index attributes of a sculpted geometry, or null. */
export const lodIndices = geometry => levels.get(geometry) ?? null;

// Three frees only the index that is attached while a geometry is disposed. Attach the other levels for that moment.
function releaseLevels({ target: geometry }) {
  const list = levels.get(geometry);
  if (!list) return;
  const extra = [];
  list.forEach((index, k) => {
    if (index === geometry.index || list.indexOf(index) !== k) return;
    const name = `saltLodIndex${k}`;
    geometry.attributes[name] = index; extra.push(name);
  });
  // An index buffer must never be uploaded as a vertex attribute, so detach them before the next frame can start.
  queueMicrotask(() => { for (const name of extra) delete geometry.attributes[name]; });
}

/** Register three index attributes on a geometry. They must address the same vertices. */
export function setLodIndices(geometry, list) {
  if (!geometry?.isBufferGeometry || !Array.isArray(list) || list.length !== 3 || !list.every(a => a?.isBufferAttribute && a.itemSize === 1))
    throw TypeError('setLodIndices expects a geometry and three index attributes');
  if (!levels.has(geometry)) geometry.addEventListener('dispose', releaseLevels);
  levels.set(geometry, list);
  geometry.setIndex(list[HIGH]);
  return geometry;
}

/** Select a detail level. Returns false for a geometry without levels. */
export function setGeometryLod(geometry, level) {
  const list = levels.get(geometry);
  if (!list) return false;
  const index = list[level];
  if (geometry.index !== index) geometry.setIndex(index);
  return true;
}

/** Another geometry object over the same GPU buffers, fixed to its own level. Used where two levels draw in one frame. */
export function lodView(geometry, level) {
  const view = new BufferGeometry(), list = levels.get(geometry);
  for (const name in geometry.attributes) view.setAttribute(name, geometry.attributes[name]);
  view.boundingSphere = geometry.boundingSphere?.clone() ?? null;
  if (list) { setLodIndices(view, list); view.setIndex(list[level]); } else view.setIndex(geometry.index);
  return view;
}

// Geometry builder

const WEAVE_TILE = 0.009; // metres covered by one repeat of the weave texture
const TAU = Math.PI * 2;
const _p = new Vector3(), _t = new Vector3(), UP = new Vector3(0, 1, 0), FORWARD = new Vector3(0, 0, 1);
const spow = (v, e) => Math.sign(v) * Math.abs(v) ** e;

// Shared scratch memory. A figure is copied out at its exact size, so building many people allocates no temporaries.
const pool = { size: 0, p: null, n: null, uv: null, c: null, si: null, sw: null, index: [null, null, null] };
function reserve(vertices) {
  if (vertices <= pool.size) return;
  const size = Math.max(32768, Math.ceil(vertices * 1.5)), keep = (old, next) => { if (old) next.set(old); return next; };
  pool.p = keep(pool.p, new Float32Array(size * 3)); pool.n = keep(pool.n, new Float32Array(size * 3));
  pool.uv = keep(pool.uv, new Float32Array(size * 2)); pool.c = keep(pool.c, new Float32Array(size * 4));
  pool.si = keep(pool.si, new Uint8Array(size * 4)); pool.sw = keep(pool.sw, new Uint16Array(size * 4));
  for (let k = 0; k < 3; k++) pool.index[k] = keep(pool.index[k], new Uint32Array(size * 12));
  pool.size = size;
}

/** Collects up to eight bone weights of one vertex and stores the four strongest, normalized to exactly one. */
class Weights {
  constructor() { this.bone = new Uint8Array(8); this.value = new Float64Array(8); this.n = 0; }
  add(bone, value) {
    if (value > 1e-4 && this.n < 8) { this.bone[this.n] = bone; this.value[this.n++] = value; }
    return this;
  }
  store(si, sw, o) {
    const { bone, value } = this; let n = this.n, sum = 0;
    while (n > 4) { // drop the weakest
      let low = 0; for (let k = 1; k < n; k++) if (value[k] < value[low]) low = k;
      n--; bone[low] = bone[n]; value[low] = value[n];
    }
    for (let k = 0; k < n; k++) sum += value[k];
    let left = 65535, top = 0;
    for (let k = 0; k < 4; k++) {
      const w = k < n ? Math.round((value[k] / sum) * 65535) : 0;
      si[o + k] = k < n ? bone[k] : 0; sw[o + k] = w; left -= w;
      if (w > sw[o + top]) top = k;
    }
    sw[o + top] += left; this.n = 0;
  }
}
const weights = new Weights();

/**
 * Surface builder. Every part is a (columns x rows) grid of smooth normals, metre-true weave UVs, vertex colour (alpha
 * carries the material part) and bone weights. Each grid writes its triangles at three densities over the same vertices.
 * All builders share one scratch memory: call build() before starting the next one.
 */
export class LodSculpt {
  constructor(metres = 1) { this.metres = metres; this.count = 0; this.triangles = [0, 0, 0]; }

  /**
   * at(u, j, p)            position of column u (0..1) in row j
   * paint(c, p, u, j)      linear colour and part code into c[0..3]
   * weigh(w, p, u, j)      bone weights through w.add(bone, value); or `bone` for a rigid part
   * keep(i, j, step)       false removes the quad right of column i and below row j
   * hold                   rows that every level keeps; cut: rows with no quads below them
   * tiers                  bit mask of levels that show this part (1 HIGH, 2 MID, 4 LOW)
   * step                   [MID columns, MID rows, LOW columns, LOW rows] strides
   * facing                 1 or -1 fixes the winding, otherwise normals point away from the part's centre
   */
  grid(columns, rows, at, { wrap = true, paint = null, weigh = null, bone = 0, keep = null, twoSided = false, tiers = 7, step = null, hold = null, cut = null, facing = 0, uv = null } = {}) {
    const side = columns + 1, base = this.count, total = side * rows;
    reserve(base + total);
    const P = pool.p, N = pool.n, T = pool.uv, C = pool.c, b3 = base * 3, row3 = side * 3;
    let mx = 0, my = 0, mz = 0;
    for (let j = 0, o = b3; j < rows; j++) {
      const first = o;
      for (let i = 0; i < side; i++, o += 3) {
        if (wrap && i === columns) { P[o] = P[first]; P[o + 1] = P[first + 1]; P[o + 2] = P[first + 2]; break; }
        _p.set(0, 0, 0); at(i / columns, j, _p);
        P[o] = _p.x; P[o + 1] = _p.y; P[o + 2] = _p.z; mx += _p.x; my += _p.y; mz += _p.z;
      }
      o = first + row3;
    }
    const used = (wrap ? columns : side) * rows;
    mx /= used; my /= used; mz /= used;
    // Central differences along both directions. A cut row uses one-sided differences, so a slit keeps a crisp edge.
    let sum = 0;
    for (let j = 0; j < rows; j++) {
      const up = j === 0 || cut?.includes(j - 1) ? 0 : row3, down = j === rows - 1 || cut?.includes(j) ? 0 : row3, start = b3 + j * row3;
      for (let i = 0; i < side; i++) {
        const o = start + i * 3;
        if (wrap && i === columns) { N[o] = N[start]; N[o + 1] = N[start + 1]; N[o + 2] = N[start + 2]; break; }
        const r = i < columns ? o + 3 : o, l = i > 0 ? o - 3 : wrap ? start + (columns - 1) * 3 : o, d = o + down, t = o - up;
        const ux = P[r] - P[l], uy = P[r + 1] - P[l + 1], uz = P[r + 2] - P[l + 2], vx = P[d] - P[t], vy = P[d + 1] - P[t + 1], vz = P[d + 2] - P[t + 2];
        const x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx, len = Math.sqrt(x * x + y * y + z * z);
        const size = Math.sqrt((ux * ux + uy * uy + uz * uz) * (vx * vx + vy * vy + vz * vz));
        if (size > 1e-14 && len > 1e-4 * size) {
          N[o] = x / len; N[o + 1] = y / len; N[o + 2] = z / len;
          sum += N[o] * (P[o] - mx) + N[o + 1] * (P[o + 1] - my) + N[o + 2] * (P[o + 2] - mz);
        } else N[o] = N[o + 1] = N[o + 2] = 0;
      }
    }
    const flip = facing ? facing < 0 : sum < 0;
    if (flip) for (let o = b3, e = b3 + total * 3; o < e; o++) N[o] = -N[o];
    this.#poles(b3, side, rows, flip);
    // Where a cut is closed (both rows at the same place) the surface is continuous, so its normals are shared.
    if (cut) for (const j of cut) for (let i = 0, a = b3 + j * row3, b = a + row3; i < side; i++, a += 3, b += 3) {
      if (Math.abs(P[a] - P[b]) + Math.abs(P[a + 1] - P[b + 1]) + Math.abs(P[a + 2] - P[b + 2]) > 1e-7) continue;
      const x = N[a] + N[b], y = N[a + 1] + N[b + 1], z = N[a + 2] + N[b + 2], len = Math.hypot(x, y, z) || 1;
      N[a] = N[b] = x / len; N[a + 1] = N[b + 1] = y / len; N[a + 2] = N[b + 2] = z / len;
    }
    // Weave coordinates in metres: a whole number of repeats around, the true distance along.
    let around = 0;
    if (!uv) for (let j = 0; j < rows; j++) {
      let ring = 0;
      for (let i = 0, o = b3 + j * row3; i < columns; i++, o += 3) ring += Math.hypot(P[o + 3] - P[o], P[o + 4] - P[o + 1], P[o + 5] - P[o + 2]);
      if (ring > around) around = ring;
    }
    const tiles = Math.max(1, Math.round((around * this.metres) / WEAVE_TILE));
    const pair = uv ? [0, 0] : null, { si, sw } = pool;
    let along = 0;
    for (let j = 0, k = base; j < rows; j++) {
      if (j && !uv) { const a = k * 3, q = a - row3; along += Math.hypot(P[a] - P[q], P[a + 1] - P[q + 1], P[a + 2] - P[q + 2]); }
      for (let i = 0; i < side; i++, k++) {
        const u = i / columns, o = k * 3, c = k * 4;
        if (uv) { _p.fromArray(P, o); uv(pair, _p, u, j); T[k * 2] = pair[0]; T[k * 2 + 1] = pair[1]; } else { T[k * 2] = u * tiles; T[k * 2 + 1] = (along * this.metres) / WEAVE_TILE; }
        if (paint) { _p.fromArray(P, o); tint[3] = 1; paint(tint, _p, u, j); C[c] = tint[0]; C[c + 1] = tint[1]; C[c + 2] = tint[2]; C[c + 3] = tint[3]; } else C[c] = C[c + 1] = C[c + 2] = C[c + 3] = 1;
        if (weigh) { _p.fromArray(P, o); weigh(weights, _p, u, j); weights.store(si, sw, c); } else { si[c] = bone; si[c + 1] = si[c + 2] = si[c + 3] = 0; sw[c] = 65535; sw[c + 1] = sw[c + 2] = sw[c + 3] = 0; }
      }
    }
    this.count += total;
    for (let level = 0; level < 3; level++) if (tiers & (1 << level)) {
      const cs = level === HIGH ? 1 : Math.min(columns, step ? step[level * 2 - 2] : level === MID ? 2 : 4);
      const rs = level === HIGH ? 1 : step ? step[level * 2 - 1] : level === MID ? 2 : 4;
      this.#triangulate(level, base, side, columns, rows, cs, rs, hold, cut, keep, flip, twoSided);
    }
    return this;
  }

  /** Collapsed end rows take the mean normal of the neighbouring ring. */
  #poles(b3, side, rows, flip) {
    const P = pool.p, N = pool.n;
    for (let end = 0; end < 2; end++) {
      const row = b3 + (end ? rows - 1 : 0) * side * 3, ring = b3 + (end ? rows - 2 : 1) * side * 3, zero = o => N[o] === 0 && N[o + 1] === 0 && N[o + 2] === 0;
      if (rows < 2 || !zero(row) && !zero(row + 3)) continue;
      let x = 0, y = 0, z = 0;
      for (let i = 0; i < side; i++) { x += N[ring + i * 3]; y += N[ring + i * 3 + 1]; z += N[ring + i * 3 + 2]; }
      if (x * x + y * y + z * z < 1e-8) { x = P[row] - P[ring]; y = P[row + 1] - P[ring + 1]; z = P[row + 2] - P[ring + 2]; if (flip && x * x + y * y + z * z < 1e-14) y = 1; }
      const len = Math.hypot(x, y, z) || 1;
      for (let i = 0; i < side; i++) { const o = row + i * 3; if (zero(o)) { N[o] = x / len; N[o + 1] = y / len; N[o + 2] = z / len; } }
    }
    for (let o = b3, e = b3 + side * rows * 3; o < e; o += 3) if (N[o] === 0 && N[o + 1] === 0 && N[o + 2] === 0) N[o + 1] = 1;
  }

  #triangulate(level, base, side, columns, rows, cs, rs, hold, cut, keep, flip, twoSided) {
    const P = pool.p, out = pool.index[level];
    let n = this.triangles[level] * 3, top = 0;
    const same = (a, b) => { a *= 3; b *= 3; return Math.abs(P[a] - P[b]) + Math.abs(P[a + 1] - P[b + 1]) + Math.abs(P[a + 2] - P[b + 2]) < 1e-9; };
    while (top < rows - 1) {
      let low = Math.min(rows - 1, (Math.floor(top / rs) + 1) * rs);
      if (hold) for (const h of hold) if (h > top && h < low) low = h;
      if (cut) for (const h of cut) { if (h > top && h < low) low = h; if (h === top) low = top + 1; }
      if (!cut?.includes(top)) for (let i = 0; i < columns; i += cs) {
        const right = Math.min(columns, i + cs);
        if (keep && !keep(i, top, right, low)) continue;
        const a = base + top * side + i, b = base + top * side + right, c = base + low * side + i, d = base + low * side + right;
        const ab = same(a, b), cd = same(c, d), ac = same(a, c), bd = same(b, d);
        if (!ab && !ac && !same(b, c)) { out[n++] = a; out[n++] = flip ? c : b; out[n++] = flip ? b : c; if (twoSided) { out[n++] = a; out[n++] = flip ? b : c; out[n++] = flip ? c : b; } }
        if (!cd && !bd && !same(b, c)) { out[n++] = b; out[n++] = flip ? c : d; out[n++] = flip ? d : c; if (twoSided) { out[n++] = b; out[n++] = flip ? d : c; out[n++] = flip ? c : d; } }
      }
      top = low;
    }
    this.triangles[level] = n / 3;
  }

  /** Rows of [y, rx, rz, cx, cz] with an optional radial relief. `front` packs columns towards +Z. */
  loft(rows, columns, { relief = null, front = 0, square = 1, ...rest } = {}) {
    const angle = new Float64Array(columns + 1), sin = new Float64Array(columns + 1), cos = new Float64Array(columns + 1), sx = new Float64Array(columns + 1), cz = new Float64Array(columns + 1);
    for (let i = 0; i <= columns; i++) {
      const u = i / columns, a = angle[i] = TAU * u - front * Math.sin(TAU * u);
      sin[i] = Math.sin(a); cos[i] = Math.cos(a); sx[i] = square === 1 ? sin[i] : spow(sin[i], square); cz[i] = square === 1 ? cos[i] : spow(cos[i], square);
    }
    return this.grid(columns, rows.length, (u, j, p) => {
      const row = rows[j], i = Math.round(u * columns), r = relief ? relief(angle[i], row[0], j) : 0;
      p.set((row[3] ?? 0) + sx[i] * row[1] + sin[i] * r, row[0], (row[4] ?? 0) + cz[i] * (row[2] ?? row[1]) + cos[i] * r);
    }, rest);
  }

  /** Tapered tube through points, closed by a round end. `flat` squeezes the section along its second axis. */
  tube(points, radii, columns, { flat = 1, side = null, relief = null, ...rest } = {}) {
    const last = points.length - 1, rows = [];
    for (let k = 0; k <= last; k++) {
      const t = _t.subVectors(points[Math.min(last, k + 1)], points[Math.max(0, k - 1)]).normalize();
      const x = new Vector3().crossVectors(t, side ?? (Math.abs(t.z) < 0.9 ? FORWARD : UP)).normalize(), z = new Vector3().crossVectors(x, t);
      rows.push([points[k], x, z, radii[k]]);
      if (k === last && radii[k] > 0) {
        rows.push([points[k].clone().addScaledVector(t, radii[k] * 0.65), x, z, radii[k] * 0.74]);
        rows.push([points[k].clone().addScaledVector(t, radii[k] * 0.98), x, z, 0]);
      }
    }
    return this.grid(columns, rows.length, (u, j, p) => {
      const [c, x, z, r] = rows[j], a = TAU * u, e = relief ? r * relief(a, j) : r;
      p.copy(c).addScaledVector(x, Math.cos(a) * e).addScaledVector(z, Math.sin(a) * e * flat);
    }, rest);
  }

  ball(center, rx, ry, rz, columns, rows, rest = {}) {
    return this.grid(columns, rows, (u, j, p) => {
      const f = (Math.PI * j) / (rows - 1), s = Math.sin(f);
      p.set(center.x + rx * s * Math.sin(TAU * u), center.y + ry * Math.cos(f), center.z + rz * s * Math.cos(TAU * u));
    }, rest);
  }

  build({ origin = null, skinned = false } = {}) {
    const g = new BufferGeometry(), n = this.count, p = pool.p.slice(0, n * 3), color = new Uint16Array(n * 4), c = pool.c;
    if (origin) for (let i = 0; i < n * 3; i += 3) { p[i] -= origin.x; p[i + 1] -= origin.y; p[i + 2] -= origin.z; }
    for (let i = 0; i < n * 4; i++) { const v = c[i]; color[i] = v <= 0 ? 0 : v >= 1 ? 65535 : v * 65535 + 0.5; }
    g.setAttribute('position', new BufferAttribute(p, 3));
    g.setAttribute('normal', new BufferAttribute(pool.n.slice(0, n * 3), 3));
    g.setAttribute('uv', new BufferAttribute(pool.uv.slice(0, n * 2), 2));
    g.setAttribute('color', new BufferAttribute(color, 4, true));
    if (skinned) {
      g.setAttribute('skinIndex', new BufferAttribute(pool.si.slice(0, n * 4), 4));
      g.setAttribute('skinWeight', new BufferAttribute(pool.sw.slice(0, n * 4), 4, true));
    }
    const Type = n < 65536 ? Uint16Array : Uint32Array;
    return setLodIndices(g, pool.index.map((list, k) => { const out = new Type(this.triangles[k] * 3); for (let i = 0; i < out.length; i++) out[i] = list[i]; return new BufferAttribute(out, 1); }));
  }

  /** Descending heights with a tight pair of rows at every colour edge, so painted trim stays sharp. */
  static heights(top, bottom, rows, edges, gap) {
    const list = [];
    for (let j = 0; j < rows; j++) { const y = top + ((bottom - top) * j) / (rows - 1); if (j === 0 || j === rows - 1 || edges.every(e => Math.abs(y - e) > gap * 4)) list.push(y); }
    for (const e of edges) list.push(e + gap, e - gap);
    return list.sort((a, b) => b - a);
  }
}
const tint = [1, 1, 1, 1];

// Level selection

const _size = new Vector4();

/** Height in pixels of a vertical extent of `height` local units, seen by `camera` in a viewport of `rows` pixels. */
export function projectedHeight(matrixWorld, height, camera, rows) {
  const e = matrixWorld.elements, v = camera.matrixWorldInverse.elements, up = height * 0.5;
  const x = e[12] + e[4] * up, y = e[13] + e[5] * up, z = e[14] + e[6] * up;
  const world = height * Math.hypot(e[4], e[5], e[6]), scale = Math.abs(camera.projectionMatrix.elements[5]) * rows * 0.5;
  if (camera.isOrthographicCamera) return world * scale;
  const depth = -(v[2] * x + v[6] * y + v[10] * z + v[14]);
  return (world * scale) / Math.max(depth, world * 0.1);
}

/** Level for a projected height with 12 % hysteresis around both thresholds. */
export function pickLod(pixels, current, near, mid) {
  const high = near * (current === HIGH ? 0.88 : 1), low = mid * (current === LOW ? 1.12 : 1);
  return pixels >= high ? HIGH : pixels >= low ? MID : LOW;
}

/**
 * Detail control of one figure. It picks the level in onBeforeRender from the real pixel height for every camera, so
 * mirrors, split screens and render targets each get the level they need, without a per-frame call by the owner.
 * The shadow pass draws one level below the visible one.
 */
export class PersonLod {
  #seen = new WeakMap(); #frame = -1; #camera = null; #near; #mid;
  constructor(meshes, height, { near = 190, mid = 64, mode = 'auto' } = {}) {
    if (!(near > mid && mid > 0)) throw RangeError('lod expects near > mid > 0 pixels');
    this.meshes = meshes; this.height = height; this.#near = near; this.#mid = mid;
    /** Level of the last colour pass. */
    this.level = HIGH;
    /** Finest level allowed, written by PeopleLod to stay inside a triangle budget. */
    this.limit = HIGH;
    /** Prefer this figure when a budget is tight. */
    this.priority = false;
    /** Levels below the visible one used for shadows, 0..2. */
    this.shadowBias = 1;
    this.mode = mode;
    for (const mesh of meshes) {
      mesh.onBeforeRender = (renderer, scene, camera, geometry) => setGeometryLod(geometry, this.select(renderer, camera));
      mesh.onBeforeShadow = (renderer, object, camera, shadowCamera, geometry) => setGeometryLod(geometry, clamp(this.level + this.shadowBias, HIGH, LOW));
    }
  }
  /** 'auto', or a fixed level: 'high', 'mid', 'low' or 0..2. */
  get mode() { return this._mode; }
  set mode(value) {
    const level = value === 'auto' ? value : typeof value === 'string' ? ['high', 'mid', 'low'].indexOf(value) : value;
    if (level !== 'auto' && ![HIGH, MID, LOW].includes(level)) throw RangeError("lod expects 'auto', 'high', 'mid' or 'low'");
    this._mode = level; if (level !== 'auto') this.level = level;
    for (const mesh of this.meshes) setGeometryLod(mesh.geometry, this.level);
  }
  /** Triangles per level over both meshes. */
  get triangles() {
    const out = [0, 0, 0];
    for (const { geometry } of this.meshes) { const list = levels.get(geometry); for (let k = 0; k < 3; k++) out[k] += (list ? list[k] : geometry.index).count / 3; }
    return out;
  }
  select(renderer, camera) {
    if (this._mode !== 'auto') return this.level = this._mode;
    const frame = renderer.info?.render.frame ?? -1;
    if (frame === this.#frame && camera === this.#camera && frame !== -1) return this.level; // second mesh of the same figure
    this.#frame = frame; this.#camera = camera;
    const pixels = projectedHeight(this.meshes[0].matrixWorld, this.height, camera, renderer.getCurrentViewport(_size).w);
    const next = Math.max(this.limit, pickLod(pixels, this.#seen.get(camera) ?? HIGH, this.#near, this.#mid));
    this.#seen.set(camera, next);
    return this.level = next;
  }
}

/** Keeps many figures inside one triangle budget. The largest on screen keep their detail the longest. */
export class PeopleLod {
  #people = []; #queue = null; #options;
  constructor({ budget = 260000, near = 190, mid = 64, cooldown = 6 } = {}) {
    this.#options = { near: 1000 / near, mid: 1000 / mid, limit: budget, cooldown };
    new LodQueue([[3, 2, 1]], this.#options); // validate early
  }
  add(...people) {
    for (const person of people.flat()) { if (!person?.lod) throw TypeError('PeopleLod expects figures from makePerson'); if (!this.#people.includes(person)) this.#people.push(person); }
    this.#queue = null; return this;
  }
  remove(person) { const k = this.#people.indexOf(person); if (k >= 0) { this.#people.splice(k, 1); person.lod.limit = HIGH; this.#queue = null; } return this; }
  /** Call once per frame before rendering. Returns the triangles granted to the colour pass. */
  update(camera, viewportHeight = globalThis.innerHeight ?? 1080) {
    if (!this.#people.length) return 0;
    this.#queue ??= new LodQueue(this.#people.map(p => p.lod.triangles), this.#options);
    camera.updateWorldMatrix?.(true, false);
    if (camera.matrixWorldInverse) camera.matrixWorldInverse.copy(camera.matrixWorld).invert();
    this.#queue.begin();
    this.#people.forEach((p, k) => {
      p.group.updateWorldMatrix(true, false);
      const pixels = projectedHeight(p.group.matrixWorld, p.height, camera, viewportHeight);
      this.#queue.add(p.lod, k, 1000 / Math.max(pixels, 1e-3), !!p.lod.priority);
    });
    for (const e of this.#queue.resolve()) e.item.limit = e.lod;
    return this.#queue.triangles;
  }
}

// Sculpting math shared by the person modules

/** Smoothstep. Also accepts a > b for a falling edge. */
export const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
export const bell = (x, s) => Math.exp(-(x * x) / (s * s));

/** Monotone cubic track through rows of [t, a, b, ...], sorted by t. Never overshoots a silhouette key. */
export function track(keys) {
  const n = keys.length, width = keys[0].length - 1;
  const slope = keys.map(() => new Float64Array(width));
  for (let c = 0; c < width; c++) for (let i = 1; i < n - 1; i++) {
    const h0 = keys[i][0] - keys[i - 1][0], h1 = keys[i + 1][0] - keys[i][0];
    const d0 = (keys[i][c + 1] - keys[i - 1][c + 1]) / h0, d1 = (keys[i + 1][c + 1] - keys[i][c + 1]) / h1;
    slope[i][c] = d0 * d1 <= 0 ? 0 : (3 * (h0 + h1)) / ((2 * h1 + h0) / d0 + (h1 + 2 * h0) / d1);
  }
  return t => {
    let i = 0;
    while (i < n - 2 && t > keys[i + 1][0]) i++;
    const a = keys[i], b = keys[i + 1], h = b[0] - a[0], u = clamp((t - a[0]) / h, 0, 1);
    const u2 = u * u, u3 = u2 * u, out = new Array(width);
    for (let c = 0; c < width; c++) {
      out[c] = (2 * u3 - 3 * u2 + 1) * a[c + 1] + (u3 - 2 * u2 + u) * h * slope[i][c] +
        (3 * u2 - 2 * u3) * b[c + 1] + (u3 - u2) * h * slope[i + 1][c];
    }
    return out;
  };
}
