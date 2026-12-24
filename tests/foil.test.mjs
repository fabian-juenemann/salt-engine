// Run with node --test tests/foil.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { FOIL_GLSL, FOIL_SLOPE, bakeFoilMap, foilMap, foilMapSteps, lineShare, releaseFoilMap } from '../engine/foil.js';

const baked = bakeFoilMap(), S = baked.size;
const slope = (x, y, c) => baked.data[4 * (((y + S) % S) * S + (x + S) % S) + c] / 127.5 - 1;
const square = (x, y) => baked.data[4 * (y * S + x) + 2] / 255;

test('a foil map is flat on average and stores both moments of its slope', () => {
  let mx = 0, my = 0, m2 = 0, worst = 0;
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const a = slope(x, y, 0), b = slope(x, y, 1);
    mx += a; my += b; m2 += square(x, y);
    worst = Math.max(worst, Math.abs(a * a + b * b - square(x, y)));
  }
  assert.ok(Math.abs(mx / S / S) < .005 && Math.abs(my / S / S) < .005, 'mean slope');
  assert.ok(Math.abs(Math.sqrt(m2 / S / S) - FOIL_SLOPE) < .01, 'depth ' + Math.sqrt(m2 / S / S));
  assert.ok(worst < .02, 'second moment ' + worst);
});

test('foil consists of flat facets, and the tile has no seam', () => {
  const steps = []; let seam = 0, inside = 0;
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const step = Math.hypot(slope(x + 1, y, 0) - slope(x, y, 0), slope(x + 1, y, 1) - slope(x, y, 1));
    steps.push(step);
    if (x === S - 1) seam += step / S; else inside += step / S / (S - 1);
  }
  // On a smooth surface the median step is about as large as the mean one. Here most steps stay on one facet.
  const median = steps.sort((a, b) => a - b)[steps.length >> 1];
  assert.ok(median < .6 * inside, `median ${median} mean ${inside}`);
  assert.ok(seam < 1.4 * inside, `seam ${seam} inside ${inside}`);
});

test('what a mipmap hides comes back as variance', () => {
  // The mean of a block of texels is what a mipmap stores. The whole second moment has to stay.
  for (const block of [4, 32, S]) {
    let whole = 0, kept = 0, hidden = 0, count = 0;
    for (let by = 0; by < S; by += block) for (let bx = 0; bx < S; bx += block) {
      let a = 0, b = 0, q = 0;
      for (let y = by; y < by + block; y++) for (let x = bx; x < bx + block; x++) { a += slope(x, y, 0); b += slope(x, y, 1); q += square(x, y); }
      const n = block * block; a /= n; b /= n; q /= n;
      whole += q; kept += a * a + b * b; hidden += Math.max(q - a * a - b * b, 0); count++;
    }
    assert.ok(Math.abs(kept + hidden - whole) / count < .002, 'block ' + block);
    if (block === S) assert.ok(kept / count < .001, 'distant foil has an even normal');
  }
});

test('the same settings share one texture, and the last release disposes it', () => {
  const a = foilMap({ size: 64, seed: 7 }), b = foilMap({ size: 64, seed: 7 }), c = foilMap({ size: 64, seed: 8 });
  let gone = 0; a.addEventListener('dispose', () => gone++);
  assert.equal(a, b); assert.notEqual(a, c);
  assert.deepEqual(bakeFoilMap({ size: 64, seed: 7 }).data, a.image.data);
  assert.equal(releaseFoilMap(a), true); assert.equal(gone, 0);
  assert.equal(releaseFoilMap(b), true); assert.equal(gone, 1);
  assert.equal(releaseFoilMap(a), false);
  assert.equal(releaseFoilMap(c), true);
  for (const nothing of [undefined, null, {}]) assert.equal(releaseFoilMap(nothing), false);
  for (const size of [31, 48, 2048, 1.5]) assert.throws(() => bakeFoilMap({ size }), RangeError);
  assert.throws(() => foilMap({ seed: NaN }), RangeError);
});

