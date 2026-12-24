import assert from 'node:assert/strict';
import test from 'node:test';
import { Group, HalfFloatType, Matrix3, PerspectiveCamera, PlaneGeometry, RedFormat, RGBAFormat, Vector3, Vector4 } from 'three';
import { REST_FRAMES, VolumeHistory } from '../engine/volume-history.js';
import { buildGalaxy } from '../engine/galaxy-warped.js';

const near = (a, b, tolerance = 1e-9) => assert.ok(Math.abs(a - b) < tolerance, `Expected ${b}, received ${a}`);

function look(position, at = [0, 0, 0], fov = 55) {
  const camera = new PerspectiveCamera(fov, 16 / 9, .001, 100);
  camera.position.set(...position);
  camera.lookAt(...at);
  camera.updateMatrixWorld();
  return camera;
}

// Copies what each pass would read, because later frames change the same uniforms.
function recorder() {
  let target = null;
  const passes = [];
  return {
    passes,
    extensions: { has: () => true },
    fail: '',
    setRenderTarget(next) { target = next; },
    render(mesh) {
      if (this.fail && mesh.material.name.includes(this.fail)) throw Error('Simulated draw failure');
      const uniforms = Object.fromEntries(Object.entries(mesh.material.uniforms)
        .map(([key, { value }]) => [key, value?.isTexture ? value : value?.clone?.() ?? value]));
      passes.push({ name: mesh.material.name.split(' / ')[1], target, uniforms, scissor: target.scissor.toArray(),
        width: target.width, height: target.height });
    }
  };
}

function history(t) {
  const made = new VolumeHistory({ geometry: new PlaneGeometry(2, 2), name: 'Volume', vertexShader: '', fragmentShader: '', uniforms: {} });
  t.after(() => made.dispose());
  return made;
}

const anchor = new Group();
const frame = (camera, more) => ({ width: 101, height: 57, scissor: new Vector4(0, 0, 101, 57), matrixWorld: anchor.matrixWorld,
  eye: camera.position.clone().applyMatrix4(anchor.matrixWorld.clone().invert()), reach: 1, gain: 1, noise: 1, still: false, ...more });

for (const [place, noise, across, down, reach] of [['above the disc', .5, 2, 2, 1], ['in a slow view inside the dust', 1, 2, 2, 1], ['in a flight inside the dust', 1, 4, 2, .1]])
  test(`${place} ${across * down} frames in motion march every texel once, at its own centre`, t => {
    const volume = history(t), gl = recorder(), frames = across * down, width = Math.ceil(101 / across), height = Math.ceil(57 / down);
    let camera = look([0, 1, 2]);
    volume.draw(gl, camera, frame(camera, { noise, reach }));
    // The first frame also compiles the pass that moving frames need.
    assert.deepEqual(gl.passes.map(p => p.name), ['moved history', 'low resolution']);
    // One texel is enough for the compiler.
    assert.deepEqual(gl.passes.map(p => p.scissor), [[0, 0, 1, 1], [0, 0, 101, 57]]);
    assert.equal(gl.passes[1].target.texture, volume.texture);
    assert.deepEqual(gl.passes[1].uniforms.uRaster.toArray(), [1, 1, 0, 0]);
    const seen = new Set();
    for (let i = 1; i <= frames; i++) {
      camera = look([i * .001, 1, 2]);
      volume.draw(gl, camera, frame(camera, { noise, reach }));
      const [march, resolve] = gl.passes.slice(-2);
      assert.deepEqual([march.name, resolve.name], ['low resolution', 'moved history']);
      assert.deepEqual([march.width, march.height], [width, height]);
      const { uRaster: r, uCell: c } = march.uniforms;
      // Both passes speak of the same cells, and the second reads what the first has drawn.
      assert.deepEqual(c.toArray().slice(0, 2), [across, down]);
      assert.deepEqual(resolve.uniforms.uCell.toArray(), c.toArray());
      assert.equal(resolve.uniforms.uFresh, march.target.textures[0]);
      assert.equal(resolve.uniforms.uReach, march.target.textures[1]);
      for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
        const px = across * x + c.z, py = down * y + c.w;
        near((x + .5) / width * 2 - 1, ((px + .5) / 101 * 2 - 1 - r.z) / r.x);
        near((y + .5) / height * 2 - 1, ((py + .5) / 57 * 2 - 1 - r.w) / r.y);
        if (px < 101 && py < 57) {
          assert.ok(!seen.has(py * 101 + px), 'marched twice');
          seen.add(py * 101 + px);
        }
      }
      assert.notEqual(resolve.uniforms.uPrior, resolve.target.texture);
      assert.equal(resolve.target.texture, volume.texture);
    }
    assert.equal(seen.size, 101 * 57);
    // The next round uses another dither, so that the old light averages it out.
    const phases = gl.passes.filter(p => p.name === 'low resolution').slice(1).map(p => p.uniforms.uPhase);
    camera = look([(frames + 1) * .001, 1, 2]);
    volume.draw(gl, camera, frame(camera, { noise, reach }));
    assert.equal(new Set(phases).size, 1);
    assert.notEqual(gl.passes.at(-2).uniforms.uPhase, phases[0]);
  });

