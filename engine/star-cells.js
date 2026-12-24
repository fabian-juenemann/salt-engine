// The cell file of a star field and the choice of what one view draws of it.
// No renderer and no Three.js here: the packer in tools/, a worker and the unit
// tests use the same code. The format is described in docs/star-field.md.
export const STAR_MAGIC = 0x52545353; // 'SSTR' read as little endian
export const STAR_VERSION = 1;
export const HEAD_BYTES = 128;
export const PALETTE = 256;
// Stars between two running sums. Those inside a block are added one by one.
export const BLOCK = 16;
// Half a cell over its distance, up to which one bell stands for all its light.
const NEAR = 0.2;
// Distance to a cell in halves of its size, up to which all its stars are drawn,
// and up to which the light of those that are not drawn is added star by star.
const ALL = 0.6, EXACT = 1.5;
// Level u8, children u8, stars u16, bytes u32, crc u32, subtree stars u32,
// brightest u16, then 12 floats: light, centre and spread of the subtree.
export const ROW_BYTES = 66;

// The six different products of two axes, as the files and the sums list them.
const PAIRS = [[0, 0], [1, 1], [2, 2], [0, 1], [0, 2], [1, 2]];

// Light of a star at 10 parsec, relative to magnitude 0, as a power of two.
export const magnitudeToLog = magnitude => -0.4 * Math.log2(10) * magnitude;
export const logToMagnitude = log => -log / (0.4 * Math.log2(10));

const table = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
  let c = i;
  for (let k = 0; k < 8; k++) c = c & 1 ? c >>> 1 ^ 0xEDB88320 : c >>> 1;
  table[i] = c;
}
// CRC-32 of ISO 3309 and RFC 1952. It finds damaged and truncated data. It is no
// protection against somebody who changes a file on purpose.
export function crc32(bytes, start = 0) {
  let c = ~start;
  for (let i = 0; i < bytes.length; i++) c = table[(c ^ bytes[i]) & 255] ^ c >>> 8;
  return ~c >>> 0;
}

