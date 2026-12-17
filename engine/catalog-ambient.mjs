const API_ORIGIN = 'https://ambientcg.com';
const ASSET_ID_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/;
const FORMAT_RE = /^[a-z0-9]{2,8}$/;
const VALID_K = new Set([1, 2, 4, 8, 12, 16]);
const UNUSABLE_FORMATS = new Set(['sbsar', 'usdz', 'blend', 'c4d', 'max', 'mb', 'ma', 'mtlx']);

const KIND_TO_TYPE = Object.freeze(Object.assign(Object.create(null), {
  texture: 'Material',
  model: '3DModel',
  terrain: 'Terrain',
  hdri: 'HDRI',
}));

function cleanText(value, maxLen = 200) {
  if (typeof value !== 'string') return '';
  return value
    .replace(/<[^>]*>/g, ' ')
    .replace(/[<>]/g, ' ')
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen)
    .trim();
}

function cleanTags(raw) {
  if (!Array.isArray(raw)) return null;
  const seen = new Set();
  for (const entry of raw) {
    const tag = cleanText(entry, 48).toLowerCase();
    if (tag && !seen.has(tag)) {
      seen.add(tag);
      if (seen.size >= 24) break;
    }
  }
  return seen.size ? Array.from(seen) : null;
}

function parseK(text) {
  const match = text.match(/(?:^|[^a-z0-9])(\d{1,2})k(?:$|[^a-z0-9])/i);
  if (!match) return 0;
  const k = Number(match[1]);
  return VALID_K.has(k) ? k : 0;
}

function getFormat(dl, category, fileName) {
  const raw = cleanText(dl.filetype, 16).toLowerCase();
  if (FORMAT_RE.test(raw)) return raw;
  const cat = cleanText(category, 16).toLowerCase();
  if (FORMAT_RE.test(cat)) return cat;
  const dot = fileName.lastIndexOf('.');
  if (dot <= 0 || dot === fileName.length - 1) return '';
  const ext = fileName.slice(dot + 1).toLowerCase();
  return FORMAT_RE.test(ext) ? ext : '';
}

// Lower tier is preferred to minimize WebGL2 GPU memory and decode cost.
function rankVariant(kind, tokens, format) {
  if (UNUSABLE_FORMATS.has(format)) return -1;
  for (const token of tokens) {
    if (UNUSABLE_FORMATS.has(token)) return -1;
  }
  const has = (t) => tokens.has(t);
  if (kind === 'texture' || kind === 'terrain') {
    if (has('1k') && (has('jpg') || has('jpeg'))) return 0;
    if (has('jpg') || has('jpeg') || (has('1k') && has('png'))) return 1;
    if (has('png') || has('webp') || has('exr') || has('tif') || format === 'zip') return 2;
    return -1;
  }
  if (kind === 'hdri') {
    if (has('1k') && has('hdr')) return 0;
    if (has('1k') && has('exr')) return 1;
    if (has('hdr')) return 2;
    if (has('exr')) return 3;
    if (has('jpg') || has('jpeg') || has('png') || has('tonemapped')) return 4;
    return -1;
  }
  if (kind === 'model') {
    if (format === 'glb' || has('glb')) return 0;
    if (format === 'gltf' || has('gltf')) return 1;
    if (format === 'obj' || has('obj') || format === 'zip') return 2;
    if (format === 'fbx' || has('fbx')) return 3;
    return -1;
  }
  return -1;
}

function isBetterCandidate(a, b) {
  const aSized = a.bytes > 0 ? 1 : 0;
  const bSized = b.bytes > 0 ? 1 : 0;
  if (aSized !== bSized) return aSized > bSized;
  if (a.tier !== b.tier) return a.tier < b.tier;
  if (aSized && a.bytes !== b.bytes) return a.bytes < b.bytes;
  if (a.k !== b.k) return a.k > 0 && (b.k === 0 || a.k < b.k);
  if (a.isDefault !== b.isDefault) return a.isDefault > b.isDefault;
  return a.variant < b.variant;
}

