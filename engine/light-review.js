// Pure-math RGBA8 sRGB frame lighting analyzer for diagnostics and exposure.

const BINS = 1021;
const MAX_BIN = 1020;
const TARGET_SAMPLES = 36000;
const EXACT_MAX = 40000;
const BLACK_MAX = 30000;
const WHITE_MIN = 2520000;
const MAX_EXCLUDE = 8;
const EV_FLOOR = 1e-6;
const RECT_EPS = 1e-6;
const INV_65536 = 1 / 65536;

let lutR = null;
let lutG = null;
let lutB = null;

function getLinearLuts() {
  if (lutR) return;
  lutR = new Float64Array(256);
  lutG = new Float64Array(256);
  lutB = new Float64Array(256);
  for (let i = 0; i < 256; i++) {
    const c = i / 255;
    const lin = c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    lutR[i] = 0.2126 * lin;
    lutG[i] = 0.7152 * lin;
    lutB[i] = 0.0722 * lin;
  }
}

function parseRect(rect, width, height, label) {
  if (!Array.isArray(rect) || rect.length !== 4) {
    throw new TypeError(`Expected ${label} rect [x, y, w, h]`);
  }
  const x = rect[0];
  const y = rect[1];
  const w = rect[2];
  const h = rect[3];
  if (
    typeof x !== 'number' || typeof y !== 'number' ||
    typeof w !== 'number' || typeof h !== 'number' ||
    !Number.isFinite(x) || !Number.isFinite(y) ||
    !Number.isFinite(w) || !Number.isFinite(h)
  ) {
    throw new RangeError(`Expected finite ${label} rect coordinates`);
  }
  if (
    x < 0 || y < 0 || w <= 0 || h <= 0 ||
    x > 1 || y > 1 || w > 1 || h > 1 ||
    x + w > 1 + RECT_EPS || y + h > 1 + RECT_EPS
  ) {
    throw new RangeError(`${label} rect out of [0, 1] bounds`);
  }
  return [
    Math.max(0, Math.ceil(x * width - 0.5)),
    Math.min(width, Math.ceil((x + w) * width - 0.5)),
    Math.max(0, Math.ceil(y * height - 0.5)),
    Math.min(height, Math.ceil((y + h) * height - 0.5)),
  ];
}

function makeBucket() {
  return { n: 0, luma: 0, lin: 0, sat: 0, black: 0, white: 0, hist: new Uint32Array(BINS) };
}

function summarize(b) {
  const n = b.n;
  if (n === 0) {
    return {
      samples: 0, mean: 0, p05: 0, p10: 0, p50: 0, p90: 0, p95: 0, p99: 0,
      black: 0, white: 0, linearMean: 0, saturation: 0,
    };
  }
  const hist = b.hist;
  const t05 = Math.ceil(n * 0.05);
  const t10 = Math.ceil(n * 0.10);
  const t50 = Math.ceil(n * 0.50);
  const t90 = Math.ceil(n * 0.90);
  const t95 = Math.ceil(n * 0.95);
  const t99 = Math.ceil(n * 0.99);
  let p05 = 0, p10 = 0, p50 = 0, p90 = 0, p95 = 0, p99 = 0;
  for (let i = 0, c = 0; i < BINS; i++) {
    const count = hist[i];
    if (count === 0) continue;
    const prev = c;
    c += count;
    const v = i / MAX_BIN;
    if (prev < t05 && c >= t05) p05 = v;
    if (prev < t10 && c >= t10) p10 = v;
    if (prev < t50 && c >= t50) p50 = v;
    if (prev < t90 && c >= t90) p90 = v;
    if (prev < t95 && c >= t95) p95 = v;
    if (prev < t99 && c >= t99) { p99 = v; break; }
  }
  return {
    samples: n,
    mean: Math.min(1, b.luma / (n * 2550000)),
    p05, p10, p50, p90, p95, p99,
    black: b.black / n,
    white: b.white / n,
    linearMean: Math.min(1, b.lin / n),
    saturation: Math.min(1, b.sat / n),
  };
}

