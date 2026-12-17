// Poly Haven metadata search adapter for CC0-1.0 models, textures, and HDRIs.

const ENDPOINTS = Object.freeze({
  model: 'https://api.polyhaven.com/assets?t=models',
  texture: 'https://api.polyhaven.com/assets?t=textures',
  hdri: 'https://api.polyhaven.com/assets?t=hdris',
});

const SLUG_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/;
const INDEX_CACHE = new WeakMap();

const SYNONYM_GROUPS = [
  'chair armchair seat seating stool', 'couch sofa settee loveseat',
  'table desk workbench counter', 'cabinet shelf cupboard dresser drawer bookcase',
  'wood wooden timber lumber plank planks plywood', 'brick bricks brickwork masonry',
  'stone rock boulder granite slate marble cobble cobblestone',
  'concrete cement plaster stucco mortar', 'asphalt tarmac pavement road street',
  'metal metallic steel iron copper brass bronze chrome aluminum',
  'rust rusty corroded oxidized', 'worn weathered aged old vintage antique distressed grunge',
  'fabric cloth textile linen cotton wool velvet canvas', 'carpet rug mat tapestry',
  'dirt soil earth mud ground', 'grass lawn turf meadow moss',
  'tree forest woods pine oak bark log', 'plant foliage vegetation bush shrub fern leaf leaves',
  'tile tiles tiled ceramic porcelain', 'roof roofing shingle shingles slate',
  'sky skies cloud clouds cloudy overcast', 'sunset sunrise dusk dawn twilight',
  'night nighttime midnight dark nocturnal', 'sun sunny sunlight daylight daytime',
  'indoor indoors interior room', 'outdoor outdoors exterior outside',
  'studio softbox lighting backdrop', 'city urban town street alley',
  'lamp light lantern chandelier sconce', 'pot vase bowl jug ceramic pottery clay',
  'box crate barrel container pallet', 'wet damp puddle rain water',
  'snow snowy ice icy frost winter',
];

let synonymMap;

function getSynonyms(word) {
  if (!synonymMap) {
    synonymMap = new Map();
    for (const group of SYNONYM_GROUPS) {
      const words = group.split(' ');
      for (const w of words) {
        let set = synonymMap.get(w);
        if (!set) synonymMap.set(w, (set = new Set()));
        for (const peer of words) if (peer !== w) set.add(peer);
      }
    }
  }
  return synonymMap.get(word);
}

function cleanText(val) {
  if (typeof val !== 'string') return '';
  return val.slice(0, 256).replace(/<[^>]*>/g, ' ').replace(/[<>]/g, '')
    .replace(/[\u0000-\u001F\u007F]+/g, ' ').replace(/\s+/g, ' ').trim();
}

function stem(w) {
  if (w.length > 4 && w.endsWith('ies')) return w.slice(0, -3) + 'y';
  if (w.length > 4 && /(?:sh|ch|x|z|ss)es$/.test(w)) return w.slice(0, -2);
  if (w.length > 3 && w.endsWith('s') && !/(?:ss|us|is)$/.test(w)) return w.slice(0, -1);
  if (w.length > 5 && w.endsWith('ing')) return w.slice(0, -3);
  if (w.length > 5 && w.endsWith('ed')) return w.slice(0, -2);
  return w;
}

function tokenize(str) {
  return str.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
}

function makeField(list) {
  const exact = new Set();
  const stems = new Set();
  for (const item of list) {
    for (const t of tokenize(item)) { exact.add(t); stems.add(stem(t)); }
  }
  return { exact, stems, list: [...exact] };
}

function globMatch(pat, str) {
  let pi = 0, si = 0, star = -1, mark = 0;
  while (si < str.length) {
    if (pi < pat.length && pat[pi] === str[si]) { pi++; si++; }
    else if (pi < pat.length && pat[pi] === '*') { star = pi++; mark = si; }
    else if (star !== -1) { pi = star + 1; si = ++mark; }
    else return false;
  }
  while (pi < pat.length && pat[pi] === '*') pi++;
  return pi === pat.length;
}

