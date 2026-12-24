// Synchronous WebGL2 canvas PNG capture with optional bottom gradient caption bar.

// Every Unicode space at which a line may end. The no-break spaces are left out
// on purpose. The zero width space marks the words of Khmer or Thai.
const SPACES = /((?:(?![\u00a0\u2007\u202f])[\p{White_Space}\u200b])+)/u;
const SPACE = /\p{White_Space}/u;
// Spaces and characters without a shape draw nothing.
const VISIBLE = /[^\p{White_Space}\p{Default_Ignorable_Code_Point}\p{Cc}]/u;

// Characters that forbid a line end on either side.
const GLUE = /[\u00a0\u2007\u202f\u2060\ufeff]/;

// The parts into which a word that is wider than a line may be split. An accent,
// a flag, a joined emoji or a syllable is one part for Intl.Segmenter. A browser
// without it splits only in front of a Chinese or Japanese character, where a new
// character always begins. Any other word stays whole there. A no-break space
// stays with both of its neighbours as long as the three fit in a line.
function pieces(word, fits) {
  const segmented = typeof Intl === 'object' && typeof Intl.Segmenter === 'function';
  const parts = segmented ? Array.from(new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(word), s => s.segment)
    : word.split(/(?=[\p{sc=Han}\p{sc=Hira}\p{sc=Kana}])(?!\p{M})/u);
  const glued = [];
  for (const part of parts) {
    const last = glued.length - 1;
    if (last >= 0 && (GLUE.test(part[0]) || GLUE.test(glued[last].slice(-1))) && fits(glued[last] + part)) glued[last] += part;
    else glued.push(part);
  }
  return glued;
}

// The parts of a text, each with the space before it. The first one gets a dot,
// which joins it to the text before.
function split(wide, limit, text, colour) {
  const parts = [];
  let gap = '  ·  ';
  // Words stand at the even places, the spaces between them at the odd ones.
  const list = String(text || '').trim().split(SPACES);
  for (let i = 0; i < list.length; i += 2) {
    if (!VISIBLE.test(list[i])) {
      // A word without a shape is left out, but a space in it or behind it stays.
      if (!SPACE.test(gap)) gap = (list[i] + list[i + 1]).match(SPACE)?.[0] ?? gap;
      continue;
    }
    for (const part of wide(list[i]) > limit ? pieces(list[i], text => wide(text) <= limit) : [list[i]]) {
      parts.push({ gap, text: part, colour });
      gap = '';
    }
    gap = list[i + 1];
  }
  return parts;
}

const width = (wide, line) => line.reduce((sum, run) => sum + wide(run.text), 0);
// Lay out the parts as lines of coloured runs. A part that starts a line drops
// the space before it. Neighbours of one colour become one run.
function flow(wide, limit, parts) {
  const lines = [];
  for (const { gap, text, colour } of parts) {
    const line = lines[lines.length - 1] || [], last = line[line.length - 1];
    const longer = last?.colour === colour ? [...line.slice(0, -1), { text: last.text + gap + text, colour }] : [...line, { text: gap + text, colour }];
    if (last && width(wide, longer) <= limit) lines[lines.length - 1] = longer;
    else lines.push([{ text, colour }]);
  }
  return lines;
}

