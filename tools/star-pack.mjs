#!/usr/bin/env node
// Packs a star catalogue into the two files that StarField streams.
//   node tools/star-pack.mjs stars.csv out/stars [--parsecs=1] [--colour=bp_rp] [--capacity=2048] [--tolerance=2e-5]
//   node tools/star-pack.mjs --check out/stars
// The table needs a first line with the names x, y, z, mag and colour; other
// columns are ignored and .csv.gz works too. mag is the absolute magnitude,
// colour is BP minus RP or a temperature in kelvin. Format: docs/star-field.md.
import { createHash } from 'node:crypto';
import { createReadStream, openSync, writeSync, closeSync, readFileSync, writeFileSync, renameSync, rmSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { createGunzip, deflateRawSync } from 'node:zlib';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import {
  crc32, magnitudeToLog, readStarCell, readStarHead, HEAD_BYTES, PALETTE, ROW_BYTES, STAR_MAGIC, STAR_VERSION
} from '../engine/star-cells.js';
import { starPalette } from '../engine/star-colour.js';

const DEEPEST = 32;
const colours = { bp_rp: { min: -0.6, max: 5 }, kelvin: { min: 1800, max: 24750 } };

// columns: x, y, z, mag and colour, five lists of the same length. Every star
// goes into the largest cell that still has room, brightest first. A cell thus
// holds the brightest stars of its box that no larger cell holds. Stars near
// the observer need finer steps than a large cell has and go further down.
export function packStars(columns, {
  parsecs = 1, colour = 'bp_rp', palette, range = colours[colour], capacity = 2048, tolerance = 2e-5,
  finest = 1e-5 / parsecs, observer = [0, 0, 0], deflate = bytes => deflateRawSync(bytes, { level: 9 }), onCell
} = {}) {
  const { x, y, z, mag, colour: tint } = columns, n = x?.length;
  if (!n || [y, z, mag, tint].some(c => c?.length !== n)) throw RangeError('Expected five columns of the same length');
  if (!(parsecs > 0 && Number.isFinite(parsecs))) throw RangeError('Expected the length of one unit in parsecs');
  if (!Number.isInteger(capacity) || capacity < 16 || capacity > 65535) throw RangeError('Expected a capacity from 16 to 65535');
  if (!(tolerance >= 0 && tolerance < 0.01)) throw RangeError('Expected a tolerance below 0.01');
  if (!(finest > 0 && Number.isFinite(finest))) throw RangeError('Expected a positive finest step');
  if (!range || !(range.max > range.min) || !/^[\w-]{1,16}$/.test(colour)) throw RangeError('Expected a colour name and its range');
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity], axes = [x, y, z];
  let lo = Infinity, hi = -Infinity;
  for (let i = 0; i < n; i++) {
    for (let a = 0; a < 3; a++) { const v = axes[a][i]; if (v < min[a]) min[a] = v; if (v > max[a]) max[a] = v; if (!Number.isFinite(v)) throw RangeError('Star ' + i + ' has no place'); }
    const l = magnitudeToLog(mag[i]);
    if (!Number.isFinite(l) || !Number.isFinite(tint[i])) throw RangeError('Star ' + i + ' has no magnitude or colour');
    if (l < lo) lo = l; if (l > hi) hi = l;
  }
  const size = Math.max(...min.map((v, a) => max[a] - v), 1e-9) * (1 + 1e-9), origin = min.map((v, a) => (v + max[a] - size) / 2);
  const logStep = Math.fround(Math.max(hi - lo, 1e-6) / 65534), logMin = Math.fround(lo - logStep / 2);
  const colourStep = Math.fround((range.max - range.min) / (PALETTE - 1)), colourMin = Math.fround(range.min);
  palette ??= starPalette({ name: colour, min: colourMin, step: colourStep });
  if (palette.length !== PALETTE * 3 || ![...palette].every(v => Number.isFinite(v) && v >= 0)) throw RangeError('Expected 256 linear colours');

  // Brightest first with a counting sort. Equal steps keep the order given.
  const log = new Uint16Array(n), start = new Uint32Array(65537), order = new Uint32Array(n);
  for (let i = 0; i < n; i++) { log[i] = Math.max(0, Math.min(65535, Math.round((magnitudeToLog(mag[i]) - logMin) / logStep))); start[65536 - log[i]]++; }
  for (let i = 0; i < 65536; i++) start[i + 1] += start[i];
  for (let i = 0; i < n; i++) order[start[65535 - log[i]]++] = i;

  let children = new Int32Array(8 * 1024), count = new Uint32Array(1024), depth = new Uint8Array(1024), fixed = new Uint8Array(1024), cells = 1;
  const home = new Uint32Array(n), u = [0, 0, 0], parent = [0], room = Math.ceil(capacity / 2);
  for (const i of order) {
    let far = 0;
    for (let a = 0; a < 3; a++) { u[a] = (axes[a][i] - origin[a]) / size; far += (axes[a][i] - observer[a]) ** 2; }
    const level = Math.min(DEEPEST - 8, Math.ceil(Math.log2(size / 16777216 / Math.max(finest, tolerance * Math.sqrt(far)))));
    let cell = 0;
    while (count[cell] >= room || depth[cell] < level) {
      let k = 0;
      for (let a = 0; a < 3; a++) { u[a] *= 2; if (u[a] >= 1) { u[a] -= 1; k |= 1 << a; } }
      let next = children[8 * cell + k];
      if (!next) {
        if (depth[cell] === DEEPEST) throw RangeError('Too many stars at one place');
        if (cells === count.length) {
          const grow = (old, m) => { const wide = new old.constructor(old.length * m); wide.set(old); return wide; };
          children = grow(children, 2); count = grow(count, 2); depth = grow(depth, 2); fixed = grow(fixed, 2);
        }
        next = children[8 * cell + k] = cells; parent.push(cell); depth[cells++] = depth[cell] + 1;
      }
      if (depth[cell] < level) fixed[next] = 1;
      cell = next;
    }
    count[cell]++; home[i] = cell;
  }
  // Small cells at the ends waste room on the graphics card. Move them up while
  // the cell above has some, unless their stars need the finer steps.
  const merged = new Uint32Array(cells);
  for (let c = cells - 1; c > 0; c--) {
    const up = parent[c];
    merged[c] = c;
    if (fixed[c] || count[c] + count[up] > capacity || children.subarray(8 * c, 8 * c + 8).some(v => v)) continue;
    count[up] += count[c]; count[c] = 0; merged[c] = up;
    for (let k = 0; k < 8; k++) if (children[8 * up + k] === c) children[8 * up + k] = 0;
  }
  for (let c = 1; c < cells; c++) merged[c] = merged[merged[c]];
  for (let i = 0; i < n; i++) home[i] = merged[home[i]];
  cells = merged.reduce((sum, v, c) => sum + (v === c), 0);

  // Level by level, the children of a cell side by side. Neighbours in the file
  // are neighbours in space, so one request can fetch several.
  const file = new Uint32Array(cells), place = new Uint32Array(merged.length), box = new Float64Array(cells * 4), mask = new Uint8Array(cells);
  box.set([...origin.map(v => v + size / 2), size / 2]);
  for (let i = 0, next = 1; i < cells; i++) {
    const cell = file[i], half = box[4 * i + 3] / 2;
    for (let k = 0; k < 8; k++) {
      const child = children[8 * cell + k];
      if (!child) continue;
      mask[i] |= 1 << k; file[next] = child; place[child] = next;
      for (let a = 0; a < 3; a++) box[4 * next + a] = box[4 * i + a] + (k >> a & 1 ? half : -half);
      box[4 * next++ + 3] = half;
    }
  }
  const first = new Uint32Array(cells + 1);
  for (let i = 0; i < cells; i++) first[i + 1] = first[i] + count[file[i]];
  const list = new Uint32Array(n), fill = first.slice(0, cells);
  for (const i of order) list[fill[place[home[i]]]++] = i;

  // Light, first and second moments of each cell with everything below it.
  const sums = new Float64Array(cells * 13), rows = {
    length: new Uint32Array(cells), crc: new Uint32Array(cells), total: new Uint32Array(cells), top: new Uint16Array(cells)
  };
  const raw = new Uint8Array(capacity * 12), q = [0, 0, 0];
  let bytes = 0, worst = 0;
  for (let c = 0; c < cells; c++) {
    const m = first[c + 1] - first[c], half = box[4 * c + 3], corner = [0, 1, 2].map(a => box[4 * c + a] - half);
    // Steps finer than the catalogue needs would only cost download. The error
    // allowed grows with the distance to the place the stars were seen from.
    let near = 0;
    for (let a = 0; a < 3; a++) near += Math.max(0, Math.abs(box[4 * c + a] - observer[a]) - half) ** 2;
    const allowed = Math.max(finest, tolerance * Math.sqrt(near)), step = 2 * half / 16777216;
    const drop = allowed > 0 ? Math.max(0, Math.min(16, Math.floor(Math.log2(2 * allowed / step / Math.sqrt(3))))) : 0;
    const coarse = drop >= 8, grid = 2 ** drop;
    for (let j = 0; j < m; j++) {
      const i = list[first[c] + j], l = log[i], before = j ? log[list[first[c] + j - 1]] : 65535;
      let off = 0;
      for (let a = 0; a < 3; a++) {
        const at = (axes[a][i] - corner[a]) / step;
        // Low bits that carry nothing are zero and vanish in the compression.
        // At the far face the last step would lie outside, and the last place that
        // the bytes can name is closer than the step before it.
        const middle = coarse ? 128 : 0;
        q[a] = Math.max(0, Math.min(coarse ? 16776960 : 16777215, Math.round((at - middle) / grid) * grid));
        off += ((q[a] + middle - at) * step) ** 2;
        raw[2 * a * m + j] = q[a] >> 16; raw[(2 * a + 1) * m + j] = q[a] >> 8;
        if (!coarse) raw[(9 + a) * m + j] = q[a];
      }
      worst = Math.max(worst, Math.sqrt(off));
      raw[6 * m + j] = before - l >> 8; raw[7 * m + j] = before - l;
      const k = raw[8 * m + j] = Math.max(0, Math.min(PALETTE - 1, Math.round((tint[i] - colourMin) / colourStep)));
      const f = 2 ** (logMin + logStep * l), w = f * (palette[3 * k] + palette[3 * k + 1] + palette[3 * k + 2]), o = 13 * c;
      const px = axes[0][i], py = axes[1][i], pz = axes[2][i];
      for (let a = 0; a < 3; a++) sums[o + a] += f * palette[3 * k + a];
      sums[o + 3] += w; sums[o + 4] += w * px; sums[o + 5] += w * py; sums[o + 6] += w * pz;
      sums[o + 7] += w * px * px; sums[o + 8] += w * py * py; sums[o + 9] += w * pz * pz;
      sums[o + 10] += w * px * py; sums[o + 11] += w * px * pz; sums[o + 12] += w * py * pz;
    }
    const plain = raw.subarray(0, m * (coarse ? 9 : 12)), data = deflate ? deflate(plain) : plain.slice();
    rows.length[c] = data.length; rows.crc[c] = crc32(data); rows.top[c] = m ? log[list[first[c]]] : 0; rows.total[c] = m;
    bytes += data.length; onCell?.(data, c);
  }
  for (let i = cells - 1, next = cells; i >= 0; i--) for (let k = 7; k >= 0; k--) if (mask[i] >> k & 1) {
    next--; rows.total[i] += rows.total[next]; rows.top[i] = Math.max(rows.top[i], rows.top[next]);
    for (let a = 0; a < 13; a++) sums[13 * i + a] += sums[13 * next + a];
  }

  const body = new Uint8Array(PALETTE * 12 + cells * ROW_BYTES);
  let at = 0;
  const put = (Type, data) => { const a = Type.from(data); body.set(new Uint8Array(a.buffer), at); at += a.byteLength; };
  const each = (width, value) => { const out = new Float32Array(cells * width); for (let c = 0; c < cells; c++) for (let k = 0; k < width; k++) out[c * width + k] = value(c, k); return out; };
  // Cells without light, from a black colour or from stars below any number, get
  // the middle of their box.
  const mean = (c, a) => sums[13 * c + 3] > 0 ? sums[13 * c + 4 + a] / sums[13 * c + 3] : box[4 * c + a], pairs = [[0, 0], [1, 1], [2, 2], [0, 1], [0, 2], [1, 2]];
  put(Float32Array, palette); put(Uint8Array, Array.from(file, c => depth[c])); put(Uint8Array, mask);
  put(Uint16Array, Array.from(file, c => count[c])); put(Uint32Array, rows.length); put(Uint32Array, rows.crc);
  put(Uint32Array, rows.total); put(Uint16Array, rows.top);
  put(Float32Array, each(3, (c, k) => sums[13 * c + k]));
  put(Float32Array, each(3, (c, k) => (mean(c, k) - box[4 * c + k]) / box[4 * c + 3]));
  put(Float32Array, each(6, (c, k) => {
    if (!(sums[13 * c + 3] > 0)) return 0;
    const [a, b] = pairs[k], v = sums[13 * c + 7 + k] / sums[13 * c + 3] - mean(c, a) * mean(c, b);
    return (a === b ? Math.max(0, v) : v) / box[4 * c + 3] ** 2;
  }));
  const packed = deflate ? deflate(body) : body, head = new Uint8Array(HEAD_BYTES + packed.length), h = new DataView(head.buffer);
  h.setUint32(0, STAR_MAGIC, true); h.setUint16(4, STAR_VERSION, true); h.setUint16(6, deflate ? 1 : 0, true);
  h.setUint32(16, cells, true); h.setUint32(20, n, true); h.setUint32(24, file.reduce((most, c) => Math.max(most, count[c]), 1), true); h.setUint32(28, ROW_BYTES, true);
  h.setFloat64(32, bytes, true); origin.forEach((v, a) => h.setFloat64(40 + 8 * a, v, true)); h.setFloat64(64, size, true);
  h.setFloat64(72, parsecs, true); h.setFloat32(80, logMin, true); h.setFloat32(84, logStep, true);
  h.setFloat32(88, colourMin, true); h.setFloat32(92, colourStep, true);
  for (let i = 0; i < colour.length; i++) head[96 + i] = colour.charCodeAt(i);
  h.setFloat32(112, tolerance, true); head.set(packed, HEAD_BYTES);
  h.setUint32(124, crc32(packed, crc32(head.subarray(0, HEAD_BYTES - 4))), true);
  return { head, bytes, cells, stars: n, worst };
}