test('only long steps in and just above the dust use the larger cells', t => {
  const volume = history(t), gl = recorder();
  const cells = (x, more) => {
    const camera = look([x, 1, 2]), from = gl.passes.length;
    volume.draw(gl, camera, frame(camera, more));
    return gl.passes.slice(from).filter(p => p.name === 'low resolution').map(p => p.uniforms.uCell.toArray().slice(0, 2).join(' x '));
  };
  assert.deepEqual(cells(0), ['1 x 1'], 'whole');
  // A slow view shows the weave of larger cells, so it keeps the small ones, and with them the old picture.
  assert.deepEqual(cells(.001), ['2 x 2'], 'a slow view inside the dust');
  assert.deepEqual(gl.passes.at(-1).uniforms.uKeep.toArray(), [.75, .04, .75]);
  assert.deepEqual(cells(.002, { noise: .6 }), ['2 x 2'], 'a slow view above the disc');
  const fill = gl.passes.at(-1).uniforms.uKeep.y;
  assert.deepEqual(cells(.011), ['4 x 2'], 'a long step inside the dust');
  assert.ok(fill < gl.passes.at(-1).uniforms.uKeep.y, 'the new light counts more between texels further apart');
  assert.deepEqual(cells(.012, { reach: .1 }), ['4 x 2'], 'the same small step nearer to the dust');
  assert.deepEqual(cells(.012, { still: true }), ['2 x 2'], 'at rest');
  assert.deepEqual(cells(.023, { noise: .6 }), ['4 x 2'], 'a long step above the disc');
  assert.deepEqual(cells(.0231, { noise: .6 }), ['2 x 2'], 'slow again');
  assert.deepEqual(cells(.034, { noise: .3 }), ['2 x 2', '2 x 2'], 'a long step further away');
  let x = .034;
  for (const step of [.004, .006, .009, .0135]) cells(x += step, { reach: .012 });
  assert.equal(volume.fast, true);
  assert.deepEqual(cells(x += .015, { reach: .012 }), ['4 x 2'], 'a fast flight');
  assert.deepEqual(cells(x += .015, { reach: .012, noise: .3 }).at(-1), '2 x 2', 'a fast flight further away');
});

test('a clean image marches both diagonals of each cell, every texel in two frames', t => {
  const volume = history(t), gl = recorder();
  const step = (x, more) => {
    const from = gl.passes.length, camera = look([x, 1, 2]);
    volume.draw(gl, camera, frame(camera, more));
    return gl.passes.slice(from).map(p => [p.name, p.uniforms]);
  };
  const cells = passes => passes.filter(([name]) => name === 'low resolution').map(([, u]) => u.uCell.toArray().slice(2));
  step(0);
  const quarter = volume.bytes;
  const first = step(.001, { noise: 0 }), second = step(.002, { noise: 0 });
  assert.equal(volume.passes, 3);
  assert.deepEqual([...cells(first), ...cells(second)], [[0, 0], [1, 1], [1, 0], [0, 1]]);
  const { uCell, uSecond, uFresh, uFresh2 } = second.at(-1)[1];
  assert.deepEqual([uCell.toArray(), uSecond.toArray()], [[2, 2, 1, 0], [0, 1, 1]]);
  assert.ok(uFresh !== uFresh2);
  assert.equal(volume.bytes - quarter, 8 * (101 * 57 - 1) + 2 * 10 * (51 * 29 - 1));
  // Nearer to the dust one texel is enough. A long step there needs two, after the pair that has begun.
  assert.deepEqual(cells(step(.003, { noise: .4 })), [[0, 0]]);
  assert.equal(volume.passes, 2);
  assert.deepEqual(cells(step(.0131, { noise: .4 })), [[1, 1]]);
  assert.deepEqual(cells(step(.0232, { noise: .4 })), [[1, 0], [0, 1]]);
  assert.equal(cells(step(.0233, { noise: .4 })).length, 1);
  // A view at rest adds its samples one texel at a time.
  assert.equal(cells(step(.0233, { noise: 0, still: true })).length, 1);
});

test('in larger cells the old light stays close to the new light', t => {
  const volume = history(t), gl = recorder();
  const draw = (x, noise) => { const camera = look([x, 1, 2]); volume.draw(gl, camera, frame(camera, { noise })); };
  const limits = (x, noise) => { draw(x, noise); return gl.passes.at(-1).uniforms.uKeep.toArray().slice(1); };
  draw(0, 1);
  const inside = limits(.011, 1), above = limits(.012, .6), long = limits(.023, .6);
  assert.ok(inside[1] < above[1] / 4 && long[1] < above[1] / 4);
  // The less the history can help, the more of the light between the marched texels is new.
  assert.ok(above[0] < inside[0] && inside[0] < long[0]);
  // Views from outside keep their limits, in steps of any length.
  for (const [x, noise] of [[.024, .1], [.034, .1], [.044, .4]]) near(limits(x, noise)[1], 4 - 3.25 * noise);
});

test('no texel waits longer when a movement changes between one and two texels per cell', t => {
  const volume = history(t), gl = recorder();
  let x = 0;
  for (const pattern of ['12', '122', '1112', '11212', '1']) {
    const seen = [];
    for (let i = 0; i < 60; i++) {
      // Above the disc a long step asks for two texels, a short one for one.
      x += pattern[i % pattern.length] === '2' ? .01 : .001;
      const camera = look([x, 1, 2]), from = gl.passes.length;
      volume.draw(gl, camera, frame(camera, { noise: .4 }));
      seen.push(gl.passes.slice(from).filter(p => p.name === 'low resolution')
        .map(p => p.uniforms.uCell.toArray().slice(2).join()));
    }
    for (let i = 1; i + 4 <= seen.length; i++)
      assert.equal(new Set(seen.slice(i, i + 4).flat()).size, 4, `${pattern}: frames ${i} to ${i + 3}`);
  }
});