export function analyzeLightFrame(rgba, width, height, options = {}) {
  if (!(rgba instanceof Uint8Array || rgba instanceof Uint8ClampedArray)) {
    throw new TypeError('Expected Uint8Array or Uint8ClampedArray rgba');
  }
  if (!Number.isSafeInteger(width) || width < 1 || !Number.isSafeInteger(height) || height < 1) {
    throw new RangeError('Expected positive safe integer width and height');
  }
  if (width > Math.floor(rgba.length / 4) || height > Math.floor(rgba.length / (width * 4))) {
    throw new RangeError('RGBA buffer smaller than width * height * 4');
  }
  if (typeof options !== 'object' || options === null || Array.isArray(options)) {
    throw new TypeError('Expected options object');
  }

  const { stride, subject, roi, exclude } = options;
  let stepX = 1;
  let stepY = 1;
  if (stride !== undefined) {
    if (!Number.isSafeInteger(stride) || stride < 1) {
      throw new RangeError('Expected positive safe integer stride');
    }
    stepX = Math.min(stride, width);
    stepY = Math.min(stride, height);
  } else {
    const pixels = width * height;
    if (pixels > EXACT_MAX) {
      const step = Math.ceil(Math.sqrt(pixels / TARGET_SAMPLES));
      if (width < step) {
        stepX = width;
        stepY = Math.max(1, Math.ceil(height / TARGET_SAMPLES));
      } else if (height < step) {
        stepY = height;
        stepX = Math.max(1, Math.ceil(width / TARGET_SAMPLES));
      } else {
        stepX = step;
        stepY = step;
      }
    }
  }

  const region = subject !== undefined && subject !== null ? subject : roi;
  let hasSub = false, sx0 = 0, sx1 = 0, sy0 = 0, sy1 = 0;
  if (region !== undefined && region !== null) {
    [sx0, sx1, sy0, sy1] = parseRect(region, width, height, subject !== undefined && subject !== null ? 'subject' : 'roi');
    hasSub = true;
  }

  let ex = null;
  let exLen = 0;
  if (exclude !== undefined && exclude !== null) {
    if (!Array.isArray(exclude)) throw new TypeError('Expected exclude array');
    const count = exclude.length;
    if (count > MAX_EXCLUDE) throw new RangeError(`At most ${MAX_EXCLUDE} exclude rects allowed`);
    if (count > 0) {
      ex = new Float64Array(count * 4);
      exLen = count * 4;
      for (let i = 0; i < count; i++) {
        const [x0, x1, y0, y1] = parseRect(exclude[i], width, height, `exclude[${i}]`);
        const o = i * 4;
        ex[o] = x0; ex[o + 1] = x1; ex[o + 2] = y0; ex[o + 3] = y1;
      }
    }
  }

  getLinearLuts();
  const lr = lutR, lg = lutG, lb = lutB;
  const sub = hasSub ? makeBucket() : null;
  const bg = makeBucket();
  const jitter = stepX > 1 || stepY > 1;

  for (let y0 = 0, cy = 0; y0 < height; y0 += stepY, cy++) {
    const ch = y0 + stepY <= height ? stepY : height - y0;
    for (let x0 = 0, cx = 0; x0 < width; x0 += stepX, cx++) {
      let px = x0;
      let py = y0;
      if (jitter) {
        const cw = x0 + stepX <= width ? stepX : width - x0;
        let h = Math.imul(cx + 1, 0x9e3779b1) ^ Math.imul(cy + 1, 0x85ebca77);
        h = Math.imul(h ^ (h >>> 16), 0x85ebca6b);
        h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
        h = (h ^ (h >>> 16)) >>> 0;
        px = x0 + Math.floor((h & 0xffff) * INV_65536 * cw);
        py = y0 + Math.floor((h >>> 16) * INV_65536 * ch);
      }
      if (exLen) {
        let skip = false;
        for (let i = 0; i < exLen; i += 4) {
          if (px >= ex[i] && px < ex[i + 1] && py >= ex[i + 2] && py < ex[i + 3]) {
            skip = true;
            break;
          }
        }
        if (skip) continue;
      }

      const idx = (py * width + px) * 4;
      const r = rgba[idx];
      const g = rgba[idx + 1];
      const b = rgba[idx + 2];
      const lumaInt = 2126 * r + 7152 * g + 722 * b;
      const bin = ((lumaInt * 2 + 2500) / 5000) | 0;
      const maxC = r >= g ? (r >= b ? r : b) : (g >= b ? g : b);
      const minC = r <= g ? (r <= b ? r : b) : (g <= b ? g : b);
      const dst = hasSub && px >= sx0 && px < sx1 && py >= sy0 && py < sy1 ? sub : bg;

      dst.n++;
      dst.luma += lumaInt;
      dst.lin += lr[r] + lg[g] + lb[b];
      dst.sat += maxC ? (maxC - minC) / maxC : 0;
      if (lumaInt <= BLACK_MAX) dst.black++;
      if (lumaInt >= WHITE_MIN) dst.white++;
      dst.hist[bin]++;
    }
  }

  if (!hasSub) {
    return { frame: summarize(bg), subject: null, roi: null, background: null, contrastEV: null };
  }

  const subjectRow = summarize(sub);
  const backgroundRow = summarize(bg);
  bg.n += sub.n;
  bg.luma += sub.luma;
  bg.lin += sub.lin;
  bg.sat += sub.sat;
  bg.black += sub.black;
  bg.white += sub.white;
  const bh = bg.hist, sh = sub.hist;
  for (let i = 0; i < BINS; i++) bh[i] += sh[i];

  const contrastEV = subjectRow.samples > 0 && backgroundRow.samples > 0
    ? Math.log2(Math.max(subjectRow.linearMean, EV_FLOOR) / Math.max(backgroundRow.linearMean, EV_FLOOR))
    : null;
  return { frame: summarize(bg), subject: subjectRow, roi: roi !== undefined && roi !== null ? subjectRow : null, background: backgroundRow, contrastEV };
}
