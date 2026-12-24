// Static signed-short positions, with arbitrary trailing words per row.
// Interleaving the coordinate bits places all descendants of an octant in
// one interval. A prefix table replaces individual octree nodes and boxes.
function partition(coords, stride, accept) {
  const count = coords.length / stride;
  const bits = count >= 65536 ? 5 : count >= 4096 ? 4 : count >= 256 ? 3 : 0;
  const shift = 16 - bits, spread = new Uint16Array(1 << bits);
  for (let i = 0; i < spread.length; i++) {
    for (let j = 0; j < bits; j++) spread[i] |= ((i >> j) & 1) << (3 * j);
  }
  function cell(k) {
    return spread[(coords[k] + 32768) >> shift] |
      (spread[(coords[k + 1] + 32768) >> shift] << 1) |
      (spread[(coords[k + 2] + 32768) >> shift] << 2);
  }

  const Index = count <= 65535 ? Uint16Array : Uint32Array;
  const start = new Index((1 << (3 * bits)) + 1);
  // A temporary bit set lets an application filter run just once per row.
  const include = accept ? new Uint8Array(Math.ceil(count / 8)) : null;
  for (let i = 0; i < count; i++) {
    if (accept && !accept(i)) continue;
    if (include) include[i >> 3] |= 1 << (i & 7);
    start[cell(i * stride)]++;
  }
  for (let i = 1; i < start.length; i++) start[i] += start[i - 1];
  const rows = new Index(start[start.length - 1]);
  for (let i = count - 1; i >= 0; i--) {
    if (include && !(include[i >> 3] & (1 << (i & 7)))) continue;
    rows[--start[cell(i * stride)]] = i;
  }
  return { start, rows, planes: new Float64Array(20) };
}

// Transform the four sides of a pointer-sized rectangle into world space.
// The centre + half-width test below is conservative even across the eye
// plane. The exact circular and depth tests happen at the original points.
function pointerPlanes(planes, view, proj, nx, ny, rx, ry, right, top, extent) {
  for (let i = 0; i < 4; i++) {
    const row = i >> 1, sign = i & 1 ? -1 : 1;
    const edge = row ? Math.min(top, ry - sign * ny) : Math.min(right, rx - sign * nx);
    const a = sign * proj[row] + edge * proj[3];
    const b = sign * proj[row + 4] + edge * proj[7];
    const c = sign * proj[row + 8] + edge * proj[11];
    const d = sign * proj[row + 12] + edge * proj[15];
    const k = i * 5;
    for (let j = 0; j < 4; j++) {
      const t = j * 4;
      planes[k + j] = a * view[t] + b * view[t + 1] + c * view[t + 2] + d * view[t + 3];
    }
    const norm = Math.abs(planes[k]) + Math.abs(planes[k + 1]) + Math.abs(planes[k + 2]);
    planes[k + 4] = norm;
    // Keep boundary rows when products round differently in the leaf test.
    planes[k + 3] += 1e-12 * (1 + extent * norm + Math.abs(planes[k + 3]));
  }
}

const defaults = {};