// The glow around the Galactic Centre is one number per ray without a distance of its own. The shader
// takes the centre's distance and a floor for rays that pass beside it or lead away from it.
test('the glow around the Galactic Centre moves with the distance of its light', t => {
  const galaxy = buildGalaxy({ lean: true, temporal: true });
  t.after(() => galaxy.dispose());
  const shader = galaxy.volume.material.fragmentShader.replace(/\s+/g, ''), number = '(-?[\\d.]+)';
  const floor = +shader.match(/reach\(nucleus,max\(centre,([\d.]+)\)\);/)?.[1];
  assert.ok(floor > .0005);
  const heart = shader.match(/vec3heart\(vec3o,vec3d\)\{(.+?)\}/)[1], [cos, sin] = heart.match(RegExp(`mat2\\(${number},${number}`)).slice(1).map(Number);
  const colours = Object.fromEntries([...heart.matchAll(/vec3\(([\d.,]+)\)\*(\w+|\(peanutL\+peanutR\))/g)].map(m => [m[2], m[1].split(',').map(Number)]));
  const glows = [...heart.matchAll(/float(\w+)=glow\((o|o([-+])vec3\(([\d.]+),0\.,0\.\)),d,vec3\(([\d.,]+)\)\);/g)].map(m => {
    const [r, g, b] = colours[m[1].startsWith('peanut') ? '(peanutL+peanutR)' : m[1]], widths = m[5].split(',').map(Number);
    return { light: (.2126 * r + .7152 * g + .0722 * b) / widths[1], widths, x: m[3] ? (m[3] === '-' ? 1 : -1) * m[4] : 0 };
  });
  assert.equal(glows.length, 8);
  const turn = ([x, y, z]) => [cos * x - sin * z, y, sin * x + cos * z], dot = (a, b) => a.reduce((sum, v, k) => sum + v * b[k], 0);
  let seed = 7, brightest = 0;
  const random = () => (seed = seed * 48271 % 2147483647) / 2147483647;
  for (const [name, near, far, lift] of [['core', .004, .05, .7], ['bar', .05, .2, .3], ['inner disc', .2, .4, .1]]) for (const side of [1, -1]) {
    const ratios = [], before = [];
    for (let i = 0; i < 2000 && ratios.length < 150; i++) {
      const r = near + (far - near) * random(), a = 2 * Math.PI * random(), eye = [r * Math.cos(a), r * lift * (2 * random() - 1), r * Math.sin(a)];
      const y = 2 * random() - 1, b = 2 * Math.PI * random(), s = Math.sqrt(1 - y * y), ray = [s * Math.cos(b), y, s * Math.sin(b)], centre = -dot(eye, ray);
      if (Math.sign(centre) !== side) continue;
      const o = turn(eye), d = turn(ray), sum = [];
      let whole = 0;
      for (let at = .0002; at < 2; at *= 1.03) {
        for (const { light, widths, x } of glows) whole += light * 2 ** -widths.reduce((v, w, k) => v + ((o[k] + d[k] * at - (k ? 0 : x)) / w) ** 2, 0) * at * .03;
        sum.push([at, whole]);
      }
      if (whole < .002) continue;
      brightest = Math.max(brightest, whole);
      const half = sum.find(([, light]) => light >= whole / 2)[0];
      ratios.push(half / Math.max(centre, floor));
      before.push(half / Math.max(centre, .0005));
    }
    const middle = list => list.sort((a, b) => a - b)[list.length >> 1];
    assert.ok(ratios.length > 100, `Too little light around the ${name}`);
    t.diagnostic(`${name}, ${side > 0 ? 'towards' : 'away from'} the centre: ${middle(ratios).toFixed(2)} of the distance to half the light, ${middle(before).toFixed(2)} without the floor`);
    assert.ok(middle(ratios) > .5 && middle(ratios) < 2, `The glow of the ${name} moves as if it were ${middle(ratios)} times as near`);
    if (side < 0) assert.ok(middle(before) > 15);
  }
  // Half floats hold the light over its distance.
  assert.ok(8 * brightest / floor < 65504);
});

