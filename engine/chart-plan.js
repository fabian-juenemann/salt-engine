import { BufferAttribute, BufferGeometry, Vector3 } from 'three';

// Lightmap chart planner: splits a mesh into nearly planar charts, projects each onto its plane,
// fits a minimal-area rectangle, scales by texel density and packs all charts into one atlas.
// The result is written to geometry.uv1 as normalized Uint16, the same convention as lightmap.js,
// so Three's material.lightMap reads it with lightMap.channel = 1.
// Own implementation of textbook steps: region growing on triangle adjacency, convex hull with
// rotating calipers (Toussaint 1983) and skyline bottom-left packing (Jylanki 2010 survey).

const DEG = Math.PI / 180;

// Separating axis test for two 2D triangles; touching triangles do not overlap.
function overlap(a, b, eps) {
  for (let s = 0; s < 2; s++) {
    const p = s ? b : a;
    for (let i = 0; i < 3; i++) {
      const j = (i + 1) % 3, ax = p[i * 2 + 1] - p[j * 2 + 1], ay = p[j * 2] - p[i * 2];
      const len = Math.hypot(ax, ay);
      if (len < 1e-30) continue;
      let a0 = Infinity, a1 = -Infinity, b0 = Infinity, b1 = -Infinity;
      for (let k = 0; k < 3; k++) {
        const x = a[k * 2] * ax + a[k * 2 + 1] * ay, y = b[k * 2] * ax + b[k * 2 + 1] * ay;
        if (x < a0) a0 = x; if (x > a1) a1 = x; if (y < b0) b0 = y; if (y > b1) b1 = y;
      }
      if (a1 <= b0 + eps * len || b1 <= a0 + eps * len) return false;
    }
  }
  return true;
}

// Andrew's monotone chain; returns hull points counterclockwise.
function hull(points) {
  const p = points.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  if (p.length < 3) return p;
  const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lower = [], upper = [];
  for (const q of p) { while (lower.length > 1 && cross(lower[lower.length - 2], lower[lower.length - 1], q) <= 0) lower.pop(); lower.push(q); }
  for (let i = p.length - 1; i >= 0; i--) { const q = p[i]; while (upper.length > 1 && cross(upper[upper.length - 2], upper[upper.length - 1], q) <= 0) upper.pop(); upper.push(q); }
  return lower.slice(0, -1).concat(upper.slice(0, -1));
}

// Minimal-area enclosing rectangle over hull edge directions, turned to landscape.
function fitRectangle(points) {
  const h = hull(points);
  let best = { area: Infinity, c: 1, s: 0, x: 0, y: 0, w: 0, h: 0 };
  const tryAngle = (c, s) => {
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (const [px, py] of h) {
      const x = px * c + py * s, y = py * c - px * s;
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
    }
    const area = (x1 - x0) * (y1 - y0);
    if (area < best.area - 1e-12) best = { area, c, s, x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
  };
  tryAngle(1, 0);
  for (let i = 0; i < h.length; i++) {
    const a = h[i], b = h[(i + 1) % h.length], dx = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dx, dy);
    if (l > 1e-30) tryAngle(dx / l, dy / l);
  }
  // Landscape: rotate by -90 degrees (x, y) -> (y, -x) so shelves stay low.
  if (best.h > best.w) best = { area: best.area, c: -best.s, s: best.c, x: best.y, y: -(best.x + best.w), w: best.h, h: best.w };
  return best;
}

