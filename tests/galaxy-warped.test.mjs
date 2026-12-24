import assert from 'node:assert/strict';
import { getEventListeners } from 'node:events';
import test from 'node:test';
import { Group, Matrix4, OrthographicCamera, PerspectiveCamera, Vector3, Vector4 } from 'three';
import { ARM_FITS, armRadiusKpc, KPC_PER_UNIT, makeArmTable } from '../engine/galactic-structure.js';
import {
  buildGalaxy, buildStellarDisc, DEFAULT_WARP_ONSET, GALAXY_RENDERER_REVISION, warpHeight
} from '../engine/galaxy-warped.js';

function close(actual, expected) {
  assert.ok(Math.abs(actual - expected) < 1e-9, `Expected ${expected}, received ${actual}`);
}

function watchDisposal(...resources) {
  const counts = resources.map(() => 0);
  resources.forEach((value, i) => value.addEventListener('dispose', () => counts[i]++));
  return () => assert.deepEqual(counts, resources.map(() => 1));
}

test('the Sun stays on the flat inner plane and the warp changes sign across the disc', () => {
  assert.equal(GALAXY_RENDERER_REVISION, 1);
  assert.equal(DEFAULT_WARP_ONSET, 0.6);
  assert.equal(warpHeight(0.53, 0), 0);
  assert.equal(warpHeight(0, DEFAULT_WARP_ONSET), 0);
  assert.equal(warpHeight(0, 0.84, 0.9), 0);
  assert.ok(warpHeight(0, 0.84) > 0);
  assert.ok(warpHeight(0, -0.84) < 0);
});

test('arm fits meet at each kink and the table wraps without touching extra output channels', () => {
  assert.deepEqual(ARM_FITS.map(a => a.name), ['Norma', 'Scutum', 'Sagittarius', 'Local', 'Perseus', 'Outer']);
  assert.ok(Object.isFrozen(ARM_FITS));
  const sample = makeArmTable();
  for (const arm of ARM_FITS) {
    assert.ok(Object.isFrozen(arm));
    assert.equal(armRadiusKpc(arm, arm.kink), arm.radius);
    for (const [beta, pitch] of [[arm.lo, arm.before], [arm.hi, arm.after]]) {
      const slope = Math.log(armRadiusKpc(arm, beta) / arm.radius) / ((arm.kink - beta) * Math.PI / 180);
      close(slope, Math.tan(pitch * Math.PI / 180));
    }
    const theta = arm.kink * Math.PI / 180;
    const channels = new Float32Array([NaN, NaN, NaN, 13]);
    sample(theta, arm.radius / KPC_PER_UNIT, 0, 0, channels);
    assert.ok(channels.every(x => Number.isFinite(x) && x > 0));
    assert.equal(channels[3], 13);
    const previous = channels.slice();
    sample(theta + 2 * Math.PI, arm.radius / KPC_PER_UNIT, 0, 0, channels);
    assert.deepEqual(channels, previous);
    sample(theta, 3, 0, 0, channels);
    assert.deepEqual([...channels], [0, 0, 0, 13]);
  }
});

const atlas = { size: 4, pixels: new Uint8Array(4 * 4 * 4).fill(128) };

test('volume steps skipped or thinned out never reach the dust layer', t => {
  const galaxy = buildGalaxy({ lean: true });
  t.after(() => galaxy.dispose());
  const pass = galaxy.group.getObjectByName('Milky Way / low resolution') ?? galaxy.group.children
    .find(x => x.material?.fragmentShader?.includes('opticalDepth'));
  const shader = pass.material.fragmentShader.replace(/\s+/g, '');
  const read = pattern => {
    const found = shader.match(pattern);
    assert.ok(found, `The shader no longer matches ${pattern}`);
    return found.slice(1).map(Number);
  };
  const [margin, reach, base, perFlare] = read(/abs\(dyWarp\)>([\d.]+)\+([\d.]+)\*\(([\d.]+)\+([\d.]+)\*flare\)/);
  const [cloudLift] = read(/dyWarp-([\d.]+)\*\(cloud\.z-\.5\)/);
  const [, trimEnd, share] = read(/trim=1\.-smoothstep\(([\d.]+),([\d.]+),abs\(y\)\*mix\(1\.,invFlare,([\d.]+)\)\)/);
  const undulation = .5 * cloudLift * 1.28;
  assert.ok(margin > undulation);
  for (let flare = 1; flare <= 1.36; flare += .01) {
    const y = margin + reach * (base + perFlare * flare) - undulation;
    assert.ok(y * (1 + share * (1 / flare - 1)) >= trimEnd, `Light is still visible at flare ${flare}`);
  }

  const [slope] = read(/lift=([\d.]+)\*clamp/), [near, far] = read(/smoothstep\(([\d.]+),([\d.]+),clearance\)/);
  assert.ok(far > undulation && near < far);
  for (const onset of [DEFAULT_WARP_ONSET, .3, .9]) for (let r = onset; r <= 1; r += .01) {
    for (let a = 0; a < 2 * Math.PI; a += .02) {
      const height = Math.abs(warpHeight(r * Math.cos(a), r * Math.sin(a), onset));
      assert.ok(height <= slope * (r - onset) / (1 - onset) + 1e-9, `The warp leaves its bound at ${r}, ${a}`);
    }
  }
});

