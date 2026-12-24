import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PerspectiveCamera, SRGBColorSpace, Texture, Vector3 } from 'three';
import { Globe, globeFrame } from '../engine/globe.js';

const angle = (a, b) => Math.acos(Math.min(1, a.dot(b))) * 180 / Math.PI;
const degrees = chord => 2 * Math.asin(Math.min(1, Math.sqrt(chord) / 2)) * 180 / Math.PI;
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const mix = (a, b, t) => a + (b - a) * t;
function shader(t, options) {
  const globe = new Globe(options);
  t.after(() => globe.dispose());
  return globe.material.fragmentShader;
}
// A one-line scalar function of the shader as JavaScript, so that a test
// evaluates the formula that is drawn and not a copy of it.
function scalar(source, name, scope = {}) {
  const [, list, body] = source.match(new RegExp(`float ${name}\\(([^)]*)\\)\\{return ([^;]*);\\}`));
  const all = { clamp, sqrt: Math.sqrt, abs: Math.abs, max: Math.max, min: Math.min, ...scope };
  const code = body.replace(/(\d)\.(?!\d)/g, '$1');
  return new Function(...Object.keys(all), ...list.split(',').map(x => x.trim().split(' ').pop()), `return ${code};`).bind(null, ...Object.values(all));
}
// path() of the shader with its bilinear read of the table, linear RGB.
function opticalPath(globe) {
  const { data, width: W, height: H } = globe.material.uniforms.airMap.value.image;
  return (altitude, mu) => {
    const x = (Math.sign(mu) * Math.sqrt(Math.abs(mu)) * .5 + .5) * (W - 1), y = Math.sqrt(clamp(altitude * 1e-5, 0, 1)) * (H - 1);
    const i = Math.min(W - 2, Math.floor(x)), j = Math.min(H - 2, Math.floor(y));
    const at = (a, b, c) => data[4 * (b * W + a) + c] / 255;
    return [0, 1, 2].map(c => mix(mix(at(i, j, c), at(i + 1, j, c), x - i), mix(at(i, j + 1, c), at(i + 1, j + 1, c), x - i), y - j) ** 2);
  };
}

test('a reflectance map is chosen at creation and the density model stays the default', t => {
  const old = new Globe(), lean = new Globe({ lean: true }), measured = new Globe({ cloudAlbedo: .92, lean: true });
  t.after(() => { for (const g of [old, lean, measured]) g.dispose(); });
  assert.deepEqual(old.material.defines, {});
  assert.deepEqual(lean.material.defines, { GLOBE_LEAN: 1 });
  assert.deepEqual(measured.material.defines, { GLOBE_LEAN: 1, CLOUD_ALBEDO: 1 });
  // The value itself is a uniform, so it has to survive 32 bits.
  for (const cloudAlbedo of [.001, .5, .98]) {
    assert.ok(Math.fround(cloudAlbedo) > 0);
    const globe = new Globe({ cloudAlbedo });
    t.after(() => globe.dispose());
    assert.deepEqual(globe.material.defines, { CLOUD_ALBEDO: 1 });
    assert.equal(globe.material.uniforms.cloudAlbedo.value, cloudAlbedo);
  }
  for (const cloudAlbedo of [-.1, 1e-50, .0009, .99, 1, NaN, '0.5']) assert.throws(() => new Globe({ cloudAlbedo }), /cloud albedo/);
});

test('the texture alone decides how a reflectance is decoded', t => {
  // Any curve undone in the shader would act after the filter and lower the mean
  // of the texels. The mean of black and white must stay one half.
  const read = shader(t, { cloudAlbedo: .92 }).match(/float reflectance\([^)]*\)\{([^}]*)\}/)[1];
  assert.equal(read.trim().split('\n').pop().trim(), 'return share*cloudAlbedo*textureGrad(cloudMap,p,grad.xy,grad.zw).r;');
  const linear = new Texture(), coded = new Texture();
  coded.colorSpace = SRGBColorSpace;
  const globe = new Globe({ clouds: linear, cloudAlbedo: .92 });
  t.after(() => globe.dispose());
  assert.equal(linear.colorSpace, '', 'a linear map stays linear');
  globe.setMaps({ clouds: coded });
  assert.equal(globe.material.uniforms.cloudMap.value, coded);
  assert.equal(coded.colorSpace, SRGBColorSpace);
});

test('the notes promise an average of texels, not of area and not of light', async t => {
  const source = shader(t, { cloudAlbedo: .92 }), value = /[.\d]+/.source;
  // Thin cloud scatters more light forwards per unit, so light is not linear.
  const [, gain] = source.match(RegExp(`\\*\\(1\\.\\+(${value})\\*clear\\*glow\\);`)), [, peak] = source.match(RegExp(`glow=min\\((${value}),`));
  const light = r => r * (1 + gain * (1 - r) * peak);
  const near = (light(0) + light(.9)) / 2, far = light(.45);
  assert.ok(Math.abs(near - .5175) < 1e-9 && Math.abs(far - .82125) < 1e-9, `${near} ${far}`);
  // Away from the Sun only the exchange with the ground is left, a smaller difference.
  const total = (r, ground) => r + ground * (1 - r) ** 2 / (1 - r * ground), gap = (a, b) => Math.abs(b / a - 1);
  for (const ground of [.05, .3, .6, .9]) assert.ok(gap((total(0, ground) + total(.9, ground)) / 2, total(.45, ground)) < .1 && gap(near, far) > .5);
  const docs = await readFile(new URL('../docs/globe.md', import.meta.url), 'utf8'), changes = await readFile(new URL('../CHANGELOG.md', import.meta.url), 'utf8');
  for (const text of [docs, changes, source]) assert.doesNotMatch(text, /clouds? keeps? (?:its|their) (?:mean )?brightness/);
  for (const text of [docs, changes, source]) assert.doesNotMatch(text, /mean reflectance (?:at every|from any) distance/);
  assert.match(docs, /decodes each texel before it averages them.*counts every texel of the map alike, not the area on the globe\..*Brightness can change with distance as well/);
  // Rows of equal height in the map narrow towards a pole.
  const area = (south, north) => Math.sin(north * Math.PI / 180) - Math.sin(south * Math.PI / 180);
  assert.match(docs, /Between 88 and 90 degrees of latitude, half of the rows cover a quarter of the area\./);
  assert.ok(Math.abs(area(89, 90) / area(88, 90) - .25) < 1e-4);
});