function safePreview(raw) {
  if (typeof raw !== 'string' || !raw || raw.length > 2048 || /[\u0000-\u001F\u007F]/.test(raw)) return undefined;
  try {
    const u = new URL(raw);
    if (u.protocol !== 'https:' || u.hostname !== 'cdn.polyhaven.com' || u.port || u.username || u.password) return undefined;
    return u.href;
  } catch { return undefined; }
}

function extractAuthors(raw) {
  if (typeof raw === 'string') return cleanText(raw) || 'Poly Haven';
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return 'Poly Haven';
  const names = [];
  for (const key of Object.keys(raw).slice(0, 16)) {
    const name = cleanText(key);
    if (name && !names.includes(name)) names.push(name);
  }
  return names.length ? names.join(', ') : 'Poly Haven';
}

function cleanList(raw, cap) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  for (const v of raw.slice(0, cap)) { const s = cleanText(v); if (s) out.push(s); }
  return out;
}

function buildIndex(raw) {
  const cached = INDEX_CACHE.get(raw);
  if (cached) return cached;
  const entries = [];
  for (const [slug, item] of Object.entries(raw)) {
    if (!SLUG_RE.test(slug) || !item || typeof item !== 'object' || Array.isArray(item)) continue;
    const title = cleanText(item.name) || slug.replace(/[_-]+/g, ' ');
    const cats = cleanList(item.categories, 32);
    const rawTags = cleanList(item.tags, 64);
    const attrs = [];
    if (item.attributes && typeof item.attributes === 'object' && !Array.isArray(item.attributes)) {
      for (const val of Object.values(item.attributes).slice(0, 32)) {
        if (Array.isArray(val)) attrs.push(...cleanList(val, 16));
        else { const s = cleanText(val); if (s) attrs.push(s); }
      }
    }
    const tagSet = new Set();
    for (const s of [...rawTags, ...cats, ...attrs]) tagSet.add(s.toLowerCase());
    const row = {
      id: `polyhaven/${slug}`, provider: 'Poly Haven', title,
      author: extractAuthors(item.authors), license: 'CC0-1.0', source: `https://polyhaven.com/a/${slug}`,
    };
    const w = Array.isArray(item.max_resolution) ? item.max_resolution[0] : 0;
    if (Number.isInteger(w) && w > 0) row.width = w;
    const preview = safePreview(item.thumbnail_url);
    if (preview) row.preview = preview;
    if (tagSet.size) row.tags = [...tagSet].slice(0, 32);
    if (Number.isInteger(item.polycount) && item.polycount > 0) row.polygons = item.polycount;

    const titleNorm = tokenize(title).join(' ');
    entries.push({
      row, titleNorm, titleCompact: titleNorm.replace(/ /g, ''),
      fields: [
        { f: makeField([title, slug]), w: 1.0 },
        { f: makeField(cats), w: 0.78 },
        { f: makeField(rawTags), w: 0.72 },
        { f: makeField(attrs), w: 0.66 },
      ],
    });
  }
  INDEX_CACHE.set(raw, entries);
  return entries;
}

function parseQuery(raw) {
  const cleaned = cleanText(raw).toLowerCase();
  if (!cleaned) return null;
  const parts = cleaned.split(/[^a-z0-9*]+/).map(t => t.replace(/\*+/g, '*')).filter(t => /[a-z0-9]/.test(t));
  if (!parts.length) return null;
  const seen = new Set();
  const tokens = [];
  for (const t of parts) {
    if (seen.has(t) || tokens.length >= 12) continue;
    seen.add(t);
    const wild = t.includes('*');
    const st = wild ? '' : stem(t);
    const syns = new Set();
    if (!wild) {
      for (const base of [t, st]) {
        const peers = getSynonyms(base);
        if (peers) for (const p of peers) { syns.add(p); syns.add(stem(p)); }
      }
      syns.delete(t);
      syns.delete(st);
    }
    tokens.push({ raw: t, wild, stem: st, syns });
  }
  const phrase = parts.filter(t => !t.includes('*')).join(' ');
  return { tokens, phrase, compact: phrase.replace(/ /g, '') };
}