/** A lazy index for a fixed catalogue. Supply current camera matrices and CSS pixels. */
export function createSkyPicker(coords, { stride = 3, scale = 1, accept } = {}) {
  if (!(coords instanceof Int16Array)) throw new TypeError('Expected signed 16-bit coordinates');
  if (!Number.isSafeInteger(stride) || stride < 3 || coords.length % stride ||
      !Number.isFinite(scale) || scale <= 0 || !Number.isFinite(scale * 32768)) {
    throw new RangeError('Invalid coordinate stride or scale');
  }
  if (accept !== undefined && typeof accept !== 'function') throw new TypeError('Invalid catalogue filter');
  let tree = null;
  const words = coords.length;
  function pick(camera, xNdc, yNdc, widthCss, heightCss, radiusCss, options = defaults) {
    const { limit = 5, origin, minDepth = 0, margin = 0, rank, out = [] } = options;
    const view = camera?.matrixWorldInverse?.elements, proj = camera?.projectionMatrix?.elements;
    const ox = origin ? origin.x ?? origin[0] : 0;
    const oy = origin ? origin.y ?? origin[1] : 0;
    const oz = origin ? origin.z ?? origin[2] : 0;
    if (!coords || coords.length !== words || !words || view?.length !== 16 || proj?.length !== 16 ||
        !Number.isFinite(xNdc) || !Number.isFinite(yNdc) || !Number.isFinite(ox) ||
        !Number.isFinite(oy) || !Number.isFinite(oz) ||
        !Number.isFinite(widthCss) || widthCss <= 0 || !Number.isFinite(heightCss) || heightCss <= 0 ||
        !Number.isFinite(radiusCss) || radiusCss < 0 || !Number.isSafeInteger(limit) || limit < 1 ||
        !Number.isFinite(minDepth) || minDepth < 0 || !Number.isFinite(margin) || margin < 0 || rank !== undefined && typeof rank !== 'function') {
      out.length = 0;
      return out;
    }
    if (!tree) {
      tree = partition(coords, stride, accept);
      accept = undefined;
    }
    const { rows, start } = tree;
    // A rank function may start another query on this index, also with the same
    // output array, or dispose of the picker. The planes, the row that it looks at
    // and the hits so far therefore belong to one query only.
    const planes = rank ? new Float64Array(20) : tree.planes, trial = rank ? {} : null, hits = rank ? [] : out;
    const hw = widthCss * .5, hh = heightCss * .5, half = scale * 32768;
    const right = 1 + margin / hw, top = 1 + margin / hh;
    // Inverting an affine camera matrix can leave its final element one
    // rounding step away from unity. Match Vector3.project at exact ties.
    const viewScale = 1 / view[15];
    const zeroToOne = camera.coordinateSystem === 2001 || camera.reversedDepth === true;
    const extent = half + Math.abs(ox) + Math.abs(oy) + Math.abs(oz);
    pointerPlanes(planes, view, proj, xNdc, yNdc, radiusCss / hw, radiusCss / hh, right, top, extent);
    let found = 0, reach = radiusCss, cone = reach;

    // The bisectors of opposing sides suggest which child lies closest to
    // the pointer. This hint affects traversal order only. All overlapping
    // children are still searched until the current worst hit beats them.
    const ax = planes[0] - planes[5], ay = planes[1] - planes[6];
    const az = planes[2] - planes[7], ad = planes[3] - planes[8];
    const bx = planes[10] - planes[15], by = planes[11] - planes[16];
    const bz = planes[12] - planes[17], bd = planes[13] - planes[18];
    const invA = 1 / (ax * ax + ay * ay + az * az);
    const invB = 1 / (bx * bx + by * by + bz * bz);

    function visit(first, span, cx, cy, cz, h) {
      const lo = start[first], hi = start[first + span];
      if (lo === hi) return;
      // A dense overview may place thousands of points inside the touch
      // radius. Narrow the planes whenever the current bound halves.
      if (reach < cone * .5) {
        cone = reach;
        pointerPlanes(planes, view, proj, xNdc, yNdc, cone / hw, cone / hh, right, top, extent);
      }
      for (let k = 0; k < 20; k += 5) {
        if (planes[k] * cx + planes[k + 1] * cy + planes[k + 2] * cz +
            planes[k + 3] + h * planes[k + 4] < 0) return;
      }
      if (span > 1 && hi - lo > 16) {
        const step = span >> 3, r = h * .5;
        const a = (cx * ax + cy * ay + cz * az + ad) * invA;
        const b = (cx * bx + cy * by + cz * bz + bd) * invB;
        const nearest = (a * ax + b * bx < 0 ? 1 : 0) | (a * ay + b * by < 0 ? 2 : 0) |
          (a * az + b * bz < 0 ? 4 : 0);
        for (let j = 0; j < 8; j++) {
          const i = j ^ nearest;
          visit(first + step * i, step, cx + (i & 1 ? r : -r),
            cy + (i & 2 ? r : -r), cz + (i & 4 ? r : -r), r);
          if (!coords) return;
        }
        return;
      }
      for (let j = lo; j < hi; j++) {
        const index = rows[j], k = index * stride;
        const x = coords[k] * scale + ox, y = coords[k + 1] * scale + oy, z = coords[k + 2] * scale + oz;
        // A cell may contain many rows outside a small pointer disc. The
        // padded world planes avoid camera projection for clear misses.
        if (x * planes[0] + y * planes[1] + z * planes[2] + planes[3] < 0 ||
            x * planes[5] + y * planes[6] + z * planes[7] + planes[8] < 0 ||
            x * planes[10] + y * planes[11] + z * planes[12] + planes[13] < 0 ||
            x * planes[15] + y * planes[16] + z * planes[17] + planes[18] < 0) continue;
        const vz = (view[2] * x + view[6] * y + view[10] * z + view[14]) * viewScale, depth = -vz;
        if (!(depth > minDepth)) continue;
        const vx = (view[0] * x + view[4] * y + view[8] * z + view[12]) * viewScale;
        const vy = (view[1] * x + view[5] * y + view[9] * z + view[13]) * viewScale;
        const w = proj[3] * vx + proj[7] * vy + proj[11] * vz + proj[15];
        if (!(w > 0)) continue;
        const inv = 1 / w;
        const px = (proj[0] * vx + proj[4] * vy + proj[8] * vz + proj[12]) * inv;
        const dx = (px - xNdc) * hw;
        if (!(Math.abs(px) <= right && Math.abs(dx) <= reach)) continue;
        const py = (proj[1] * vx + proj[5] * vy + proj[9] * vz + proj[13]) * inv;
        const dy = (py - yNdc) * hh;
        if (!(Math.abs(py) <= top && Math.abs(dy) <= reach)) continue;
        const pz = (proj[2] * vx + proj[6] * vy + proj[10] * vz + proj[14]) * inv;
        if (!(pz >= (zeroToOne ? 0 : -1) && pz <= 1)) continue;
        const distPx = Math.hypot(dx, dy);
        if (distPx > reach) continue;
        let value = 0;
        if (rank) {
          trial.index = index; trial.distPx = distPx; trial.depth = depth;
          trial.x = x; trial.y = y; trial.z = z;
          value = rank(trial);
          if (!coords) return;
          // null and undefined are no rank either, although null counts as less than Infinity.
          if (typeof value !== 'number' || !(value < Infinity)) continue;
        }

        // Insert into a short ranked list. Reuse the displaced object even
        // in a crowded pixel, so the number of records never exceeds limit.
        let at = found;
        while (at > 0) {
          const prev = hits[at - 1];
          const order = rank ? prev.rank - value : 0;
          if (order < 0 || (!order && (prev.distPx < distPx || (prev.distPx === distPx &&
              (prev.depth < depth || (prev.depth === depth && prev.index < index)))))) break;
          at--;
        }
        if (at === limit) continue;
        if (found < limit) found++;
        const hit = hits[found - 1] ?? {};
        for (let i = found - 1; i > at; i--) hits[i] = hits[i - 1];
        hit.index = index; hit.distPx = distPx; hit.depth = depth;
        hit.x = x; hit.y = y; hit.z = z;
        if (rank) hit.rank = value;
        else if ('rank' in hit) delete hit.rank;
        hits[at] = hit;
        // A row further away can still have a better rank.
        if (found === limit && !rank) reach = hits[found - 1].distPx;
      }
    }

    visit(0, start.length - 1, ox, oy, oz, half);
    if (!coords) found = 0;
    if (rank) for (let i = 0; i < found; i++) out[i] = Object.assign(out[i] ?? {}, hits[i]);
    out.length = found;
    return out;
  }
  return {
    pick,
    get built() { return tree !== null; },
    get size() { return tree?.rows.length ?? 0; },
    get byteLength() {
      return tree ? tree.start.byteLength + tree.rows.byteLength + tree.planes.byteLength : 0;
    },
    dispose() { tree = coords = accept = null; }
  };
}