test('the camera gain leaves the reflections between ground and cloud alone', t => {
  const source = shader(t, { cloudAlbedo: .92 });
  // The gain enters once for the lit ground and once for the flat plane.
  assert.deepEqual([...source.matchAll(/[^\s;,{}]*control\.w/g)].map(m => m[0]), ['exposed=base*control.w', 'radiance=base*control.w']);
  assert.match(source, /1\.-cloud\*base\)/);
  // With the gain in the denominator a gain of 1.5 over bright ground beneath
  // half cover would make this ground 1.9 times as bright instead of 1.5 times.
  const drawn = (gain, inside) => gain * .6 * .5 / (1 - .5 * Math.min(1, .6 * inside));
  assert.ok(Math.abs(drawn(1.5, 1) / drawn(1, 1) - 1.5) < 1e-12);
  assert.ok(drawn(1.5, 1.5) / drawn(1, 1) > 1.9);
});

test('white ground stays white beneath every cloud', t => {
  const source = shader(t, { cloudAlbedo: .92 });
  const body = source.slice(source.indexOf('vec3 landscape('), source.indexOf('void main()'));
  const [, limit] = body.match(/base=min\(base,vec3\(([.\d]+)\)\);/), [, seen] = body.match(/vec3 seen=(\(lit\/\(1\.-cloud\*base\)\+lamps\)\*sky\*clear);/);
  assert.equal(body.match(/\bbase=/g).length, 1, 'one reflectance above and below the line');
  const leaving = new Function('lit', 'lamps', 'cloud', 'clear', 'base', 'sky', `return ${seen.replace(/(\d)\.(?!\d)/g, '$1')};`);
  const share = (cloud, clear, base) => leaving(1, 0, cloud, clear, base, 1);
  // Even light of strength one above an even layer.
  const drawn = (cloud, ground) => { const base = Math.min(ground, +limit); return cloud + base * (1 - cloud) * share(cloud, 1 - cloud, base); };
  for (const cloud of [0, .3, .8, .98]) {
    assert.ok(Math.abs(drawn(cloud, 1) - 1) < 1e-12, `white under ${cloud}`);
    assert.ok(drawn(cloud, 1.3) <= 1 + 1e-12, 'a gain on a tile adds no light');
    for (const ground of [.06, .4, .9]) assert.ok(Math.abs(drawn(cloud, ground) - (cloud + ground - 2 * cloud * ground) / (1 - cloud * ground)) < 1e-12);
  }
  // Two different limits lost 3 percent of the light beneath a thick cloud.
  assert.ok(1 - (.8 + .2 * .2 / (1 - .8 * .95)) > .03);
  // A lamp only passes the cloud. Over snow it once kept all of its light.
  for (const ground of [0, .3, 1]) assert.ok(Math.abs(leaving(0, 1, .98, 1 - .98, ground, 1) - .02) < 1e-12, `a lamp on ground of ${ground}`);
  assert.equal(body.slice(0, body.indexOf('#else\n    vec3 haze')).split('+lamps').length, 2, 'the lamps enter once');
});