export async function inflate(bytes) {
  if (typeof DecompressionStream !== 'function') throw Error('This browser cannot unpack star cells');
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

const bytesOf = data => data instanceof Uint8Array ? data : new Uint8Array(data);

export async function readStarHead(data) {
  const file = bytesOf(data);
  if (file.length < HEAD_BYTES) throw RangeError('The star head is incomplete');
  const h = new DataView(file.buffer, file.byteOffset, HEAD_BYTES);
  if (h.getUint32(0, true) !== STAR_MAGIC) throw Error('Not a star head');
  if (h.getUint16(4, true) !== STAR_VERSION) throw Error('Unknown star format ' + h.getUint16(4, true));
  if (crc32(file.subarray(HEAD_BYTES), crc32(file.subarray(0, HEAD_BYTES - 4))) !== h.getUint32(124, true)) {
    throw Error('The star head is damaged');
  }
  const packed = !!(h.getUint16(6, true) & 1);
  const cells = h.getUint32(16, true), stars = h.getUint32(20, true), capacity = h.getUint32(24, true);
  const body = packed ? await inflate(file.subarray(HEAD_BYTES)) : file.slice(HEAD_BYTES);
  if (!cells || h.getUint32(28, true) !== ROW_BYTES || body.length !== PALETTE * 12 + cells * ROW_BYTES) {
    throw RangeError('The star head has an unexpected size');
  }
  const f64 = at => h.getFloat64(at, true), f32 = at => h.getFloat32(at, true);
  let name = '';
  for (let i = 96; i < 112 && file[i]; i++) name += String.fromCharCode(file[i]);
  const head = {
    packed, cells, stars, capacity, bytes: f64(32), origin: [f64(40), f64(48), f64(56)], size: f64(64),
    parsecs: f64(72), logMin: f32(80), logStep: f32(84),
    colour: { name, min: f32(88), step: f32(92) }, tolerance: f32(112)
  };
  let at = 0;
  const column = (Type, n) => {
    const out = new Type(body.buffer.slice(body.byteOffset + at, body.byteOffset + at + n * Type.BYTES_PER_ELEMENT));
    at += n * Type.BYTES_PER_ELEMENT;
    return out;
  };
  head.palette = column(Float32Array, PALETTE * 3);
  head.level = column(Uint8Array, cells); head.mask = column(Uint8Array, cells);
  head.count = column(Uint16Array, cells); head.length = column(Uint32Array, cells);
  head.crc = column(Uint32Array, cells); head.total = column(Uint32Array, cells);
  head.top = column(Uint16Array, cells); head.light = column(Float32Array, cells * 3);
  head.centre = column(Float32Array, cells * 3); head.spread = column(Float32Array, cells * 6);
  // Cells follow each other level by level, and the children of a cell stand
  // side by side. Places, sizes and links therefore need no bytes in the file.
  const first = head.first = new Uint32Array(cells), offset = head.offset = new Float64Array(cells);
  const box = head.box = new Float64Array(cells * 4);
  box.set([head.origin[0] + head.size / 2, head.origin[1] + head.size / 2, head.origin[2] + head.size / 2, head.size / 2]);
  let next = 1, place = 0;
  for (let i = 0; i < cells; i++) {
    offset[i] = place; place += head.length[i]; first[i] = next;
    if (head.count[i] > capacity) throw RangeError('A star cell exceeds its capacity');
    for (let k = 0; k < 8; k++) if (head.mask[i] >> k & 1) {
      if (next >= cells || next <= i || head.level[next] !== head.level[i] + 1) throw RangeError('Broken star tree');
      const half = box[4 * i + 3] / 2;
      for (let a = 0; a < 3; a++) box[4 * next + a] = box[4 * i + a] + (k >> a & 1 ? half : -half);
      box[4 * next++ + 3] = half;
    }
  }
  if (next !== cells || place !== head.bytes) throw RangeError('Broken star tree');
  // A picture asks for the light of thousands of stars. Looking it up takes a
  // fraction of the time of a power.
  const power = head.power = new Float64Array(65536);
  for (let i = 0; i < 65536; i++) power[i] = 2 ** (head.logMin + head.logStep * i);
  ownStars(head);
  return head;
}
// A row describes a cell with everything below it. Without the rows of its
// children this leaves the light and the shape of the stars in the cell itself.
function ownStars(head) {
  const { cells, mask, first, box, light, centre, spread } = head;
  const own = head.own = { light: light.slice(), centre: centre.slice(), spread: spread.slice() }, m = new Float64Array(10);
  const gather = (id, into, sign) => {
    const w = sign * (light[3 * id] + light[3 * id + 1] + light[3 * id + 2]), scale = box[4 * id + 3] / box[4 * into + 3];
    if (!w) return;
    const p = [0, 1, 2].map(a => (box[4 * id + a] - box[4 * into + a]) / box[4 * into + 3] + centre[3 * id + a] * scale);
    m[0] += w;
    for (let a = 0; a < 3; a++) m[1 + a] += w * p[a];
    for (let k = 0; k < 6; k++) m[4 + k] += w * (spread[6 * id + k] * scale * scale + p[PAIRS[k][0]] * p[PAIRS[k][1]]);
  };
  for (let i = 0; i < cells; i++) {
    if (!mask[i]) continue;
    m.fill(0); gather(i, i, 1);
    const whole = m[0];
    for (let k = 0, child = first[i]; k < 8; k++) if (mask[i] >> k & 1) {
      gather(child, i, -1);
      for (let a = 0; a < 3; a++) own.light[3 * i + a] = Math.max(0, own.light[3 * i + a] - light[3 * child + a]);
      child++;
    }
    // Nothing but rounding is left of a cell without stars of its own.
    if (!head.count[i] || m[0] <= 1e-6 * whole) { for (let a = 0; a < 3; a++) own.light[3 * i + a] = 0; continue; }
    const c = [m[1] / m[0], m[2] / m[0], m[3] / m[0]].map(v => Math.max(-1, Math.min(1, v)));
    own.centre.set(c, 3 * i);
    for (let k = 0; k < 6; k++) { const v = m[4 + k] / m[0] - c[PAIRS[k][0]] * c[PAIRS[k][1]]; own.spread[6 * i + k] = k < 3 ? Math.max(0, v) : v; }
  }
}

// One cell: positions as 24 bit steps of its own box, split into 16 high and 8
// low bits, the logarithm of the light, and the index of the colour. Bright
// stars come first, so every prefix is the best choice for its size.
export async function readStarCell(head, id, data) {
  return unpackStarCell(head, id, await openStarCell(head, id, data));
}
// The two halves of the work: checking and unpacking wait for the browser, the
// second half runs at once and can wait for a frame with time to spare.
export async function openStarCell(head, id, data) {
  const file = bytesOf(data), n = head.count[id];
  if (file.length !== head.length[id] || crc32(file) !== head.crc[id]) throw Error('Star cell ' + id + ' is damaged');
  const raw = head.packed ? await inflate(file) : file;
  if (raw.length !== n * 12 && raw.length !== n * 9) throw RangeError('Star cell ' + id + ' has an unexpected size');
  // Every star is as bright as the one before it or fainter, down to step 0.
  let value = 65535;
  for (let i = 0; i < n; i++) value -= raw[6 * n + i] << 8 | raw[7 * n + i];
  if (value < 0) throw RangeError('Star cell ' + id + ' is out of order');
  return raw;
}
export function unpackStarCell(head, id, raw) {
  const n = head.count[id], fine = raw.length === n * 12;
  const high = new Uint16Array(n * 4), low = new Uint8Array(n * 4), log = new Uint16Array(n);
  for (let a = 0; a < 3; a++) for (let i = 0; i < n; i++) high[4 * i + a] = raw[2 * a * n + i] << 8 | raw[(2 * a + 1) * n + i];
  let value = 65535;
  for (let i = 0; i < n; i++) {
    value -= raw[6 * n + i] << 8 | raw[7 * n + i];
    log[i] = high[4 * i + 3] = value;
    low[4 * i + 3] = raw[8 * n + i];
  }
  // A cell with coarse steps puts its stars into the middle of them.
  for (let a = 0; a < 3; a++) for (let i = 0; i < n; i++) low[4 * i + a] = fine ? raw[(9 + a) * n + i] : 128;
  const cell = { id, count: n, high, low, log };
  cell.sums = sumStars(head, cell);
  return cell;
}

// Sums over all stars from one place of the sorted list to its faint end: light,
// light times its logarithm, light times place and times the products of places.
// They answer in a few steps what light any faint part of the cell holds and
// how it lies, also with a share that rises along the logarithm. Counted from the
// faint end, 32 bits are enough: no bright star swallows the many small ones.
const SUMS = 15;
function addLight({ palette, power, logMin, logStep }, { low, log }, i, s) {
  const l = logMin + logStep * log[i], f = power[log[i]], c = 3 * low[4 * i + 3], r = f * palette[c], g = f * palette[c + 1], b = f * palette[c + 2];
  s[0] += r; s[1] += g; s[2] += b; s[3] += r * l; s[4] += g * l; s[5] += b * l;
}
function addPlace({ palette, power }, { high, low, log }, i, s) {
  const f = power[log[i]], c = 3 * low[4 * i + 3], step = 2 / 16777216;
  const x = (high[4 * i] * 256 + low[4 * i]) * step - 1, y = (high[4 * i + 1] * 256 + low[4 * i + 1]) * step - 1;
  const z = (high[4 * i + 2] * 256 + low[4 * i + 2]) * step - 1, w = f * (palette[c] + palette[c + 1] + palette[c + 2]);
  s[6] += w * x; s[7] += w * y; s[8] += w * z;
  s[9] += w * x * x; s[10] += w * y * y; s[11] += w * z * z; s[12] += w * x * y; s[13] += w * x * z; s[14] += w * y * z;
}
function sumStars(head, cell) {
  const n = cell.log.length, sums = new Float32Array((Math.ceil(n / BLOCK) + 1) * SUMS), s = new Float64Array(SUMS);
  for (let i = n - 1; i >= 0; i--) { addLight(head, cell, i, s); addPlace(head, cell, i, s); if (i % BLOCK === 0) sums.set(s, i / BLOCK * SUMS); }
  return sums;
}
// What lies from star i to the faint end. The stars up to the next running sum
// count one by one: the first of them can hold most of the light of the cell.
function sumFrom(head, cell, i, s, places) {
  const next = Math.ceil(i / BLOCK), end = Math.min(cell.count, next * BLOCK);
  for (let k = 0; k < (places ? SUMS : 6); k++) s[k] = cell.sums[next * SUMS + k];
  for (let j = i; j < end; j++) addLight(head, cell, j, s);
  if (places) for (let j = i; j < end; j++) addPlace(head, cell, j, s);
}

// Number of stars whose stored logarithm is above the value. The list falls.
export function above(log, value) {
  let a = 0, b = log.length;
  while (a < b) { const c = a + b >> 1; if (log[c] > value) a = c + 1; else b = c; }
  return a;
}

// Mean of 1 / distance squared over a round bell of width 1, seen from sqrt(2 u)
// widths away: Dawson's integral of sqrt(u), over sqrt(u). This fraction is fitted
// to the integral and stays within 0.14 percent of it.
const bell = u => (1 + u * (0.184543 + u * (0.027901 + u * 0.021223))) / (1 + u * (0.835663 + u * (0.38176 + u * (0.034579 + u * 0.042446))));

// What one view draws. A star is drawn alone as soon as its light passes the
// threshold, and all light below stays in the picture as the glow of its cell.
// Every share that a star gains is taken from the glow by the same formula, so
// the sum never changes, neither along the way nor while a cell arrives.
export class StarChoice {
  constructor(head, { stars = 200000, cells = 1024, glows = 8192, ramp = 1, ahead = 0.5, hold = Infinity } = {}) {
    for (const v of [stars, cells, glows]) if (!Number.isSafeInteger(v) || v < 1) throw RangeError('Expected positive limits');
    if (!(ramp > 0 && ramp <= 8)) throw RangeError('Expected a ramp between 0 and 8 doublings');
    this.head = head; this.limits = { stars, cells, glows }; this.ramp = ramp; this.ahead = ahead; this.hold = hold;
    this.loaded = Array(head.cells).fill(null); this.grown = new Float32Array(head.cells);
    // The light at 10 parsec in the unit of the file.
    this.reach = 2 * Math.log2(10 / head.parsecs);
    // The square of 1e-9 parsec, which is inside a star like the Sun. Nothing
    // counts as closer, so an eye on a star still gives finite numbers.
    this.tiny = (1e-9 / head.parsecs) ** 2;
    let least = Infinity;
    for (let i = 3; i < head.box.length; i += 4) least = Math.min(least, head.box[i]);
    this.least = least * least / 64;
    this.id = new Uint32Array(cells); this.count = new Uint32Array(cells); this.sprites = new Uint32Array(cells);
    this.cut = new Float64Array(cells); this.weight = new Float64Array(cells);
    this.glow = new Float32Array(glows * 12);
    this.wanted = []; this.kept = []; this.threshold = -Infinity; this._extra = Infinity;
    this._heap = new Float64Array(head.cells); this._item = new Uint32Array(head.cells);
    this._weight = new Float64Array(head.cells); this._cut = new Float64Array(head.cells);
    this.drawn = this.stars = this.glows = this.lost = this.needed = this.passes = 0; this.used = -Infinity; this.full = this.settled = false;
  }
  _near(id, eye) {
    const b = this.head.box, i = 4 * id, half = b[i + 3];
    const x = Math.max(0, Math.abs(b[i] - eye[0]) - half), y = Math.max(0, Math.abs(b[i + 1] - eye[1]) - half);
    const z = Math.max(0, Math.abs(b[i + 2] - eye[2]) - half);
    return x * x + y * y + z * z;
  }
  _seen(id, eye, planes) {
    if (!planes) return true;
    const b = this.head.box, i = 4 * id, x = b[i] - eye[0], y = b[i + 1] - eye[1], z = b[i + 2] - eye[2], half = b[i + 3];
    for (let p = 0; p < planes.length; p += 3) {
      const u = planes[p], v = planes[p + 1], w = planes[p + 2];
      if (u * x + v * y + w * z + half * (Math.abs(u) + Math.abs(v) + Math.abs(w)) < 0) return false;
    }
    return true;
  }
  // cut is the logarithm at 10 parsec that a star at the near side of a box needs.
  // Near a box one glow would cover half the sky and hide where its stars are.
  // Within two halves of the box the limit falls, and close to it every star is
  // drawn alone. A full budget takes that back step by step.
  _push(id, weight, eye, floor) {
    const { head } = this, heap = this._heap, item = this._item, d = this._near(id, eye), half = head.box[4 * id + 3], near = Math.sqrt(d) / half;
    const more = near <= ALL ? Infinity : near < 2 ? 10 * ((2 - ALL) / (near - ALL) - 1) : 0, less = Math.min(more, this._extra);
    const far = Math.max(d, half * half / 64), cut = less === Infinity ? -Infinity : floor - this.reach + Math.log2(far) - less;
    // A smaller cell inside this one can lie closer to the eye and need less light.
    // Its way must not be shut because nothing in this box is bright enough.
    const inside = head.mask[id] ? Math.log2(far / Math.max(d, this.least)) : 0, rank = head.logMin + head.logStep * head.top[id] - cut + inside;
    this._weight[id] = weight; this._cut[id] = cut;
    let i = this._size++;
    while (i && heap[i - 1 >> 1] < rank) { const j = i - 1 >> 1; heap[i] = heap[j]; item[i] = item[j]; i = j; }
    heap[i] = rank; item[i] = id;
  }
  _pop() {
    const heap = this._heap, item = this._item, out = item[0], n = --this._size, rank = heap[n], id = item[n];
    this._rank = heap[0];
    let i = 0;
    for (;;) {
      let j = 2 * i + 1;
      if (j >= n) break;
      if (j + 1 < n && heap[j + 1] > heap[j]) j++;
      if (heap[j] <= rank) break;
      heap[i] = heap[j]; item[i] = item[j]; i = j;
    }
    heap[i] = rank; item[i] = id;
    return out;
  }
  _shine(id, eye, red, green, blue, centre, spread, at) {
    if (!(red + green + blue > 0)) return;
    const b = this.head.box, half = b[4 * id + 3], g = this.glow;
    const x = b[4 * id] - eye[0] + centre[3 * at] * half, y = b[4 * id + 1] - eye[1] + centre[3 * at + 1] * half;
    const z = b[4 * id + 2] - eye[2] + centre[3 * at + 2] * half, h = half * half;
    const j = 6 * at, xx = spread[j] * h, yy = spread[j + 1] * h, zz = spread[j + 2] * h;
    const xy = spread[j + 3] * h, xz = spread[j + 4] * h, yz = spread[j + 5] * h;
    // Mean of 1 / distance squared over a cloud with this spread. From afar this
    // is its series to second order. Inside, a round bell gives the limit.
    const s = x * x + y * y + z * z, d = Math.max(this.tiny, s), round = (xx + yy + zz) / 3;
    const along = s > this.tiny ? (x * x * xx + y * y * yy + z * z * zz + 2 * (x * y * xy + x * z * xz + y * z * yz)) / s : round;
    const f = Math.max(0.25 / (d + round), (round > 1e-9 * d ? bell(d / (2 * round)) / round : 1 / d) + 4 * (along - round) / (d + 4 * round) ** 2) * 2 ** this.reach;
    let o = this._glow((red + green + blue) * f);
    if (o < 0) return;
    g[o++] = x; g[o++] = y; g[o++] = z; g[o++] = xx; g[o++] = yy; g[o++] = zz; g[o++] = xy; g[o++] = xz; g[o++] = yz;
    g[o++] = red * f; g[o++] = green * f; g[o] = blue * f;
  }
  // The light of the stars of a near cell that are not drawn, summed one by one.
  // No bell with a middle and a width gives it right from this close.
  _count(id, eye, weight, cut, share) {
    const { head, ramp } = this, cell = this.loaded[id], { high, low } = cell, half = head.box[4 * id + 3], step = 2 * half / 16777216;
    const x0 = head.box[4 * id] - half - eye[0], y0 = head.box[4 * id + 1] - half - eye[1], z0 = head.box[4 * id + 2] - half - eye[2];
    let red = 0, green = 0, blue = 0, sum = 0, mx = 0, my = 0, mz = 0;
    for (let i = share > 0 ? above(cell.log, (cut + ramp - head.logMin) / head.logStep) : 0; i < cell.count; i++) {
      const l = head.logMin + head.logStep * cell.log[i], left = 1 - share * Math.min(1, Math.max(0, (l - cut) / ramp));
      const x = x0 + step * (high[4 * i] * 256 + low[4 * i]), y = y0 + step * (high[4 * i + 1] * 256 + low[4 * i + 1]), z = z0 + step * (high[4 * i + 2] * 256 + low[4 * i + 2]);
      const f = left * head.power[cell.log[i]] / Math.max(this.tiny, x * x + y * y + z * z), c = 3 * low[4 * i + 3];
      red += f * head.palette[c]; green += f * head.palette[c + 1]; blue += f * head.palette[c + 2]; sum += f; mx += f * x; my += f * y; mz += f * z;
    }
    if (!(sum > 0)) return;
    const f = weight * 2 ** this.reach, o = this._glow((red + green + blue) * f), g = this.glow, h = half * half / 3;
    if (o < 0) return;
    g[o] = mx / sum; g[o + 1] = my / sum; g[o + 2] = mz / sum;
    for (let k = 0; k < 6; k++) g[o + 3 + k] = k < 3 ? h : 0;
    g[o + 9] = red * f; g[o + 10] = green * f; g[o + 11] = blue * f;
  }
  _glow(light) {
    if (this.glows < this.limits.glows) return 12 * this.glows++;
    this.lost += light; return -1;
  }
  _pass(eye, planes, floor, bright) {
    const { head, limits, ramp, loaded } = this;
    this._size = this.drawn = this.stars = this.glows = this.lost = this.needed = 0; this.wanted.length = this.kept.length = 0; this.full = false;
    let ghosts = 0;
    if (this._seen(0, eye, planes)) this._push(0, 1, eye, floor);
    while (this._size) {
      const id = this._pop(), rank = this._rank, weight = this._weight[id], cut = this._cut[id], cell = loaded[id];
      let open = Math.min(1, Math.max(0, rank / ramp));
      // The store must hold every cell that this limit needs. Otherwise some of them
      // would never come, because cells drawn already do not leave their places.
      if (rank > 0 && ++this.needed > this.hold) this.full = true;
      // The cells come in the order of their weight. More than the store holds
      // must not be asked for, or they would push each other out for ever.
      if (rank > -this.ahead && this.kept.length + this.wanted.length < this.hold) { if (cell) this.kept.push(id); else this.wanted.push({ id, rank }); }
      open *= cell && weight > 0 ? this.grown[id] : 0;
      let n = 0;
      if (open > 0) {
        n = above(cell.log, (cut - head.logMin) / head.logStep);
        if (this.drawn === limits.cells || this.stars + n > limits.stars) { this.full = true; open = 0; }
      }
      const shut = weight * (1 - open);
      if (shut > 0) this._shut(id, eye, planes, shut);
      if (!open) {
        // Ask for the cells below in the same frame. Waiting for each level in
        // turn would cost one round trip for each of them.
        if (rank > 0 && !this.full && ghosts++ < limits.cells) this._children(id, eye, planes, floor, 0);
        continue;
      }
      const w = weight * open, o = this.drawn++;
      this.id[o] = id; this.count[o] = n; this.cut[o] = cut; this.weight[o] = w; this.stars += n;
      this.sprites[o] = Math.min(n, above(cell.log, (bright - this.reach + Math.log2(this._near(id, eye)) - head.logMin) / head.logStep));
      const full = above(cell.log, (cut + ramp - head.logMin) / head.logStep), { count } = cell;
      if (full < count && this._near(id, eye) < (EXACT * head.box[4 * id + 3]) ** 2) this._count(id, eye, w, cut, 1);
      else if (full < count) {
        const [rest, middle, spread, s, t] = this._work ??= [3, 3, 6, SUMS, SUMS].map(n => new Float64Array(n));
        sumFrom(head, cell, full, s); if (n > full) sumFrom(head, cell, n, t); else t.set(s);
        for (let k = 0; k < 3; k++) rest[k] = w * Math.max(0, s[k] - (s[3 + k] - t[3 + k] - cut * (s[k] - t[k])) / ramp);
        // Its middle and its width, taken where the ramp is half way up.
        sumFrom(head, cell, Math.min(count - 1, above(cell.log, (cut + ramp / 2 - head.logMin) / head.logStep)), s, true);
        // Half way up there may be no light left, only stars of a black colour.
        if (!(s[0] + s[1] + s[2] > 0)) sumFrom(head, cell, full, s, true);
        const left = s[0] + s[1] + s[2];
        for (let k = 0; k < 3; k++) middle[k] = s[6 + k] / left;
        for (let k = 0; k < 6; k++) spread[k] = s[9 + k] / left - middle[PAIRS[k][0]] * middle[PAIRS[k][1]];
        for (let k = 0; k < 3; k++) spread[k] = Math.max(0, spread[k]);
        this._shine(id, eye, rest[0], rest[1], rest[2], middle, spread, 0);
      }
      this._children(id, eye, planes, floor, w);
    }
  }
  _children(id, eye, planes, floor, weight) {
    const { head } = this;
    for (let k = 0, child = head.first[id]; k < 8; k++) if (head.mask[id] >> k & 1) {
      if (this._seen(child, eye, planes)) this._push(child, weight, eye, floor);
      child++;
    }
  }
  // The glow of a closed cell. One bell stands for all of it from afar. Close
  // by, the rows of the cells below describe the light better, and they are in
  // the head, so this needs no loaded stars.
  _shut(id, eye, planes, part) {
    const { head } = this, { box, centre, light, own } = head, half = box[4 * id + 3];
    let d = 0;
    for (let a = 0; a < 3; a++) d += (box[4 * id + a] + centre[3 * id + a] * half - eye[a]) ** 2;
    const whole = !head.mask[id] || half * half < d * NEAR * NEAR, { light: l, centre: c, spread: s } = whole ? head : own;
    if (this.loaded[id] && (!whole || !head.mask[id]) && this._near(id, eye) < (EXACT * half) ** 2) this._count(id, eye, part, 0, 0);
    else this._shine(id, eye, part * l[3 * id], part * l[3 * id + 1], part * l[3 * id + 2], c, s, id);
    if (whole) return;
    for (let k = 0, child = head.first[id]; k < 8; k++) if (head.mask[id] >> k & 1) {
      if (this._seen(child, eye, planes)) this._shut(child, eye, planes, part);
      child++;
    }
  }
  // The stars that send most light to the eye, in a view or in all directions.
  // They can become lights of a LensGlare or answer a click. Only loaded cells
  // count, also below one that is still missing. A cell ends as soon as none of
  // its fainter stars can enter the list.
  brightest(eye, count = 4, planes = null) {
    const { head } = this, list = [], least = () => list.length < count ? -Infinity : list[count - 1]?.log ?? Infinity;
    const visit = id => {
      const cell = this.loaded[id], near = Math.log2(this._near(id, eye)) - this.reach, top = head.logMin + head.logStep * head.top[id];
      if (top - near <= least() || !this._seen(id, eye, planes)) return;
      const b = head.box, half = b[4 * id + 3], step = 2 * half / 16777216, n = cell ? cell.count : 0;
      const at = (i, a) => b[4 * id + a] - half + step * (cell.high[4 * i + a] * 256 + cell.low[4 * i + a]);
      for (let i = 0; i < n; i++) {
        const l = head.logMin + head.logStep * cell.log[i];
        if (l - near <= least()) break;
        const x = at(i, 0) - eye[0], y = at(i, 1) - eye[1], z = at(i, 2) - eye[2], seen = l + this.reach - Math.log2(Math.max(this.tiny, x * x + y * y + z * z));
        let shown = seen > least();
        for (let k = 0; shown && planes && k < planes.length; k += 3) shown = planes[k] * x + planes[k + 1] * y + planes[k + 2] * z >= 0;
        if (!shown) continue;
        let to = list.length;
        while (to && list[to - 1].log < seen) to--;
        list.splice(to, 0, { cell: id, index: i, position: [at(i, 0), at(i, 1), at(i, 2)], log: seen, magnitude: logToMagnitude(seen), colour: cell.low[4 * i + 3] });
        if (list.length > count) list.length = count;
      }
      for (let k = 0, child = head.first[id]; k < 8; k++) if (head.mask[id] >> k & 1) visit(child++);
    };
    visit(0);
    return list;
  }
  // eye is in the unit of the file, in double precision. planes are inward
  // normals of planes through the eye. floor and bright are logarithms of light
  // relative to magnitude 0: below floor no star is drawn alone in any case,
  // above bright a star may get a picture of its own size.
  select(eye, planes, floor, bright, cut = false) {
    const { stars } = this.limits;
    let t = cut || !(this.threshold > -Infinity) ? floor : Math.max(floor, this.threshold);
    const start = t, pass = () => { this._extra = t > floor ? 40 / (t - floor) : Infinity; this._pass(eye, planes, t, bright); };
    pass();
    // A full budget must not cost light or single cells. Raise the threshold in
    // the same frame. The steps get larger, so this ends after a few passes, and
    // a few more find the way back from a step that was too large.
    let passes = 1, low = t;
    for (let rise = 0.25; this.full && passes < 16; rise *= 1.6, passes++) { low = t; t += rise; pass(); }
    if (t - low > 0.5) {
      let high = t;
      for (; high - low > 0.5; passes++) { t = (low + high) / 2; pass(); if (this.full) low = t; else high = t; }
      if (t !== high) { t = high; pass(); passes++; }
    }
    this.passes = passes; this.used = t;
    // Come back slowly. A quick return would fill the budget again at once. Where
    // the last step back was too long, because several cells came with it, undo it
    // and stay there until the load is another one. Otherwise a view with few
    // cells would step back and forth for ever.
    // A limit that the whole catalogue meets cannot run short, so it is no load.
    const part = (used, limit, all) => limit < all ? used / limit : 0, { cells } = this.head;
    const load = Math.max(part(this.stars, stars, this.head.stars), part(this.drawn, this.limits.cells, cells), part(this.needed, this.hold, cells), 1e-3), last = this._step;
    this._step = null;
    if (last && !cut && last.to === start && (passes > 1 || load > 0.92)) { this.threshold = last.from; this._held = last.load; }
    else if (load > 0.92) this.threshold = t + 0.06 * (load - 0.92) / 0.08;
    else if (load < 0.8 && load !== this._held) {
      this.threshold = Math.max(floor, t - Math.min(0.25, 0.2 * Math.log2(0.8 / load)));
      this._step = { from: t, to: this.threshold, load };
    } else this.threshold = t;
    this.settled = this.threshold === t || Math.abs(this.threshold - t) < 1e-4;
    return this;
  }
}