// Skyline bottom-left packing of cells into region rw x rh. Returns positions or null.
function skyline(cells, rw, rh) {
  const order = cells.map((_, i) => i).sort((a, b) => cells[b][1] - cells[a][1] || cells[b][0] - cells[a][0]);
  let segs = [{ x: 0, y: 0, w: rw }];
  const out = new Array(cells.length);
  for (const i of order) {
    const [w, h] = cells[i];
    if (w > rw || h > rh) return null;
    let bx = -1, by = 0, top = Infinity, bi = -1;
    for (let s = 0; s < segs.length; s++) {
      const x = segs[s].x;
      if (x + w > rw) break;
      let y = 0, left = w;
      for (let j = s; left > 0; j++) { if (segs[j].y > y) y = segs[j].y; left -= segs[j].w; }
      if (y + h <= rh && y + h < top) { top = y + h; bx = x; by = y; bi = s; }
    }
    if (bi < 0) return null;
    out[i] = [bx, by];
    // Replace the covered span with one segment at the new height.
    const next = [], placed = { x: bx, y: by + h, w };
    let done = false;
    for (const g of segs) {
      const g0 = g.x, g1 = g.x + g.w;
      if (g1 <= bx) { next.push(g); continue; }
      if (g0 >= bx + w) { if (!done) { next.push(placed); done = true; } next.push(g); continue; }
      if (g0 < bx) next.push({ x: g0, y: g.y, w: bx - g0 });
      if (!done) { next.push(placed); done = true; }
      if (g1 > bx + w) next.push({ x: bx + w, y: g.y, w: g1 - bx - w });
    }
    if (!done) next.push(placed);
    segs = [];
    for (const g of next) {
      const last = segs[segs.length - 1];
      if (last && last.y === g.y && last.x + last.w === g.x) last.w += g.w; else segs.push({ ...g });
    }
  }
  return out;
}

const pow2 = x => 2 ** Math.ceil(Math.log2(Math.max(1, x)));

/**
 * Plan lightmap charts and write uv1. Accepts a Mesh (world-space density, geometry replaced unless
 * assign is false) or a BufferGeometry (local units). Vertices on chart seams are split; triangle
 * order, groups and draw range are kept. Returns the new geometry, atlas size and packed charts that
 * follow the lightmap.js chart shape { id, x, y, width, height, origin, u, v }.
 */
