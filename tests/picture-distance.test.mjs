import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { MotionDistance, compareStars, findStars, flipMap, heatMap, pictureBytes, pictureDistance, pictureFrom, pictureShift, poolMap } from '../engine/picture-distance.js';

// A sky with stars, a planet, a thin line and a faint cloud. Everything moves with dx.
const width = 480, height = 270;
let state = 7;
const random = () => (state = state * 16807 % 2147483647) / 2147483647;
const sky = Array.from({ length: 80 }, () => [16 + random() * (width - 32), 16 + random() * (height - 32), .06 + .94 * random() ** 4]);
sky[0] = [300.2, 200.3, .5];
function scene({ dx = 0, soft = .75, skip = -1, tint = [1, 1, 1], dim = -1 } = {}) {
  const data = new Float32Array(3 * width * height), wide = 1 + 2 * (soft - .75);
  for (let y = 0, o = 0; y < height; y++) for (let x = 0; x < width; x++, o += 3) {
    const cloud = .02 * Math.exp(-(((x - dx - 340) / 90) ** 2 + ((y - 80) / 45) ** 2));
    const disc = Math.min(1, Math.max(0, .5 - (Math.hypot(x - dx - 110, y - 180) - 45) / wide));
    const off = Math.abs(y - 45 - .3 * (x - dx - 80)) / 1.04, line = x > 80 && x < 300 ? .26 / soft * Math.exp(-off * off / (2 * soft * soft)) : 0;
    data[o] = cloud + .35 * disc + line; data[o + 1] = cloud + .25 * disc + line; data[o + 2] = 1.3 * cloud + .15 * disc + line;
  }
  sky.forEach(([sx, sy, peak], n) => {
    if (n === skip) return;
    const light = peak * (.75 / soft) ** 2 * (n === dim ? .3 : 1);
    for (let y = (sy | 0) - 7; y <= (sy | 0) + 7; y++) for (let x = (sx | 0) - 7; x <= (sx | 0) + 7; x++) {
      const o = 3 * (y * width + x), v = light * Math.exp(-((x - sx - dx) ** 2 + (y - sy) ** 2) / (2 * soft * soft));
      for (let c = 0; c < 3; c++) data[o + c] += v;
    }
  });
  for (let i = 0; i < data.length; i++) data[i] = Math.min(1, data[i] * tint[i % 3]);
  return { width, height, data };
}
const reference = scene();
const flat = (r, g, b) => { const data = new Float32Array(3 * 48 * 48); for (let i = 0; i < data.length; i += 3) data.set([r, g, b], i); return { width: 48, height: 48, data }; };

