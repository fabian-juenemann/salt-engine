// CPU checks for the packed attributes consumed by the outer field shader.
import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { performance } from 'node:perf_hooks';
import test from 'node:test';
import { createFilamentField } from '../engine/filament-field.js';

const extent = 5700;
const scene = { junctions: 2380, innerRadius: 560 / extent, seed: 20261219 };
const leanCount = 151000, fullCount = 432000;

function packed(field, count) {
  const { position, light } = field;
  assert.ok(position instanceof Int16Array);
  assert.ok(light instanceof Uint8Array);
  assert.equal(position.length, 3 * count);
  assert.equal(light.length, 4 * count);
  assert.notEqual(position.buffer, light.buffer);
  for (const array of [position, light]) {
    assert.equal(array.byteOffset, 0);
    assert.equal(array.buffer.byteLength, array.byteLength);
  }
  assert.equal(position.byteLength + light.byteLength, count * 10);
}

function prefix(short, long) {
  for (const attribute of ['position', 'light']) {
    const a = short[attribute], b = long[attribute];
    assert.ok(a.byteLength <= b.byteLength);
    assert.notEqual(a.buffer, b.buffer);
    const left = Buffer.from(a.buffer, a.byteOffset, a.byteLength);
    const right = Buffer.from(b.buffer, b.byteOffset, a.byteLength);
    assert.ok(left.equals(right), attribute + ' must match throughout the common prefix');
  }
}

function shell(position, innerRadius, radius = 1) {
  let minimum = Infinity, maximum = 0, octants = 0;
  for (let i = 0; i < position.length; i += 3) {
    const x = position[i], y = position[i + 1], z = position[i + 2];
    const squared = x * x + y * y + z * z;
    minimum = Math.min(minimum, squared);
    maximum = Math.max(maximum, squared);
    octants |= 1 << ((x < 0) | ((y < 0) << 1) | ((z < 0) << 2));
  }
  // Each signed component moves by at most half a quantisation step.
  const error = Math.sqrt(3) / (2 * 32767);
  const nearest = Math.sqrt(minimum) / 32767;
  const furthest = Math.sqrt(maximum) / 32767;
  assert.ok(nearest >= innerRadius + .00004 - error, 'inner packing margin');
  assert.ok(furthest <= Math.sqrt(.9999) + error, 'outer packing margin');
  assert.ok(Math.fround(nearest * radius) > innerRadius * radius);
  assert.ok(Math.fround(furthest * radius) < radius);
  return { nearest, furthest, octants };
}

function palette(light) {
  let warm = 0, cool = 0, haze = 0, clipped = 0;
  const widths = [new Uint8Array(128), new Uint8Array(128)];
  for (let i = 0; i < light.length; i += 4) {
    const r = light[i], g = light[i + 1], b = light[i + 2], tag = light[i + 3];
    // At zero warmth R/G is 0.39/0.65 and G/B is 0.65. Those lower bounds
    // also hold after red saturates. Allow half a byte of rounding per channel.
    if (r + .5 < .6 * (g - .5) || g + .5 < .65 * (b - .5) || !r || !g || !b) {
      assert.fail('Out of palette at sample ' + i / 4 + ' with RGB ' + [r, g, b].join(', '));
    }
    if (r > b) warm++;
    if (r < b) cool++;
    if (r === 255) clipped++;
    const type = tag >>> 7;
    if (!type) haze++;
    widths[type][tag & 127] = 1;
  }
  const count = light.length / 4;
  assert.ok(warm > count * .05 && cool > count * .5);
  assert.ok(haze > count * .10 && haze < count * .13);
  assert.ok(clipped > 0 && clipped < count * .01);
  for (const codes of widths) assert.ok(codes.every(Boolean), 'both classes use every width');
}

test('the two scene budgets share every packed byte and fit the same hollow volume', t => {
  const start = performance.now();
  const lean = createFilamentField({ ...scene, count: leanCount });
  const middle = performance.now();
  const full = createFilamentField({ ...scene, count: fullCount });
  const end = performance.now();
  // Record generation separately from validation. Host speed is not an API guarantee.
  t.diagnostic('CPU generation for ' + leanCount + ' and ' + fullCount + ' samples took ' +
    (middle - start).toFixed(1) + ' ms and ' + (end - middle).toFixed(1) + ' ms respectively');
  packed(lean, leanCount);
  packed(full, fullCount);
  prefix(lean, full);
  for (const field of [lean, full]) {
    const { nearest, furthest, octants } = shell(field.position, scene.innerRadius, extent);
    assert.equal(octants, 255);
    assert.ok(nearest * extent < 600 && furthest * extent > 5600);
  }
  palette(full.light);
});

