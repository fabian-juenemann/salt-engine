// Run with node --test tests/tone.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ACESFilmicToneMapping, Color, NoToneMapping, PerspectiveCamera, Scene, ShaderMaterial } from 'three';
import { TONE_MODES, ToneCurve, toneFunction, toneGLSL, toneMap } from '../engine/tone.js';
import { warmPhoto } from '../engine/photo.js';

const hue = c => new Color(...c).getHSL({}, 'srgb-linear').h * 360;
const turn = (a, b) => { const d = Math.abs(hue(a) - hue(b)); return Math.min(d, 360 - d); };
const COLOURS = [[1, .55, .25], [.55, .72, 1], [1, .25, .05], [.9, .8, .5]];

test('greys look the same in the film modes, and every curve stays in range and rises', () => {
  for (const e of [.01, .18, 1, 6, 80]) {
    const film = toneMap([e, e, e], { mode: 'channel' })[0];
    for (const mode of ['luminance', 'hue']) for (const v of toneMap([e, e, e], { mode })) assert.ok(Math.abs(v - film) < 2e-3, `${mode} ${e}`);
  }
  for (const mode of TONE_MODES) for (const c of COLOURS) {
    let last = -1;
    for (let e = .01; e < 300; e *= 1.5) {
      const out = toneMap(c.map(v => v * e), { mode });
      assert.ok(out.every(v => v >= 0 && v <= 1));
      const top = Math.max(...out); assert.ok(top >= last - 1e-6); last = top;
    }
  }
});

test('hue holds where the film curve per channel turns', () => {
  for (const c of COLOURS) for (const e of [.3, 1, 3, 8]) {
    const scene = c.map(v => v * e);
    assert.ok(turn(toneMap(scene), c) < .5);
    assert.ok(turn(toneMap(scene, { keep: 1 }), c) < .5);
  }
  const orange = [1, .55, .25].map(v => v * 3);
  assert.ok(turn(toneMap(orange, { mode: 'channel' }), orange) > 4);
});

test('keep holds the saturation of bright light', () => {
  const scene = [20, 11, 5], a = toneMap(scene), b = toneMap(scene, { keep: 1 });
  assert.ok(Math.min(...a) / Math.max(...a) > .6);
  assert.ok(Math.abs(Math.min(...b) / Math.max(...b) - .25) < 1e-6);
});

test('the shader text goes in front, survives other patches and leaves without a trace', () => {
  const known = [], shader = () => new ShaderMaterial({ fragmentShader: 'void main(){\n#include <tonemapping_fragment>\n}' });
  const lens = { final: shader(), _edited: (a, b) => known.push([a, b]) }, before = lens.final.fragmentShader, copy = shader();
  const tone = new ToneCurve(lens);
  assert.match(lens.final.fragmentShader, /#define toneMapping saltTone/);
  assert.throws(() => new ToneCurve(lens), /already/);
  assert.equal(tone.add(copy).add(copy), tone);
  assert.equal(copy.fragmentShader, lens.final.fragmentShader);
  lens.final.fragmentShader += '// another patch';
  tone.mode = 'luminance'; tone.keep = .5;
  assert.ok(lens.final.fragmentShader.startsWith(toneGLSL('luminance', .5)));
  assert.throws(() => { tone.mode = 'none'; }, RangeError);
  assert.throws(() => { tone.keep = 2; }, RangeError);
  assert.equal(tone.keep, .5);
  tone.mode = 'channel';
  assert.equal(copy.fragmentShader, before);
  tone.mode = 'hue'; tone.dispose(); tone.dispose();
  assert.equal(lens.final.fragmentShader, before + '// another patch');
  assert.equal(copy.fragmentShader, before);
  assert.ok(known.length >= 5);
});

test('a lens takes one tone curve, also when the first starts as channel', () => {
  const lens = { final: new ShaderMaterial({ fragmentShader: 'void main(){}' }) }, tone = new ToneCurve(lens, { mode: 'channel' });
  assert.equal(toneFunction(lens.final), '');
  assert.throws(() => new ToneCurve(lens, { mode: 'hue' }), /already/);
  tone.mode = 'luminance';
  assert.equal(lens.final.fragmentShader.split('vec3 saltTone').length, 2);
  assert.match(toneFunction(lens.final), /^vec3 saltTone\(vec3 c\)\{[^#]*\}\n$/);
  tone.dispose();
  new ToneCurve(lens).dispose();
});

test('a photo through the lens uses its tone curve, unless the options name one', async () => {
  const seen = [], renderer = {
    isWebGLRenderer: true, toneMapping: ACESFilmicToneMapping, extensions: { has: () => true }, info: { programs: [] },
    getRenderTarget: () => null, getActiveCubeFace: () => 0, getActiveMipmapLevel: () => 0, setRenderTarget() {},
    compileAsync: async object => { for (const m of [object.material].flat()) if (m?.name === 'Salt still') seen.push(m); }
  };
  const lens = { final: new ShaderMaterial({ fragmentShader: 'void main(){}' }), warmup: async () => {} };
  const stage = { renderer, scene: new Scene(), camera: new PerspectiveCamera() };
  const photo = async options => { seen.length = 0; await warmPhoto(stage, { lens, samples: 4, ...options }); return seen[0]; };
  const plain = await photo();
  assert.equal(plain.defines.PHOTO_CURVE, 'ACESFilmicToneMapping');
  const tone = new ToneCurve(lens), hue = await photo();
  assert.equal(hue.defines.PHOTO_CURVE, 'saltTone');
  assert.equal(hue.fragmentShader.replace('\n' + toneFunction(lens.final), ''), plain.fragmentShader);
  assert.equal(await photo(), hue, 'a second photo links nothing');
  // LensPass.setOutput() after the curve adds a photo camera that does not have it.
  lens.photoFinal = new ShaderMaterial({ fragmentShader: 'void main(){}' });
  assert.equal(await photo(), hue, 'a photo camera that came later');
  delete lens.photoFinal;
  tone.mode = 'luminance';
  assert.match((await photo()).fragmentShader, /dot\(c,vec3\(\.2126/);
  assert.equal(await photo({ toneMapping: ACESFilmicToneMapping }), plain);
  assert.equal(await photo({ lens: null }), plain);
  renderer.toneMapping = NoToneMapping;
  assert.equal((await photo()).defines.PHOTO_CURVE, 'LinearToneMapping');
  tone.dispose();
});
