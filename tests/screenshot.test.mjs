import test from 'node:test';
import assert from 'node:assert/strict';
import { captureCanvasPng } from '../engine/screenshot.js';

const alpha = colour => Number(colour.match(/([\d.]+)\)$/)[1]);

// A monospace canvas: every character is 0.6 em wide. Records each text.
function fixture(t) {
  const texts = [], fills = [];
  const g = {
    font: '', drawImage() {},
    createLinearGradient: (x0, y0) => ({ top: y0, stops: [], addColorStop(at, colour) { this.stops.push([at, alpha(colour)]); } }),
    fillRect(x, y, w, h) { fills.push({ x, y, w, h, top: this.fillStyle.top, stops: this.fillStyle.stops }); },
    measureText(text) { return { width: text.length * .6 * Number(this.font.match(/([\d.]+)px/)[1]) }; },
    fillText(text, x, y) { assert.equal(this.textAlign, 'left', 'also on a page from right to left'); texts.push({ text, x, y, end: x + this.measureText(text).width, size: Number(this.font.match(/([\d.]+)px/)[1]), colour: this.fillStyle }); }
  };
  const before = globalThis.document;
  globalThis.document = { createElement: () => ({ getContext: () => g, toBlob: done => done(new Blob(['png'])) }) };
  t.after(() => { if (before === undefined) delete globalThis.document; else globalThis.document = before; });
  return async (width, height, options) => {
    texts.length = fills.length = 0;
    const result = await captureCanvasPng({ width, height }, { withCaption: true, download: false, ...options });
    return { result, texts: [...texts], fills: [...fills] };
  };
}
const caption = { prefix: 'WHEN STARS GROW DARK', subject: 'Virgo Cluster', credit: 'Legacy Surveys / D. Lang (Perimeter Institute)' };

test('a wide picture keeps the credit at the right end of the caption line', async t => {
  const { texts, fills, result } = await fixture(t)(1280, 720, caption);
  assert.deepEqual(texts.map(q => q.text), ['WHEN STARS GROW DARK', '  ·  Virgo Cluster', caption.credit]);
  assert.equal(new Set(texts.map(q => q.y)).size, 1);
  assert.ok(Math.abs(texts[2].end - (1280 - 14)) < 1e-9);
  assert.ok(Math.abs(fills[0].h - 14 * 3.4) < 1e-9 && fills[0].top === fills[0].y);
  assert.deepEqual([result.width, result.height, result.bytes], [1280, 720, 3]);
});

test('a narrow picture gives the credit its own line below the title', async t => {
  const draw = fixture(t);
  for (const [w, h] of [[390, 844], [320, 568], [780, 1688], [600, 400]]) {
    const { texts, fills } = await draw(w, h, caption);
    const credit = texts.filter(q => caption.credit.includes(q.text));
    assert.equal(credit.map(q => q.text).join(' '), caption.credit, w + ' px');
    const title = texts.find(q => q.text === caption.prefix);
    for (const q of credit) {
      assert.ok(q.x >= 12 && q.end <= w - 12 && q.y < h);
      if (q.y !== title.y) assert.ok(q.y - title.y >= q.size);
      assert.ok(q.y - q.size > fills[0].top);
    }
    if (w <= 390) assert.ok(credit.every(q => q.y > title.y));
  }
});

test('a caption without a credit draws the title and nothing else', async t => {
  const { texts, fills } = await fixture(t)(1280, 720, { ...caption, credit: '' });
  assert.deepEqual(texts.map(q => [q.text, q.x, q.y, q.colour]), [
    ['WHEN STARS GROW DARK', 14, 720 - 14 * .78, 'rgba(232,196,122,0.90)'],
    ['  ·  Virgo Cluster', 14 + 20 * .6 * 10, 720 - 14 * .78, 'rgba(242,240,234,0.78)']
  ]);
  assert.equal(fills.length, 1);
});