test('default options are repeatable and fresh buffers survive independent edits and transfers', () => {
  const a = createFilamentField({ count: 237 });
  const b = createFilamentField({ count: 237, junctions: 2048, innerRadius: .1, seed: 92 });
  prefix(a, b);
  const position = b.position[0], light = b.light[0];
  a.position[0] ^= 1;
  a.light[0] ^= 1;
  assert.equal(b.position[0], position);
  assert.equal(b.light[0], light);
  const moved = structuredClone(b, { transfer: [b.position.buffer, b.light.buffer] });
  assert.equal(b.position.byteLength + b.light.byteLength, 0);
  packed(moved, 237);
  prefix(moved, createFilamentField({ count: 237 }));
});

test('prefixes survive changes of count at both cavity limits and across different seeds', () => {
  for (const [seed, junctions, innerRadius] of [
    [0, 16, 0], [-83, 53, .75], [Number.MAX_SAFE_INTEGER, 127, .375],
    [Number.MIN_SAFE_INTEGER, 65, .001]
  ]) {
    const options = Object.freeze({ seed, junctions, innerRadius });
    const reference = createFilamentField({ ...options, count: 8193 });
    shell(reference.position, innerRadius);
    for (const count of [1, 17, 256, 8192]) {
      const sample = createFilamentField(Object.freeze({ ...options, count }));
      packed(sample, count);
      prefix(sample, reference);
    }
  }
});

test('rounding to signed shorts cannot move a centre across either shell boundary', () => {
  // Without the pre-packing margins the last radii in these two fields round
  // to 0.74999728 and 1.00000240 respectively. Decode as a float attribute.
  const f = Math.fround;
  for (const [seed, count] of [[20, 6954], [24, 3718]]) {
    const { position } = createFilamentField({ seed, count, junctions: 16, innerRadius: .75 });
    shell(position, .75);
    for (let i = 0; i < position.length; i += 3) {
      const x = f(position[i] / 32767), y = f(position[i + 1] / 32767), z = f(position[i + 2] / 32767);
      const squared = f(f(f(x * x) + f(y * y)) + f(z * z));
      assert.ok(squared > .75 ** 2 && squared < 1);
    }
  }
});

test('changing the seed or network changes both attributes without affecting a later repeat', () => {
  const options = { count: 1024, seed: 91, junctions: 128, innerRadius: .1 };
  const first = createFilamentField(options);
  for (const change of [{ seed: 92 }, { junctions: 129 }, { innerRadius: .63 }]) {
    const other = createFilamentField({ ...options, ...change });
    assert.notDeepEqual(first.position, other.position);
    assert.notDeepEqual(first.light, other.light);
  }
  prefix(first, createFilamentField(options));
  prefix(first, createFilamentField({ ...options, seed: options.seed + 2 ** 32 }));
});

test('the normalised shader input recovers both classes and all seven width bits', () => {
  for (let byte = 0; byte < 256; byte++) {
    const input = Math.fround(byte / 255);
    const value = Math.fround(input * (255 / 128));
    assert.equal(input < .5, byte < 128);
    assert.equal(value - Math.floor(value), (byte & 127) / 128);
  }
});

test('invalid dimensions and seeds are rejected', () => {
  assert.throws(() => createFilamentField(), RangeError);
  assert.throws(() => createFilamentField({}), RangeError);
  assert.throws(() => createFilamentField(null), TypeError);
  const valid = { count: 1, junctions: 16, innerRadius: 0, seed: 0 };
  const invalid = {
    count: [0, -1, 1.5, 4000001],
    junctions: [0, 15, 16.25, 65537],
    innerRadius: [-Number.MIN_VALUE, .75 + Number.EPSILON, 1],
    seed: [1.25, Number.MAX_SAFE_INTEGER + 1, Number.MIN_SAFE_INTEGER - 1]
  };
  for (const [key, values] of Object.entries(invalid)) {
    for (const value of [...values, NaN, Infinity, -Infinity, '16', true, null, 16n]) {
      assert.throws(() => createFilamentField({ ...valid, [key]: value }), RangeError, key);
    }
  }
});