test('the bake can be spread over frames, and one that is given up holds nothing', () => {
  const run = steps => { for (let n = 0; ; n++) { const { done, value } = steps.next(); if (done) return [value, n]; } };
  const [map, stops] = run(foilMapSteps({ size: 64, seed: 9 }));
  assert.deepEqual(map.image.data, bakeFoilMap({ size: 64, seed: 9 }).data);
  assert.ok(stops >= 6 * 64 / 16, `${stops} stops`);
  assert.equal(foilMap({ size: 64, seed: 9 }), map);
  assert.deepEqual([releaseFoilMap(map), releaseFoilMap(map), releaseFoilMap(map)], [true, true, false]);
  // Two at once end with one texture, and one that never ends does not keep it.
  const [one, two, never] = [1, 2, 3].map(() => foilMapSteps({ size: 64, seed: 9 }));
  one.next(); two.next(); never.next();
  const [a] = run(one), [b] = run(two);
  assert.ok(a === b && a !== map);
  assert.deepEqual([releaseFoilMap(a), releaseFoilMap(b), releaseFoilMap(a)], [true, true, false]);
  assert.throws(() => foilMapSteps({ size: 48 }).next(), RangeError);
});

test('lines are the exact mean over the footprint and end as an even tone', () => {
  const inside = (x, p, w) => Math.abs(x - p * Math.round(x / p)) <= w / 2;
  for (const [p, w] of [[1, .1], [.0745, .0008], [2, 1.7]]) for (const f of [.02, .3, 1, 2.7]) for (const x of [-3.21, -.5, 0, .04, .77, 12.5]) {
    const at = x * p, size = f * p, n = 20000; let sum = 0;
    for (let i = 0; i < n; i++) if (inside(at + ((i + .5) / n - .5) * size, p, w)) sum++;
    assert.ok(Math.abs(lineShare(at, p, w, size) - sum / n) < 2e-3, `${p} ${w} ${f} ${x}: ${lineShare(at, p, w, size)} ${sum / n}`);
  }
  assert.ok(Math.abs(lineShare(0, 1, .1, 0) - 1) < 1e-6);
  assert.ok(Math.abs(lineShare(.5, 1, .1, 0)) < 1e-6);
  assert.ok(Math.abs(lineShare(.31, 1, .1, 400) - .1) < 1e-3);
});

test('the shader holds the same formula', () => {
  assert.match(FOIL_GLSL, /vec3 saltFoil\(sampler2D map, vec2 at\)/);
  // Run the body of saltLines() with numbers in place of vec2.
  const glsl = (x, period, width, footprint) => {
    const w = Math.max(footprint, period * 1e-5);
    const area = [width - w, width + w].map(v => { const e = x + .5 * v, i = Math.floor(e / period); return i * width + Math.min(e - i * period, width); });
    return Math.min(1, Math.max(0, (area[1] - area[0]) / w));
  };
  assert.ok(FOIL_GLSL.includes('vec2 e = x + .5 * vec2(width - w, width + w), i = floor(e / period);'));
  assert.ok(FOIL_GLSL.includes('vec2 area = i * width + min(e - i * period, vec2(width));'));
  for (const x of [-1.3, 0, .04, 5.5]) assert.ok(Math.abs(glsl(x, 1, .1, .3) - lineShare(x, 1, .1, .3)) < 1e-9);
});

test('the shader also compiles without the words that Three.js adds', () => {
  // A RawShaderMaterial with GLSL3 has no texture2D. In a ShaderMaterial both words work.
  assert.doesNotMatch(FOIL_GLSL, /\btexture2D\b|\bvarying\b|\bgl_FragColor\b/);
  assert.match(FOIL_GLSL, /\btexture\(map, at\)/);
});

test('a row of lines beats with the pixels until it is faded as the document says', () => {
  const swing = (f, share) => { const all = Array.from({ length: 500 }, (_, i) => share(i / 500, 1, .1, f)); return Math.max(...all) - Math.min(...all); };
  assert.ok(swing(1.5, lineShare) > .06, 'a box mean alone still beats: ' + swing(1.5, lineShare));
  const step = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
  const calm = (x, p, w, f) => { const k = step(.2, .42, f / p); return lineShare(x, p, w, f) * (1 - k) + w / p * k; };
  for (const f of [.42, .5, .75, 1.5, 2.5, 9]) assert.ok(swing(f, calm) < 1e-9, 'even at ' + f);
  assert.equal(calm(.3, 1, .1, .1), lineShare(.3, 1, .1, .1), 'near lines stay as they are');
  const doc = readFileSync(new URL('../docs/foil.md', import.meta.url), 'utf8');
  assert.ok(doc.includes('mix(saltLines(x, period, width, w), width / period, smoothstep(.2, .42, w / period))'), 'the document names the fade');
});