test('an upright picture has text that stays readable on a phone', async t => {
  const draw = fixture(t);
  for (const [w, h] of [[1080, 1920], [1180, 2556], [1290, 2796], [1170, 1560], [1080, 1350], [1080, 1080], [390, 520]]) {
    const { texts } = await draw(w, h, caption);
    assert.ok(texts[0].size * 390 / w >= 9.5, `${texts[0].size} px in ${w} x ${h}`);
  }
  assert.equal((await draw(1920, 1080, caption)).texts[0].size, 16);
});

test('a caption is readable over a white subject', async t => {
  const draw = fixture(t), full = 'word '.repeat(200).trim();
  const light = c => { c /= 255; return c <= .04045 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4; };
  const rows = texts => new Set(texts.map(q => q.y)).size;
  assert.equal(rows((await draw(320, 180, { credit: full.slice(0, 11 * 50 - 1) })).texts), 11);
  for (const [w, h, options] of [[390, 844], [1180, 2556], [1280, 800], [1920, 1080], [320, 180], [180, 320], [320, 180, { credit: full.slice(0, 11 * 50 - 1) }], [180, 320, { ...caption, credit: full.slice(0, 299) }]]) {
    const { texts, fills: [shade] } = await draw(w, h, options ?? caption);
    const [[from, clear], [deep, dark], [end, full]] = shade.stops;
    assert.deepEqual([from, clear, end], [0, 0, 1]);
    assert.ok(full >= dark);
    for (const q of texts) {
      assert.ok(shade.top + deep * shade.h <= q.y - q.size, 'full depth above ' + q.text);
      // Grey stands for the three channels, which are almost equal here.
      const back = 7 * dark + 255 * (1 - dark), front = (/^rgba\(232/.test(q.colour) ? 196 : 240) * alpha(q.colour) + back * (1 - alpha(q.colour));
      const ratio = (light(front) + .05) / (light(back) + .05);
      assert.ok(ratio >= 4.5, `${q.text} has a contrast of ${ratio.toFixed(2)}`);
    }
  }
});

// Every text lies inside the picture, and two texts never overlap.
function inside(texts, w, h) {
  for (const q of texts) assert.ok(q.x >= 12 && q.end <= w - 12 && q.y < h && q.y - q.size >= 0, JSON.stringify(q) + ' in ' + w + ' x ' + h);
  const rows = [...new Set(texts.map(q => q.y))].sort((a, b) => a - b);
  for (let i = 1; i < rows.length; i++) assert.ok(rows[i] - rows[i - 1] >= texts[0].size * 1.4);
  for (const [i, q] of texts.entries()) if (i && texts[i - 1].y === q.y) assert.ok(q.x >= texts[i - 1].end - 1e-9);
}
const address = 'https://www.example.org/' + 'abcdefghi/'.repeat(5) + 'x';

test('from 320 x 180 pixels upwards, upright or not, title and credit always fit', async t => {
  const draw = fixture(t), sizes = [];
  assert.equal(address.length, 75);
  for (const long of [320, 333, 390, 480, 568, 640, 667, 844, 1024, 1280, 1700, 1920, 2560, 3840, 7680])
    for (let short = 180; short <= Math.min(long, 4320); short = short < 420 ? short + 6 : Math.round(short * 1.17)) sizes.push([long, short], [short, long]);
  assert.ok(sizes.length > 800);
  // The longest title of the first application that uses it, and its longest credit.
  const subject = 'Observable Universe (~93 Gly · ESA/Planck Collaboration)';
  for (const credit of [caption.credit, address, 'Images from ' + address + ' under CC BY 4.0']) for (const [w, h] of sizes) {
    const { texts, fills } = await draw(w, h, { prefix: caption.prefix, subject, credit });
    const bare = list => list.join('').replaceAll(' ', '');
    assert.equal(bare(texts.map(q => q.text)).replace('·Obs', 'Obs'), bare([caption.prefix, subject, credit]), w + ' x ' + h);
    assert.ok(texts.every(q => q.size >= 10));
    assert.ok(fills[0].y >= 0 && fills[0].y + fills[0].h === h && fills[0].y <= texts[0].y - texts[0].size);
    inside(texts, w, h);
  }
});

test('a smaller picture grows to the smallest size with a caption and keeps its shape', async t => {
  const draw = fixture(t);
  for (const [w, h, wide, high] of [[300, 250, 320, 267], [319, 180, 320, 181], [180, 319, 181, 320], [320, 179, 322, 180], [160, 90, 320, 180], [100, 200, 180, 360],
    [12, 300, 180, 4500], [250, 250, 320, 320], [1, 1, 320, 320]]) {
    const { result, texts, fills } = await draw(w, h, caption);
    assert.deepEqual([result.width, result.height], [wide, high], w + ' x ' + h);
    assert.ok(Math.abs(wide / high / (w / h) - 1) < 1 / 180);
    assert.equal(texts.map(q => q.text).join('').replace(/[ ·]/g, ''), (caption.prefix + caption.subject + caption.credit).replaceAll(' ', ''));
    assert.equal(fills[0].y + fills[0].h, high);
    inside(texts, wide, high);
    for (const options of [{ ...caption, withCaption: false }, {}]) {
      const { result, texts } = await draw(w, h, options);
      assert.deepEqual([result.width, result.height, result.bytes, texts.length], [w, h, 3, 0]);
    }
  }
});

test('the size counts before anything is copied', async t => {
  const draw = fixture(t), copied = [];
  const create = globalThis.document.createElement;
  globalThis.document.createElement = () => { const out = create(), g = out.getContext(); return { ...out, getContext: () => ({ ...g, drawImage: () => copied.push(1) }) }; };
  for (const [w, h] of [[0, 720], [1280, 0], [0, 0], [undefined, 720]])
    await assert.rejects(draw(w, h, caption), error => error instanceof RangeError && error.message.includes(w + ' x ' + h));
  assert.equal(copied.length, 0);
  // A strip that would grow without a limit is refused too.
  await assert.rejects(draw(2, 4000, caption), error => error instanceof RangeError && error.message.includes('2 x 4000'));
  await assert.rejects(draw(300, 6, caption), RangeError);
  assert.equal(copied.length, 0);
  // beforeDraw may change the size, so it comes first.
  const canvas = { width: 0, height: 0 }, options = { ...caption, withCaption: true, download: false };
  const saved = await captureCanvasPng(canvas, { ...options, beforeDraw() { canvas.width = 1280; canvas.height = 720; } });
  assert.deepEqual([saved.width, saved.height, copied.length], [1280, 720, 1]);
});

test('a caption that does not fit is an error and never cut off', async t => {
  const draw = fixture(t);
  for (const [w, h] of [[320, 180], [180, 320]]) {
    const long = await draw(w, h, { credit: 'word '.repeat(90).trim() });
    inside(long.texts, w, h);
    await assert.rejects(draw(w, h, { credit: 'word '.repeat(200).trim() }), error => error instanceof RangeError && /too long/.test(error.message));
  }
});

test('prefix and subject fill their lines together', async t => {
  const draw = fixture(t), rows = texts => [...new Set(texts.map(q => q.y))].map(y => texts.filter(q => q.y === y));
  // 49 characters fit in a line and 11 lines in the picture.
  const { texts } = await draw(320, 180, { prefix: caption.prefix, subject: 'word '.repeat(101).trim() });
  inside(texts, 320, 180);
  const lines = rows(texts);
  assert.equal(lines.length, 11);
  assert.deepEqual(lines[0].map(q => q.text), [caption.prefix, '  ·  word word word word word']);
  assert.notEqual(lines[0][0].colour, lines[0][1].colour);
  assert.ok(lines.slice(1).every(line => line.length === 1 && line[0].x === 12 && line[0].colour === lines[0][1].colour));
  // The dot between them goes with the line break.
  const long = 'x'.repeat(30);
  assert.deepEqual(rows((await draw(320, 180, { prefix: caption.prefix, subject: long })).texts).map(line => line.map(q => q.text)), [[caption.prefix], [long]]);
  // The credit takes the end of the last title line if it fits there as a whole.
  const both = rows((await draw(320, 180, { prefix: caption.prefix, subject: long, credit: 'ESA' })).texts);
  assert.deepEqual(both.map(line => line.map(q => q.text)), [[caption.prefix], [long, 'ESA']]);
  assert.ok(Math.abs(both[1][1].end - 308) < 1e-9);
});

test('a credit wider than the picture wraps between words', async t => {
  const draw = fixture(t), lines = (await draw(180, 320, caption)).texts.filter(q => caption.credit.includes(q.text));
  assert.deepEqual(lines.map(q => q.text), ['Legacy Surveys / D. Lang', '(Perimeter Institute)']);
  const alone = await draw(180, 320, { credit: caption.credit });
  assert.deepEqual(alone.texts, lines);
});

test('an address wider than the picture starts in the current line and is split between characters', async t => {
  const draw = fixture(t);
  const alone = await draw(320, 568, { credit: address });
  assert.deepEqual(alone.texts.map(q => q.text), [address.slice(0, 49), address.slice(49)]);
  // 49 characters fit. The address takes what the words before it leave, and the
  // words behind it go on after its end.
  const { texts } = await draw(320, 568, { credit: 'Images from ' + address + ' under CC BY 4.0' });
  assert.deepEqual(texts.map(q => q.text), ['Images from ' + address.slice(0, 37), address.slice(37) + ' under CC', 'BY 4.0']);
  // Without room for a single character the line stays as it is.
  const full = 'a'.repeat(48);
  assert.deepEqual((await draw(320, 568, { credit: full + ' ' + address })).texts.map(q => q.text), [full, address.slice(0, 49), address.slice(49)]);
});

const accents = ['e\u0301', '\u{1F469}\u200d\u{1F680}', '\u{1F1E9}\u{1F1EA}', '\u{1F44B}\u{1F3FD}', '\u2764\ufe0f', '\u0915\u094d\u0937', '\u1112\u1161\u11ab', '\u5929', 'n'];
test('a split never cuts through an accent, a flag, a joined emoji or a syllable', async t => {
  const { texts } = await fixture(t)(180, 320, { credit: accents.join('').repeat(12) });
  assert.ok(texts.length > 3);
  assert.equal(texts.map(q => q.text).join(''), accents.join('').repeat(12));
  for (const q of texts) assert.equal(q.text.replace(new RegExp(accents.join('|'), 'gu'), ''), '');
  inside(texts, 180, 320);
});

// Browsers from before Intl.Segmenter.
const older = t => {
  const segmenter = Intl.Segmenter;
  t.after(() => { Intl.Segmenter = segmenter; });
  return on => { Intl.Segmenter = on ? undefined : segmenter; };
};

test('the full size is allocated after the caption fits and freed when the picture is saved', async t => {
  const draw = fixture(t), create = globalThis.document.createElement, log = [];
  let broken = false;
  globalThis.document.createElement = () => {
    const out = create(), size = { width: 300, height: 150 };
    for (const side of ['width', 'height']) Object.defineProperty(out, side, { get: () => size[side], set(n) { size[side] = n; log.push(side + ' ' + n); out.getContext().font = ''; } });
    const { toBlob } = out;
    out.toBlob = done => { log.push('save'); if (broken) throw new DOMException('Tainted', 'SecurityError'); toBlob(done); };
    return out;
  };
  const freed = ['width 1280', 'height 720', 'save', 'height 0', 'width 0'];
  await draw(1280, 720, caption);
  assert.deepEqual(log.splice(0), freed);
  broken = true;
  await assert.rejects(draw(1280, 720, caption), { name: 'SecurityError' });
  assert.deepEqual(log.splice(0), freed);
  await assert.rejects(draw(3840, 2160, { ...caption, credit: 'word '.repeat(9000) }), /too long/);
  assert.deepEqual(log, []);
  // A picture that cannot be copied frees the full size as well.
  create().getContext().drawImage = () => { throw new DOMException('Empty', 'InvalidStateError'); };
  await assert.rejects(draw(1280, 720, caption), { name: 'InvalidStateError' });
  assert.deepEqual(log, freed.filter(step => step !== 'save'));
});

test('an older browser never splits a word and sets the caption in smaller type', async t => {
  const draw = fixture(t), old = older(t), near = (a, b) => assert.ok(a <= b && a > b * .995, a + ' instead of ' + b);
  old(true);
  // Khmer: two words of six syllables each. A syllable has up to five characters.
  const syllable = '\u1780\u17d2\u179a\u17bb\u1784', khmer = syllable.repeat(6);
  for (const word of [khmer, accents.filter(c => c !== '\u5929').join('') + '-2026', 'https://www.example.org/abcdefghi/abcdefg']) {
    const { texts } = await draw(180, 320, { ...caption, credit: 'Images ' + word + ' 2026' });
    assert.equal(texts.filter(q => q.text.includes(word)).length, 1);
    assert.equal(new Set(texts.map(q => q.size)).size, 1, 'one size for the caption');
    near(texts[0].size, 156 / .6 / word.length);
    inside(texts, 180, 320);
  }
  // The largest type that fits, down to exactly six tenths.
  for (const [w, h, n, size] of [[320, 568, 60, 296 / 36], [1290, 2796, 80, 1238 / 48], [720, 1280, 100, 692 / 60], [720, 1280, 101, 692 / 60.6]]) near((await draw(w, h, { credit: 'x'.repeat(n) })).texts[0].size, size);
  // Type that nobody could read is an error, like any text without room.
  for (const [w, h, n] of [[180, 320, 44], [720, 1280, 102], [1290, 2796, 103], [180, 320, 16000]])
    await assert.rejects(draw(w, h, { credit: 'x'.repeat(n) }), error => error instanceof RangeError && /too long/.test(error.message));
  // The same words with a segmenter: normal type, and no syllable is cut.
  old(false);
  const { texts } = await draw(180, 320, { credit: khmer });
  assert.ok(texts.length > 1 && texts.every(q => q.size === 10));
  const starts = new Set(Array.from(new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(khmer), s => s.index));
  let at = 0;
  for (const { text } of texts) { assert.ok(starts.has(at)); at += text.length; }
});

test('letters that do not shrink in proportion are measured again at the smallest size', async t => {
  const draw = fixture(t), create = globalThis.document.createElement;
  older(t)(true);
  // Hinted letters: wider than expected at every size but the smallest.
  let extra = 1;
  globalThis.document.createElement = () => { const out = create(), g = out.getContext(), measure = g.measureText; g.measureText = function (text) { return { width: measure.call(this, text).width * (/ 6px/.test(this.font) ? 1 : extra) }; }; return out; };
  extra = 1.02;
  assert.equal((await draw(320, 568, { credit: 'x'.repeat(82) })).texts[0].size, 6);
  await assert.rejects(draw(320, 568, { credit: 'x'.repeat(83) }), RangeError);
});

test('smaller type also has smaller lines', async t => {
  const draw = fixture(t);
  older(t)(true);
  // The long word sets the type to 6 px, and 21 lines of it need 189 of 320 pixels.
  const words = count => Array(count).fill('x'.repeat(43)).join(' ');
  const { texts, fills: [shade] } = await draw(180, 320, { credit: words(21) });
  const rows = texts.map(q => q.y);
  assert.equal(new Set(rows).size, 21);
  assert.ok(texts.every(q => q.size === texts[0].size && q.size < 6.1));
  assert.ok(rows.slice(1).every((y, i) => Math.abs(y - rows[i] - 9) < 1e-9));
  inside(texts, 180, 320);
  assert.ok(shade.top + shade.stops[1][0] * shade.h <= rows[0] - texts[0].size);
  // The space above the caption still counts.
  assert.equal((await draw(180, 320, { credit: words(34) })).texts.length, 34);
  await assert.rejects(draw(180, 320, { credit: words(35) }), RangeError);
});

test('a credit beside a title in smaller type ends at the margin', async t => {
  const draw = fixture(t);
  older(t)(true);
  const { texts } = await draw(320, 568, { prefix: 'x'.repeat(60), subject: 'Virgo Cluster', credit: 'Legacy / ESA' });
  assert.deepEqual(texts.map(q => q.text), ['x'.repeat(60), 'Virgo Cluster', 'Legacy / ESA']);
  assert.ok(texts[0].size < 10 && texts.every(q => q.size === texts[0].size) && texts[1].y === texts[2].y);
  assert.ok(Math.abs(texts[2].end - 308) < 1e-9);
});

test('an older browser still breaks Chinese and Japanese, but only between two whole characters', async t => {
  const draw = fixture(t), old = older(t);
  for (const credit of ['\u5929\u6587\u53f0'.repeat(14), '\u9280\u6cb3\u306e\u5199\u771f'.repeat(8), '\u{20000}\u5929'.repeat(20)]) {
    old(false);
    const native = (await draw(180, 320, { ...caption, credit })).texts;
    old(true);
    assert.deepEqual((await draw(180, 320, { ...caption, credit })).texts, native, credit);
    assert.ok(native.length > 2);
    inside(native, 180, 320);
  }
  // Marks, variation selectors and Latin letters stay with what stands before them.
  const parts = ['\u5929', '\u6587', '\u53f0', '\u5199', '\u304b\u3099', '\u30ab', '\u908a\u{E0100}', '\u5929\ufe00', 'n', '\u0301', '\u3002'];
  let seed = 7;
  const next = n => (seed = (seed * 48271) % 2147483647) % n;
  for (let i = 0; i < 200; i++) {
    const credit = '\u5929' + Array.from({ length: 150 }, () => parts[next(parts.length)]).join('');
    old(false);
    const starts = new Set(Array.from(new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(credit), s => s.index));
    old(true);
    let at = 0;
    for (const { text } of (await draw(320, 480, { credit })).texts) { assert.ok(starts.has(at), JSON.stringify(credit) + ' at ' + at); at += text.length; }
    assert.equal(at, credit.length);
  }
  // A letter with its mark is no obstacle: every line takes all that has room.
  const credit = '\u671b\u9060\u93e1\u73ed\u304b\u3099\u64ae\u5f71\u3057\u305f'.repeat(12);
  for (let before = 0; before < 12; before++) {
    const lines = (await draw(320, 568, { credit: 'x'.repeat(before + 1) + ' ' + credit })).texts.map(q => q.text);
    for (const [i, line] of lines.slice(1).entries()) assert.ok(lines[i].length === 49 || lines[i].length === 48 && line.startsWith('\u304b\u3099'), JSON.stringify(lines));
  }
});

test('every Chinese or Japanese character starts a new one, whatever stands before it', () => {
  const segments = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
  let seen = 0;
  for (let c = 0; c < 0x110000; c++) {
    const letter = c >= 0xd800 && c < 0xe000 ? '' : String.fromCodePoint(c);
    if (!/(?=[\p{sc=Han}\p{sc=Hira}\p{sc=Kana}])(?!\p{M})/u.test(letter)) continue;
    seen++;
    for (const before of ['\u5929', 'n\u0301', '\u{1F469}\u200d', '\u1780\u17d2']) assert.equal([...segments.segment(before + letter)].pop().segment, letter, c.toString(16));
  }
  assert.ok(seen > 90000);
});

test('a line ends at every space of Unicode except the no-break spaces', async t => {
  const draw = fixture(t), words = ['International', 'Astronomy', 'Observatory'];
  // Everything that a script or Unicode calls white space, and the zero width space.
  const spaces = Array.from({ length: 0xffff }, (_, i) => String.fromCharCode(i)).filter(c => /[\s\p{White_Space}\u200b]/u.test(c));
  const fixed = ['\u00a0', '\u2007', '\u202f', '\ufeff'];
  assert.equal(spaces.length, 27);
  // A split word keeps such a space away from both ends of a line.
  const old = older(t);
  for (const space of ['\u00a0', '\u2007', '\u202f']) for (const words of [['International', 'Space', 'Agency', 'Archive'], ['\u5929\u6587\u53f0'.repeat(4) + '\u5929', '\u5929\u6587'.repeat(6), '\u5929'.repeat(20)]])
    for (let before = 0; before < 27; before++) for (const without of /International/.test(words) ? [false] : [false, true]) {
      old(without);
      const credit = 'x'.repeat(before) + words.join(space), { texts } = await draw(180, 320, { credit });
      assert.equal(texts.map(q => q.text).join(''), credit);
      assert.ok(texts.length > 1 && texts.every(q => q.text === q.text.trim() && q.text.length <= 26), JSON.stringify(texts.map(q => q.text)));
      if (!before && words[1] === 'Space') assert.deepEqual(texts.map(q => q.text), ['International' + space + 'Space' + space + 'Agenc', 'y' + space + 'Archive']);
    }
  old(false);
  // More of them than a line holds are split like letters.
  assert.equal((await draw(180, 320, { credit: 'a' + '\u00a0'.repeat(60) + 'b' })).texts.length, 3);
  for (const space of spaces) {
    const { texts } = await draw(180, 320, { credit: words.join(space) }), name = 'U+' + space.charCodeAt(0).toString(16);
    if (fixed.includes(space)) assert.deepEqual(texts.map(q => q.text), [words.join(space).slice(0, 26), words.join(space).slice(26)], name);
    else assert.deepEqual(texts.map(q => q.text), [words[0] + space + words[1], words[2]], name);
  }
});

test('spaces around a text are gone before anything is measured', async t => {
  const draw = fixture(t), plain = await draw(1280, 720, caption);
  let longest = 0;
  const create = globalThis.document.createElement;
  globalThis.document.createElement = () => { const out = create(), g = out.getContext(), measure = g.measureText; g.measureText = function (text) { longest = Math.max(longest, text.length); return measure.call(this, text); }; return out; };
  for (const space of [' ', '\u2009', '\n', '\u00a0']) {
    const gap = space.repeat(16000), many = await draw(1280, 720, { prefix: gap + caption.prefix + gap, subject: gap + caption.subject + gap, credit: gap + caption.credit + gap });
    assert.deepEqual(many.texts, plain.texts);
    assert.deepEqual((await draw(1280, 720, { credit: gap })).texts, []);
  }
  // A zero width space at the start is no word and does not eat the dot.
  assert.deepEqual((await draw(1280, 720, { ...caption, subject: '\u200b' + caption.subject + '\u200b' })).texts, plain.texts);
  assert.deepEqual((await draw(1280, 720, { credit: 'ESA\u200b' })).texts.map(q => q.text), ['ESA']);
  // Characters without a shape between two words never take the space with them.
  for (const between of ['\u200b\u200e ', ' \u200e\u200b', '\u200b\u200e\u200b\u2060 ', '\u200b\u00a0\u200b', '\u200b\u200e\u200b \u200e\u200b'])
    assert.equal((await draw(1280, 720, { credit: 'ESO' + between + 'Survey' })).texts.map(q => q.text).join('').replaceAll('\u00a0', ' '), 'ESO Survey', JSON.stringify(between));
  assert.deepEqual((await draw(1280, 720, { credit: 'ESO\u200b\u200e\u200bSurvey' })).texts.map(q => q.text), ['ESO\u200bSurvey']);
  // Without anything to see there is no caption: no text, no shade, no smallest size.
  for (const credit of ['\u200b', '\u200b \u0085', '\u2060', '\u200d\ufeff', '\u00ad', '\ufe0f', undefined]) for (const [w, h] of [[1280, 720], [100, 100]]) {
    const { texts, fills } = await draw(w, h, { prefix: '', subject: ' ', credit });
    assert.deepEqual([texts, fills], [[], []], JSON.stringify(credit));
  }
  assert.ok(longest < 100, longest + ' characters measured');
});