test('cloud on the rim has the depth where the ray enters the layer', t => {
  const source = shader(t, { cloudAlbedo: .92 });
  const shell = +source.match(/const float cloudShell=([.\d]+);/)[1], R = 6378137;
  assert.match(source, /if\(cloud>0\.\)\{\s*travel-=sqrt\(max\(disc\+cloudShell,0\.\)\);/);
  assert.match(source, /,rim=t;/);
  assert.match(source, /emit\(air\.rgb,air\.a,t,rim,invRay\);/);
  assert.match(source, /front=mix\(rim,travel,cover\);\s*travel=mix\(t,travel,cover\);/);
  for (const km of [0, 1, 3, 5.9]) {
    // A ray along x whose lowest point is km above the ground, seen from x = -2.
    const low = 1 + km * 1000 / R, disc = 1 - low * low, tangent = 2, travel = tangent - Math.sqrt(Math.max(disc + shell, 0));
    const height = (Math.hypot(travel - tangent, low) - 1) * R;
    assert.ok(Math.abs(height - 6000) < 1, `${km} km: ${height}`);
    // The tangent itself lies far behind the cloud that is seen.
    if (km === 3) assert.ok(Math.abs((tangent - travel) * R / 1000 - 196) < 1);
  }
});

test('a cloud that the near plane cuts takes no air away', t => {
  const globe = new Globe({ cloudAlbedo: .92 }), source = globe.material.fragmentShader, R = 6378137;
  t.after(() => globe.dispose());
  const { depthProjection } = globe.material.uniforms, scope = { depthProjection: depthProjection.value };
  // The rule that is drawn, from emit() of the shader. Null is a discarded pixel.
  const rule = source.match(/void emit\([^)]*\)\{([\s\S]*?)gl_FragColor/)[1];
  const code = rule.replace(/discard/g, 'return null').replace(/\bfloat /g, 'let ').replace('gl_FragDepth=', 'return ').replace(/(\d)\.(?!\d)/g, '$1');
  const emit = new Function('depthAt', 'max', 'alpha', 'travel', 'front', 'invRay', code).bind(null, scalar(source, 'depthAt', scope), Math.max);
  // From 40 km up, a ray that passes 3 km above the ground. The camera looks
  // along it, so distances and depths share one axis.
  const eye = 1 + 40000 / R, low = 1 + 3000 / R, tangent = Math.sqrt(eye * eye - low * low);
  const entry = tangent - Math.sqrt(1 - low * low + .00188231);
  assert.ok(Math.abs(entry - .0772) < 1e-4 && Math.abs(tangent - .1079) < 1e-4);
  const look = (near, far) => {
    const camera = new PerspectiveCamera(40, 1, near, far);
    camera.position.set(0, eye, 0);
    camera.lookAt(Math.sqrt(1 - (low / eye) ** 2), eye - low / eye, 0);
    camera.updateMatrixWorld();
    globe.onBeforeRender(null, null, camera);
    const at = d => new Vector3(0, 0, -d).applyMatrix4(camera.projectionMatrix).z * .5 + .5;
    return { at, drawn: front => emit(1, tangent, front, 1) };
  };
  // A plane at .09 lies between the cloud and the air.
  const cut = look(.09, 16);
  assert.ok(cut.at(entry) < 0 && cut.at(tangent) > 0);
  assert.equal(cut.drawn(entry), 0, 'drawn at the near plane');
  assert.ok(Math.abs(cut.drawn(tangent) - cut.at(tangent)) < 1e-6);
  // In front of both, the cloud keeps its own depth.
  const free = look(.01, 16);
  assert.ok(Math.abs(free.drawn(entry) - free.at(entry)) < 1e-6);
  // The air itself is still cut by either plane, with a cloud or without.
  for (const [near, far] of [[.12, 16], [.01, .1]]) for (const front of [entry, tangent]) assert.equal(look(near, far).drawn(front), null);
});

test('the rim cloud dims the stars behind it once', t => {
  const source = shader(t, { cloudAlbedo: .92 }), rim = source.slice(source.indexOf('vec4 limb('), source.indexOf('// Small-angle'));
  const [, code] = rim.match(/float alpha=([^;]*)dot\(t\*t,/), alpha = new Function('clear', `return ${code.replace(/(\d)\.(?!\d)/g, '$1')}1;`);
  // One crossing of the layer is drawn, so half the light passes a cloud of .5.
  assert.equal(1 - alpha(.5), .5);
  assert.equal(1 - alpha(1), 1);
});

test('light at 6 km passes lower than the light of the upper air', t => {
  const globe = new Globe(), source = globe.material.fragmentShader, path = opticalPath(globe);
  t.after(() => globe.dispose());
  assert.match(source, /vec3 sunCloud=path\(6000\.,cLight\);/);
  assert.match(source, /return path\(ground\+15000\.\+dusk,q\)/);
  const lowest = (height, mu) => (6378137 + height) * Math.sqrt(1 - mu * mu) - 6378137, sun = degrees => -Math.sin(degrees * Math.PI / 180);
  assert.ok(Math.abs(lowest(6000, sun(1.146)) - 4720) < 10);
  assert.ok(Math.abs(lowest(6000, sun(2.49))) < 40, 'the ground stops this light');
  // The table holds the same: almost nothing is left past that angle.
  assert.ok(path(6000, sun(1.146))[0] > .2 && path(6000, sun(3.2))[0] < .01, `${path(6000, sun(1.146))[0]} ${path(6000, sun(3.2))[0]}`);
});

test('the rim uses the two layers of the disk for a horizontal view', t => {
  const source = shader(t);
  const sky = source.slice(source.indexOf('vec3 skyPath('), source.indexOf('vec4 limb('));
  const rim = source.slice(source.indexOf('vec4 limb('), source.indexOf('// Small-angle'));
  const [mid, high] = [...sky.matchAll(/lift\(([.\d]+),mu\)/g)].map(m => Math.sqrt(m[1]));
  const near = (name, value) => {
    const found = [...rim.matchAll(/[.]\d+/g)].some(m => Math.abs(m[0] - value) < 2e-6);
    assert.ok(found, name + ' ' + value);
  };
  near('view cosine at 8 km', mid * .998747);
  near('step to the high layer', high);
  near('step to the cloud layer', Math.sqrt(.00188231));
  assert.equal(rim.match(/grazing\(/g).length, 2, 'the shadow of the Earth counts on both halves');
});

test('the light of the rim starts at the light of the disk edge', t => {
  const globe = new Globe();
  t.after(() => globe.dispose());
  const source = globe.material.fragmentShader, path = opticalPath(globe);
  const rim = source.slice(source.indexOf('vec4 limb('), source.indexOf('// Small-angle'));
  assert.match(rim, /float far=clear\*smoothstep\(0\.,5000\.,low\);/);
  assert.match(rim, /phase\(f\)\*\(front\+far\*t\*back\)\*rim\+veil/);
  const grazing = (ground, q) => { const dusk = Math.max(0, .5 * 6378137 * Math.min(q, 0) ** 2 - ground); return path(ground + 15000 + dusk, q).map(x => x * Math.exp(-dusk * .000125)); };
  const read = pattern => source.match(pattern).slice(1).map(Number), number = '(-?[.\\d]+)';
  const half = (low, over, high, mid) => {
    const t0 = path(low, 0), a = grazing(low, high), b = path(low + 6000, mid);
    return path(low + 8000, over).map((x, c) => (1 - x) * a[c] + Math.max(0, x - t0[c]) * b[c]);
  };
  // limb() for the sky beside the disk.
  const [level] = read(RegExp(`over=path\\(low\\+8000\\.,${number}\\);`));
  const [nearHigh, farHigh, thinHigh, nearMid, farMid, thinMid] = read(RegExp(`high=\\(q\\+f\\*vec2\\(${number},${number}\\)\\)\\*${number},mid=\\(q\\+f\\*vec2\\(${number},${number}\\)\\)\\*${number};`));
  const air = (low, q, f, taper) => {
    const [front, back] = [[nearHigh, nearMid], [farHigh, farMid]].map(([high, mid]) => half(low, level, (q + high * f) * thinHigh, (q + mid * f) * thinMid)), t0 = path(low, 0);
    return front.map((x, c) => x + (taper ? smooth(0, 5000, low) : 1) * t0[c] * back[c]);
  };
  // skyPath() for the disk, at its last point, where the view runs level.
  const lift = scalar(source, 'lift'), [shell] = read(/const float cloudShell=([.\d]+);/);
  const [midRise, highRise] = read(RegExp(`mid=lift\\(${number},mu\\),high=lift\\(${number},mu\\);`)), [thinOver, thinSun] = read(RegExp(`over=path\\(8000\\.,\\(mu\\+mid\\)\\*${number}\\);\\s*vec3 sunHigh=grazing\\(0\\.,dot\\(n\\+V\\*high,light\\)\\*${number}\\);`));
  const last = (q, f) => half(0, lift(midRise, 0) * thinOver, (q - lift(highRise, 0) * f) * thinSun, (q - lift(shell, 0) * f) / Math.sqrt(1 + shell));
  for (const [q, f] of [[-.05, .8], [-.02, .8], [0, .8], [.05, .5], [.5, 0], [-.05, -.4]]) {
    const disk = last(q, f), edge = air(0, q, f, true), near = air(50, q, f, true);
    for (let c = 0; c < 3; c++) {
      assert.ok(Math.abs(edge[c] - disk[c]) < 2e-5, `${q} ${f} ${c} ${edge[c]} ${disk[c]}`);
      assert.ok(Math.abs(near[c] / disk[c] - 1) < .1, `50 m up: ${q} ${f} ${c} ${near[c] / disk[c]}`);
    }
  }
  // Without the taper the red light rose sevenfold in one pixel at dusk.
  assert.ok(air(0, -.05, .8, false)[0] / air(0, -.05, .8, true)[0] > 5);
});

test('the shadow is read where the ray to the Sun leaves the layer', t => {
  const source = shader(t, { cloudAlbedo: .92 }), lift = scalar(source, 'lift'), shell = .00188231;
  assert.match(source, /eave=normalize\(n\+light\*lift\(cloudShell,dot\(n,light\)\)\)/);
  const height = (cosine, used) => { const d = lift(shell, used); return (Math.sqrt(1 + 2 * d * cosine + d * d) - 1) * 6378137; };
  for (const cosine of [-.04, -.02, -.01, 0, .02, .3, 1]) assert.ok(Math.abs(height(cosine, cosine) - 6000) < 1, String(cosine));
  // A cosine clamped at zero ended 5.5 km too low just after sunset.
  assert.ok(height(-.02, 0) < 600);
  // Blocked direct light is a separate matter: below the horizon there is none.
  const measured = source.slice(source.indexOf('vec3 landscape('), source.indexOf('void main()'));
  assert.match(measured, /shadowScale=nl>0\.\?cloudShare\(eave\):0\.;/);
  assert.match(measured, /shadow=reflectance\(shadowScale,atlas\(eave\)\+wind,eaveGrad\);/);
});

test('light of the sky comes through the cloud straight above the ground', t => {
  const source = shader(t, { cloudAlbedo: .92 });
  const measured = source.slice(source.indexOf('vec3 landscape('), source.indexOf('void main()'));
  assert.match(measured, /above=reflectance\(cloudShare\(n\),uv\+wind,vec4\(dx,dy\)\);/);
  assert.match(measured, /down=beam\*open\+ambient\*\(1\.-above\);/);
  // The cloud in the view is no substitute. Towards the edge of the disk it
  // stands up to 277 km from there, 28 texels of a map 4096 wide.
  const lift = scalar(source, 'lift'), away = mu => { const d = lift(.00188231, mu); return Math.atan2(d * Math.sqrt(1 - mu * mu), 1 + d * mu) * 6378.137; };
  assert.ok(away(1) < 1e-9 && away(.1) > 45 && away(0) > 276);
});

test('a cleared place reads no cloud', t => {
  const source = shader(t, { cloudAlbedo: .92 });
  const [, list, body] = source.match(/float reflectance\(([^)]*)\)\{([^}]*)\}/);
  let reads = 0;
  const read = new Function('textureGrad', 'cloudAlbedo', 'cloudMap', ...list.split(',').map(x => x.split(' ').pop()), body.replace(/(\d)\.(?!\d)/g, '$1'))
    .bind(null, () => { reads++; return { r: .5 }; }, .92, null);
  assert.equal(read(0, null, {}), 0);
  assert.equal(reads, 0);
  assert.ok(Math.abs(read(.25, null, {}) - .115) < 1e-12);
  assert.equal(reads, 1);
  // All reads of the map go through it, and the relief needs a cloud.
  assert.match(source, /if\(cloud>0\.&&dot\(p,light\)>-\.03\)edge=\.7\*\(cloud-reflectance\(share,/);
  // The relief acts only where cloudLight() still weights it, so no read is lost.
  assert.match(source, /edge\*smoothstep\(-\.03,\.12,cLight\)/);
  const measured = source.slice(source.indexOf('vec3 landscape('), source.indexOf('#else\n      // The view and the shadow'));
  assert.ok(measured.length > 500);
  assert.doesNotMatch(measured.replace(/textureGrad\(surfaceMap/, ''), /textureGrad/);
  // The light of a cloud reads the table of the air. Without a cloud the pixel
  // skips that too and keeps the ground and the haze.
  const light = source.match(/vec3 cloudLight\([^]*?\n\}/)[0], disk = source.slice(source.indexOf('vec3 landscape('), source.indexOf('void main()'));
  assert.equal(light.match(/path\(/g).length, 1);
  assert.equal(disk.match(/cloudLight\(/g).length, 1);
  assert.match(disk, /\n    if\(cloud>0\.\)seen\+=cloud\*cloudLight\(roof,V,cLight,sunCloud,day,f,clear,edge\);\s*return seen\+haze;/);
});

test('in the density model the view and the shadow each read for their own share', t => {
  for (const lean of [false, true]) {
    // The lean globe is compiled without these blocks.
    const whole = shader(t, { lean }), source = lean ? whole.replace(/#ifndef GLOBE_LEAN\n[^#]*#endif/g, '') : whole;
    assert.equal(source.includes('GLOBE_LEAN'), !lean);
    const from = source.indexOf('// The view and the shadow each read'), all = source.slice(from, source.indexOf('float day=smoothstep', from));
    const block = head => {
      const at = all.indexOf(head); let i = at + head.length, depth = 1;
      assert.ok(at > 0, head);
      while (depth) { const c = all[i++]; depth += (c === '{') - (c === '}'); }
      return all.slice(at, i);
    };
    const view = block('if(cloudScale>0.){'), shadow = block('if(shadowScale>0.){'), reads = /textureGrad\(|cloudDensity\(/g;
    assert.doesNotMatch(all.replace(view, '').replace(shadow, ''), reads, 'no read outside the two');
    assert.equal(view.match(reads).length, lean ? 1 : 4, 'cloud, two scales of detail or the relief');
    assert.equal(shadow.match(reads).length, lean ? 1 : 2, 'cloud and its detail');
    assert.doesNotMatch(view, /\bshade\b|\beave\b/); assert.doesNotMatch(shadow, /\blayer\b|\broof\b/);
    assert.match(view, /cloud=cloudScale\*smoothstep/); assert.match(shadow, /shadow=shadowScale\*smoothstep/);
  }
});

test('a cloud bank keeps its lit flank across the edge of the ground', t => {
  const source = shader(t, { cloudAlbedo: .92 }), rim = source.slice(source.indexOf('vec4 limb('), source.indexOf('// Small-angle'));
  const disk = source.slice(source.indexOf('vec3 landscape('), source.indexOf('void main()'));
  // One function gives the cloud and its relief on both sides, at the same point.
  assert.match(rim, /vec2 top=bank\(stand\*cloudShare\(roof\),roof,vec2\(control\.z\*2\.7e-7,0\.\),grad\);\s*float cloud=top\.x;/);
  assert.match(disk, /vec2 wind=vec2\(control\.z\*2\.7e-7,0\.\);/);
  assert.match(disk, /vec2 top=bank\(cloudScale,roof,wind,roofGrad\);\s*cloud=top\.x;edge=top\.y;/);
  assert.match(rim, /cloudLight\(roof,V,cLight,path\(6000\.,cLight\),smoothstep\(-\.18,\.12,q\),f,clear,top\.y\)/);
  assert.match(disk, /cloudLight\(roof,V,cLight,sunCloud,day,f,clear,edge\)/);
  // Nothing is thinned yet where the ground ends.
  const shell = +source.match(/const float cloudShell=([.\d]+);/)[1];
  const [, from, to] = rim.match(/float stand=smoothstep\((-aa),(max\(aa,\.7\*cloudShell\)),disc\+cloudShell\);/);
  assert.ok(from && to);
  assert.equal(smooth(-1e-4, Math.max(1e-4, .7 * shell), shell), 1);
  // A bank of .8 beside .2 with the Sun 6 degrees up. Without its relief the
  // rim would show a fifth of the direct light of the disk.
  const [, code] = source.match(/float top=([^;]*);/), [, rise] = source.match(/edge=([.\d]+)\*\(cloud-reflectance/);
  const top = new Function('sqrt', 'smoothstep', 'cLight', 'edge', `return ${code.replace(/(\d)\.(?!\d)/g, '$1')};`).bind(null, Math.sqrt, smooth, Math.sin(6 * Math.PI / 180));
  const lost = top(rise * (.8 - .2)) / top(0);
  assert.ok(lost > 4.4 && lost < 4.8, String(lost));
  // A steep flank under a high Sun is no brighter than a surface that faces it.
  assert.match(source, /sunCloud\*sat\(top\)\*/);
  // The rest of the light is worked out only where there is a cloud.
  const [, gated] = rim.match(/if\(cloud>0\.\)\{([^}]*)\}/);
  for (const part of ['clear=1.-cloud;', 'path(6000.,', 'cloudLight(']) assert.equal(rim.split(part).length, 2);
  for (const part of ['clear=1.-cloud;', 'path(6000.,', 'cloudLight(']) assert.ok(gated.includes(part), part);
});

test('the relief of a cloud bank is read one step towards the Sun, also across a pole', async t => {
  const docs = await readFile(new URL('../docs/globe.md', import.meta.url), 'utf8');
  const source = shader(t, { cloudAlbedo: .92 }), read = source.match(/vec2 bank\([^]*?\n\}/)[0];
  const [, step] = read.match(/reflectance\(share,atlas\(normalize\(p\+([.\d]+)\*light\)\)\+wind,grad\)/);
  assert.equal(read.match(/reflectance\(/g).length, 2, 'no more reads than before');
  assert.ok(Math.abs(step * 6378.137 - 17.2) < .1, 'the step along the light is 17 km');
  const place = (lat, lon) => { const a = lat * Math.PI / 180, b = lon * Math.PI / 180; return new Vector3(Math.cos(a) * Math.cos(b), Math.sin(a), -Math.cos(a) * Math.sin(b)); };
  const atlas = p => [.5 + Math.atan2(-p.z, p.x) / 2 / Math.PI, .5 + Math.asin(clamp(p.y, -1, 1)) / Math.PI];
  const moved = (p, light) => atlas(p.clone().addScaledVector(light, +step).normalize()).map((v, i) => (v - .5) * [360, 180][i]);
  // From 89.9 degrees north the Sun stands low beyond the pole. The step ends on
  // the opposite meridian. An offset in the map went past the end of the map.
  const polar = moved(place(89.9, 30), place(5, -150));
  assert.ok(Math.abs(polar[1] - 89.946) < .002 && Math.abs(polar[0] + 150) < 1e-6, String(polar));
  assert.ok(.5 + 89.9 / 180 + step / Math.PI > 1);
  // Elsewhere both agree. At 45 degrees with the Sun in the east:
  const east = moved(place(45, 0), place(0, 90)), offset = step * 180 / Math.PI / Math.SQRT1_2;
  assert.ok(Math.abs(east[0] - offset) < .001 && Math.abs(east[1] - 45) < .001, String(east));
  // The Sun stands ever higher. The step on the ground shortens with the cosine
  // of its height, and 12 km of cloud over it is a slope that takes the same
  // cosine in the light. One factor therefore fits every height.
  const p = place(20, 40), { up, east: side } = globeFrame({ latitude: 20, longitude: 40 }), factor = +read.match(/edge=([.\d]+)\*/)[1];
  for (const height of [0, 30, 60, 80]) {
    const h = height * Math.PI / 180, light = side.clone().multiplyScalar(Math.cos(h)).addScaledVector(up, Math.sin(h));
    const km = angle(p, p.clone().addScaledVector(light, +step).normalize()) * Math.PI / 180 * 6378.137;
    assert.ok(Math.abs(km - 17.22 * Math.cos(h)) < .05, `${height}: ${km}`);
    if (height === 60) assert.equal(km.toFixed(1), '8.6');
    assert.ok(Math.abs(12 / km * Math.cos(h) - factor) < .005, `${height}: ${12 / km * Math.cos(h)}`);
  }
  assert.match(docs, /up to 17 km towards the sun.*projected onto the sphere, so it is about 8\.6 km long with the sun 60 degrees up\./);
});

test('a gap is asked for at each point of the layer', t => {
  const globe = new Globe({ clouds: new Texture(), cloudAlbedo: .92, cloudGap: { latitude: 0, longitude: 0, inner: .05, outer: .1 } });
  t.after(() => globe.dispose());
  const { cloudGap, gapEdge } = globe.material.uniforms, source = globe.material.fragmentShader, lift = scalar(source, 'lift');
  assert.match(source, /cloudScale=cloudShare\(roof\),shadowScale=nl>0\.\?cloudShare\(eave\):0\.;/);
  assert.match(source, /bank\(stand\*cloudShare\(roof\),roof,/);
  assert.equal(source.match(/cloudShare\(/g).length, 5, 'the definition, three points of the disk and one of the rim');
  const share = p => { const c = clamp((p.distanceToSquared(new Vector3().copy(cloudGap.value)) - gapEdge.value.x) * gapEdge.value.y, 0, 1); return c * c * (3 - 2 * c); };
  const e = 10 * Math.PI / 180, ground = new Vector3(1, 0, 0), sun = new Vector3(Math.sin(e), Math.cos(e), 0);
  const eave = ground.clone().addScaledVector(sun, lift(.00188231, ground.dot(sun))).normalize();
  assert.ok(Math.abs(angle(ground, eave) - .3) < .01, 'the cloud that shades the centre stands .3 degrees away');
  assert.equal(share(ground), 0); assert.equal(share(eave), 1);
  // Seen the other way round, the hole lets the Sun through .3 degrees away.
  const lit = new Vector3(Math.cos(.301 * Math.PI / 180), -Math.sin(.301 * Math.PI / 180), 0);
  const through = lit.clone().addScaledVector(sun, lift(.00188231, lit.dot(sun))).normalize();
  assert.ok(share(lit) === 1 && share(through) < .01, 'one share for both would keep this shadow');
});

test('no work is done for clouds that are absent or faded out', t => {
  for (const cloudAlbedo of [0, .92]) {
    const source = shader(t, { cloudAlbedo });
    assert.match(source, /bool cloudy\(\)\{return loaded\.z\*control\.y\*cloudLevel>0\.;\}/, 'uniforms alone');
    const main = source.slice(source.indexOf('void main()')), gate = main.slice(main.indexOf('if(cloudy()){'), main.indexOf('if(t<=0.||disc<=-hazeLimit'));
    // The derivatives come first, the arithmetic only for pixels of the globe.
    const kept = main.slice(main.indexOf('discard;'), main.indexOf('float travel='));
    assert.equal(main.match(/footprint\(/g).length, 2); assert.equal(kept.match(/footprint\(/g).length, 2);
    assert.match(kept, /if\(cloudy\(\)\)\{\s*roofGrad=[^}]*if\(disc>-aa&&dot\(n,light\)>0\.\)eaveGrad=/);
    assert.equal(gate.match(/dFd[xy]\(/g).length, 4);
    assert.match(gate, /eave=normalize\(n/);
    // Everything that depends on the pixel comes after the derivatives.
    const density = source.slice(source.indexOf('float cloudDensity('), source.indexOf('// The mean of the red'));
    assert.doesNotMatch(density, /dFd[xy]/); assert.match(density, /polar\+wind,patchGrad\.xy,patchGrad\.zw/);
    assert.doesNotMatch(source.slice(source.indexOf('  if(cloudy()){\n    // Below the horizon'), source.indexOf('  float day=smoothstep')), /dFd[xy]/);
  }
});

test('texture gradients have no jump at the date line and none at a pole', t => {
  const source = shader(t, { cloudAlbedo: .92 });
  const [, x, floor] = source.match(/return vec2\((\(d\.x\*p\.z-d\.z\*p\.x\)\*invTau)\/max\(q,([.\d]+)\)/);
  assert.ok(x && +floor > 0);
  assert.match(source, /if\(q<1\.e-10\)return vec2\(0\.,length\(d\.xz\)\*invPi\);/);
  assert.match(source, /\(q\*d\.y-p\.y\*dot\(p\.xz,d\.xz\)\)\*inversesqrt\(q\)\*invPi/);
  const slope = (p, d) => { const q = p.x * p.x + p.z * p.z; return q < 1e-10 ? [0, Math.hypot(d.x, d.z) / Math.PI] : [(d.x * p.z - d.z * p.x) / (2 * Math.PI) / Math.max(q, +floor), (q * d.y - p.y * (p.x * d.x + p.z * d.z)) / Math.sqrt(q) / Math.PI]; };
  const atlas = p => [.5 + Math.atan2(-p.z, p.x) / (2 * Math.PI), .5 + Math.asin(clamp(p.y, -1, 1)) / Math.PI];
  for (const [latitude, longitude] of [[0, 0], [47, 100], [-60, -120], [80, 30]]) {
    const { up, east, south } = globeFrame({ latitude, longitude });
    for (const side of [east, south]) {
      const h = 1e-5, a = up.clone().addScaledVector(side, -h).normalize(), b = up.clone().addScaledVector(side, h).normalize();
      const d = b.clone().sub(a), got = slope(up, d), want = atlas(b).map((v, i) => v - atlas(a)[i]);
      assert.ok(Math.hypot(got[0] - want[0], got[1] - want[1]) < 1e-9, `${latitude} ${longitude}`);
    }
  }
  // A step of .001 radian across the date line or beside a pole.
  for (const p of [new Vector3(-1, 0, 1e-9), new Vector3(1e-6, 1, 0), new Vector3(0, -1, 0), new Vector3(.01, 1, .02).normalize()])
    for (const d of [new Vector3(.001, 0, 0), new Vector3(0, 0, .001)]) {
      const g = slope(p, d);
      assert.ok(Math.abs(g[0]) < .003 && Math.abs(g[1]) < .0004, g.join(' '));
    }
  // The pole itself keeps the extent of its neighbours instead of the finest level.
  assert.ok(Math.abs(slope(new Vector3(0, 1, 0), new Vector3(.001, 0, 0))[1] - slope(new Vector3(.0001, 1, 0).normalize(), new Vector3(-.001, 0, 0))[1]) < 1e-6);
  // The two samples of the layer never use the gradients of the ground.
  assert.match(source, /return vec4\(slope\(p,right\),slope\(p,above\)\);/);
  assert.match(source, /cloud=reflectance\(share,atlas\(p\)\+wind,grad\)/);
  // Every gradient of the clouds is known before a pixel can leave, also the
  // one of the ground, which serves the cloud overhead. It is a step on the
  // sphere like the others. Rays on either side of a pole differ by half a map.
  const main = source.slice(source.indexOf('void main()')), exit = main.search(/discard|return/);
  assert.ok(exit > 0 && main.indexOf('eaveAbove=dFdy(eave);') > 0 && main.indexOf('eaveAbove=dFdy(eave);') < exit);
  assert.ok(main.indexOf('vec3 n=closest+V*mu,right=dFdx(n),above=dFdy(n);') > 0 && main.indexOf('above=dFdy(n)') < exit);
  // A pixel without ground leaves before the place on its maps is worked out.
  const ground = main.indexOf('vec2 uv=atlas(n),dx=slope(n,right),dy=slope(n,above);');
  assert.ok(ground > main.indexOf('emit(air.rgb') && ground < main.indexOf('localColour('));
  assert.doesNotMatch(main.slice(0, ground), /\batlas\(|\bslope\(/);
  assert.doesNotMatch(main.slice(exit), /dFd[xy]|fwidth/);
  assert.doesNotMatch(source, /dFd[xy]\(uv\)/);
  const step = .0005, one = new Vector3(step, 1, 0).normalize(), other = new Vector3(-step, 1, 1e-9).normalize(), over = other.clone().sub(one);
  assert.ok(Math.abs(atlas(other)[0] - atlas(one)[0]) > .49, 'the difference of longitude');
  assert.ok(Math.abs(slope(one, over)[0]) < 1e-3 && Math.abs(slope(other, over)[0]) < 1e-3, 'the step on the sphere');
});

test('the limited footprint near a pole is closer to the true mean than the full one', t => {
  // A map of a sphere repeats itself along the last rows. The full footprint
  // in longitude passes 16 samples there and moves to a coarser level, which
  // blurs the latitudes instead.
  const floor = +shader(t, { cloudAlbedo: .92 }).match(/\/max\(q,([.\d]+)\)/)[1];
  const W = 1024, H = 512, turn = 2 * Math.PI, levels = [];
  // Smooth in space, with waves of about eight texels.
  const scene = ([x, y, z]) => .5 + .2 * Math.sin(130 * x + 1) * Math.cos(110 * z) + .2 * Math.sin(120 * z + 90 * y);
  const map = new Float32Array(W * H);
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
    const b = ((j + .5) / H - .5) * Math.PI, a = ((i + .5) / W - .5) * turn;
    map[j * W + i] = scene([Math.cos(b) * Math.cos(a), Math.sin(b), -Math.cos(b) * Math.sin(a)]);
  }
  for (let d = map, w = W, h = H; ; ) {
    levels.push({ d, w, h });
    if (h === 1) break;
    const e = new Float32Array(w * h / 4);
    for (let j = 0; j < h / 2; j++) for (let i = 0; i < w / 2; i++) { const p = 2 * j * w + 2 * i; e[j * w / 2 + i] = (d[p] + d[p + 1] + d[p + w] + d[p + w + 1]) / 4; }
    d = e; w /= 2; h /= 2;
  }
  const read = ({ d, w, h }, u, v) => {
    const x = u * w - .5, y = v * h - .5, i = Math.floor(x), j = Math.floor(y);
    const at = (a, b) => d[clamp(b, 0, h - 1) * w + ((a % w) + w) % w];
    return mix(mix(at(i, j), at(i + 1, j), x - i), mix(at(i, j + 1), at(i + 1, j + 1), x - i), y - j);
  };
  // textureGrad with trilinear mip levels and 16 samples along the long axis.
  const sample = (u, v, a, b) => {
    const p = Math.hypot(a[0] * W, a[1] * H), q = Math.hypot(b[0] * W, b[1] * H), long = p > q ? a : b;
    const n = Math.min(16, Math.ceil(Math.max(1, Math.max(p, q) / Math.max(Math.min(p, q), 1e-9))));
    const level = clamp(Math.log2(Math.max(p, q) / n), 0, levels.length - 1), k = Math.floor(level);
    let sum = 0;
    for (let i = 0; i < n; i++) { const s = (i + .5) / n - .5, x = u + long[0] * s, y = v + long[1] * s; sum += mix(read(levels[k], x, y), read(levels[Math.min(k + 1, levels.length - 1)], x, y), level - k); }
    return sum / n;
  };
  const atlas = p => [.5 + Math.atan2(-p.z, p.x) / turn, .5 + Math.asin(clamp(p.y / p.length(), -1, 1)) / Math.PI];
  const slope = (p, d, limit) => { const q = p.x * p.x + p.z * p.z; return [clamp((d.x * p.z - d.z * p.x) / turn / Math.max(q, limit), -.5, .5), (q * d.y - p.y * (p.x * d.x + p.z * d.z)) / Math.sqrt(q) / Math.PI]; };
  for (const pixel of [.0005, .002]) for (const colatitude of [.1, .5, 1.5]) {
    let limited = 0, full = 0;
    for (let k = 0; k < 60; k++) {
      const c = colatitude * Math.PI / 180, a = turn * k / 60 + .01, p = new Vector3(Math.sin(c) * Math.cos(a), Math.cos(c), Math.sin(c) * Math.sin(a));
      const right = new Vector3(Math.cos(3 * k), 0, Math.sin(3 * k)).projectOnPlane(p).setLength(pixel), above = new Vector3().crossVectors(p, right);
      let want = 0;
      for (let i = 0; i < 64; i++) want += read(levels[0], ...atlas(p.clone().addScaledVector(right, ((i & 7) + .5) / 8 - .5).addScaledVector(above, ((i >> 3) + .5) / 8 - .5))) / 64;
      limited += (sample(...atlas(p), slope(p, right, floor), slope(p, above, floor)) - want) ** 2 / 60;
      full += (sample(...atlas(p), slope(p, right, 1e-12), slope(p, above, 1e-12)) - want) ** 2 / 60;
    }
    assert.ok(Math.sqrt(limited) < .03, `${pixel} at ${colatitude}: ${Math.sqrt(limited)}`);
    assert.ok(limited < full, `${pixel} at ${colatitude}: ${Math.sqrt(limited)} against ${Math.sqrt(full)}`);
  }
});

test('the cloud layer fades out before the camera reaches it', t => {
  const globe = new Globe({ cloudAlbedo: .92 }), camera = new PerspectiveCamera(40, 1, 1e-5, 10);
  t.after(() => globe.dispose());
  const level = km => {
    camera.position.set(0, 1 + km * 1000 / 6378137, 0); camera.lookAt(0, 0, 0); camera.updateMatrixWorld();
    globe.onBeforeRender(null, null, camera);
    return globe.material.uniforms.cloudLevel.value;
  };
  assert.equal(level(191), 1); assert.equal(level(30.1), 1);
  assert.ok(Math.abs(level(20) - .5) < 1e-6);
  let last = 1;
  for (let km = 32; km >= 0; km -= .5) { const now = level(km); assert.ok(now <= last && last - now < .04, `${km} km`); last = now; }
  for (const km of [9.9, 6, 3, .1]) assert.equal(level(km), 0, 'nothing is drawn from inside or below the layer');
  assert.match(globe.material.fragmentShader, /return control\.y\*cloudLevel\*/);
});

test('the layer agrees with the two-stream albedo above a reflecting ground', () => {
  // The shader adds the cloud to ground light which crossed the layer twice.
  for (const x of [.02, .4, 3, 20]) for (const ground of [0, .06, .4, .9]) {
    const cloud = x / (1 + x);
    const drawn = cloud + (1 - cloud) * (1 - cloud) * ground / (1 - cloud * ground);
    const exact = (ground + (1 - ground) * x) / (1 + (1 - ground) * x);
    assert.ok(Math.abs(drawn - exact) < 1e-12);
  }
});

test('a cloud gap is centred on its place and can be faded or removed', t => {
  const globe = new Globe({ clouds: new Texture(), cloudGap: { latitude: 50, longitude: 10, inner: 15, outer: 30, amount: 0 } });
  t.after(() => globe.dispose());
  const { cloudGap, gapEdge } = globe.material.uniforms;
  const centre = new Vector3().copy(cloudGap.value);
  assert.ok(angle(centre, globeFrame({ latitude: 50, longitude: 10 }).up) < 1e-4);
  assert.ok(Math.abs(degrees(gapEdge.value.x) - 15) < 1e-4);
  assert.ok(Math.abs(degrees(gapEdge.value.x + 1 / gapEdge.value.y) - 30) < 1e-4);
  assert.equal(globe.cloudGapAmount, 0);
  globe.cloudGapAmount = .4;
  assert.equal(cloudGap.value.w, .4);
  assert.throws(() => { globe.cloudGapAmount = 1.2; }, RangeError);
  // Wider or steeper than 32 bits can hold as a squared chord.
  for (const [inner, outer] of [[30, 30], [30, 30.005], [30, 20], [0, .005], [-1, 20], [80, 90.1], [179.99999, 180]])
    assert.throws(() => globe.setCloudGap({ latitude: 50, longitude: 10, inner, outer }), RangeError, `${inner} to ${outer}`);
  assert.throws(() => globe.setCloudGap({ latitude: 99, longitude: 10 }), RangeError);
  // A place left out must not become the Gulf of Guinea.
  for (const place of [{}, { latitude: 50 }, { longitude: 10 }]) assert.throws(() => globe.setCloudGap({ ...place, inner: 10 }), RangeError);
  assert.equal(globe.cloudGapAmount, .4, 'a refused gap must not change the current one');
  assert.equal(globe.setCloudGap(null), globe);
  assert.equal(globe.cloudGapAmount, 0);
});

test('a gap keeps its shape for the smallest, steepest and widest radii', t => {
  const globe = new Globe();
  t.after(() => globe.dispose());
  const { gapEdge, cloudGap } = globe.material.uniforms, f = Math.fround;
  // The ramp of the shader in 32 bits, for a place the given arc away from the centre.
  assert.match(globe.material.fragmentShader, /float ramp=sat\(\(dot\(away,away\)-gapEdge\.x\)\*gapEdge\.y\);/);
  const ramp = arc => {
    const a = arc * Math.PI / 180, x = f(f(Math.cos(a)) - f(cloudGap.value.x)), z = f(f(-Math.sin(a)) - f(cloudGap.value.z)), y = f(-f(cloudGap.value.y));
    const c = clamp(f(f(f(f(x * x) + f(y * y)) + f(z * z)) - f(gapEdge.value.x)) * f(gapEdge.value.y), 0, 1);
    return c * c * (3 - 2 * c);
  };
  // The cosines of the first pair both round to one in 32 bits.
  for (const [inner, outer] of [[0, .01], [20, 20.01], [89.99, 90], [0, 90], [17, 34]]) {
    globe.setCloudGap({ latitude: 0, longitude: 0, inner, outer });
    assert.ok(ramp(inner) < .001 && ramp(outer) > .999, `${inner} to ${outer}: ${ramp(inner)} ${ramp(outer)}`);
    assert.ok(ramp(180) === 1, 'the far side keeps its clouds');
    const chord = x => 4 * Math.sin(x * Math.PI / 360) ** 2;
    for (const part of [.25, .5, .75]) {
      const at = mix(inner, outer, part), want = smooth(chord(inner), chord(outer), chord(at));
      assert.ok(Math.abs(ramp(at) - want) < .01, `${inner} to ${outer} at ${at}: ${ramp(at)} for ${want}`);
    }
  }
  globe.setCloudGap({ latitude: 0, longitude: 0, inner: 0, outer: .01 });
  assert.ok(Math.abs(degrees(gapEdge.value.x + 1 / gapEdge.value.y) - .01) < 1e-6);
});

test('an amount has no effect without a gap', t => {
  const globe = new Globe();
  t.after(() => globe.dispose());
  globe.cloudGapAmount = 1;
  assert.equal(globe.cloudGapAmount, 0, 'no gap was given');
  assert.equal(globe.material.uniforms.cloudGap.value.w, 0);
  assert.throws(() => { globe.cloudGapAmount = 2; }, RangeError);
  globe.setCloudGap({ latitude: 10, longitude: 20 });
  assert.equal(globe.cloudGapAmount, 1);
  globe.cloudGapAmount = .3;
  globe.setCloudGap(null);
  globe.cloudGapAmount = .7;
  assert.equal(globe.cloudGapAmount, 0, 'a removed gap stays removed');
});

test('procedural detail keeps the mean wind and never touches a reflectance', t => {
  const globe = new Globe({ cloudAlbedo: .92 });
  t.after(() => globe.dispose());
  const { weatherMap, lighting } = globe.material.uniforms, { mipmaps } = weatherMap.value;
  const source = globe.material.fragmentShader;
  const even = +source.match(/const vec3 EVEN=vec3\((\.\d+),\.5,\.5\);/)[1];
  const mean = list => list.reduce((s, x) => s + x, 0) / list.length;
  // A driver that rounds every level down would thin the cloud with distance.
  assert.equal(weatherMap.value.generateMipmaps, false);
  assert.deepEqual(mipmaps.map(m => m.width), [128, 64, 32, 16, 8, 4, 2, 1]);
  const red = mipmaps.map(({ data }) => Array.from({ length: data.length / 4 }, (_, i) => data[4 * i] / 255 - even));
  for (const [i, level] of red.entries()) assert.ok(Math.abs(mean(level)) < .002, `level ${i}: ${mean(level)}`);
  const wind = mean(red[0].map(x => clamp(1 + .8 * x, .25, 2.2)));
  assert.ok(Math.abs(wind - 1) < .02, `mean wind ${wind} of ${lighting.value.z}`);

  // Noise added to the clouds moved the mean of small patches by 26 percent rms.
  const read = source.match(/vec2 bank\([^]*?\n\}/)[0], cloud = source.slice(source.indexOf('  if(cloudy()){\n    // Below the horizon'), source.indexOf('#else\n      // The view and the shadow'));
  assert.ok(cloud.length > 500);
  assert.doesNotMatch(read + cloud, /weatherMap|EVEN/);
  assert.deepEqual([...(read + cloud).matchAll(/\bcloud\*?=[^;]*/g)].map(m => m[0]), ['cloud=reflectance(share,atlas(p)+wind,grad),edge=0.', 'cloud=top.x']);
});