function matchField(field, qt) {
  if (qt.wild) {
    for (const tok of field.list) if (globMatch(qt.raw, tok)) return 24;
    return 0;
  }
  if (field.exact.has(qt.raw)) return 30;
  if (field.stems.has(qt.stem)) return 24;
  if (qt.raw.length >= 3) for (const tok of field.list) if (tok.startsWith(qt.raw)) return 18;
  if (qt.raw.length >= 4) for (const tok of field.list) if (tok.includes(qt.raw)) return 12;
  for (const syn of qt.syns) if (field.exact.has(syn) || field.stems.has(syn)) return 10;
  return 0;
}

function scoreEntry(entry, parsed) {
  let tokenSum = 0, matched = 0, direct = 0;
  for (const qt of parsed.tokens) {
    let best = 0, hits = 0, isDirect = false;
    for (const { f, w } of entry.fields) {
      const s = matchField(f, qt);
      if (s > 0) {
        const ws = s * w;
        if (ws > best) best = ws;
        if (s > 10) { hits++; isDirect = true; }
      }
    }
    if (best < 20 && (qt.wild ? globMatch(qt.raw, entry.titleCompact) : qt.raw.length >= 4 && entry.titleCompact.includes(qt.raw))) {
      best = 20;
      isDirect = true;
    }
    if (best > 0) {
      matched++;
      if (isDirect) direct++;
      tokenSum += best + (hits > 1 ? Math.min(hits - 1, 2) * 3 : 0);
    }
  }
  if (matched === 0) return 0;
  let phraseBonus = 0;
  if (parsed.phrase) {
    if (entry.titleNorm === parsed.phrase || entry.titleCompact === parsed.compact) phraseBonus = 120;
    else if (entry.titleNorm.startsWith(parsed.phrase)) phraseBonus = 70;
    else if (entry.titleNorm.includes(parsed.phrase) || (parsed.compact.length >= 4 && entry.titleCompact.includes(parsed.compact))) phraseBonus = 45;
  }
  const coverage = 0.35 + 0.65 * (matched / parsed.tokens.length);
  const fullBonus = matched === parsed.tokens.length && parsed.tokens.length > 1 ? 30 : 0;
  return (tokenSum + phraseBonus) * coverage + fullBonus + direct * 4;
}

export async function havenSearch({ kind, query, license = 'cc0', limit = 16 } = {}, get) {
  const endpoint = ENDPOINTS[kind];
  const lic = typeof license === 'string' ? license.toLowerCase() : '';
  const max = Math.min(16, Math.trunc(Number(limit)));
  const parsed = parseQuery(query);
  if (!endpoint || (lic !== 'cc0' && lic !== 'attribution') || !Number.isFinite(max) || max < 1 || !parsed) return [];
  if (typeof get !== 'function') throw new TypeError('get must be a function');

  const raw = await get(new URL(endpoint));
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return [];

  const ranked = [];
  for (const entry of buildIndex(raw)) {
    const score = scoreEntry(entry, parsed);
    if (score > 0) ranked.push({ score, row: entry.row });
  }
  ranked.sort((a, b) => b.score - a.score || (a.row.id < b.row.id ? -1 : a.row.id > b.row.id ? 1 : 0));

  return ranked.slice(0, max).map(({ row }) => {
    const out = {
      id: row.id, provider: row.provider, kind, title: row.title,
      author: row.author, license: row.license, source: row.source,
    };
    if (row.width !== undefined) out.width = row.width;
    if (row.preview !== undefined) out.preview = row.preview;
    if (row.tags !== undefined) out.tags = row.tags.slice();
    if (row.polygons !== undefined) out.polygons = row.polygons;
    return out;
  });
}