test('the extremes of the paper: nothing is 0, green against blue is 1', () => {
  assert.equal(Math.max(...flipMap(flat(.2, .4, .1), flat(.2, .4, .1))), 0);
  const most = flipMap(flat(0, 1, 0), flat(0, 0, 1));
  assert.ok(Math.abs(most[24 * 48 + 24] - 1) < 1e-3, String(most[24 * 48 + 24]));
  // Black against white has a HyAB distance of 100: 100^0.7 lies above 0.4 of the largest, 203^0.7.
  const white = flipMap(flat(0, 0, 0), flat(1, 1, 1))[24 * 48 + 24], top = 203 ** .7;
  assert.ok(Math.abs(white - (.95 + (100 ** .7 - .4 * top) / (.6 * top) * .05)) < 2e-3, String(white));
});
test('known faults come in the order of the eye', () => {
  const value = options => pictureDistance(reference, scene(options)), same = value({}), colour = value({ tint: [1.03, 1, .97] }),
    moved = value({ dx: .5 }), star = value({ skip: 0 }), blurred = value({ soft: 1.5 }), foggy = value({ soft: 2.2 });
  const order = [same, colour, moved, star, blurred, foggy].map(v => v.distance);
  assert.equal(order[0], 0);
  for (let i = 1; i < order.length; i++) assert.ok(order[i] > order[i - 1] * 1.1, order.join(' '));
  assert.ok(colour.worst < .1 && star.worst > .3);
  assert.deepEqual([same, colour, moved, star].map(v => v.stars.lost), [0, 0, 0, 1]);
  assert.ok(Math.hypot(star.stars.lostAt[0].x - 300, star.stars.lostAt[0].y - 200) < 2);
  assert.ok(blurred.stars.gain < same.stars.gain);
});
test('a common shift is measured and taken back, unless asked otherwise', () => {
  for (const dx of [-.7, .25, .5]) {
    const s = pictureShift(reference, scene({ dx }));
    assert.ok(Math.abs(s.x - dx) < .03 && Math.abs(s.y) < .03, JSON.stringify(s));
  }
  const test = scene({ dx: .5 }), free = pictureDistance(reference, test), fixed = pictureDistance(reference, test, { align: false });
  assert.ok(fixed.distance > 1.8 * free.distance);
  assert.deepEqual(fixed.shift, { x: 0, y: 0 });
  const black = flat(0, 0, 0);
  assert.deepEqual(pictureShift(black, black), { x: 0, y: 0 });
});
test('a shift of one and a half pixels is taken back as well as one of half a pixel', () => {
  const lights = (dx, dy) => {
    const w = 160, h = 120, data = new Float32Array(3 * w * h);
    for (let y = 0, o = 0; y < h; y++) for (let x = 0; x < w; x++, o += 3) {
      let v = 0;
      for (let b = 20; b < h; b += 20) for (let a = 20; a < w; a += 20) v += Math.exp(-((x - a - dx) ** 2 + (y - b - dy) ** 2) / 2);
      data.fill(v, o, o + 3);
    }
    return { width: w, height: h, data };
  };
  const still = lights(0, 0), value = (dx, dy) => pictureDistance(still, lights(dx, dy)).distance, half = value(.5, 0);
  for (const [dx, dy] of [[1.5, 0], [-1.5, 0], [0, 1.5]]) assert.ok(value(dx, dy) < 1.05 * half, dx + ' ' + dy + ': ' + value(dx, dy) + ' ' + half);
});
test('fine noise fades with distance from the display', () => {
  // Around a middle grey, so that no value is cut off at black and the mean light stays the same.
  const grey = flat(.2, .2, .2), noisy = { ...grey, data: grey.data.map((v, i) => v + ((i / 3 | 0) % 2 ? .02 : -.02)) };
  const near = poolMap(flipMap(grey, noisy, { pixelsPerDegree: 25 })), far = poolMap(flipMap(grey, noisy, { pixelsPerDegree: 120 }));
  assert.ok(far.mean < .7 * near.mean, near.mean + ' ' + far.mean);
});
test('new stars, dimmed stars and stars beside a limb', () => {
  const without = scene({ skip: 0 }), extra = compareStars(without, reference);
  assert.deepEqual([extra.lost, extra.extra], [0, 1]);
  assert.equal(compareStars(reference, scene({ dim: 0 })).lost, 1);
  assert.throws(() => findStars({ width: 4, height: 4, data: new Uint8Array(48) }), /linear light/);
  assert.throws(() => findStars({ ...reference, width: width + 1 }), /linear light/);
  // The limb of the planet is no star.
  assert.equal(findStars(reference).filter(s => Math.abs(Math.hypot(s.x - 110, s.y - 180) - 45) < 2 && !sky.some(([x, y]) => Math.hypot(x - s.x, y - s.y) < 3)).length, 0);
});
test('motion: clean, soft, trailing and flickering frames', () => {
  const run = make => { const m = new MotionDistance(); for (let i = 0; i < 6; i++) m.add(scene({ dx: 1.5 * i }), make(i)); return m.read(); };
  const clean = run(i => scene({ dx: 1.5 * i })), soft = run(i => scene({ dx: 1.5 * i, soft: 1.5 })),
    late = run(i => scene({ dx: 1.5 * (i - .3) })), blink = run(i => scene({ dx: 1.5 * i, tint: i % 2 ? [.8, .8, .8] : [1, 1, 1] }));
  assert.ok(Math.abs(clean.sharpness - 1) < 1e-9 && clean.flicker === 0 && clean.shimmer < 1e-6 && Math.abs(clean.lag) < 1e-9);
  assert.ok(soft.sharpness < .8 && soft.false < .3, JSON.stringify(soft));
  const grain = run(i => { const s = scene({ dx: 1.5 * i }); return { ...s, data: s.data.map((v, k) => Math.max(0, v + ((k / 3 | 0) * 7919 % 13 - 6) * .004)) }; });
  assert.ok(grain.false > 1.5 * soft.false && grain.sharpness > .9, JSON.stringify([grain, soft]));
  assert.ok(late.lag > .2 && late.lag < .4, String(late.lag));
  assert.ok(clean.stars > 30 && blink.shimmer > .12 && blink.shimmer < .3 && blink.flicker > 1, JSON.stringify(blink));
});
test('display values, image bytes and heat map', () => {
  const bytes = new Uint8Array([0, 0, 0, 255, 255, 128, 10, 255]), p = pictureFrom(bytes, 1, 2, { flip: true });
  assert.ok(Math.abs(p.data[0] - 1) < 1e-6 && Math.abs(p.data[1] - .2158605) < 1e-5 && p.data[3] === 0);
  assert.deepEqual([...pictureBytes(p)], [255, 128, 10, 0, 0, 0]);
  assert.deepEqual([...pictureBytes(pictureFrom(new Uint16Array([0, 32896, 65535]), 1, 1, { channels: 3 }))], [0, 128, 255]);
  const heat = heatMap(new Float32Array([0, .25, .5, .75, 1])), light = i => .2126 * heat[3 * i] + .7152 * heat[3 * i + 1] + .0722 * heat[3 * i + 2];
  for (let i = 1; i < 5; i++) assert.ok(light(i) > light(i - 1));
  assert.throws(() => pictureFrom(new Uint8Array(3), 1, 1), RangeError);
  assert.throws(() => flipMap(reference, flat(0, 0, 0)), RangeError);
  assert.throws(() => flipMap(reference, reference, { pixelsPerDegree: 0 }), RangeError);
});
test('the weighted median holds when tiny values carry the sum', () => {
  assert.ok(poolMap(new Float32Array(10000).fill(.0004)).median < .001);
  // A dark sky: the faint ground has more of the sum than the stars.
  const night = new Float32Array(200000).fill(.0004); night.fill(.3, 0, 100);
  assert.ok(poolMap(night).median < .001);
  night.fill(.3, 0, 1000);
  assert.equal(poolMap(night).median, .3);
  assert.equal(poolMap(new Float32Array(9).fill(1)).median, 1);
});
test('empty and broken pictures and maps are refused instead of giving NaN', () => {
  const none = { width: 0, height: 0, data: new Float32Array(0) }, part = { width: 1.5, height: 2, data: new Float32Array(9) }, minus = { width: -2, height: -2, data: new Float32Array(12) };
  for (const p of [none, part, minus]) for (const f of [flipMap, compareStars, pictureShift, pictureDistance]) assert.throws(() => f(p, p), RangeError);
  assert.throws(() => poolMap(new Float32Array(0)), RangeError);
  for (const spot of [0, -1, .5, NaN]) assert.throws(() => poolMap(new Float32Array(4), { spot }), RangeError);
  assert.equal(poolMap(new Float32Array(4).fill(1), { spot: 1 }).worst, 1);
});
test('frames of motion keep width and height, not only their number of pixels', () => {
  const frame = (w, h) => ({ width: w, height: h, data: new Float32Array(3 * w * h) }), m = new MotionDistance();
  m.add(frame(32, 24), frame(32, 24));
  assert.throws(() => m.add(frame(24, 32), frame(24, 32)), RangeError);
});
test('the table of the document gives the values of this scene', () => {
  const text = readFileSync(new URL('../docs/picture-proof.md', import.meta.url), 'utf8');
  for (const [name, options] of [['Identical', {}], ['Red up 3 %, blue down 3 %', { tint: [1.03, 1, .97] }], ['Moved by half a pixel', { dx: .5 }], [`One of ${sky.length} stars missing`, { skip: 0 }], ['Twice as soft', { soft: 1.5 }]]) {
    const row = text.split('\n').find(line => line.startsWith(`| ${name} |`));
    assert.ok(row, name);
    const [distance, worst] = row.split('|').slice(2, 4).map(Number), v = pictureDistance(reference, scene(options));
    assert.ok(Math.abs(v.distance - distance) < .0006 && Math.abs(v.worst - worst) < .006, `${name}: ${v.distance} ${v.worst}`);
  }
});
