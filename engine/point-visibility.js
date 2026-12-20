// Conservative whole-draw culling for a static, packed point cloud.
// An occupied cell can only retain extra points, never remove part of a cloud.
import { Matrix4, Vector4 } from 'three';

function workspace(count) {
  // 16 cells per axis. Each non-empty cell has a 512-bit occupancy map for
  // its 8 x 8 x 8 subcells. Keep no row IDs or additional XYZ arrays.
  const cells = new Uint16Array(Math.min(4096, count));
  return { slots: new Uint16Array(4096), cells, mask: new Uint32Array(cells.length * 16),
    length: 0, next: 0 };
}

function append(work, coords, stride, end) {
  const { slots, cells, mask } = work;
  let length = work.length;
  for (let i = work.next; i < end; i += stride) {
    const x = coords[i] + 32768, y = coords[i + 1] + 32768, z = coords[i + 2] + 32768;
    const id = (x >> 12) | ((y >> 12) << 4) | ((z >> 12) << 8);
    const bit = ((x >> 9) & 7) | (((y >> 9) & 7) << 3) | (((z >> 9) & 7) << 6);
    if (!slots[id]) {
      cells[length++] = id;
      slots[id] = length;
    }
    mask[(slots[id] - 1) * 16 + (bit >> 5)] |= 1 << (bit & 31);
  }
  work.length = length;
  work.next = end;
}

function overlaps(planes, x, y, z, offset) {
  for (let i = 0; i < 20; i += 5) {
    if (planes[i] * x + planes[i + 1] * y + planes[i + 2] * z + planes[i + offset] < 0) return false;
  }
  return true;
}

function anyCell(grid, planes, step) {
  const { cells, mask } = grid, sub = step / 8;
  for (let j = 0; j < cells.length; j++) {
    const id = cells[j];
    const x = ((id & 15) - 7.5) * step;
    const y = (((id >> 4) & 15) - 7.5) * step;
    const z = ((id >> 8) - 7.5) * step;
    if (!overlaps(planes, x, y, z, 3)) continue;
    for (let word = 0; word < 16; word++) {
      let bits = mask[j * 16 + word];
      while (bits) {
        const bit = 32 * word + 31 - Math.clz32(bits & -bits);
        if (overlaps(planes, x + ((bit & 7) - 3.5) * sub,
          y + (((bit >> 3) & 7) - 3.5) * sub, z + ((bit >> 6) - 3.5) * sub, 4)) return true;
        bits &= bits - 1;
      }
    }
  }
  return false;
}

/** Attach to static Three.js Points. Scale is local units per signed word.
 * The diameter bound includes every possible point size in target pixels.
 * Existing callbacks see the original draw range. */
