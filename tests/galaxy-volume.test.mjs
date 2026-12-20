import assert from 'node:assert/strict';
import test from 'node:test';
import { LinearMipmapLinearFilter, Vector3 } from 'three';
import { buildStellarDisc } from '../engine/galaxy-warped.js';

function fixture(t, options = {}) {
  const size = 16;
  const pixels = new Uint8Array(size * size * 4).fill(128);
  const disc = buildStellarDisc({ size, pixels, count: 0, ...options });
  t.after(() => disc.dispose());
  assert.equal(disc.volume.material.uniforms.uDisc.value.image.data, pixels);
  return disc.volume.material;
}

test('one atlas lookup filters fine structure away from the warped plane', t => {
  const material = fixture(t);
  const { uDisc } = material.uniforms;
  assert.ok(uDisc.value.generateMipmaps);
  assert.equal(uDisc.value.minFilter, LinearMipmapLinearFilter);
  const shader = material.fragmentShader.replace(/\s+/g, '');
  assert.equal(shader.match(/texture\w*\(/g)?.length, 1);
  assert.ok(shader.includes('dz=p.z-warp(p.xy)'));
  assert.ok(shader.includes('textureLod(uDisc,.5+.5*p.xy,lod)'));
  const spread = Number(shader.match(/spread=([\d.]+)\*texels/)?.[1]);
  const cutoff = Number(shader.match(/max\(pixel,max\(stride\*stepT,spread\*abs\(dz\)-([\d.]+)\)\)/)?.[1]);
  assert.ok(Number.isFinite(spread) && Number.isFinite(cutoff));
  // The finest level at the centre must still honour the pixel and
  // projected ray length. A single texel should not span a scale height.
  for (const [size, height] of [[896, .019], [704, .038], [512, .059], [384, .157]]) {
    for (const side of [size, size * .625]) {
      const footprint = (dz, pixel, step) => Math.max(pixel, step, spread * side * .5 * Math.abs(dz) - cutoff);
      assert.equal(footprint(0, 1, .2), 1);
      assert.equal(footprint(0, 5, 2), 5);
      assert.equal(footprint(0, 2, 5), 5);
      assert.ok(footprint(height, 1, 0) > 4);
      assert.equal(footprint(height, 1, 0), footprint(-height, 1, 0));
    }
  }
});

// CPU quadrature for the symmetric centre ray, with uniform input and
// no attenuation. Each kernel integrates to pi / (2 * inverse width).
// This checks the sampling rule separately from WebGL rasterisation.
function column(material, jitter) {
  const { uProfile, uLight } = material.uniforms;
  const [height, , , depth] = uProfile.value;
  const steps = Math.round(uLight.value[3] * .69);
  const shader = material.fragmentShader.replace(/\s+/g, '');
  const core = shader.match(/coreStep=min\(([\d.]+),([\d.]+)\*h\/uProfile.w\)/);
  const layer = shader.match(/thin=1\.\+min\(([\d.]+),([\d.]+)\*h\)\*clamp\(\(n-([\d.]+)\)\*([\d.]+)/);
  assert.ok(core && layer);
  const coreStep = Math.min(+core[1], +core[2] * height / depth);
  const thin = 1 + Math.min(+layer[1], +layer[2] * height) * Math.max(0, Math.min(1, (steps - layer[3]) * layer[4]));
  const widths = [.77, 1.72 * thin, 2.35 * thin];
  const sums = [0, 0, 0];
  let t = -depth;
  for (let i = 1; i <= steps; i++) {
    const s = 2 * i / steps - 1;
    const end = depth * s * (coreStep + (1 - coreStep) * s * s);
    const z = (t + jitter * (end - t)) / (.93 * height);
    const interval = (end - t) / (.93 * height);
    assert.ok(interval > 0);
    if (Math.abs(z) <= 6) {
      widths.forEach((width, j) => {
        sums[j] += 2 * width / Math.PI * interval / (1 + (z * width) ** 2) ** 2;
      });
    }
    t = end;
  }
  return sums;
}

test('the thin component preserves the face-on column in both local quality profiles', t => {
  for (const [height, bend, bulge] of [[.019, .043, 1.34], [.038, -.068, .134], [.059, .083, 0], [.157, -.19, 0]]) {
    for (const samples of [26, 38]) {
      const material = fixture(t, { height, bend, bulge, samples });
      for (const jitter of [.4325, .5, .5675]) {
        for (const ratio of column(material, jitter)) {
          assert.ok(Math.abs(1 - ratio) < .04, JSON.stringify({ height, samples, jitter, ratio }));
        }
      }
    }
  }
});

test('the public defaults and a thin disc inside a much taller bulge stay sampled', t => {
  for (const options of [{}, { height: .005, bend: .25, bulge: 1, samples: 38 }]) {
    const material = fixture(t, options);
    for (const ratio of column(material, .5)) assert.ok(ratio > .90 && ratio < 1.10);
  }
});

test('a dark atlas never draws stars after exhausting placement attempts', t => {
  const pixels = new Uint8Array(4 * 16 * 16);
  const disc = buildStellarDisc({ size: 16, pixels, count: 32, bulge: 0 });
  t.after(() => disc.dispose());
  disc.sample(new Vector3(0, 0, 2), 500);
  assert.equal(disc.stars.geometry.drawRange.count, 0);
  assert.equal(disc.stars.visible, false);
  assert.equal(disc.pointBytes, 32 * 8);
});

test('young associations stay inside the illuminated patch and the point budget', t => {
  const size = 32, count = 256;
  const pixels = new Uint8Array(size * size * 4);
  for (let y = 8; y < 24; y++) {
    for (let x = 8; x < 24; x++) pixels[4 * (y * size + x) + 1] = 255;
  }
  const build = () => {
    const disc = buildStellarDisc({ pixels, size, seed: 715, count });
    t.after(() => disc.dispose());
    return disc.stars.geometry;
  };
  const first = build(), second = build();
  const { position } = first.attributes;
  assert.equal(first.drawRange.count, second.drawRange.count);
  assert.deepEqual(position.array, second.attributes.position.array);
  assert.ok(first.drawRange.count > count / 2 && first.drawRange.count <= count);
  const point = new Vector3(), previous = new Vector3();
  let pairs = 0;
  for (let i = 0; i < first.drawRange.count; i++) {
    const colour = first.attributes.aStar.getY(i);
    assert.ok(colour < .39 || colour > .61);
    point.fromBufferAttribute(position, i);
    assert.ok(Math.max(Math.abs(point.x), Math.abs(point.y)) <= .5001);
    if (i && point.distanceTo(previous) < .02) pairs++;
    previous.copy(point);
  }
  assert.ok(pairs > first.drawRange.count / 3);
});

test('compact clusters reuse only nearby faint samples and keep deterministic packed buffers', t => {
  const size = 32, count = 2048;
  const pixels = new Uint8Array(4 * size * size);
  for (let y = 13; y < 19; y++) {
    for (let x = 13; x < 19; x++) pixels[4 * (y * size + x) + 1] = 146;
  }
  const knot = { centre: new Vector3(), radius: .002, count: 15, peak: .6 };
  const line = { ...knot, extension: new Vector3(.018, -.012, .006) };
  const make = clusters => {
    const disc = buildStellarDisc({ size, pixels, seed: 812, count, clusters });
    t.after(() => disc.dispose());
    assert.equal(disc.pointBytes, count * 8);
    return disc.stars.geometry;
  };
  const raw = make(), first = make([knot, line]), second = make([knot, line]);
  // An unlit destination must leave the entire first pass unchanged.
  const dark = make([{ ...knot, centre: new Vector3(.85, .85, 0) }]);
  for (const name of ['position', 'aStar']) {
    assert.deepEqual(first.attributes[name].array, second.attributes[name].array);
    assert.deepEqual(dark.attributes[name].array, raw.attributes[name].array);
  }
  assert.deepEqual(first.drawRange, raw.drawRange);
  let changed = 0;
  const previous = new Vector3(), now = new Vector3();
  for (let i = 0; i < first.drawRange.count; i++) {
    previous.fromBufferAttribute(raw.attributes.position, i);
    now.fromBufferAttribute(first.attributes.position, i);
    if (previous.equals(now)) {
      assert.equal(first.attributes.aStar.getX(i), raw.attributes.aStar.getX(i));
      assert.equal(first.attributes.aStar.getY(i), raw.attributes.aStar.getY(i));
      continue;
    }
    assert.ok(previous.length() <= .08 && raw.attributes.aStar.getX(i) <= .2);
    assert.ok(first.attributes.aStar.getX(i) <= knot.peak);
    const packed = first.attributes.aStar.getY(i);
    assert.ok(packed > .39 && packed < .61);
    if (changed >= knot.count) {
      const t = Math.min(1, Math.max(0, now.dot(line.extension) / line.extension.lengthSq()));
      now.addScaledVector(line.extension, -t);
    }
    assert.ok(now.length() <= knot.radius + 1/32767);
    changed++;
  }
  assert.equal(changed, knot.count + line.count);
});

test('only a populated knot adjusts the stellar contrast on approach', t => {
  const size = 32, pixels = new Uint8Array(4 * size * size);
  for (let y = 12; y < 20; y++) {
    for (let x = 12; x < 20; x++) pixels[4 * (y * size + x) + 1] = 146;
  }
  const sample = (centre, count = 1024) => {
    const clusters = [{ centre, radius: .00025, count: 8, peak: .75 }];
    const disc = buildStellarDisc({ size, pixels, count, clusters });
    t.after(() => disc.dispose());
    const field = disc.volume.material.uniforms.uTint.value;
    const associations = disc.stars.material.uniforms.uLight.value;
    return (distance, focal = 720) => {
      disc.sample(new Vector3(centre.x, centre.y, distance), focal);
      return [field[3], associations[2]];
    };
  };
  const view = sample(new Vector3());
  const far = view(2), approach = view(.16), near = view(.01);
  assert.equal(far[0], 1);
  assert.ok(far[0] > approach[0] && approach[0] > near[0] && near[0] > 0);
  assert.ok(far[1] < approach[1] && approach[1] < near[1]);
  assert.deepEqual(view(.16, 1440), approach);
  assert.deepEqual(view(2), far);
  assert.equal(sample(new Vector3(.9, .8, 0))(.01)[0], 1);
  assert.equal(sample(new Vector3(), 0)(.01)[0], 1);
});

test('cluster validation rejects non-finite offsets and invalid budgets even with no stars', t => {
  const knot = { centre: new Vector3(), radius: .02, count: 10, peak: .5 };
  for (const bad of [null, new Array(1), [{ ...knot, extension: { x: 0, y: 1, z: NaN } }],
    [{ ...knot, centre: new Vector3(1.1, 0, 0) }], [{ ...knot, count: .5 }],
    [{ ...knot, radius: 0 }], [{ ...knot, peak: Infinity }]]) {
    assert.throws(() => fixture(t, { clusters: bad }), RangeError);
  }
  fixture(t, { clusters: [knot] });
});