test('the light moves with its own distance, whatever lies beside it', t => {
  const galaxy = buildGalaxy({ lean: true, temporal: true });
  t.after(() => galaxy.dispose());
  const { fragmentShader } = galaxy.volume.material;
  // The dust in front dims the sum of light / distance as it dims the light.
  assert.match(fragmentShader, /light\*=spine;\n\s*#ifdef INTERLEAVED\n\s*reached\*=spine;/);
  assert.match(fragmentShader, /light\*=exposure;/);
  assert.match(fragmentShader, /nearness=brightness\(reached\)\*exposure;/);
  // Between a bright ray and an empty one, filter first and divide after that.
  const resolve = history(t).resolve.material.fragmentShader;
  assert.match(resolve, /if\(shine<=0\.\)shine=brightness\(now\.rgb\);/);
  // Larger cells add up the light and its distances over the same marched texels.
  assert.match(resolve, /if\(wide\)\{reach\+=texelFetch\(uReach,beside,0\)\.r;shine\+=brightness\(light\.rgb\);\}/);
  // There the distance at the texel itself has no say, so it is not read.
  assert.match(resolve, /bool wide=uSecond\.z<=0\.&&stride\.x>2;\n\s*float reach=wide\?0\.:textureLod\(uReach,uv,0\.\)\.r,/);
  const share = Function('reach', 'shine', 'max', 'return ' + resolve.match(/float inverse=([^;]+);/)[1]).bind(null);
  const bright = { light: 3, inverse: 4 }, sum = bright.light * bright.inverse;
  for (const part of [1, .5, .01]) near(share(part * sum, part * bright.light, Math.max), bright.inverse);
  assert.equal(share(0, 0, Math.max), 0, 'an empty ray is far away');
  assert.ok(resolve.indexOf('reach=mix(reach,reach2,part)') < resolve.indexOf('float inverse='));
});

test('only near dust the marched texels are dithered as neighbours', t => {
  const volume = history(t), gl = recorder();
  const neighbours = (x, more) => {
    const camera = look([x, 1, 2]), from = gl.passes.length;
    volume.draw(gl, camera, frame(camera, more));
    return gl.passes.slice(from).filter(p => p.name === 'low resolution').map(p => p.uniforms.uNeighbours);
  };
  assert.deepEqual(neighbours(0), [0], 'whole');
  assert.deepEqual(neighbours(.001), [1], 'near dust');
  assert.deepEqual(neighbours(.002, { noise: .6 }), [0], 'above the disc');
  assert.deepEqual(neighbours(.012, { noise: .6 }), [0], 'in long steps');
  assert.deepEqual(neighbours(.0125, { noise: .6 }), [0]);
  assert.deepEqual(neighbours(.013, { noise: 0 }), [0, 0], 'from outside');
  assert.deepEqual(neighbours(.014), [1]);
  assert.deepEqual(neighbours(.014, { still: true }), [0], 'at rest');
  neighbours(.015);
  volume.cut();
  assert.deepEqual(neighbours(.016), [0], 'after a cut');
});

test('averaged marches take shorter steps near dust and keep the small gas there', t => {
  const galaxy = buildGalaxy({ lean: true });
  t.after(() => galaxy.dispose());
  // The march as the compiler sees it, with and without the define.
  const source = defined => {
    const open = [true];
    return galaxy.volume.material.fragmentShader.split('\n').filter(line => {
      const word = line.trim();
      if (word === '#ifdef INTERLEAVED') open.push(open.at(-1) && defined);
      else if (word.startsWith('#if')) open.push(open.at(-1));
      else if (word === '#else') open.push(open.pop() !== open.at(-1) && open.at(-1));
      else if (word === '#endif') open.pop();
      else return open.at(-1);
      return false;
    }).join('\n');
  };
  const plain = source(false), averaged = source(true);
  assert.doesNotMatch(plain, /amid|uCell/);
  assert.match(plain, /float seen=1\.;/);
  assert.match(plain, /i<52;/);
  // A whole march, as after a cut, keeps the usual steps.
  assert.match(averaged, /if\(uCell\.x>1\.\)\{seen=\.25;amid=focus\*localGas;/);
  const limit = Number(averaged.match(/i<(\d+);/)[1]);
  assert.equal(Number(averaged.match(/steps=min\((\d+)\.,/)[1]), limit, 'every march reaches the end of its ray');
  const body = averaged.match(/float amidDust\(float u\)\{([^}]+)\}/)[1].replace('float ', 'const ');
  const place = Function('sq', 'u', body).bind(null, x => x * x);
  near(place(0), 0);
  near(place(1), 1);
  for (let i = 0; i < limit; i++) assert.ok(place((i + 1) / limit) > place(i / limit), 'steps go forwards');
});

test('a point in the volume is found again where the previous camera saw it', t => {
  const volume = history(t), gl = recorder();
  anchor.position.set(3, -1, 2);
  anchor.rotation.set(.2, -.7, .1);
  anchor.updateMatrixWorld();
  t.after(() => { anchor.position.set(0, 0, 0); anchor.rotation.set(0, 0, 0); anchor.updateMatrixWorld(); });
  const before = look([3.5, -.8, 2.4], [3, -1, 2]), after = look([3.51, -.79, 2.41], [3.01, -1, 2.03], 54);
  before.setViewOffset(1600, 900, 120, 40, 1400, 800);
  volume.draw(gl, before, frame(before, { reach: .3 }));
  const view = frame(after, { reach: .3 });
  volume.draw(gl, after, view);
  const { uShift, uPast } = gl.passes.at(-1).uniforms;
  for (const local of [[.1, .02, -.3], [-.4, 0, .1], [.2, -.05, .05]]) {
    const point = new Vector3(...local), sight = point.clone().sub(view.eye).multiplyScalar(.37);
    const distance = point.distanceTo(view.eye);
    const q = sight.clone().applyMatrix3(uPast).addScaledVector(uShift, sight.length() / distance);
    const expected = point.applyMatrix4(anchor.matrixWorld).project(before);
    near(q.x / q.z, expected.x, 1e-6);
    near(q.y / q.z, expected.y, 1e-6);
  }
});

test('a scaled and turned volume finds its history along the rays that both shaders make', t => {
  t.after(() => { anchor.position.set(0, 0, 0); anchor.rotation.set(0, 0, 0); anchor.scale.set(1, 1, 1); anchor.updateMatrixWorld(); });
  // The direction of a pixel in the volume, as the vertex shaders write it.
  const direction = (camera, x, y) => {
    const p = camera.projectionMatrix.elements;
    const back = new Matrix3().setFromMatrix4(camera.matrixWorldInverse.clone().multiply(anchor.matrixWorld)).transpose();
    return new Vector3((x + p[8]) / p[0], (y + p[9]) / p[5], -1).applyMatrix3(back);
  };
  for (const [scale, turn] of [[[1, 1, 1], [.2, -.7, .1]], [[1.15, 1, 1], [0, 0, 0]], [[1.15, 1, 1], [.2, -.7, .1]], [[.6, .6, .6], [0, .4, 0]], [[.8, 1.3, 1.1], [-.4, .9, .3]]]) {
    anchor.position.set(3, -1, 2);
    anchor.scale.set(...scale);
    anchor.rotation.set(...turn);
    anchor.updateMatrixWorld();
    const volume = history(t), gl = recorder();
    assert.match(volume.resolve.material.vertexShader, /vSight=transpose\(mat3\(modelViewMatrix\)\)\*vec3\(slope,-1\.\);/);
    const before = look([3.5, -.8, 3.4], [3, -1, 2]), after = look([3.505, -.795, 3.41], [3.005, -1, 2.01]);
    const first = frame(before, { reach: 1 }), second = frame(after, { reach: 1 });
    volume.draw(gl, before, first);
    volume.draw(gl, after, second);
    assert.equal(volume.whole, false);
    const { uShift, uPast } = gl.passes.at(-1).uniforms;
    for (const [x, y] of [[.4, 0], [-.7, .5], [.1, -.8]]) for (const distance of [.3, 1.4]) {
      const point = direction(before, x, y).setLength(distance).add(first.eye);
      const now = point.clone().sub(second.eye), sight = now.clone().multiplyScalar(.37);
      const q = sight.clone().applyMatrix3(uPast).addScaledVector(uShift, sight.length() / now.length());
      near(q.x / q.z, x, 1e-6);
      near(q.y / q.z, y, 1e-6);
    }
  }
});

test('the filter of the history reads only texels that the previous image has written', t => {
  const volume = history(t), shader = volume.resolve.material.fragmentShader;
  const body = shader.match(/void taps\(float at,float first,float last,out vec3 weight,out vec3 place\)\{([^}]+)\}/)[1];
  const held = (v, low, high) => v.map(x => Math.min(high, Math.max(low, x)));
  const taps = Function('floor', 'clamp', 'vec3', 'at', 'first', 'last', 'let weight,place;' + body.replaceAll('float ', 'let ')
    + 'return {weight,place};').bind(null, Math.floor, held, (...v) => v);
  const first = 21.5, last = 60.5;
  // Every place the shader accepts, half a texel around the written centres.
  for (let at = first - .5; at <= last + .5; at += .0625) {
    const { weight, place } = taps(at, first, last);
    for (const x of place) assert.ok(x >= first && x <= last, `${x} for ${at}`);
    near(weight[0] + weight[1] + weight[2], 1);
    // Inside, the four texels of the filter give a line back exactly.
    if (at >= first + 1 && at <= last - 1) near(weight.reduce((sum, w, i) => sum + w * place[i], 0), at);
  }
  // The filter reads the history nowhere else.
  const reads = shader.match(/textureLod\(uPrior,.*?0\.\)/g);
  assert.equal(reads.length, 5);
  for (const read of reads) assert.match(read, /textureLod\(uPrior,vec2\(x\.[xyz],y\.[xyz]\),0\.\)/);
  assert.match(shader, /taps\(at\.x,uKnown\.x,uKnown\.z,a,x\);taps\(at\.y,uKnown\.y,uKnown\.w,b,y\);/);
  assert.match(shader, /lessThan\(past,uKnown\.xy-\.5\).*greaterThan\(past,uKnown\.zw\+\.5\)/);
});

test('a clean marched texel needs no history', t => {
  const main = history(t).resolve.material.fragmentShader.split('void main()')[1];
  const clean = main.match(/if\(uNoise<=0\.\)\{\n([^]*?)\n  \}/);
  // Both marched texels of a cell leave before anything else is read.
  assert.deepEqual(clean[1].split('\n').map(line => line.trim()), [
    'if(marched){gl_FragColor=texelFetch(uFresh,cell,0);return;}',
    'if(uSecond.z>0.&&texel-cell*stride==ivec2(uSecond.xy)){gl_FragColor=texelFetch(uFresh2,cell,0);return;}'
  ]);
  for (const read of ['textureLod(', 'uReach', 'CROSS[', 'prior(']) assert.ok(clean.index < main.indexOf(read), read);
});

test('a mix with the history never covers more than everything', t => {
  // The filter of the history has negative weights. Beside an empty texel it can exceed its largest input, and
  // the composite takes 1 - alpha of the background.
  const main = history(t).resolve.material.fragmentShader.split('void main()')[1];
  const mixed = main.lastIndexOf('gl_FragColor=mix(old,now,'), limit = main.indexOf('gl_FragColor.a=min(gl_FragColor.a,1.);');
  assert.ok(mixed > 0 && limit > mixed);
});

test('history is dropped after a cut, a jump, a turn away, a new size or a pause, and kept while moving', t => {
  const volume = history(t), gl = recorder();
  let clock = 100;
  t.mock.method(performance, 'now', () => clock);
  const whole = (camera, more) => {
    clock += 16;
    volume.draw(gl, camera, frame(camera, more));
    assert.equal(gl.passes.at(-1).name, volume.whole ? 'low resolution' : 'moved history');
    return volume.whole;
  };
  assert.equal(whole(look([0, .5, 1])), true);
  assert.equal(whole(look([.01, .5, 1])), false);
  assert.equal(whole(look([.01, .5, 1], [.05, 0, 0])), false);
  volume.cut();
  assert.equal(whole(look([.01, .5, 1], [.051, 0, 0])), true);
  // A quick turn of 3 degrees per frame is a movement. A cut to a view that still overlaps is not.
  assert.equal(whole(look([.01, .5, 1], [.1, 0, 0])), false);
  assert.equal(whole(look([.01, .5, 1], [.6, 0, 0])), true);
  assert.equal(whole(look([4, .5, 1])), true);
  assert.equal(whole(look([4, .5, 1], [9, .5, 1])), true);
  assert.equal(whole(look([4, .5, 1], [9, .5, 1]), { width: 103, scissor: new Vector4(0, 0, 103, 57) }), true);
  const wide = { width: 103, scissor: new Vector4(0, 0, 103, 57) };
  assert.equal(whole(look([4, .5, 1], [9, .51, 1]), wide), false);
  // After a pause a small step still uses the rested image, a view that has moved on does not.
  clock += 1000;
  assert.equal(whole(look([4, .5, 1], [9, .52, 1]), wide), false);
  assert.equal(whole(look([4, .5, 1], [9, 1.3, 1]), wide), false);
  clock += 1000;
  assert.equal(whole(look([4, .5, 1], [9, .52, 1]), wide), true);
  clock += 1000;
  assert.equal(whole(look([4, .5, 1], [9, .52, 1]), { ...wide, still: true }), false);
});

test('a fast flight just above the volume is a movement, a jump of the same length is a cut', t => {
  const wholes = (steps, passes = false) => {
    const volume = history(t), gl = recorder(), found = [];
    let x = 0;
    for (const step of [0, ...steps]) {
      const camera = look([x += step, .05, 1], [x, .05, 0]);
      volume.draw(gl, camera, frame(camera, { reach: .05 }));
      found.push(passes ? volume.passes : Number(volume.whole));
      if (passes && !volume.whole) {
        const { phase, refine, neighbours, fast } = volume, { x, y, z } = volume.resolve.material.uniforms.uKeep.value;
        assert.deepEqual([x, y, z, refine.value, neighbours.value], fast ? [.25, .5, .3, 0, 0] : [.75, .08, .15, .6, 1]);
        if (fast) assert.equal(phase.value, 0, 'the dither of a whole march');
      }
    }
    return found.slice(1).join('');
  };
  // A shift of half of the image at the nearest point takes a step of about .023 here.
  assert.equal(wholes([.004, .009, .015, .021, .026, .03, .033, .034, .03, .024]), '0000000000');
  assert.equal(wholes([.004, .004, .034, .004]), '0010');
  // It takes one march per frame, like a slow flight.
  assert.equal(wholes([.004, .009, .015, .021, .026, .03, .033, .034, .03, .024, .015, .009], true), '222222222222');
  // A flight that starts at full speed is a cut once. A lost frame doubles one step.
  assert.equal(wholes([.03, .03, .03, .06, .03, .03]), '100000');
  // The way back is no continuation, and at a still higher speed nothing of the last image helps.
  assert.equal(wholes([.03, .03, -.03, -.03]), '1010');
  assert.equal(wholes([.03, .05, .08, .12, .2, .3]).slice(-2), '11');
});

test('a step across a cut is no movement that the next frame could go on from', t => {
  const volume = history(t), gl = recorder();
  let x = 0;
  const whole = (step, cut) => {
    const camera = look([x += step, .05, 1], [x, .05, 0]);
    if (cut) volume.cut();
    volume.draw(gl, camera, frame(camera, { reach: .05 }));
    assert.ok(!(volume.whole && volume.fast), 'an image that was marched whole belongs to no flight');
    return Number(volume.whole);
  };
  // Steps of .03 shift near dust by more than half of the image. The first one after a cut has nothing before it.
  assert.deepEqual([whole(0), whole(.03, true), whole(.03), whole(.03), whole(.03)], [1, 1, 1, 0, 0]);
  assert.equal(volume.fast, true);
  assert.equal(whole(.03, true), 1);
  // The first image of all was not reached by a step from the origin either.
  const other = history(t), at = place => {
    const camera = look([place, 0, 0], [place, 0, -1]);
    other.draw(gl, camera, frame(camera, { reach: .05 }));
    return Number(other.whole);
  };
  assert.deepEqual([at(.04), at(.08), at(.12)], [1, 1, 0]);
});

test('a movement that starts from a rested view marches one texel per cell for its first two frames', t => {
  const counts = rested => {
    const volume = history(t), gl = recorder(), found = [];
    let x = 0;
    const draw = still => {
      if (!still) x += .001;
      const camera = look([x, 1, 2]);
      volume.draw(gl, camera, frame(camera, { noise: 0, still }));
      found.push(volume.passes);
    };
    draw(false);
    for (let i = 0; i < rested; i++) draw(true);
    found.length = 0;
    for (let i = 0; i < 7; i++) draw(false);
    return found.join('');
  };
  assert.equal(counts(0), '3333333');
  assert.equal(counts(2), '3333333');
  assert.equal(counts(4), '2233333');
  assert.equal(counts(REST_FRAMES), '2233333');
  // The two frames are one pair, also when the movement before stopped after one texel of a pair. The rest has all texels.
  const odd = history(t), gl = recorder();
  let x = 0;
  const draw = more => { if (!more.still) x += .001; const camera = look([x, 1, 2]); odd.draw(gl, camera, frame(camera, { noise: 0, ...more })); return odd.passes; };
  draw({});
  draw({ noise: 1 });
  assert.equal(odd.turn, 1);
  for (let i = 0; i < REST_FRAMES; i++) draw({ still: true });
  assert.equal([...Array(7)].map(() => draw({})).join(''), '2233333');
});

test('rest adds the same samples in the same order from any earlier view, then stops', t => {
  const camera = look([0, .5, 1]);
  const collect = start => {
    const volume = history(t), gl = recorder();
    for (const position of start) volume.draw(gl, look(position), frame(look(position)));
    volume.draw(gl, camera, frame(camera));
    const from = gl.passes.length;
    let frames = 0;
    while (volume.refining) { volume.draw(gl, camera, frame(camera, { still: true })); frames++; }
    const passes = gl.passes.slice(from).filter(p => p.name === 'low resolution');
    const means = gl.passes.slice(from).filter(p => p.name === 'moved history').map(p => p.uniforms.uMean);
    return { frames, means, samples: passes.map(p => [...p.uniforms.uRaster, ...p.uniforms.uCell, p.uniforms.uPhase, p.uniforms.uRefine]) };
  };
  const moved = collect([[.03, .5, 1], [.02, .5, 1], [.01, .5, 1]]), fresh = collect([]);
  assert.equal(moved.frames, REST_FRAMES);
  // The whole first image already is the first sample.
  assert.equal(fresh.frames, REST_FRAMES - 4);
  assert.deepEqual(fresh.samples, moved.samples.slice(4));
  // Every sample counts, and little of the moving image stays.
  let rest = 1;
  const parts = [];
  for (const mean of moved.means.filter((_, i) => i % 4 === 0).reverse()) { parts.push(mean * rest); rest *= 1 - mean; }
  assert.equal(moved.means[0], .5);
  assert.ok(rest < 1 / 16 && Math.max(...parts) < 3 * Math.min(...parts), `${rest}, ${parts}`);
  assert.equal(new Set(moved.samples.map(String)).size, REST_FRAMES);
});

test('a finished view keeps its image however often it is drawn again', t => {
  const volume = history(t), gl = recorder(), camera = look([0, .5, 1]);
  volume.draw(gl, camera, frame(camera));
  while (volume.refining) volume.draw(gl, camera, frame(camera, { still: true }));
  const image = volume.texture;
  for (let i = 0; i < 5; i++) {
    const from = gl.passes.length;
    volume.draw(gl, camera, frame(camera, { still: true }));
    // The work is the same, but it goes to the other target.
    assert.deepEqual(gl.passes.slice(from).map(p => p.name), ['low resolution', 'moved history']);
    assert.notEqual(gl.passes.at(-1).target.texture, image);
    assert.equal(volume.texture, image);
    assert.equal(volume.refining, false);
  }
  // The finished image is the history of the next step.
  const next = look([.001, .5, 1]);
  volume.draw(gl, next, frame(next));
  assert.equal(gl.passes.at(-1).uniforms.uPrior, image);
});

test('a cropped view covers every texel the resolve reads and trusts only the written part', t => {
  for (const [noise, across, down, reach] of [[.5, 2, 2, 1], [1, 4, 2, .1]]) {
    const volume = history(t), gl = recorder(), scissor = new Vector4(21, 11, 40, 30);
    for (const x of [0, .001]) { const camera = look([x, 1, 2]); volume.draw(gl, camera, frame(camera, { scissor, noise, reach })); }
    const [march, resolve] = gl.passes.slice(-2);
    assert.deepEqual(resolve.scissor, scissor.toArray());
    const [x, y, w, h] = march.scissor;
    assert.deepEqual(march.uniforms.uCell.toArray().slice(0, 2), [across, down]);
    assert.ok(x <= 21 / across - 1 && y <= 11 / down - 1 && x + w >= 61 / across + 1 && y + h >= 41 / down + 1);
    assert.deepEqual(resolve.uniforms.uKnown.toArray(), [21.5, 11.5, 60.5, 40.5]);
  }
});

test('Milky Way with interleaved marching', async t => {
  const plain = buildGalaxy({ lean: true });
  t.after(() => plain.dispose());
  assert.equal(plain.temporal, false);
  assert.equal(plain.report().temporal, false);
  const galaxy = buildGalaxy({ lean: true, temporal: true });
  t.after(() => galaxy.dispose());
  assert.equal(galaxy.temporal, true);
  const double = (has = () => true) => Object.assign(recorder(), {
    domElement: new EventTarget(), capabilities: { maxTextureSize: 4096 }, extensions: { has },
    autoClear: true, xr: { enabled: true }, shadowMap: { autoUpdate: true, needsUpdate: true },
    getRenderTarget: () => null, getActiveCubeFace: () => 0, getActiveMipmapLevel: () => 0
  });
  let renderer = double();
  const camera = look([.62, 1.18, 1.48]);
  let compiling = 1;
  const draw = ({ options, scale = .625, reuse = true, refine } = {}) => {
    const before = renderer.passes.length;
    galaxy.sample(0, camera, options);
    assert.equal(galaxy.prepare(renderer, camera, 901, 501, scale, reuse, true, refine), true);
    assert.ok(renderer.autoClear && renderer.xr.enabled && renderer.shadowMap.autoUpdate);
    const passes = renderer.passes.length - before - compiling;
    compiling = 0;
    assert.equal(galaxy.report().draws, 2 + passes);
    return passes;
  };
  const move = () => { camera.position.x += .001; camera.updateMatrixWorld(); };

  await t.test('motion needs small passes and a view at rest ends without any', () => {
    assert.equal(draw(), 1);
    // Drawn once, a view already waits for more samples.
    assert.equal(galaxy.refining, true);
    move();
    assert.equal(draw(), 3);
    assert.equal(galaxy.refining, true);
    const { width, height, targetBytes } = galaxy.report();
    assert.deepEqual([width, height], [564, 314]);
    // Without a flight inside the dust the target of the larger cells keeps one texel.
    assert.equal(targetBytes, 564 * 314 * 16 + 282 * 157 * 20 + 10);
    for (let i = 0; i < REST_FRAMES; i++) {
      assert.equal(draw(), 2);
      assert.equal(galaxy.refining, i + 1 < REST_FRAMES);
    }
    assert.equal(draw(), 0);
    assert.ok(galaxy.reused && galaxy.resting && !galaxy.marched && !galaxy.refining);
    const image = galaxy.volume.material.uniforms.uLight.value;
    assert.equal(draw({ reuse: false }), 2);
    assert.equal(galaxy.volume.material.uniforms.uLight.value, image);
    assert.equal(draw(), 0);
  });

  await t.test('a view that needs no more samples keeps its image', () => {
    move();
    // The view before has rested, so this first frame marches one texel per cell and not two.
    assert.equal(draw({ refine: false }), 2);
    for (let i = 0; i < 3; i++) assert.equal(draw({ refine: false }), 0);
    // A page that draws until nothing refines any more comes to rest here too.
    assert.ok(galaxy.reused && !galaxy.refining && !galaxy.report().refining);
    for (const refine of [0, null]) { draw({ refine }); assert.deepEqual([galaxy.refining, galaxy.report().refining], [false, false]); }
    // The samples are still open, and the same view takes them once they are wanted.
    for (let i = 0; i < REST_FRAMES; i++) assert.equal(draw(), 2);
    assert.equal(draw(), 0);
  });

  await t.test('a fade changes the composite only', () => {
    assert.equal(draw({ options: { opacity: .4, volume: .5 } }), 0);
    assert.equal(galaxy.volume.material.uniforms.uOpacity.value, .2);
    assert.equal(draw(), 0);
    assert.equal(galaxy.volume.material.uniforms.uOpacity.value, 1);
  });

  await t.test('quality, scale, context and mode changes march the whole image again', () => {
    for (const change of [{ options: { quality: .75 } }, { scale: .5 }]) {
      for (const settings of [change, {}]) {
        move();
        assert.equal(draw(settings), 1);
        move();
        assert.equal(draw(settings), 3);
      }
    }
    renderer.domElement.dispatchEvent(new Event('webglcontextrestored'));
    compiling = 1;
    assert.equal(draw(), 1);
    galaxy.temporal = false;
    assert.equal(draw(), 1);
    assert.equal(draw(), 0);
    assert.equal(galaxy.volume.material.uniforms.uOpacity.value, 1);
    galaxy.temporal = true;
    assert.equal(draw(), 1);
  });

  await t.test('only a camera near the dust averages new light with old light', () => {
    const noise = position => {
      camera.position.set(...position);
      camera.updateMatrixWorld();
      draw();
      move();
      const passes = draw(), { uNoise } = renderer.passes.at(-1).uniforms;
      // This step is long above the disc and short beside the dust.
      assert.equal(passes, uNoise < .5 ? 3 : 2);
      return uNoise;
    };
    const inside = noise([.5, .1, .1]);
    assert.equal(noise([.62, 1.18, 1.48]), 0);
    assert.ok(inside > .4 && inside < .7, inside);
    assert.ok(noise([.5, .001, .1]) > .95);
    noise([.62, 1.18, 1.48]);
  });

  await t.test('a failed pass never becomes history', () => {
    move();
    assert.equal(draw(), 3);
    const image = galaxy.volume.material.uniforms.uLight.value;
    renderer.fail = 'moved history';
    move();
    assert.throws(() => draw(), /Simulated draw failure/);
    renderer.fail = '';
    assert.equal(draw(), 3);
    assert.equal(renderer.passes.at(-1).uniforms.uPrior, image);
  });

  await t.test('a cut starts again and always ends with the same samples', () => {
    const settle = () => {
      const from = renderer.passes.length;
      galaxy.cut();
      assert.equal(draw(), 1);
      while (draw());
      assert.equal(galaxy.refining, false);
      return renderer.passes.slice(from).map(({ name, uniforms: u }) =>
        [name, u.uPhase, u.uRefine, u.uMean, ...(u.uCell?.toArray() ?? [])].join());
    };
    const still = settle();
    assert.equal(still.length, 1 + 2 * (REST_FRAMES - 4));
    for (let i = 0; i < 7; i++) { move(); draw(); }
    assert.deepEqual(settle(), still);
  });

  await t.test('a page that draws on demand gets every sample of a new view', () => {
    for (const cut of [false, true]) {
      if (cut) galaxy.cut();
      camera.position.x += cut ? .001 : .8;
      camera.updateMatrixWorld();
      let frames = 0;
      do { draw(); frames++; } while (galaxy.refining && frames < 99);
      assert.equal(frames, 1 + REST_FRAMES - 4);
      assert.equal(galaxy.report().refining, false);
      assert.equal(draw(), 0);
    }
    // Nothing is left to wait for while the volume is hidden or out of sight.
    move();
    draw();
    assert.equal(galaxy.refining, true);
    galaxy.sample(0, camera, { opacity: 0 });
    assert.equal(galaxy.refining, false);
    galaxy.root.visible = false;
    galaxy.sample(0, camera);
    assert.equal(galaxy.refining, false);
    galaxy.root.visible = true;
  });

  await t.test('another renderer starts from nothing', () => {
    move();
    draw();
    const image = galaxy.volume.material.uniforms.uLight.value, first = renderer;
    renderer = double();
    move();
    compiling = 1;
    assert.equal(draw(), 1);
    // The compile pass has no textures, and the march reads none of the old ones.
    assert.ok(renderer.passes.every(({ uniforms }) => uniforms.uPrior !== image));
    move();
    assert.equal(draw(), 3);
    // The first renderer has the programs, but its images belong to views before the change.
    renderer = first;
    move();
    compiling = 1;
    assert.equal(draw(), 1);
  });

  await t.test('targets of 16 bits are enough', () => {
    // The smaller extension promises RGBA16F only, and the history uses nothing else then.
    const full = renderer;
    renderer = double(name => name === 'EXT_color_buffer_half_float');
    move();
    compiling = 1;
    assert.equal(draw(), 1);
    move();
    assert.equal(draw(), 3);
    for (const { target } of renderer.passes) for (const { type, format } of target.textures) {
      assert.equal(type, HalfFloatType);
      assert.equal(format, RGBAFormat);
    }
    renderer = full;
    move();
    compiling = 1;
    draw();
    move();
    draw();
    assert.ok(renderer.passes.some(({ target }) => target.textures[1]?.format === RedFormat));
  });

  await t.test('a hidden galaxy keeps no light of another view', () => {
    camera.position.set(.62, 1.18, 1.48);
    camera.lookAt(0, 0, 0);
    draw();
    galaxy.sample(0, camera, { opacity: 0 });
    galaxy.prepare(renderer, camera, 901, 501, .625, true);
    camera.position.set(-1.4, .9, .4);
    camera.lookAt(0, 0, 0);
    camera.updateMatrixWorld();
    assert.equal(draw(), 1);
  });

  await t.test('the target of a large export is released when the view is drawn again', () => {
    const own = 564 * 314 * 16 + 282 * 157 * 20 + 141 * 157 * 10, half = 1920 * 1080 * 8;
    const paint = (temporal, width, height, scale) => {
      galaxy.temporal = temporal;
      galaxy.sample(0, camera);
      assert.equal(galaxy.prepare(renderer, camera, width, height, scale), true);
      assert.equal(galaxy.temporal, temporal);
      return galaxy.volume.material.uniforms.uLight.value;
    };
    const view = () => paint(true, 901, 501, .625), large = () => paint(false, 3840, 2160, .5);
    view();
    // An earlier image of the same size may stay for a change of the mode.
    paint(false, 901, 501, .625);
    view();
    assert.equal(galaxy.report().targetBytes, own + 564 * 314 * 8);
    const programs = new Set(), images = new Set(), { render } = renderer;
    renderer.render = function (mesh) {
      if (mesh.material.name === 'Milky Way / low resolution' && !galaxy.temporal) programs.add(mesh.material);
      return render.apply(this, arguments);
    };
    for (let i = 0; i < 3; i++) {
      const image = large();
      let released = 0;
      image.renderTarget.addEventListener('dispose', () => released++);
      images.add(image);
      assert.equal(galaxy.report().targetBytes, own + half);
      assert.deepEqual([galaxy.report().width, galaxy.report().height], [1920, 1080]);
      // Further frames of the export keep it, also after a lost context.
      move();
      assert.equal(large(), image);
      if (i === 1) renderer.domElement.dispatchEvent(new Event('webglcontextrestored'));
      assert.equal(large(), image);
      assert.equal(released, 0);
      const shown = view();
      assert.notEqual(shown, image);
      assert.equal(released, 1);
      assert.equal(galaxy.report().targetBytes, own);
      assert.deepEqual([galaxy.report().width, galaxy.report().height], [564, 314]);
      view();
      assert.equal(released, 1);
    }
    assert.equal(images.size, 3);
    assert.equal(programs.size, 1);
    renderer.render = render;
    // A failed view leaves the exported image as it is.
    const image = large();
    renderer.fail = 'low resolution';
    move();
    assert.throws(view, /Simulated draw failure/);
    renderer.fail = '';
    assert.equal(galaxy.report().targetBytes, own + half);
    assert.equal(large(), image);
    view();
    assert.equal(galaxy.report().targetBytes, own);
  });

  await t.test('without a history each image depends on its view alone', () => {
    galaxy.temporal = false;
    for (let i = 0; i < 3; i++) {
      move();
      assert.equal(draw(), 1);
      assert.equal(renderer.passes.at(-1).uniforms.uPhase, undefined);
      assert.equal(draw(), 0);
      assert.equal(galaxy.refining, false);
    }
    galaxy.temporal = true;
  });
});