const GOLD = 'rgba(232,196,122,0.90)', WHITE = 'rgba(242,240,234,0.78)', GREY = 'rgba(242,240,234,0.74)';
// Lays out the texts at the bottom of the picture and returns the function that
// draws them. A licence can require the credit, so a caption that does not fit is
// an error and never cut off.
function layOut(g, w, h, prefix, subject, credit) {
  const pad = Math.round(Math.max(12, Math.min(w, h) * 0.02)), limit = w - 2 * pad;
  // A phone shows an upright or square picture at its own width, so the width alone
  // sets the size there. 0.026 of 390 pixels are 10.
  let size = Math.round(Math.max(10, h < w ? Math.min(h * 0.0145, w * 0.026) : w * 0.026));
  const font = px => { size = px; g.font = `500 ${px}px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace`; };
  const wide = text => g.measureText(text).width;
  const tooLong = () => new RangeError(`The caption is too long for a picture of ${w} x ${h} pixels`);
  font(size);
  const title = [...split(wide, limit, prefix, GOLD), ...split(wide, limit, subject, WHITE)], source = split(wide, limit, credit, GREY);

  // A part that is still wider than a line sets the whole caption in smaller
  // type, down to six tenths. Below that nobody could read it.
  const widest = () => [...title, ...source].reduce((most, part) => Math.max(most, wide(part.text)), 0);
  const least = size * 0.6, over = widest() / limit;
  if (over > 1) {
    font(Math.max(least, 0.999 * size / over));
    if (widest() > limit) font(least);
    if (widest() > limit) throw tooLong();
  }
  const pitch = Math.round(size * 1.5);

  // The credit stands at the right end of the last title line if there is room.
  // Otherwise it starts a line of its own.
  const lines = flow(wide, limit, title), own = flow(wide, limit, source), last = lines[lines.length - 1];
  const beside = last && own.length === 1 && width(wide, last) + 40 + width(wide, own[0]) <= limit;
  if (!beside) lines.push(...own);
  const base = h - pad * 0.78, height = pitch * (lines.length - 1);
  if (height + pitch > base) throw tooLong();

  // The shade has its full depth from just above the first line down to the edge.
  const shade = Math.min(h, pad * 3.4 + height), end = beside && w - pad - width(wide, own[0]);
  const draw = (line, x, y) => {
    for (const { text, colour } of line) {
      g.fillStyle = colour;
      g.fillText(text, x, y);
      x += wide(text);
    }
  };
  return () => {
    const grad = g.createLinearGradient(0, h - shade, 0, h);
    grad.addColorStop(0, 'rgba(4,6,10,0)');
    grad.addColorStop(Math.max(0, 1 - (h - base + height + size * 1.3) / shade), 'rgba(4,6,10,0.74)');
    grad.addColorStop(1, 'rgba(4,6,10,0.78)');
    g.fillStyle = grad;
    g.fillRect(0, h - shade, w, shade);
    g.textBaseline = 'bottom';
    // Every line is placed by its left end, also on a page that reads from right to left.
    g.textAlign = 'left';
    // The canvas has forgotten the type since the layout, because its size was set.
    font(size);
    lines.forEach((line, i) => draw(line, pad, base - height + pitch * i));
    if (beside) draw(own[0], end, base);
  };
}

// The smallest picture that takes a caption, upright or not, and the longest side
// to which a smaller one is enlarged for it.
const LONG = 320, SHORT = 180, MOST = 8192;

export async function captureCanvasPng(canvas, {
  filename = 'capture.png',
  beforeDraw = null,
  prefix = '',
  subject = '',
  credit = '',
  withCaption = false,
  download = true
} = {}) {
  if (typeof beforeDraw === 'function') beforeDraw();
  const captioned = withCaption && [prefix, subject, credit].some(text => VISIBLE.test(text || ''));
  let w = canvas.width || 1280;
  let h = canvas.height || 720;
  if (captioned) {
    const long = Math.max(canvas.width, canvas.height), short = Math.min(canvas.width, canvas.height);
    const grow = Math.max(1, LONG / long, SHORT / short);
    if (!(short > 0) || grow > 1 && !(long * grow <= MOST))
      throw new RangeError(`A picture of ${canvas.width} x ${canvas.height} pixels has no room for a caption`);
    // The tiny difference keeps a side of exactly 320 from becoming 321.
    if (grow > 1) [w, h] = [w, h].map(n => Math.ceil(n * grow - 1e-9));
  }
  const out = document.createElement('canvas');
  const g = out.getContext('2d');
  // A caption that does not fit is found before the full size is allocated.
  const caption = captioned && layOut(g, w, h, prefix, subject, credit);
  let blob;
  try {
    out.width = w;
    out.height = h;
    g.drawImage(canvas, 0, 0, w, h);
    if (caption) caption();
    blob = await new Promise(res => out.toBlob(res, 'image/png'));
  } finally {
    // Without the reset the browser keeps the pixels until its next garbage collection.
    out.width = out.height = 0;
  }
  if (blob && download) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
  }
  return { width: w, height: h, filename, bytes: blob?.size || 0, blob };
}