function pickDownload(folders, kind) {
  if (!folders || typeof folders !== 'object') return null;
  let best = null;
  for (const [folderName, folder] of Object.entries(folders)) {
    const cats = folder && typeof folder === 'object' ? folder.downloadFiletypeCategories : null;
    if (!cats || typeof cats !== 'object') continue;
    const isDefault = folderName === 'default' ? 1 : 0;
    for (const [category, catObj] of Object.entries(cats)) {
      const list = catObj && typeof catObj === 'object' && Array.isArray(catObj.downloads) ? catObj.downloads : null;
      if (!list) continue;
      for (const dl of list) {
        if (!dl || typeof dl !== 'object') continue;
        const attribute = cleanText(dl.attribute, 64);
        const fileName = cleanText(dl.fileName, 160);
        const variant = attribute || fileName;
        if (!variant) continue;
        const format = getFormat(dl, category, fileName);
        const tokens = new Set(`${attribute || fileName} ${format}`.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean));
        const tier = rankVariant(kind, tokens, format);
        if (tier < 0) continue;
        const bytes = typeof dl.size === 'number' && Number.isFinite(dl.size) && dl.size > 0 ? Math.trunc(dl.size) : 0;
        const candidate = { variant, format, bytes, k: parseK(attribute || fileName), tier, isDefault };
        if (!best || isBetterCandidate(candidate, best)) best = candidate;
      }
    }
  }
  return best;
}

export async function ambientSearch({ kind, query, license, limit } = {}, get) {
  if (typeof get !== 'function') throw new TypeError('get must be a function');
  const apiType = typeof kind === 'string' ? KIND_TO_TYPE[kind] : undefined;
  if (!apiType) return [];
  const lic = license == null || license === '' ? 'cc0' : String(license).trim().toLowerCase();
  if (lic !== 'cc0' && lic !== 'attribution') return [];
  const cleanQuery = cleanText(query, 128);
  if (!cleanQuery) return [];
  if (limit != null && (typeof limit !== 'number' || !Number.isFinite(limit) || limit < 1)) return [];
  const cappedLimit = limit == null ? 16 : Math.min(16, Math.trunc(limit));

  const path = `/api/v2/full_json?q=${encodeURIComponent(cleanQuery)}&type=${apiType}&limit=${cappedLimit}&include=tagData,displayData,downloadData&sort=Popular`;
  const payload = await get(new URL(path, API_ORIGIN));
  const found = payload && typeof payload === 'object' && Array.isArray(payload.foundAssets) ? payload.foundAssets : null;
  if (!found) return [];

  const results = [];
  const seenIds = new Set();
  for (const item of found) {
    if (results.length >= cappedLimit) break;
    if (!item || typeof item !== 'object') continue;
    const assetId = typeof item.assetId === 'string' ? item.assetId.trim() : '';
    if (!ASSET_ID_RE.test(assetId) || seenIds.has(assetId)) continue;
    seenIds.add(assetId);

    const row = {
      id: `ambientcg/${assetId}`,
      provider: 'ambientcg',
      kind,
      title: cleanText(item.displayName, 160) || assetId,
      author: cleanText(item.author, 80) || 'ambientCG',
      license: 'CC0-1.0',
      source: new URL(`/a/${encodeURIComponent(assetId)}`, API_ORIGIN).href,
    };
    const chosen = pickDownload(item.downloadFolders, kind);
    if (chosen) {
      if (chosen.format) row.format = chosen.format;
      if (chosen.bytes > 0) row.bytes = chosen.bytes;
      if (chosen.k > 0 && kind !== 'model') row.width = chosen.k * 1024;
      row.variant = chosen.variant;
    }
    const tags = cleanTags(item.tags);
    if (tags) row.tags = tags;
    results.push(row);
  }
  return results;
}
