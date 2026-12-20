import assert from 'node:assert/strict';
import test from 'node:test';
import { ARM_FITS, armRadiusKpc, KPC_PER_UNIT, makeArmTable } from '../engine/galactic-structure.js';
import { buildGalaxy, warpHeight } from '../engine/galaxy-warped.js';

const rad = Math.PI / 180;
const kpc = 1000 * (648000 / Math.PI) * 149597870700;
const unit = 50000 * 365.25 * 86400 * 299792458 / kpc;

function close(actual, expected, tolerance, label) {
  assert.ok(Math.abs(actual - expected) <= tolerance,
    `${label} expected ${expected} within ${tolerance}, received ${actual}`);
}

// Reid et al. (2019), Table 2, columns 4 to 9. Angles in degrees, lengths in kpc.
// The last pair in each row is an independent check point calculated with equation 1.
const segments = [
  // Name          start  end  kink  radius  pitch angles  width   beta   R(beta)
  ['Norma',            5,  54,   18,   4.46,  -1.0, 19.5,  0.14,    45,  3.77452414],
  ['Scutum',           0, 104,   23,   4.91,  14.1, 12.1,  0.23,    74,  4.05702195],
  ['Sagittarius',      2,  97,   24,   6.04,  17.1,  1.0,  0.27,    13,  6.40748402],
  ['Local',           -8,  34,    9,   8.26,  11.4, 11.4,  0.31,    13,  8.14454016],
  ['Perseus',        -23, 115,   40,   8.87,  10.3,  8.7,  0.35,    33,  9.06913964],
  ['Outer',          -16,  71,   18,  12.24,   3.0,  9.4,  0.65,    58, 10.90405048]
];

test('the six spiral segments retain the published signs, angles and physical scale', () => {
  close(KPC_PER_UNIT, unit, 1e-9, 'kiloparsecs per 50,000 light years');
  assert.equal(ARM_FITS.length, segments.length);
  for (const [name, lo, hi, kink, radius, before, after, width, beta, expected] of segments) {
    const fit = ARM_FITS.find(arm => arm.name === name);
    assert.deepEqual(fit, { name, lo, hi, kink, radius, before, after, width });
    close(armRadiusKpc(fit, beta), expected, 1e-8, name);
  }
});

test('the arm sampler places the ridges on the correct side of the Sun to centre line', () => {
  const sample = makeArmTable();
  function profile(beta, radius) {
    const out = [];
    sample(beta * rad, radius / unit, 0, 0, out);
    return out;
  }
  // Select isolated sections. Comparing brightness avoids tying the test to a palette.
  for (const row of segments) {
    const [width, beta, radius] = row.slice(-3);
    assert.ok(profile(beta, radius)[0] > profile(-beta, radius)[0], `${row[0]} azimuth`);
    const inner = profile(beta, radius - 0.6 * width);
    const outer = profile(beta, radius + 0.6 * width);
    assert.ok(inner[1] > outer[1], `${row[0]} inward dust lane`);
  }
});

function heightKpc(radius, beta) {
  return unit * warpHeight(radius / unit * Math.cos(beta * rad), radius / unit * Math.sin(beta * rad));
}

test('the outer warp follows the Cepheid amplitudes and the advancing line of nodes', () => {
  // Poggio et al., The Great Wave, equations 6 and 7 and Table 2.
  // The opposite node and both extrema lie outside the local corrugation.
  for (const radius of [10.5, 11, 12, 12.5, 12.6, 12.7, 13, 14, 15, unit]) {
    const amplitude = 0.057 * (radius - 7.7) ** 1.3;
    const node = 0.9 + 8 * Math.max(0, radius - 12.6);
    // Rounding the change of slope over 0.2 kpc moves the midpoint by 0.2 degrees.
    const tolerance = radius === 12.6 ? 0.0016 : 1e-8;
    for (const turn of [90, 180, 270]) {
      close(heightKpc(radius, node + turn), amplitude * Math.sin(turn * rad), tolerance,
        `R = ${radius} kpc, azimuth = ${node + turn} degrees`);
    }
  }
});

test('the positive corrugation stays on the solar side and dies away radially', () => {
  // Opposite points cancel the first harmonic, leaving the local residual in kpc.
  const residual = (radius, beta) => heightKpc(radius, beta) + heightKpc(radius, beta + 180);
  close(residual(12, 0), 0.16, 1e-8, 'anticentre crest');
  for (const [radius, beta] of [[10, 0], [14, 0], [12, 60], [12, 90]]) {
    close(residual(radius, beta), 0, 1e-8, 'outside the crest');
  }
  assert.ok(residual(13, 20) > residual(13, -20));
  assert.ok(residual(11, -20) > residual(11, 20));
});

test('a custom onset preserves the rim and joins the flat disc and the twist smoothly', () => {
  const joins = [0, 0.16, (12.5 / unit - 0.6) / 0.4, (12.7 / unit - 0.6) / 0.4, 1, 1.25];
  for (const onset of [0, 0.6, 0.73, 0.9]) {
    assert.equal(warpHeight(0, onset, onset), 0);
    for (const beta of [0, 28, 90, 180, 270]) {
      const height = r => warpHeight(r * Math.cos(beta * rad), r * Math.sin(beta * rad), onset);
      close(height(1), heightKpc(unit, beta) / unit, 1e-10, 'outer rim');
      for (const u of joins) {
        const r = onset + (1 - onset) * u;
        const step = 1e-7;
        const left = (height(r) - height(r - step)) / step;
        const right = (height(r + step) - height(r)) / step;
        close(left, right, 3e-5, `slope at radius ${r} with onset ${onset}`);
      }
    }
  }
});

test('the generated stars preserve the solar offset, the bar angle and the warp direction', t => {
  const galaxy = buildGalaxy({ seed: 173, lean: true });
  t.after(() => galaxy.dispose());
  close(galaxy.sun.x * unit, 8.124937, 1e-6, 'solar radius in kpc');
  close(galaxy.sun.y * unit * 1000, 19.929091, 1e-6, 'solar height in pc');
  const { position, stellar } = galaxy.stars.geometry.attributes;
  let xx = 0, xz = 0, zz = 0, predicted = 0, observed = 0;
  for (let i = 0; i < position.count; i++) {
    if (stellar.getZ(i) !== 0) continue; // Exclude the nested solar neighbourhoods.
    const x = position.getX(i), z = position.getZ(i), r2 = x * x + z * z;
    if (r2 < 0.09 && stellar.getY(i) >= 115) {
      // The major axis of the warm inner population should point into Quadrant I.
      xx += x * x;
      xz += x * z;
      zz += z * z;
    }
    if (r2 > 0.49) {
      const h = warpHeight(x, z);
      predicted += h * h;
      observed += h * position.getY(i);
    }
  }
  close(Math.atan2(2 * xz, xx - zz) / (2 * rad), 27, 4, 'bar angle in degrees');
  // The inner halo stays level and the thick disc follows only part of the warp.
  const response = observed / predicted;
  assert.ok(response > 0.6 && response < 1.1, `outer stellar response ${response}`);
});