test('the outskirts lie on the warped plane, also where the flat one is behind the eye', t => {
  const galaxy = buildGalaxy({ lean: true });
  t.after(() => galaxy.dispose());
  const shader = galaxy.volume.material.fragmentShader.replace(/\s+/g, '');
  const start = Function('o', 'dy', 'max', 'return ' + shader.match(/if\(outskirts>0\.\)\{floatt=(max\(0\.,-o\.y\/dy\));/)?.[1]);
  assert.match(shader, /if\(outskirts>0\.&&t>0\.\)/);
  // Below the warped rim but above the flat plane, looking up and outwards.
  let seen = 0;
  for (let a = 0; a < 2 * Math.PI; a += .05) {
    const o = { x: 1.05 * Math.cos(a), z: 1.05 * Math.sin(a) }, rim = warpHeight(o.x, o.z), up = Math.sign(rim), ray = { x: .2 * Math.cos(a), y: up * .98, z: .2 * Math.sin(a) };
    if (Math.abs(rim) < .02) continue;
    o.y = .3 * rim;
    let t = start(o, ray.y, Math.max);
    assert.equal(t, 0);
    for (let i = 0; i < 2; i++) t = (warpHeight(o.x + ray.x * t, o.z + ray.z * t) - o.y) / ray.y;
    assert.ok(t > 0 && Math.abs(o.y + ray.y * t - warpHeight(o.x + ray.x * t, o.z + ray.z * t)) < .001);
    seen++;
  }
  assert.ok(seen > 40);
  // The threads fade by the radius. At the centre itself they are gone, without a division by zero.
  assert.match(shader, /close=nearby\*\(1\.-uNear\)\*\(1\.-smoothstep\(\.55,1\.45,tn\*inversesqrt\(abs\(d\.y\)\)\/max\(r,\.001\)\)\);/);
});

// Seen edge-on from far away, one pixel is taller than the layers of the disc. The columns below
// add up the rows of such a picture for every place the disc can have between two of them.
test('a distant edge-on disc keeps its light wherever its thin layers fall between the pixels', t => {
  const galaxy = buildGalaxy();
  t.after(() => galaxy.dispose());
  const shader = galaxy.volume.material.fragmentShader.replace(/\s+/g, '');
  const read = pattern => {
    const found = shader.match(pattern);
    assert.ok(found, `The shader no longer matches ${pattern}`);
    return found.slice(1).map(Number);
  };
  const [from] = read(/texel=grazing\*\(1\.-uInside\)\*max\(0\.,length\(dFdy\(d\)\)\*rows\*max\(0\.,-b\/a\)-([\d.]+)\)/);
  // Whole pictures and pictures marched in every second row give the layers the same height.
  assert.match(galaxy.volume.material.fragmentShader, /#ifdef INTERLEAVED\s+float rows=2\.\/uCell\.y;\s+#else\s+float rows=2\.;\s+#endif/);
  const [most, ...growth] = read(/wide=inversesqrt\(1\.\+sq\(min\(([\d.]+),texel\)\)\*vec3\(([\d.]+),([\d.]+),([\d.]+)\)\)/);
  const [lost] = read(/unhidden=1\.-([\d.]+)\*\(1\.-wide\.x\)/), [scale] = read(/layerScale\(\)\{returnmix\(([\d.]+),/);
  const [fall] = read(/gasFall=-([\d.]+)\*sq\(gasHeight\)/), [thinScale] = read(/thin=wide\.y\*peak\(height\*([\d.]+)\*wide\.y\)/);
  const [thickScale] = read(/thick=wide\.z\*peak\(y\*([\d.]+)\*wide\.z\*/), [share] = read(/discLight\*\(([\d.]+)\*thick\+thin\)/);
  const [trim1, trim2] = read(/trim=1\.-smoothstep\(([\d.]+),([\d.]+),abs\(y\)/), [cap] = read(/bounds=\(vec2\(-([\d.]+),/);
  assert.match(shader, /tau=wide\.x\*density\(p,gas,lane,cloud,small,wall\)\*ds;/);
  assert.match(shader, /\*\(trim\*ds\*unhidden\);light\+=shone;/);
  const peak = y => 1 / (1 + y * y) ** 2, smooth = x => { const u = Math.min(1, Math.max(0, (x - trim1) / (trim2 - trim1))); return u * u * (3 - 2 * u); };
  const rows = (texel, depth, grown) => {
    const size = grown ? Math.min(most, Math.max(0, texel - from)) : 0, [gas, young, old] = growth.map(k => 1 / Math.sqrt(1 + size * size * k)), sums = [];
    for (let shift = 0; shift < 1; shift += .04) {
      let sum = 0;
      for (let row = Math.ceil(-cap / texel); row <= cap / texel; row++) {
        const y = (row + shift) * texel, tau = depth * gas * gas * 2 ** (-fall * (scale * gas * y) ** 2);
        sum += (share * old * peak(thickScale * old * y) + young * peak(thinScale * young * y)) * (1 - smooth(Math.abs(y))) * (tau > 1e-6 ? (1 - Math.exp(-tau)) / tau : 1) * texel;
      }
      sums.push(sum * (1 - lost * (1 - gas)));
    }
    const mean = sums.reduce((a, b) => a + b) / sums.length;
    return [mean, (Math.max(...sums) - Math.min(...sums)) / 2 / mean];
  };
  // The disc is one unit in radius. A row of .1 is its view from about 100 units in Full HD.
  for (const depth of [5, 10, 20, 40]) {
    const [truth] = rows(.0005, depth, false);
    for (const texel of [.002, .003, .005, .01, .02, .04, .06, .08, .1]) {
      const [light, flicker] = rows(texel, depth, true);
      assert.ok(Math.abs(light / truth - 1) < .21, `Rows of ${texel} hold ${light / truth} of the light behind a depth of ${depth}`);
      assert.ok(flicker < .13, `The light changes by ${flicker} between rows of ${texel} at a depth of ${depth}`);
    }
    assert.ok(rows(.06, depth, false)[1] > .5, 'Layers that keep their height lose or double most of their light');
  }
});

// The vertex shader follows the height of a sightline in short pieces and reads the textures at
// three places. This twin reads its constants, so that a change there is measured here against a
// fine integration.
test('no bright star shines through the thin dust layer from any side', t => {
  const galaxy = buildGalaxy();
  t.after(() => galaxy.dispose());
  const { stars } = galaxy, { uLanes, uCloud } = stars.material.uniforms;
  const shader = stars.material.vertexShader.replace(/\s+/g, '');
  const read = pattern => {
    const found = shader.match(pattern);
    assert.ok(found, `The shader no longer matches ${pattern}`);
    return found.slice(1).map(Number);
  };
  const most = stars.material.defines.STAR_PIECES, [short] = read(/steep=way<([\d.]+);/);
  const [outside, scale] = read(/layerScale\(\)\{returnmix\(([\d.]+),([\d.]+),uInside\);\}/);
  assert.match(shader, /returnscale\*\(p\.y-warpAtRadius\(p\.xz,r\)\)\/flareAt\(r\)/);
  assert.match(shader, /scale=layerScale\(\),thinner=scale\/158\.;/);
  assert.match(shader, /amount=total\*piece\*far\*thinner;/);
  const [peak, fall] = read(/gasLayer\(floaty\)\{return([\d.]+)\*exp2\(-([\d.]+)\*y\*y\)/);
  const [half, steep] = read(/gasBelow\(floaty\)\{return([\d.]+)\*sign\(y\)\*sqrt\(max\(0\.,1\.-exp2\(-([\d.]+)\*y\*y\)\)\)/);
  assert.deepEqual(read(/heightOf\(vec3gas\)\{vec3u=clamp\(gas\/([\d.]+),-\.9999,\.9999\);returnsign\(u\)\*sqrt\(max\(vec3\(0\.\),-log2\(1\.-u\*u\)\/([\d.]+)\)\)/), [half, steep]);
  const [flat] = read(/if\(abs\(next-y\)<([\d.]+)\)next=y\+\1;/), [least] = read(/if\(amount<([\d.]+)\)return0\./);
  const [slab, top] = read(/limits=\(vec2\(-([\d.]+),([\d.]+)\)-uEye\.y\)/), [wide] = read(/spread=inversesqrt\(1\.\+([\d.]+)\*sq\(thinner\)\*\(1\.-min\(1\.,sq\(cloudSize\*max\(1\.,abs\(last-y\)\/count\)\/across\)\)\)\)/);
  const [thin, grow] = read(/slab=([\d.]+)\+([\d.]+)\*clamp\(\(outer-uWarpOnset\)\/\(1\.-uWarpOnset\),0\.,1\.\)/), onset = stars.material.uniforms.uWarpOnset.value;
  const haze = read(/haze=vec4\(([\d.]+),([\d.]+),([\d.]+),([\d.]+)\)/), [cloudSize] = read(/cloudSize=([\d.]+)/);
  const [wave] = read(/lift=([\d.]+)\*scale\*\(cloud\.z-\.5\)/), [fine] = read(/size\[i\]\*uAtlas\*([\d.]+)\)\)/);
  const [highest, bend, tilt, own] = read(/min\(([\d.]+),exp2\(([\d.]+)\*lift\*\(([\d.]+)\*height\[i\]-([\d.]+)\*lift\)\)\)/);
  const [base, ridge, puff] = read(/fluff=([\d.]+)\+([\d.]+)\*clouds\.r\+([\d.]+)\*clouds\.a/);
  const [strength, floor] = read(/return\(([\d.]+)\*slab\.g\*gas\*sq\(max\(([\d.]+),fluff\)\)/);

  // Threads near the Sun belong to an eye that is near it too, and are the same as in the volume.
  const volume = galaxy.volume.material.fragmentShader.replace(/\s+/g, '');
  const near = /localGas=1\.-smoothstep\(([\d.]+),([\d.]+),length\(uEye-sunLocation\)\)/, [close1, close2] = read(near);
  assert.deepEqual(volume.match(near).slice(1).map(Number), [close1, close2]);
  assert.ok(volume.includes(shader.match(/floatlayerScale.+?floatdensity\(.+?\)\{.+?\}/)[0]), 'Both programs share the gas and the threads');
  const [shell1, shell2] = read(/shell=1\.-smoothstep\(([\d.]+),([\d.]+),dot\(v,v\)\)/), [narrow] = read(/peak\(slope\*([\d.]+)\)/);
  const [raised, waved, tilted, frayed] = read(/slope=v\.y-([\d.]+)-([\d.]+)\*\(cloud\.b-\.5\)-([\d.]+)\*v\.z-([\d.]+)\*\(small\.a-\.5\)/);
  const [dense] = read(/tendrils=([\d.]+)\*wall\*strand/), [byCloud, byNoise, strandFloor] = read(/small\.r\+([\d.]+)\*clouds\.r\+([\d.]+)\*small\.g-([\d.]+)/);
  const [hole1, hole2] = read(/local=smoothstep\(([\d.]+),([\d.]+),/), [fade1, fade2] = read(/near=localGas\*\(1\.-smoothstep\(([\d.]+),([\d.]+),at\)\)/);
  assert.match(volume, RegExp(`localGas\\*\\(1\\.-smoothstep\\(\\${shader.match(/near=localGas\*\(1\.-smoothstep\(([\d.]+,[\d.]+),at/)[1].replace(',', ',\\')},at\\)\\)`));
  assert.deepEqual(read(/slope=([\d.]+)\*\(ray\.y-([\d.]+)\*ray\.z\),offset=([\d.]+)\*\(o\.y-([\d.]+)-([\d.]+)\*o\.z\)/), [narrow, tilted, narrow, raised, tilted]);
  assert.deepEqual(read(/smoothstep\(([\d.]+),([\d.]+),shell\)\)\*smoothstep\(([\d.]+),([\d.]+),shell\)/), [shell1, shell2, hole1, hole2]);
  assert.deepEqual(read(/reach=middle\*middle-dot\(o,o\)\+([\d.]+);/), [shell2]);
  const [margin] = read(/wall=\(vec2\(-([\d.]+),/), [ripple] = read(/y=offset\+slope\*from-([\d.]+)\*\(cloud\.b-\.5\)/), [parts] = read(/for\(inti=0;i<(\d)\;i\+\+\)\{floatfrom=/);
  assert.ok(Math.abs(ripple - narrow * waved) < .001);
  const [strandBase, strandRise, strandBend] = read(/usual=([\d.]+)\+cloud\.r\*\(([\d.]+)\+([\d.]+)\*cloud\.r\)/), [grain, richer] = read(/small=vec4\(([\d.]+)\+([\d.]+)\*localGas/);
  const [grainWeight] = read(/fine=\(small\.r-\.32\)\*([\d.]+)/);
  assert.match(shader, /floatdepth=0\.;if\(uStarDust>0\.\)\{/);
  assert.match(shader, /return([\d.]+)\*sum\*part;/);
  assert.equal(read(/return([\d.]+)\*sum\*part;/)[0], dense);
  assert.match(shader, /if\(abs\(slope\)<\.001\)slope=slope<0\.\?-\.001:\.001;/);
  assert.match(shader, /mix\(strand\(cloud,small\),usual,\.5\*near\)\*/);
  // The noise moves the wall by at most this much. The stretch that is read has to hold it with its flanks.
  assert.ok(margin > .5 * (ripple + narrow * frayed) + 1.5, `The wall is cut at ${margin}`);

  const { exp2, clamp, smooth } = {
    exp2: x => 2 ** x, clamp: (x, a, b) => Math.min(b, Math.max(a, x)),
    smooth: (a, b, x) => { const u = Math.min(1, Math.max(0, (x - a) / (b - a))); return u * u * (3 - 2 * u); }
  };
  const gas = y => peak * exp2(-fall * y * y), below = y => half * Math.sign(y) * Math.sqrt(1 - exp2(-steep * y * y));
  // The analytic column has to agree with the Gaussian it integrates.
  for (let y = 0, sum = 0; y < 3; y += .001) {
    assert.ok(Math.abs(below(y) - sum) < .012, `The integral of the gas layer is off at ${y}`);
    sum += .001 * gas(y + .0005);
  }

  const image = uLanes.value.image, mips = [{ n: image.width, d: Float32Array.from({ length: image.width ** 2 }, (_, i) => image.data[4 * i + 1] / 255) }];
  while (mips.at(-1).n > 16) {
    const { n, d } = mips.at(-1), m = n / 2;
    mips.push({ n: m, d: Float32Array.from({ length: m * m }, (_, i) => {
      const a = 2 * (Math.floor(i / m) * n + i % m);
      return (d[a] + d[a + 1] + d[a + n] + d[a + n + 1]) / 4;
    }) });
  }
  const lane = ([x, , z], lod) => {
    const read = ({ n, d }) => {
      const u = clamp((x * .5 + .5) * n - .5, 0, n - 1.001), v = clamp((z * .5 + .5) * n - .5, 0, n - 1.001);
      const i = Math.floor(u), j = Math.floor(v), a = u - i, b = v - j, k = j * n + i;
      return (d[k] * (1 - a) + d[k + 1] * a) * (1 - b) + (d[k + n] * (1 - a) + d[k + n + 1] * a) * b;
    };
    const l = Math.floor(lod), coarse = read(mips[l]);
    return lod > l ? coarse + (lod - l) * (read(mips[l + 1]) - coarse) : coarse;
  };
  const cube = uCloud.value.image, N = cube.width;
  const texture = place => {
    const at = place.map(v => (v - Math.floor(v)) * N - .5), out = [0, 0, 0, 0];
    for (let c = 0; c < 8; c++) {
      let weight = 1, index = 0;
      for (let k = 2; k >= 0; k--) {
        const i = Math.floor(at[k]), f = at[k] - i, up = c >> k & 1;
        weight *= up ? f : 1 - f;
        index = index * N + ((i + up) % N + N) % N;
      }
      for (let k = 0; k < 4; k++) out[k] += weight * cube.data[4 * index + k] / 255;
    }
    return out;
  };
  const cloud = ([x, y, z]) => texture([2.15 * x - 1.22 * z, 1.48 * x + 2.30 * z, 6.10 * y]);
  const wisps = ([x, y, z], c) => texture([39 * (x - z) + .48 * c[2], 56 * y - 5.2 * (x + z) + .48 * c[1], 7 * z + 3 * x + .48 * c[3]]);
  const flare = ([x, , z]) => 1 + .36 * smooth(.62, 1, Math.hypot(x, z));
  const reachAt = (r, start = onset) => thin + grow * clamp((r - start) / (1 - start), 0, 1);
  const height = p => (p[1] - warpHeight(p[0], p[2])) / flare(p);
  const density = (p, column, clouds, lod, noise = .32) => strength * lane(p, lod) * column * hole(p) * Math.max(floor, base + ridge * clouds[0] + puff * clouds[3] + (noise - .32) * grainWeight) ** 2;
  const plain = [.32, .5, .5, .5], sun = [.53, .0013, 0], fromSun = p => p.map((v, k) => v - sun[k]), sun2 = p => fromSun(p).reduce((sum, v) => sum + v * v, 0);
  const hole = p => smooth(hole1, hole2, sun2(p)), shell = p => 1 - smooth(shell1, shell2, sun2(p)), wallAt = y => 1 / (1 + y * y) ** 2;
  const strand = (clouds, small) => Math.max(0, small[0] + byCloud * clouds[0] + byNoise * small[1] - strandFloor) ** 2;
  const small = (p, clouds, share) => share > 0 ? wisps(p, clouds).map((v, k) => plain[k] + (v - plain[k]) * share) : plain;
  const [nudgeY, nudgeZ] = volume.match(/cloud\.y\+=([\d.]+)\*\(small\.y-\.5\);cloud\.z\+=([\d.]+)\*\(small\.a-\.5\)/)?.slice(1).map(Number) ?? [];
  assert.ok(nudgeY > 0 && nudgeZ > 0);
  // The layer and the local clouds depend on the eye, as the galaxy itself finds it.
  const camera = view(), seenFrom = eye => {
    camera.position.set(...eye);
    camera.updateMatrixWorld();
    galaxy.sample(0, camera);
    return { fit: outside + (scale - outside) * stars.material.uniforms.uInside.value, local: 1 - smooth(close1, close2, Math.sqrt(sun2(eye))) };
  };
  const path = (eye, star) => {
    const d = star.map((v, k) => v - eye[k]), dy = Math.abs(d[1]) < 1e-6 ? 1e-6 : d[1];
    const a = (-.2 - eye[1]) / dy, b = (.2 - eye[1]) / dy;
    return { lo: Math.max(0, Math.min(a, b)), hi: Math.min(1, Math.max(a, b)), length: Math.hypot(...d),
      across: Math.hypot(d[0], d[2]), at: s => eye.map((v, k) => v + d[k] * s) };
  };
  const exact = (eye, star, { fit, local } = seenFrom(eye)) => {
    const { lo, hi, length, at } = path(eye, star), depth = { gas: 0, threads: 0 };
    // Short steps where the threads are, longer ones behind them.
    const split = local > 0 ? clamp(fade2 / length, lo, hi) : lo;
    for (const [from, to, stride] of [[lo, split, .0004], [split, hi, .0012]]) {
      const n = Math.max(20, Math.ceil((to - from) * length / stride)), step = (to - from) / n;
      if (to > from) for (let i = 0; i < n; i++) {
        const s = from + step * (i + .5), p = at(s), y = fit * height(p), share = local * (1 - smooth(fade1, fade2, s * length));
        const inShell = share > 0 && sun2(p) < shell2;
        if (Math.abs(y) > 5 && !inShell || Math.hypot(p[0], p[2]) > 1) continue;
        const clouds = cloud(p), fine = small(p, clouds, share);
        clouds[1] += nudgeY * (fine[1] - .5);
        clouds[2] += nudgeZ * (fine[3] - .5);
        depth.gas += density(p, fit / scale * gas(y - wave * fit * (clouds[2] - .5) / flare(p)), clouds, 0, fine[0]) * step * length;
        if (!inShell) continue;
        const v = fromSun(p), slope = v[1] - raised - waved * (clouds[2] - .5) - tilted * v[2] - frayed * (fine[3] - .5);
        depth.threads += dense * share * shell(p) * wallAt(narrow * slope) * strand(clouds, fine) * hole(p) * step * length;
      }
    }
    return depth;
  };
  // The sightline through the wall of threads, in parts with the exact mean of its profile.
  const wallBelow = y => .5 * (y / (1 + y * y) + Math.atan(y));
  const threads = (eye, star, local) => {
    const o = fromSun(eye), d = star.map((v, k) => v - eye[k]), length = Math.hypot(...d), ray = d.map(v => v / length);
    const middle = -o.reduce((sum, v, k) => sum + v * ray[k], 0), square = middle * middle - sun2(eye) + shell2;
    if (!(local > 0 && square > 0)) return 0;
    let slope = narrow * (ray[1] - tilted * ray[2]);
    if (Math.abs(slope) < .001) slope = slope < 0 ? -.001 : .001;
    const offset = narrow * (o[1] - raised - tilted * o[2]), ends = [(-margin - offset) / slope, (margin - offset) / slope];
    const lo = Math.max(0, middle - Math.sqrt(square), Math.min(...ends)), hi = Math.min(length, fade2, middle + Math.sqrt(square), Math.max(...ends));
    if (hi <= lo) return 0;
    const part = (hi - lo) / parts, rise = slope * part;
    let sum = 0;
    for (let i = 0; i < parts; i++) {
      const from = lo + part * i, at = from + .5 * part, p = eye.map((v, k) => v + ray[k] * at), clouds = cloud(p), share = local * (1 - smooth(fade1, fade2, at));
      const y = offset + slope * from - ripple * (clouds[2] - .5), profile = Math.abs(rise) < .02 ? wallAt(y + .5 * rise) : (wallBelow(y + rise) - wallBelow(y)) / rise;
      const usual = strandBase + clouds[0] * (strandRise + strandBend * clouds[0]);
      sum += share * profile * (strand(clouds, small(p, clouds, share)) * (1 - .5 * share) + usual * .5 * share) * shell(p) * hole(p);
    }
    return dense * sum * part;
  };
  const above = amount => { const u = clamp(amount / half, -.9999, .9999); return Math.sign(u) * Math.sqrt(-Math.log2(1 - u * u) / steep); };
  const column = (eye, star, { fit, local }) => {
    const { length, across: way, at } = path(eye, star), dy = Math.abs(star[1] - eye[1]) < 1e-6 ? 1e-6 : star[1] - eye[1];
    const inside = half => [(-half - eye[1]) / dy, (half - eye[1]) / dy], flat2 = Math.max(1e-9, way * way);
    const middle = -(eye[0] * (star[0] - eye[0]) + eye[2] * (star[2] - eye[2])) / flat2;
    const reach = Math.sqrt(Math.max(0, middle * middle - (eye[0] ** 2 + eye[2] ** 2 - 1) / flat2));
    let lo = Math.max(0, Math.min(...inside(slab)), middle - reach), hi = Math.min(1, Math.max(...inside(slab)), middle + reach);
    if (hi <= lo) return 0;
    const thinner = inside(reachAt(Math.max(...[lo, hi].map(at).map(p => Math.hypot(p[0], p[2])))));
    lo = Math.max(lo, Math.min(...thinner));
    hi = Math.min(hi, Math.max(...thinner));
    if (hi <= lo) return 0;
    const reached = (hi - lo) * Math.sqrt(flat2), pieces = reached < short ? 1 : most, piece = (hi - lo) / pieces;
    const across = Math.max(1e-6, reached / pieces), last = fit * height(at(hi)), parts = [];
    let y = fit * height(at(lo)), total = 0;
    const spread = 1 / Math.sqrt(1 + wide * (fit / scale) ** 2 * (1 - Math.min(1, (cloudSize * Math.max(1, Math.abs(last - y) / pieces) / across) ** 2)));
    for (let k = 0; k < pieces; k++) {
      let next = k < pieces - 1 ? fit * height(at(lo + piece * (k + 1))) : last;
      if (Math.abs(next - y) < flat) next = y + flat;
      const rise = next - y, start = below(y * spread);
      parts.push({ k, y, rise, offset: start - total * rise, before: total });
      total += Math.max(0, (below(next * spread) - start) / rise);
      y = next;
    }
    const amount = total * piece * length * fit / scale;
    if (amount < least) return 0;
    const middles = [1, 3, 5].map(n => {
      const share = total * n / 6, { k, y, rise, offset } = parts.findLast(part => part.before <= share);
      const within = clamp((above(offset + share * rise) / spread - y) / rise, 0, 1);
      return { at: k + within, height: y + rise * within };
    });
    const [a, b, c] = middles.map(m => m.at);
    return [b - a, (c - a) / 2, c - b].reduce((sum, gap, i) => {
      const size = Math.max(1e-6, gap * across), p = at(lo + piece * middles[i].at), sharp = Math.min(1, cloudSize / size);
      const clouds = cloud(p).map((v, k) => haze[k] + (v - haze[k]) * sharp), lift = wave * fit * (clouds[2] - .5) / flare(p);
      const shifted = Math.min(highest, exp2(bend * lift * (tilt * middles[i].height - own * lift)));
      const noise = grain + richer * local * (1 - smooth(fade1, fade2, (lo + piece * middles[i].at) * length));
      return sum + density(p, shifted, clouds, clamp(Math.log2(Math.max(1, size * image.width * fine)), 0, 4), noise);
    }, 0) * amount / 3;
  };

  // The slabs that bound the search hold all of the gas, up to a thousandth of its peak.
  assert.equal(slab, top);
  for (const start of [0, .3, onset, .9]) for (let r = .02; r <= 1; r += .01) for (let a = 0; a < 2 * Math.PI; a += .04) {
    const p = [r * Math.cos(a), 0, r * Math.sin(a)], gasTop = Math.abs(warpHeight(p[0], p[2], start)) + (2.03 + .5 * wave * scale / flare(p)) * flare(p) / scale;
    assert.ok(gasTop < reachAt(r, start) && reachAt(r, start) <= slab + 1e-9, `Gas lies outside the slab at ${r}, ${a} with a warp from ${start}`);
  }

  const { array } = stars.geometry.attributes.position, total = array.length / 3;
  const green = (eye, star) => {
    const from = seenFrom(eye), depth = exact(eye, star, from), wall = threads(eye, star, from.local), truth = exp2(-1.48 * (depth.gas + depth.threads));
    const alone = exp2(-1.48 * depth.threads);
    return { truth, error: exp2(-1.48 * (column(eye, star, from) + wall)) - truth, threads: { truth: alone, error: exp2(-1.48 * wall) - alone } };
  };
  const measure = rows => ({
    rms: Math.sqrt(rows.reduce((s, r) => s + r.error ** 2, 0) / rows.length),
    mean: rows.reduce((s, r) => s + r.error, 0) / rows.length,
    worst: Math.max(...rows.map(r => r.error)),
    leaks: rows.filter(r => r.error > .3).length / rows.length,
    astray: rows.filter(r => Math.abs(r.error) > .3).length / rows.length
  });
  const starAt = i => [array[3 * i], array[3 * i + 1], array[3 * i + 2]];
  // Eye position, allowed root mean square error of the green transmission. Four evenly
  // spaced samples miss the layer and reach .19 from the north and .52 at a grazing angle.
  const views = { north: [[.025, 2.24, .19], .02], south: [[.1, -2.1, .3], .02], inclined: [[.62, 1.18, 1.48], .03],
    low: [[1.5, .57, 1.53], .07], grazing: [[1.75, .26, .9], .09], bar: [[.33, .29, .28], .04] };
  for (const [name, [eye, limit]] of Object.entries(views)) {
    const rows = [];
    for (let i = 5; i < total; i += 397) rows.push(green(eye, starAt(i)));
    const { rms, mean, worst } = measure(rows);
    t.diagnostic(`${name}: rms ${rms.toFixed(3)}, mean ${mean.toFixed(3)}, worst ${worst.toFixed(2)}`);
    assert.ok(rows.filter(r => r.truth < .5).length > 7, `Too few stars behind the dust from ${name}`);
    assert.ok(worst < (limit < .05 ? .25 : .5), `A star shines through the dust from ${name} by ${worst}`);
    assert.ok(rms < limit, `${name} deviates by ${rms}`);
    assert.ok(Math.abs(mean) < .6 * limit, `${name} is off by ${mean} on average`);
  }

  // This sightline crosses the warped midplane twice within a third of its length.
  const twice = green([2.4, 0, 0], [.5012, .0107, .3158]);
  assert.ok(twice.truth < .25 && twice.error < .1, `Two crossings let ${twice.truth + twice.error} through instead of ${twice.truth}`);

  // Any eye near the plane and any star. Radius, height, allowed rms and share off by more than .3 either way.
  // Three places cannot follow a sightline that skims the layer for half the disc, so single rays may fail.
  let seed = 90210;
  const random = () => (seed = seed * 48271 % 2147483647) / 2147483647;
  const rings = { 'edge-on': [1.2, 3.4, .06, .13, .055], shallow: [1.2, 3.4, .35, .12, .04], inside: [.1, 1, .03, .11, .045], above: [.1, 1, .2, .08, .015] };
  for (const [name, [near, far, lift, limit, share]] of Object.entries(rings)) {
    const rows = Array.from({ length: 400 }, () => {
      const angle = 2 * Math.PI * random(), r = near + (far - near) * random();
      return green([r * Math.cos(angle), lift * (2 * random() - 1), r * Math.sin(angle)], starAt(Math.floor(random() * total)));
    });
    const { rms, mean, worst, leaks, astray } = measure(rows);
    t.diagnostic(`random ${name}: rms ${rms.toFixed(3)}, mean ${mean.toFixed(3)}, worst ${worst.toFixed(2)}, off by .3 ${(100 * astray).toFixed(1)} %, too bright by .3 ${(100 * leaks).toFixed(1)} %`);
    assert.ok(rms < limit, `Random ${name} views deviate by ${rms}`);
    assert.ok(Math.abs(mean) < .03, `Random ${name} views are off by ${mean} on average`);
    assert.ok(astray < share, `${astray} of the stars are off by more than .3 from random ${name} views`);
    assert.ok(leaks < .03, `${leaks} of the stars shine through the dust from random ${name} views`);
  }

  // Threads near the Sun dim the stars behind them by as much as the same light in the volume. A sightline can
  // lie in their wall with hardly any gas around it, or cross it for a hundredth of its length.
  const along = green([.53, .012, .08], [.53, .011, .12]), across = green([.53, .0013, 0], [-.07, .0013, 0]);
  assert.ok(along.truth < .7 && Math.abs(along.error) < .2, `A star behind the wall of threads shines with ${along.truth + along.error} instead of ${along.truth}`);
  assert.ok(across.threads.truth < .05 && across.threads.error < .15);
  // The stretch that is read ends beside the wall. An eye that crosses this edge sees no star jump.
  let jump = 0;
  const [blue] = read(/reddening=vec3\(1\.,1\.48,([\d.]+)\)/);
  for (let i = 0; i < 400; i++) {
    const turn = 2 * Math.PI * random(), z = .14 * (random() - .5), x = sun[0] + .14 * (random() - .5), side = i % 2 ? 1 : -1;
    // Along the wall the slope is held at .001, so the edge itself is a ramp .00023 wide.
    const [inside, outside] = [margin - 1e-3, margin + 1e-3].map(edge => {
      const eye = [x, sun[1] + raised + tilted * (z - sun[2]) + side * edge / narrow, z];
      const ray = [Math.cos(turn), tilted * Math.sin(turn), Math.sin(turn)];
      return threads(eye, eye.map((v, k) => v + .3 * ray[k]), seenFrom(eye).local);
    });
    assert.equal(outside, 0);
    jump = Math.max(jump, Math.abs(exp2(-blue * inside) - exp2(-blue * outside)));
  }
  t.diagnostic(`crossing the edge of the wall: largest step ${jump.toFixed(3)}`);
  // In blue, the most reddened light, for a view that runs exactly along the wall.
  assert.ok(jump < .07, `A star jumps by ${jump} at the edge of the wall`);
  const locals = total - 5 * 2800;
  for (const [name, width, lift, first, limit, alone, share = .4] of [['Sun', 0, 0, 0, .06, .16], ['Sun, stars close by', 0, 0, locals, .13, .18], ['around the Sun', .1, .03, 0, .12, .15], ['around the Sun, stars close by', .1, .03, locals, .13, .19], ['beside the Sun', .24, .01, 0, .12, .15, .3]]) {
    const rows = Array.from({ length: 400 }, () => {
      const angle = 2 * Math.PI * random(), r = width * Math.sqrt(random());
      return green([sun[0] + r * Math.cos(angle), sun[1] + lift * (2 * random() - 1), r * Math.sin(angle)], starAt(first + Math.floor(random() * (first ? 5600 : total))));
    });
    const both = measure(rows), wall = measure(rows.map(r => r.threads)), hidden = rows.filter(r => r.threads.truth < .9).length / rows.length;
    t.diagnostic(`${name}: rms ${both.rms.toFixed(3)}, mean ${both.mean.toFixed(3)}, worst ${both.worst.toFixed(2)}, off by .3 ${(100 * both.astray).toFixed(1)} %, threads alone rms ${wall.rms.toFixed(3)}, mean ${wall.mean.toFixed(3)}, dimmed by them ${(100 * hidden).toFixed(0)} %`);
    assert.ok(hidden > share, `Hardly any star lies behind the threads from ${name}`);
    assert.ok(both.rms < limit, `${name} deviates by ${both.rms}`);
    assert.ok(Math.abs(both.mean) < .04, `${name} is off by ${both.mean} on average`);
    assert.ok(wall.rms < alone && Math.abs(wall.mean) < .06, `The threads deviate by ${wall.rms}, ${wall.mean} on average, from ${name}`);
  }
});

test('the stars lie in memory next to their neighbours in the disc', t => {
  const galaxy = buildGalaxy({ lean: true });
  t.after(() => galaxy.dispose());
  const { array } = galaxy.stars.geometry.attributes.position;
  let step = 0, farthest = 0;
  for (let i = 1; i < 42000; i++) step += Math.hypot(array[3 * i] - array[3 * i - 3], array[3 * i + 2] - array[3 * i - 1]);
  for (let i = 0; i < array.length; i += 3) farthest = Math.max(farthest, Math.hypot(array[i], array[i + 1], array[i + 2]));
  assert.ok(step / 42000 < .05, `The mean step is ${step / 42000}`);
  // Everything stays inside the sphere that culling assumes.
  assert.ok(farthest > 1 && farthest < 1.18, `The farthest star is at ${farthest}`);
});

test('invalid seeds, warps, atlases and stellar profiles fail before generation', () => {
  for (const seed of [0.2, NaN, Number.MAX_SAFE_INTEGER + 1]) {
    assert.throws(() => buildGalaxy({ seed }), RangeError);
    assert.throws(() => buildStellarDisc({ ...atlas, seed }), RangeError);
  }
  for (const warpOnset of [-0.01, 0.91, Infinity, '0.5']) {
    assert.throws(() => buildGalaxy({ warpOnset }), RangeError);
  }
  assert.throws(() => buildStellarDisc(), RangeError);
  for (const invalid of [
    { pixels: new Float32Array(64) }, { pixels: atlas.pixels.slice(1) }, { size: 3 },
    { count: -1 }, { count: 250001 }, { count: 2.5 }, { samples: 11 }, { samples: 43 },
    { height: NaN }, { height: 0.31 }, { bend: -0.26 }, { bulge: 4.1 },
    { tint: [1, 1] }, { tint: [1, -1, 1] }, { tint: [0, 0, NaN] }
  ]) assert.throws(() => buildStellarDisc({ ...atlas, ...invalid }), RangeError);
});

test('neighbouring discs keep deterministic packed positions, local eye coordinates and shared light', t => {
  const create = (seed, count = 64) => {
    const disc = buildStellarDisc({ ...atlas, seed, count, samples: 42 });
    t.after(() => disc.dispose());
    return disc;
  };
  const disc = create(123), repeat = create(123), other = create(124), empty = create(123, 0);
  const { root, volume, stars } = disc;
  const { position, aStar } = stars.geometry.attributes;
  assert.deepEqual(position.array, repeat.stars.geometry.attributes.position.array);
  assert.deepEqual(aStar.array, repeat.stars.geometry.attributes.aStar.array);
  assert.notDeepEqual(position.array, other.stars.geometry.attributes.position.array);
  assert.ok(position.normalized && position.array instanceof Int16Array);
  assert.ok(aStar.normalized && aStar.array instanceof Uint8Array);
  assert.equal(disc.pointBytes, position.array.byteLength + aStar.array.byteLength);
  assert.equal(disc.pointBytes, 64 * 8);
  assert.equal(disc.atlasBytes, atlas.pixels.byteLength);
  const { uDisc, uEye, uLight } = volume.material.uniforms;
  assert.equal(uDisc.value.image.data, atlas.pixels);
  assert.equal(stars.material.uniforms.uLight, uLight);
  const parent = new Group();
  parent.position.set(1, 2, 3);
  parent.add(root);
  root.scale.setScalar(2);
  root.rotation.y = Math.PI / 2;
  const eye = new Vector3(9, 2, 3);
  disc.sample(eye, 400, 1.25);
  close(uEye.value.distanceTo(new Vector3(0, 0, 4)), 0);
  assert.deepEqual(eye.toArray(), [9, 2, 3]);
  assert.deepEqual([...uLight.value], [1, 100, 4, 42]);
  assert.ok(root.visible && stars.visible);
  disc.sample(eye, 44);
  assert.ok(root.visible && !stars.visible);
  other.sample(new Vector3(0, 0, 4), 48);
  assert.equal(other.stars.visible, false);
  disc.sample(eye, 400, -1);
  assert.equal(root.visible, false);
  empty.sample(eye, 400);
  assert.equal(empty.stars.visible, false);
  assert.equal(empty.pointBytes, 0);
  for (const args of [[0], [Infinity], [12, NaN]]) {
    assert.throws(() => disc.sample(eye, ...args), RangeError);
  }
  const released = watchDisposal(uDisc.value, volume.geometry, volume.material, stars.geometry, stars.material);
  disc.dispose();
  disc.dispose();
  disc.sample(eye, 400);
  assert.equal(root.parent, null);
  assert.equal(root.children.length, 0);
  assert.equal(root.visible, false);
  released();
});

function view(x = 0, y = 0, z = 4, aspect = 16 / 9) {
  const camera = new PerspectiveCamera(55, aspect, 0.01, 100);
  camera.position.set(x, y, z);
  return camera;
}

// Model only the renderer state borrowed by the single offscreen pass.
function rendererDouble() {
  const previous = {};
  let target = previous, face = 3, mip = 2;
  return {
    domElement: new EventTarget(),
    capabilities: { maxTextureSize: 4096 },
    extensions: { has: name => name === 'EXT_color_buffer_half_float' },
    autoClear: true,
    xr: { enabled: true },
    shadowMap: { autoUpdate: true, needsUpdate: true },
    passes: [],
    getRenderTarget: () => target,
    getActiveCubeFace: () => face,
    getActiveMipmapLevel: () => mip,
    setRenderTarget(next, side = 0, level = 0) {
      target = next;
      face = side;
      mip = level;
    },
    render(proxy, camera) {
      assert.notEqual(target, previous);
      assert.equal(this.autoClear, false);
      assert.equal(this.xr.enabled, false);
      assert.deepEqual(this.shadowMap, { autoUpdate: false, needsUpdate: false });
      this.passes.push({ target, proxy, camera });
      if (this.fail) throw new Error('Simulated draw failure');
    },
    checkRestored() {
      assert.equal(target, previous);
      assert.equal(face, 3);
      assert.equal(mip, 2);
      assert.equal(this.autoClear, true);
      assert.equal(this.xr.enabled, true);
      assert.deepEqual(this.shadowMap, { autoUpdate: true, needsUpdate: true });
    }
  };
}

function checkRectangle(galaxy, pass) {
  const { camera, target } = pass;
  const { width, height, areaFraction, targetBytes } = galaxy.report();
  assert.equal(width, target.width);
  assert.equal(height, target.height);
  assert.equal(targetBytes, width * height * 8);
  const a = galaxy.volume.material.uniforms.uArea.value;
  close(areaFraction, a.z * a.w);
  const left = Math.round(a.x * width), right = Math.round((a.x + a.z) * width);
  const bottom = Math.round(a.y * height), top = Math.round((a.y + a.w) * height);
  assert.ok(left >= 0 && right <= width && right > left);
  assert.ok(bottom >= 0 && top <= height && top > bottom);
  const x = Math.max(0, left - 1), y = Math.max(0, bottom - 1);
  const w = Math.min(width, right + 1) - x, h = Math.min(height, top + 1) - y;
  assert.deepEqual(target.scissor.toArray(), [x, y, w, h]);
  assert.equal(target.scissorTest, w < width || h < height);
  const matrix = new Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)
    .multiply(galaxy.volume.matrixWorld);
  const p = new Vector4();
  let visible = 0;
  const rim = Number(pass.proxy.material.fragmentShader.match(/#define OUTER_RIM ([\d.]+)/)[1]);
  assert.ok(rim > 1);
  for (const [altitude, radius] of [[-.41, 1], [-.21, 1], [0, 1], [.21, 1], [.41, 1], [-.1, rim], [.1, rim]]) {
    for (let i = 0; i < 128; i++) {
      const angle = i * Math.PI / 64;
      p.set(radius * Math.cos(angle), altitude, radius * Math.sin(angle), 1).applyMatrix4(matrix);
      if (p.w <= 0 || Math.max(Math.abs(p.x), Math.abs(p.y)) > p.w) continue;
      const u = (p.x / p.w + 1) * width / 2, v = (p.y / p.w + 1) * height / 2;
      assert.ok(u >= left && u <= right && v >= bottom && v <= top);
      visible++;
    }
  }
  assert.ok(visible > 0);
}

// Bake one small field for all the renderer checks. Every case gets a new canvas.
test('warped Milky Way', async t => {
  const scene = new Group();
  const galaxy = buildGalaxy({ scene, seed: -42, lean: true, warpOnset: 0.73 });
  t.after(() => galaxy.dispose());
  const { root, volume, stars, sun, sample, prepare, report } = galaxy;
  const surface = volume.material;
  const { uLanes, uCloud, uWarpOnset, uEye, uNear, uInside } = surface.uniforms;

  await t.test('the atlas gathers young and older stars on the fitted arms, closes in azimuth and ends softly', () => {
    const { data, width: n } = uLanes.value.image;
    const texel = v => Math.floor((v * .5 + .5) * n);
    const at = (r, angle, channel) => data[4 * (texel(r * Math.sin(angle)) * n + texel(r * Math.cos(angle))) + channel];
    const ring = (r, channel) => {
      let sum = 0;
      for (let i = 0; i < 360; i++) sum += at(r, i * Math.PI / 180, channel);
      return sum / 360;
    };
    for (const arm of ARM_FITS) for (const channel of [0, 3]) {
      let ridge = 0, mean = 0;
      for (let beta = Math.max(arm.lo, -20); beta <= arm.hi; beta++) {
        const r = armRadiusKpc(arm, beta) / KPC_PER_UNIT;
        ridge += at(r, beta * Math.PI / 180, channel);
        mean += ring(r, channel);
      }
      assert.ok(ridge > 1.03 * mean, `${arm.name} does not stand out in channel ${channel}`);
    }
    // Azimuth jumps from pi to -pi between these two rows.
    const row = n / 2, value = (y, x, channel) => data[4 * (y * n + x) + channel];
    let seam = 0, beside = 0;
    for (let x = Math.floor(.08 * n); x < .36 * n; x++) for (let channel = 0; channel < 4; channel++) {
      seam += Math.abs(value(row, x, channel) - value(row - 1, x, channel));
      beside += Math.abs(value(row + 1, x, channel) - value(row, x, channel));
    }
    assert.ok(seam < 1.4 * beside);
    for (let channel = 0; channel < 4; channel++) assert.ok(ring(.985, channel) < 5);
  });

  await t.test('both layers use the same local coordinates, warp and textures', () => {
    assert.equal(root.parent, scene);
    assert.equal(root, galaxy.group);
    assert.deepEqual(sun.toArray(), [0.53, 0.0013, 0]);
    assert.equal(uWarpOnset.value, 0.73);
    for (const key of ['uEye', 'uLanes', 'uCloud', 'uWarpOnset']) {
      assert.equal(stars.material.uniforms[key], surface.uniforms[key]);
    }
    const r = report();
    assert.equal(r.seed, -42);
    assert.equal(r.lean, true);
    assert.equal(r.stars, stars.geometry.attributes.position.count);
    assert.equal(r.pointBytes, r.stars * 16);
    assert.equal(r.atlasBytes, uLanes.value.image.data.byteLength);
    assert.equal(r.cloudBytes, uCloud.value.image.data.byteLength);
    assert.deepEqual([r.width, r.height, r.targetBytes], [0, 0, 0]);
  });

  await t.test('invalid cameras, gains, quality and dimensions never start a pass', () => {
    const renderer = rendererDouble(), camera = view(), flat = new OrthographicCamera();
    assert.throws(() => sample(NaN, camera), TypeError);
    assert.throws(() => sample(0, flat), TypeError);
    assert.throws(() => prepare(renderer, flat, 320, 180), TypeError);
    for (const options of [{ quality: 0.2 }, { quality: 1.6 }, { volume: -1 }, { stars: 2 }, { opacity: NaN }]) {
      assert.throws(() => sample(0, camera, options), RangeError);
    }
    for (const args of [[0, 1], [1, 0], [1.5, 1], [1, 1, NaN], [1, 1, 0.24], [1, 1, 1.01]]) {
      assert.throws(() => prepare(renderer, camera, ...args), RangeError);
    }
    assert.equal(renderer.passes.length, 0);
    assert.equal(report().targetBytes, 0);
  });

  await t.test('only an active integration requires a perspective camera', () => {
    const renderer = rendererDouble(), camera = view(), flat = new OrthographicCamera();
    const draw = (eye, scale) => prepare(renderer, eye, 320, 180, scale);
    sample(0, camera);
    assert.equal(draw(flat, 1), false);
    assert.equal(draw(null, 1), false);
    assert.throws(() => draw(flat), TypeError);
    assert.throws(() => draw(null), TypeError);
    for (const layer of [root, volume]) {
      layer.visible = false;
      try {
        assert.equal(draw(flat), false);
        assert.equal(draw(null), false);
        assert.throws(() => draw(flat, 0), RangeError);
        assert.throws(() => prepare(renderer, flat, 0, 180, 1), RangeError);
      } finally {
        layer.visible = true;
      }
    }
    sample(0, camera, { volume: 0 });
    assert.equal(draw(flat), false);
    assert.ok(stars.visible && !volume.visible);
    sample(0, camera);
    assert.throws(() => draw(flat), TypeError);
    assert.equal(volume.material, surface);
    assert.equal(report().targetBytes, 0);
    assert.equal(renderer.passes.length, 0);
    renderer.checkRestored();
  });

  await t.test('full resolution refreshes culling after a camera turn without a new sample', () => {
    const renderer = rendererDouble(), camera = view();
    sample(0, camera);
    camera.lookAt(0, 0, 6);
    assert.equal(prepare(renderer, camera, 320, 180, 1), false);
    assert.ok(report().culled && !volume.visible && !stars.visible);
    assert.equal(prepare(renderer, new OrthographicCamera(), 320, 180), false);
    camera.lookAt(0, 0, 0);
    assert.equal(prepare(renderer, camera, 320, 180, 1), false);
    assert.ok(!report().culled && volume.visible && stars.visible && galaxy.marched);
    assert.equal(renderer.passes.length, 0);
    assert.equal(report().targetBytes, 0);
  });

  await t.test('reported integration budgets respect the shader bounds at both quality limits', () => {
    for (const quality of [0.25, 1.5]) {
      sample(0, view(), { quality });
      const { minSamples, maxSamples } = report();
      assert.ok(minSamples >= 10 && minSamples <= maxSamples && maxSamples <= 52);
    }
  });

  await t.test('full resolution and unsupported targets use the main pass without allocating a target', () => {
    const renderer = rendererDouble(), camera = view();
    sample(1, camera);
    assert.equal(prepare(renderer, camera, 320, 180, 1), false);
    assert.equal(galaxy.marched, true);
    renderer.capabilities.maxTextureSize = 128;
    assert.equal(prepare(renderer, camera, 320, 180), false);
    renderer.capabilities.maxTextureSize = 4096;
    renderer.extensions.has = () => false;
    assert.equal(prepare(renderer, camera, 320, 180), false);
    assert.equal(volume.material, surface);
    assert.equal(report().marched, true);
    assert.equal(report().prepared, false);
    assert.equal(report().targetBytes, 0);
    assert.equal(renderer.passes.length, 0);
    renderer.checkRestored();
  });

  await t.test('reuse tracks volume inputs and ignores time and independent point brightness', () => {
    const renderer = rendererDouble(), camera = view();
    const draw = (reuse = true) => prepare(renderer, camera, 901, 501, 0.625, reuse);
    sample(2, camera);
    assert.equal(draw(), true);
    assert.equal(galaxy.marched, true);
    assert.equal(report().draws, 3);
    assert.deepEqual([report().width, report().height], [564, 314]);
    const present = volume.material;
    sample(3, camera, { stars: 0 });
    assert.equal(draw(), true);
    assert.ok(galaxy.reused && galaxy.resting && !galaxy.marched);
    assert.equal(volume.material, present);
    assert.equal(report().draws, 1);
    assert.equal(report().time, 3);
    assert.equal(renderer.passes.length, 1);
    assert.equal(draw(false), true);
    assert.ok(!galaxy.reused && galaxy.marched);
    assert.equal(renderer.passes.length, 2);
    for (const mutate of [
      () => sample(4, camera, { quality: 0.75 }),
      () => sample(5, camera, { quality: 0.75, volume: 0.5 }),
      () => { camera.fov += 1; camera.updateProjectionMatrix(); },
      () => { camera.position.x += 1e-8; },
      () => { surface.needsUpdate = true; },
      () => { uLanes.value.needsUpdate = true; },
      () => { uCloud.value.needsUpdate = true; },
      () => { renderer.passes[0].proxy.material.needsUpdate = true; }
    ]) {
      mutate();
      const before = renderer.passes.length;
      assert.equal(draw(), true);
      assert.ok(galaxy.marched && !galaxy.reused);
      assert.equal(draw(), true);
      assert.ok(!galaxy.marched && galaxy.reused);
      assert.equal(renderer.passes.length, before + 1);
    }
    renderer.checkRestored();
  });

  await t.test('the rectangle retains the warped rim, one guard texel and an uncropped reference', () => {
    const renderer = rendererDouble(), camera = view();
    const draw = (crop = true) => prepare(renderer, camera, 901, 501, 0.5, true, crop);
    sample(6, camera);
    assert.equal(draw(), true);
    assert.ok(report().areaFraction > 0 && report().areaFraction < 1);
    checkRectangle(galaxy, renderer.passes.at(-1));
    assert.equal(draw(false), true);
    assert.ok(galaxy.marched && !galaxy.reused);
    assert.equal(report().areaFraction, 1);
    checkRectangle(galaxy, renderer.passes.at(-1));
    assert.equal(draw(), true);
    assert.ok(galaxy.marched && !galaxy.reused);
    assert.equal(renderer.passes.length, 3);
    const portrait = view(1.45, 0.3, 4, 501 / 901);
    root.rotation.set(0.23, -0.57, 0.41);
    try {
      sample(7, portrait);
      assert.equal(prepare(renderer, portrait, 501, 901, 0.5), true);
      assert.deepEqual([report().width, report().height], [251, 451]);
      assert.equal(volume.material.uniforms.uArea.value.x, 0);
      checkRectangle(galaxy, renderer.passes.at(-1));
    } finally {
      root.rotation.set(0, 0, 0);
    }
    camera.position.copy(sun);
    sample(8, camera);
    assert.equal(draw(), true);
    assert.equal(report().areaFraction, 1);
    assert.equal(renderer.passes.at(-1).target.scissorTest, false);
    close(report().distanceToSun, 0);
  });

  await t.test('an offset projection respects the pinned depth and an empty volume preserves the point layer', () => {
    const renderer = rendererDouble(), camera = view(0, 0, 6);
    for (const [near, far] of [[8, 10], [0.01, 1]]) {
      camera.near = near;
      camera.far = far;
      camera.setViewOffset(1440, 900, 380, 40, 820, 720);
      sample(8, camera);
      assert.equal(prepare(renderer, camera, 820, 720), true);
      assert.ok(!report().culled && galaxy.marched);
      checkRectangle(galaxy, renderer.passes.at(-1));
    }
    // The projected outskirts have just left the frame. The wider stellar bound still overlaps.
    const edge = view(3.47, 0, 4, 1);
    sample(8, edge);
    assert.equal(prepare(renderer, edge, 640, 640), false);
    assert.ok(!volume.visible && stars.visible && !galaxy.marched);
    assert.equal(report().draws, 1);
    assert.equal(renderer.passes.length, 2);
    sample(8, edge, { stars: 0 });
    assert.equal(prepare(renderer, edge, 640, 640), false);
    assert.ok(report().culled);
    assert.equal(report().draws, 0);
    assert.equal(renderer.passes.length, 2);
  });

  await t.test('visibility follows camera and parent changes between sampling and preparation', () => {
    const renderer = rendererDouble(), camera = view();
    const rig = new Group();
    rig.add(camera);
    const draw = () => prepare(renderer, camera, 640, 360);
    camera.lookAt(0, 0, 6);
    sample(9, camera);
    assert.ok(report().culled && !volume.visible && !stars.visible);
    assert.equal(draw(), false);
    assert.equal(report().draws, 0);
    assert.equal(report().areaFraction, 0);
    assert.ok(!galaxy.marched && !galaxy.reused);
    assert.equal(renderer.passes.length, 0);
    camera.lookAt(0, 0, 0);
    assert.equal(draw(), true);
    assert.ok(!report().culled && volume.visible && stars.visible);
    rig.position.z = 30;
    assert.equal(draw(), true);
    assert.ok(volume.visible && !stars.visible);
    close(uEye.value.z, 34);
    close(report().distanceToSun, new Vector3(0, 0, 34).distanceTo(sun));
    rig.position.z = 0;
    scene.position.set(-sun.x, -sun.y, 4);
    try {
      assert.equal(draw(), true);
      close(uEye.value.distanceTo(sun), 0);
      assert.equal(uNear.value, 1);
      assert.equal(uInside.value, 1);
      assert.ok(stars.visible);
    } finally {
      scene.position.set(0, 0, 0);
    }
    camera.position.x = 50;
    assert.equal(draw(), false);
    assert.ok(report().culled && !volume.visible && !stars.visible);
    assert.equal(prepare(renderer, camera, 640, 360, 0.5, true, false), true);
    assert.equal(report().areaFraction, 1);
    assert.equal(report().culled, false);
    camera.position.x = 0;
    sample(10, camera, { volume: 0 });
    assert.equal(draw(), false);
    assert.ok(!volume.visible && stars.visible);
    assert.equal(report().draws, 1);
    root.visible = false;
    try {
      sample(11, camera);
      assert.equal(draw(), false);
      assert.equal(report().draws, 0);
      assert.equal(report().areaFraction, 0);
    } finally {
      root.visible = true;
    }
  });

  await t.test('a hidden volume stays off until the client restores it or samples again', () => {
    const renderer = rendererDouble(), camera = view();
    const draw = () => prepare(renderer, camera, 320, 180);
    sample(0, camera);
    volume.visible = false;
    assert.equal(draw(), false);
    assert.ok(!volume.visible && stars.visible && !galaxy.marched);
    camera.lookAt(0, 0, 6);
    assert.equal(draw(), false);
    assert.ok(report().culled && !stars.visible);
    camera.lookAt(0, 0, 0);
    assert.equal(draw(), false);
    assert.ok(!volume.visible && stars.visible && !galaxy.reused);
    assert.equal(renderer.passes.length, 0);
    volume.visible = true;
    assert.equal(draw(), true);
    volume.visible = false;
    sample(1, camera);
    assert.equal(draw(), true);

    stars.visible = false;
    assert.equal(draw(), true);
    assert.ok(volume.visible && !stars.visible);
    camera.lookAt(0, 0, 6);
    assert.equal(draw(), false);
    camera.lookAt(0, 0, 0);
    assert.equal(draw(), true);
    assert.ok(volume.visible && !stars.visible);
    sample(1, camera);
    assert.equal(draw(), true);
    assert.ok(stars.visible);

    // Empty scissor, but the wider stellar bound still touches the view.
    const edge = view(3.47, 0, 4, 1);
    sample(2, edge);
    assert.equal(prepare(renderer, edge, 640, 640), false);
    assert.ok(!volume.visible && stars.visible && !report().culled);
    edge.position.x = 0;
    assert.equal(prepare(renderer, edge, 640, 640), true);
    assert.ok(volume.visible && stars.visible);
    renderer.checkRestored();
  });

  await t.test('a failed pass restores the renderer and cannot be reused after recovery', () => {
    const renderer = rendererDouble(), camera = view();
    const draw = (reuse = true) => prepare(renderer, camera, 640, 360, 0.5, reuse);
    sample(12, camera);
    assert.ok(draw());
    renderer.fail = true;
    assert.throws(() => draw(false), /Simulated draw failure/);
    renderer.checkRestored();
    assert.equal(volume.material, surface);
    assert.ok(!galaxy.marched && !galaxy.reused);
    renderer.fail = false;
    assert.ok(draw() && galaxy.marched);
    assert.ok(draw() && galaxy.reused);
    const previous = renderer.domElement;
    previous.dispatchEvent(new Event('webglcontextrestored'));
    assert.ok(draw() && galaxy.marched);
    renderer.domElement = new EventTarget();
    assert.ok(draw() && galaxy.marched);
    assert.equal(getEventListeners(previous, 'webglcontextrestored').length, 0);
    assert.equal(getEventListeners(renderer.domElement, 'webglcontextrestored').length, 1);
    assert.ok(draw() && galaxy.reused);
    renderer.checkRestored();
  });

  await t.test('disposal releases each object once and detaches the context listener', () => {
    const renderer = rendererDouble(), camera = view();
    sample(13, camera);
    assert.ok(prepare(renderer, camera, 640, 360));
    const { target, proxy } = renderer.passes[0];
    const released = watchDisposal(target, proxy.material, volume.material, surface,
      volume.geometry, stars.geometry, stars.material, uCloud.value, uLanes.value);
    galaxy.dispose();
    galaxy.dispose();
    sample(14, camera);
    assert.equal(prepare(renderer, camera, 640, 360), false);
    assert.equal(getEventListeners(renderer.domElement, 'webglcontextrestored').length, 0);
    assert.equal(root.parent, null);
    assert.equal(root.children.length, 0);
    const r = report();
    assert.ok(r.closed && !r.prepared && !r.marched && !r.reused);
    assert.deepEqual([r.draws, r.width, r.height, r.targetBytes], [0, 0, 0, 0]);
    released();
  });
});