export function attachPointVisibility(points, coords, { stride = 3, scale = 1, maxDiameterPx, sliceMs = 0 } = {}) {
  let geometry = points?.geometry, position = geometry?.attributes?.position;
  if (!points?.isPoints || !(coords instanceof Int16Array) || position?.array !== coords) {
    throw new TypeError('Expected Points with a signed-short position buffer');
  }
  if (!Number.isInteger(stride) || stride < 3 || stride !== (position.data?.stride ?? position.itemSize) ||
      (position.offset ?? 0) !== 0 || position.itemSize !== 3 || coords.length % stride ||
      position.count * stride !== coords.length ||
      !Number.isFinite(scale) || scale <= 0 || !Number.isFinite(32768 * scale) ||
      !Number.isFinite(maxDiameterPx) || maxDiameterPx < 1 || !Number.isFinite(sliceMs) || sliceMs < 0) {
    throw new RangeError('Invalid point layout, scale, diameter or slice budget');
  }

  let grid = null, work = null, timer = null, buffer = position.data ?? position;
  const version = buffer.version, words = coords.length;
  const step = scale * 4096, diameter = maxDiameterPx + 2;
  const view = new Matrix4(), clip = new Matrix4(), viewport = new Vector4();
  let planes = new Float64Array(20);
  const before = points.onBeforeRender, after = points.onAfterRender;
  let hidden = false, previousCount = 0;

  function validSource() {
    return points && points.geometry === geometry && geometry.attributes.position === position &&
      (position.data ?? position) === buffer && buffer.version === version &&
      buffer.array instanceof Int16Array && buffer.array.length === words &&
      (coords === null || buffer.array === coords);
  }

  function prepare() {
    timer = null;
    if (!validSource()) return dispose();
    // Yield between batches of 1024 rows. Leave some headroom for the last
    // batch and timer bookkeeping. The default path is a single direct pass.
    const until = sliceMs ? performance.now() + sliceMs - Math.min(.5, sliceMs * .25) : Infinity;
    work ??= workspace(words / stride);
    do {
      append(work, coords, stride, sliceMs ? Math.min(words, work.next + 1024 * stride) : words);
    } while (work.next < words && performance.now() < until);
    if (work.next < words) {
      timer = setTimeout(prepare, 0);
      return;
    }
    // Publish only the complete grid. Do not retain a second reference to
    // the packed data once construction has finished.
    grid = { cells: work.cells.slice(0, work.length), mask: work.mask.slice(0, work.length * 16) };
    work = coords = null;
  }

  function visible(renderer, camera) {
    if (!renderer?.getCurrentViewport || !camera?.projectionMatrix || !camera.matrixWorldInverse ||
        camera.isArrayCamera) return true;
    renderer.getCurrentViewport(viewport);
    const w = viewport.z, h = viewport.w;
    if (!(w > 0 && h > 0 && Number.isFinite(w + h))) return true;
    // Three.js updates modelViewMatrix after onBeforeRender. Compose from
    // the current world matrices to include parent translation and rotation.
    view.multiplyMatrices(camera.matrixWorldInverse, points.matrixWorld);
    clip.multiplyMatrices(camera.projectionMatrix, view);
    const m = clip.elements, v = view.elements, p = camera.projectionMatrix.elements;
    // Bound round-off using the absolute magnitudes before projection.
    // The full signed-short cube includes the normalised -32768 endpoint.
    const extent = step * 8;
    let eye = 0;
    for (let i = 0; i < 4; i++) {
      eye = Math.max(eye, extent * (Math.abs(v[i]) + Math.abs(v[i + 4]) +
        Math.abs(v[i + 8])) + Math.abs(v[i + 12]));
    }
    for (let i = 0; i < 4; i++) {
      const row = i >> 1, sign = i & 1 ? -1 : 1, pad = 1 + diameter / (row ? h : w);
      const k = i * 5;
      let norm = 0, magnitude = 0;
      for (let j = 0; j < 4; j++) {
        const t = j * 4;
        const c = sign * m[t + row] + pad * m[t + 3];
        planes[k + j] = c;
        if (j < 3) norm += Math.abs(c);
        magnitude += Math.abs(p[t + row]) + pad * Math.abs(p[t + 3]);
      }
      const d = planes[k + 3] + 8e-6 * eye * magnitude;
      if (!(norm > 0 && Number.isFinite(d) && Number.isFinite(norm))) return true;
      planes[k + 3] = d + step * .5 * norm;
      planes[k + 4] = d + step * .0625 * norm;
    }
    // Leave all near and far clipping to the renderer.
    return anyCell(grid, planes, step);
  }

  function restore() {
    if (hidden) geometry.drawRange.count = previousCount;
    hidden = false;
  }
  function onBeforeRender(renderer, scene, camera, current) {
    restore();
    before.apply(this, arguments);
    if (!validSource()) return dispose();
    if (!grid || current !== geometry || geometry.drawRange.count === 0 || visible(renderer, camera)) return;
    previousCount = geometry.drawRange.count;
    geometry.drawRange.count = 0;
    hidden = true;
  }
  function onAfterRender() {
    restore();
    after.apply(this, arguments);
  }
  function dispose() {
    if (!points) return;
    if (timer !== null) clearTimeout(timer);
    restore();
    timer = grid = work = coords = planes = null;
    if (points.onBeforeRender === onBeforeRender) points.onBeforeRender = before;
    if (points.onAfterRender === onAfterRender) points.onAfterRender = after;
    geometry.removeEventListener('dispose', dispose);
    points = geometry = position = buffer = null;
  }
  points.onBeforeRender = onBeforeRender;
  points.onAfterRender = onAfterRender;
  geometry.addEventListener('dispose', dispose);
  if (sliceMs) timer = setTimeout(prepare, 0);
  else prepare();
  return {
    get ready() { return grid !== null; },
    get byteLength() {
      const storage = grid ?? work;
      return (planes?.byteLength ?? 0) + (work?.slots.byteLength ?? 0) +
        (storage ? storage.cells.byteLength + storage.mask.byteLength : 0);
    },
    dispose
  };
}