export function planCharts(target, options = {}) {
  const mesh = target?.isMesh ? target : null;
  const source = mesh ? mesh.geometry : target;
  if (!source?.isBufferGeometry) throw TypeError('planCharts expects a Mesh or BufferGeometry');
  const position = source.attributes.position;
  if (!position || position.itemSize < 3) throw TypeError('planCharts needs a position attribute');
  const { maxAngle = 35, padding = 2, density, size = 512, maxSize = 4096, attribute = 'uv1', replace = false, world = true } = options;
  if (source.attributes[attribute] && !replace) throw Error(`Geometry already has ${attribute}. Set replace explicitly`);
  if (!(maxAngle > 0 && maxAngle < 90)) throw RangeError('maxAngle must be between 0 and 90 degrees');
  if (!Number.isInteger(padding) || padding < 0 || padding > 64) throw RangeError('padding must be an integer from 0 to 64');
  if (!Number.isInteger(maxSize) || maxSize < 16 || maxSize > 8192) throw RangeError('maxSize must be an integer from 16 to 8192');
  if (density !== undefined && !(density > 0)) throw RangeError('density must be positive');
  if (density === undefined && !(Number.isInteger(size) && size >= 16 && size <= maxSize)) throw RangeError('size must be an integer from 16 to maxSize');

  // World positions (or local for plain geometry).
  const count = position.count, P = new Float64Array(count * 3), q = new Vector3();
  if (mesh && world) mesh.updateWorldMatrix(true, false);
  const matrix = mesh && world ? mesh.matrixWorld : null;
  let lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < count; i++) {
    q.fromBufferAttribute(position, i);
    if (matrix) q.applyMatrix4(matrix);
    if (!Number.isFinite(q.x + q.y + q.z)) throw RangeError('Nonfinite vertex position');
    P[i * 3] = q.x; P[i * 3 + 1] = q.y; P[i * 3 + 2] = q.z;
    for (let a = 0; a < 3; a++) { lo[a] = Math.min(lo[a], P[i * 3 + a]); hi[a] = Math.max(hi[a], P[i * 3 + a]); }
  }
  const index = source.index ? source.index.array : null;
  const tris = Math.floor((index ? source.index.count : count) / 3);
  if (!tris) throw Error('planCharts needs at least one triangle');
  const corner = index ? k => index[k] : k => k;
  const diag = Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]) || 1;

  // Weld coincident positions so seams in the input still count as adjacency.
  const tol = options.weld ?? diag * 1e-6, welded = new Int32Array(count), ids = new Map();
  for (let i = 0; i < count; i++) {
    const key = Math.round(P[i * 3] / tol) + ',' + Math.round(P[i * 3 + 1] / tol) + ',' + Math.round(P[i * 3 + 2] / tol);
    let w = ids.get(key);
    if (w === undefined) ids.set(key, w = ids.size);
    welded[i] = w;
  }
  const W = ids.size, edges = new Map();
  const normal = new Float64Array(tris * 3), area = new Float64Array(tris);
  let edgeSum = 0;
  for (let t = 0; t < tris; t++) {
    const a = corner(t * 3) * 3, b = corner(t * 3 + 1) * 3, c = corner(t * 3 + 2) * 3;
    const ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2];
    const vx = P[c] - P[a], vy = P[c + 1] - P[a + 1], vz = P[c + 2] - P[a + 2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx, l = Math.hypot(nx, ny, nz);
    area[t] = l / 2;
    if (l > 0) { normal[t * 3] = nx / l; normal[t * 3 + 1] = ny / l; normal[t * 3 + 2] = nz / l; }
    edgeSum += Math.hypot(ux, uy, uz);
    for (let k = 0; k < 3; k++) {
      const p = welded[corner(t * 3 + k)], r = welded[corner(t * 3 + (k + 1) % 3)];
      if (p === r) continue;
      const key = Math.min(p, r) * W + Math.max(p, r), list = edges.get(key);
      if (list) list.push(t); else edges.set(key, [t]);
    }
  }
  const tiny = diag * diag * 1e-14, cosMax = Math.cos(maxAngle * DEG);
  const cell = Math.max(2 * edgeSum / tris, diag * 1e-4), eps = diag * 1e-7;

  // Region growing from the largest free triangle. Every member stays within maxAngle of the seed
  // normal, and a 2D hash rejects triangles whose projection would overlap the chart (spiral ramps).
  const chartOf = new Int32Array(tris).fill(-1), charts = [];
  const seeds = Array.from({ length: tris }, (_, i) => i).sort((a, b) => area[b] - area[a]);
  const tri2 = new Float64Array(6), other = new Float64Array(6);
  for (const seed of seeds) {
    if (chartOf[seed] >= 0) continue;
    const id = charts.length;
    let n = [normal[seed * 3], normal[seed * 3 + 1], normal[seed * 3 + 2]];
    if (!(area[seed] > tiny)) n = [0, 1, 0];
    const ref = Math.abs(n[1]) < 0.99 ? [0, 1, 0] : [1, 0, 0];
    let t = [ref[1] * n[2] - ref[2] * n[1], ref[2] * n[0] - ref[0] * n[2], ref[0] * n[1] - ref[1] * n[0]];
    const tl = Math.hypot(...t); t = t.map(x => x / tl);
    const b = [n[1] * t[2] - n[2] * t[1], n[2] * t[0] - n[0] * t[2], n[0] * t[1] - n[1] * t[0]];
    const project = (tri, out) => {
      for (let k = 0; k < 3; k++) {
        const v = corner(tri * 3 + k) * 3;
        out[k * 2] = P[v] * t[0] + P[v + 1] * t[1] + P[v + 2] * t[2];
        out[k * 2 + 1] = P[v] * b[0] + P[v + 1] * b[1] + P[v + 2] * b[2];
      }
      return out;
    };
    const grid = new Map(), members = [];
    const cells = (p, fn) => {
      const x0 = Math.floor(Math.min(p[0], p[2], p[4]) / cell), x1 = Math.floor(Math.max(p[0], p[2], p[4]) / cell);
      const y0 = Math.floor(Math.min(p[1], p[3], p[5]) / cell), y1 = Math.floor(Math.max(p[1], p[3], p[5]) / cell);
      for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) if (fn(x * 4194304 + y) === false) return false;
      return true;
    };
    const add = tri => {
      chartOf[tri] = id; members.push(tri);
      const p = project(tri, tri2);
      if (area[tri] > tiny) cells(p, key => { const list = grid.get(key); if (list) list.push(tri); else grid.set(key, [tri]); });
    };
    const clear = tri => {
      if (!(area[tri] > tiny)) return true;
      const p = project(tri, tri2);
      return cells(p, key => {
        const list = grid.get(key);
        if (list) for (const o of list) if (overlap(p, project(o, other), eps)) return false;
      });
    };
    add(seed);
    for (let head = 0; head < members.length; head++) {
      const cur = members[head];
      for (let k = 0; k < 3; k++) {
        const p = welded[corner(cur * 3 + k)], r = welded[corner(cur * 3 + (k + 1) % 3)];
        const list = p === r ? null : edges.get(Math.min(p, r) * W + Math.max(p, r));
        if (!list) continue;
        for (const nb of list) {
          if (chartOf[nb] >= 0) continue;
          if (area[nb] > tiny && normal[nb * 3] * n[0] + normal[nb * 3 + 1] * n[1] + normal[nb * 3 + 2] * n[2] < cosMax) continue;
          if (!clear(nb)) continue;
          add(nb);
        }
      }
    }
    // Plane coordinates of the chart's distinct vertices and the fitted rectangle.
    const seen = new Set(), pts = [];
    for (const tri of members) for (let k = 0; k < 3; k++) {
      const v = corner(tri * 3 + k);
      if (seen.has(v)) continue;
      seen.add(v);
      pts.push([P[v * 3] * t[0] + P[v * 3 + 1] * t[1] + P[v * 3 + 2] * t[2], P[v * 3] * b[0] + P[v * 3 + 1] * b[1] + P[v * 3 + 2] * b[2]]);
    }
    const s = seed * 3, d = P[corner(s) * 3] * n[0] + P[corner(s) * 3 + 1] * n[1] + P[corner(s) * 3 + 2] * n[2];
    charts.push({ members, n, t, b, d, rect: fitRectangle(pts) });
  }

  // Texel sizes and packing. cells are content plus one padding on the low side; the region
  // leaves one padding at the far border, so neighbours and borders are padding texels apart.
  const sizes = dens => charts.map(c => [Math.max(1, Math.ceil(c.rect.w * dens - 1e-9)), Math.max(1, Math.ceil(c.rect.h * dens - 1e-9))]);
  const attempt = (dens, aw, ah) => {
    const dims = sizes(dens), at = skyline(dims.map(([w, h]) => [w + padding, h + padding]), aw - padding, ah - padding);
    return at && { dens, dims, at, aw, ah };
  };
  let plan = null;
  const surface = charts.reduce((sum, c) => sum + c.rect.w * c.rect.h, 0) || 1e-12;
  if (density !== undefined) {
    const dims = sizes(density);
    const need = dims.reduce((sum, [w, h]) => sum + (w + padding) * (h + padding), 0);
    let side = pow2(Math.max(Math.sqrt(need / 0.85), ...dims.map(([w, h]) => Math.max(w, h) + 2 * padding)));
    for (; side <= maxSize && !plan; side *= 2) plan = attempt(density, side, side);
    if (!plan) throw RangeError('Charts do not fit into maxSize at this density');
    // Trim unused rows to a multiple of 4.
    const top = Math.max(...plan.at.map(([, y], i) => y + plan.dims[i][1] + padding)) + padding;
    plan.ah = Math.min(plan.ah, Math.ceil(top / 4) * 4);
  } else {
    let lo = 0, hi = Infinity, dens = Math.sqrt(0.7 * (size - padding) ** 2 / surface);
    for (let i = 0; i < 40 && !(hi / lo < 1.01); i++) {
      const got = attempt(dens, size, size);
      if (got) { plan = got; lo = dens; } else hi = dens;
      dens = Number.isFinite(hi) ? (lo ? (lo + hi) / 2 : dens * 0.7) : dens * 1.25;
      if (dens < 1e-12) break;
    }
    if (!plan) throw RangeError('Too many charts for this atlas size; raise size or maxAngle, or lower padding');
  }
  const { dens, dims, at, aw, ah } = plan;

  // Split vertices on chart seams and write the atlas coordinates.
  const C = charts.length, remap = new Map(), from = [], chartOfVertex = [];
  const outIndex = new Uint32Array(tris * 3);
  for (let t = 0; t < tris; t++) {
    const c = chartOf[t];
    for (let k = 0; k < 3; k++) {
      const v = corner(t * 3 + k), key = v * C + c;
      let o = remap.get(key);
      if (o === undefined) { remap.set(key, o = from.length); from.push(v); chartOfVertex.push(c); }
      outIndex[t * 3 + k] = o;
    }
  }
  const out = new BufferGeometry();
  out.name = source.name;
  out.setIndex(new BufferAttribute(from.length > 65535 ? outIndex : Uint16Array.from(outIndex), 1));
  const copy = attr => {
    const n = attr.itemSize, Type = attr.array.constructor, data = new Type(from.length * n);
    if (attr.isInterleavedBufferAttribute) {
      for (let i = 0; i < from.length; i++) for (let k = 0; k < n; k++) data[i * n + k] = attr.getComponent(from[i], k);
    } else {
      const src = attr.array;
      for (let i = 0; i < from.length; i++) for (let k = 0, s = from[i] * n; k < n; k++) data[i * n + k] = src[s + k];
    }
    const result = new BufferAttribute(data, n, attr.normalized);
    result.name = attr.name; result.usage = attr.usage;
    return result;
  };
  for (const [name, attr] of Object.entries(source.attributes)) if (name !== attribute) out.setAttribute(name, copy(attr));
  for (const [name, list] of Object.entries(source.morphAttributes)) out.morphAttributes[name] = list.map(copy);
  out.morphTargetsRelative = source.morphTargetsRelative;
  for (const g of source.groups) out.addGroup(g.start, g.count, g.materialIndex);
  out.setDrawRange(source.drawRange.start, source.drawRange.count);
  out.userData = JSON.parse(JSON.stringify(source.userData));

  const uv = new BufferAttribute(new Uint16Array(from.length * 2), 2, true);
  const packed = charts.map((c, i) => {
    const r = c.rect, [w, h] = dims[i], x = at[i][0] + padding, y = at[i][1] + padding;
    const ox = x + (w - r.w * dens) / 2, oy = y + (h - r.h * dens) / 2;
    // Texel = o + dens * (R * plane - rect min), R = [[c, s], [-s, c]].
    const toTexel = (px, py) => [ox + dens * (px * r.c + py * r.s - r.x), oy + dens * (py * r.c - px * r.s - r.y)];
    // World point of texel (tx, ty) on the chart plane.
    const toWorld = (tx, ty) => {
      const a = (tx - ox) / dens + r.x, bb = (ty - oy) / dens + r.y;
      const px = a * r.c - bb * r.s, py = a * r.s + bb * r.c;
      return [0, 1, 2].map(k => c.t[k] * px + c.b[k] * py + c.n[k] * c.d);
    };
    const origin = toWorld(x, y), ex = toWorld(x + w, y), ey = toWorld(x, y + h);
    return {
      id: 'chart' + i, x, y, width: w, height: h, origin,
      u: ex.map((e, k) => e - origin[k]), v: ey.map((e, k) => e - origin[k]),
      normal: c.n.slice(), triangles: c.members.length, toTexel
    };
  });
  for (let i = 0; i < from.length; i++) {
    const c = charts[chartOfVertex[i]], v = from[i] * 3;
    const px = P[v] * c.t[0] + P[v + 1] * c.t[1] + P[v + 2] * c.t[2], py = P[v] * c.b[0] + P[v + 1] * c.b[1] + P[v + 2] * c.b[2];
    const [tx, ty] = packed[chartOfVertex[i]].toTexel(px, py);
    uv.setXY(i, Math.min(1, Math.max(0, tx / aw)), Math.min(1, Math.max(0, ty / ah)));
  }
  for (const p of packed) delete p.toTexel;
  out.setAttribute(attribute, uv);
  let previous = null;
  if (mesh && options.assign !== false) { previous = mesh.geometry; mesh.geometry = out; }
  const used = dims.reduce((sum, [w, h]) => sum + w * h, 0);
  return {
    geometry: out, previous, width: aw, height: ah, density: dens, padding, charts: packed,
    triangleCharts: chartOf, utilization: used / (aw * ah)
  };
}