export async function readTable(path) {
  const input = createReadStream(path), lines = createInterface({ input: path.endsWith('.gz') ? input.pipe(createGunzip()) : input, crlfDelay: Infinity });
  const names = ['x', 'y', 'z', 'mag', 'colour'], lists = names.map(() => []);
  let at;
  for await (const line of lines) {
    if (!line.trim()) continue;
    const cells = line.split(',');
    if (!at) {
      const titles = cells.map(s => s.trim().toLowerCase());
      at = names.map(s => titles.indexOf(s));
      if (at.includes(-1)) throw Error('The first line must name ' + names.join(', '));
      continue;
    }
    const star = lists[0].length + 1;
    for (let k = 0; k < 5; k++) {
      const text = cells[at[k]]?.trim(), v = text ? Number(text) : NaN;
      if (!Number.isFinite(v)) throw Error('Star ' + star + ' has no ' + names[k]);
      lists[k].push(v);
    }
  }
  return Object.fromEntries(names.map((s, k) => [s, Float64Array.from(lists[k])]));
}

// Writes next to the target first. A stopped run leaves no half file behind.
export function writeStars(columns, path, options) {
  const cells = path + '.cells', part = cells + '.part', hash = createHash('sha256'), out = openSync(part, 'w');
  let result;
  try {
    result = packStars(columns, { ...options, onCell: data => { hash.update(data); for (let at = 0; at < data.length;) at += writeSync(out, data, at); } });
    closeSync(out);
  } catch (error) { try { closeSync(out); } catch { /* It was closed. */ } rmSync(part, { force: true }); throw error; }
  renameSync(part, cells); writeFileSync(path + '.head', result.head);
  return { ...result, sha256: { head: createHash('sha256').update(result.head).digest('hex'), cells: hash.digest('hex') } };
}

export async function checkStars(path) {
  const head = await readStarHead(readFileSync(path + '.head')), data = readFileSync(path + '.cells');
  if (data.length !== head.bytes) throw RangeError('The star cells are incomplete');
  let stars = 0;
  const top = new Uint16Array(head.cells);
  for (let i = head.cells - 1; i >= 0; i--) {
    const cell = await readStarCell(head, i, data.subarray(head.offset[i], head.offset[i] + head.length[i]));
    top[i] = cell.log[0] ?? 0;
    for (let k = 0, child = head.first[i]; k < 8; k++) if (head.mask[i] >> k & 1) top[i] = Math.max(top[i], top[child++]);
    if (top[i] !== head.top[i]) throw Error('Star cell ' + i + ' does not match its row');
    stars += cell.count;
  }
  if (stars !== head.stars || head.total[0] !== stars) throw RangeError('The star count does not match');
  return { stars, cells: head.cells, bytes: data.length };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: {
    check: { type: 'boolean' }, parsecs: { type: 'string' }, colour: { type: 'string' }, capacity: { type: 'string' }, tolerance: { type: 'string' }
  } });
  if (values.check && positionals.length === 1) console.log(JSON.stringify(await checkStars(positionals[0])));
  else if (!values.check && positionals.length === 2) {
    const numbers = Object.fromEntries(['parsecs', 'capacity', 'tolerance'].filter(k => values[k]).map(k => [k, Number(values[k])]));
    if (values.colour && !colours[values.colour]) throw Error('Colour is bp_rp or kelvin');
    const { head, bytes, cells, stars, worst, sha256 } = writeStars(await readTable(positionals[0]), positionals[1], { ...numbers, ...values.colour ? { colour: values.colour } : {} });
    await checkStars(positionals[1]);
    console.log(JSON.stringify({ stars, cells, head: head.length, bytes, bytesPerStar: +((head.length + bytes) / stars).toFixed(2), worst, sha256 }, null, 1));
  } else {
    console.error('Usage: star-pack.mjs TABLE.csv OUT [--parsecs=1] [--colour=bp_rp|kelvin] [--capacity=2048] [--tolerance=2e-5]\n       star-pack.mjs --check OUT');
    process.exitCode = 2;
  }
}
