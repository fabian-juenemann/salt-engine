const API_URL = "https://api.openverse.org/v1/audio/";
const CANONICAL_BASE = "https://openverse.org/audio/";
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CC_BY_VER_RE = /^(1\.0|2\.0|2\.5|3\.0|4\.0)$/;
const CC0_PATH_RE = /^\/publicdomain\/zero\/1\.0(\/[a-z]{2}(-[a-z0-9]+)?)?\/?$/i;
const CC_BY_PATH_RE = /^\/licenses\/by\/(1\.0|2\.0|2\.5|3\.0|4\.0)(\/[a-z]{2}(-[a-z0-9]+)?)?\/?$/i;
const FORMAT_RE = /^[a-z0-9]{2,8}$/;
const AUDIO_EXT_RE = /\.(mp3|wav|ogg|oga|flac|m4a|aac|opus|aiff|aif|wma|webm)$/i;
const MUSIC_HINT_RE = /\b(music|musical|song|songs|melody|melodies|soundtrack|score|bgm|ost|symphony|orchestra|orchestral|instrumental|chiptune|lofi|lo-fi|jazz|rock|classical|techno|funk|blues|piano|guitar|violin|cello|synth|beat|beats|jingle|fanfare|waltz|groove|chord|chords|tempo)\b/i;
const MUSIC_TITLE_RE = /\b(music|musical|song|melody|theme|loop|beat|track|soundtrack|score|bgm|ost|ambient|piano|guitar|synth|orchestra|orchestral|jazz|classical|electronic|acoustic|instrumental|lofi|lo-fi|chiptune|cue|jingle|fanfare|stinger|waltz|ballad|riff|motif|chord|rhythm|groove|funk|blues)\b/i;
const CUE_LOOP_RE = /\b(loop|loops|cue|cues|jingle|stinger|fanfare|intro|outro|motif|riff|beat|chime)\b/i;
const SFX_TITLE_RE = /\b(sfx|sound\s*effect|foley|field\s*recording|footsteps?|click|clicks|beep|bang|explosion|horn|door|siren)\b/i;
const SPOKEN_CAT_RE = /\b(podcast|audiobook|news|pronunciation|speech|spoken([ _-]word)?|lecture|interview|talk|narration|voiceover|sermon|poetry)\b/i;
const SPOKEN_TAG_RE = /\b(podcasts?|audiobooks?|spoken([ _-]word)?|pronunciation|lecture|interview|sermon|narration|narrator|voice[- ]?over|monologue|talk[- ]?show|storytelling)\b/i;
const SPOKEN_TITLE_RE = /\b(podcast|audiobook|spoken[- ]word|pronunciation|interview|lecture|sermon|episode\s*#?\d+)\b/i;
const STRIP_RE = /<[^>]*>|[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/g;

function cleanText(value, maxLen) {
  if (typeof value !== "string") return "";
  const cleaned = value.replace(STRIP_RE, " ").replace(/\s+/g, " ").trim();
  return cleaned.length > maxLen ? cleaned.slice(0, maxLen).trim() : cleaned;
}

function cleanTitle(value) {
  const title = cleanText(value, 160);
  if (!title) return "";
  const stripped = title.replace(AUDIO_EXT_RE, "").trim();
  return stripped || title;
}

function verifyLicense(item, allowBy) {
  const lic = cleanText(item.license, 32).toLowerCase();
  const ver = cleanText(item.license_version, 16);
  const rawUrl = item.license_url;
  let canonical = "";

  if (lic === "cc0" && ver === "1.0") {
    canonical = "CC0-1.0";
  } else if (allowBy && lic === "by" && CC_BY_VER_RE.test(ver)) {
    canonical = `CC-BY-${ver}`;
  } else {
    return null;
  }

  if (rawUrl !== undefined && rawUrl !== null && rawUrl !== "") {
    if (typeof rawUrl !== "string") return null;
    try {
      const parsed = new URL(rawUrl.trim());
      if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;
      if (parsed.hostname.toLowerCase() !== "creativecommons.org") return null;
      if (lic === "cc0") {
        if (!CC0_PATH_RE.test(parsed.pathname)) return null;
      } else {
        const match = CC_BY_PATH_RE.exec(parsed.pathname);
        if (!match || match[1] !== ver) return null;
      }
    } catch {
      return null;
    }
  }
  return canonical;
}

function extractStrings(list, maxItems, maxLen) {
  if (!Array.isArray(list)) return [];
  const out = [];
  const seen = new Set();
  for (const entry of list) {
    const raw = typeof entry === "string" ? entry : entry && typeof entry === "object" ? entry.name : "";
    const text = cleanText(raw, maxLen);
    if (!text) continue;
    const key = text.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(text);
    if (out.length >= maxItems) break;
  }
  return out;
}

function isSpokenWord(item, title, tags, genres) {
  const cat = cleanText(item.category, 40).toLowerCase();
  if (cat && SPOKEN_CAT_RE.test(cat)) return true;
  if (genres.some((g) => SPOKEN_CAT_RE.test(g))) return true;
  if (tags.some((t) => SPOKEN_TAG_RE.test(t))) return true;
  if (SPOKEN_TITLE_RE.test(title)) return true;
  return false;
}

function scoreCandidate(kind, item, title, tags, genres, seconds) {
  const cat = cleanText(item.category, 40).toLowerCase();
  if (kind === "sound") {
    if (cat === "sound_effects") return 2;
    if (cat === "music") return -1;
    return 0;
  }

  let score = 0;
  if (cat === "music") score += 4;
  else if (cat === "sound_effects") score -= 4;

  if (MUSIC_TITLE_RE.test(title)) score += 3;
  else if (SFX_TITLE_RE.test(title)) score -= 2;

  if (genres.length > 0 || tags.some((t) => MUSIC_TITLE_RE.test(t))) score += 2;

  if (seconds !== undefined) {
    const isCue = CUE_LOOP_RE.test(title) || tags.some((t) => CUE_LOOP_RE.test(t));
    if (seconds >= 30 && seconds <= 900) score += 3;
    else if (seconds >= 15 && seconds < 30) score += 2;
    else if (seconds >= 2 && seconds < 15) score += isCue ? 1.5 : 0.5;
    else if (seconds < 2) score += isCue ? 0 : -1.5;
    else if (seconds > 1800) score -= 1;
  }
  return score;
}

// Fetch and normalize Openverse audio metadata for music or sound queries.
export async function openAudio({ kind, query, license, limit }, get) {
  if ((kind !== "music" && kind !== "sound") || typeof get !== "function") return [];
  const cleanQuery = cleanText(query, 160);
  if (!cleanQuery) return [];

  const licMode = license == null ? "cc0" : String(license).trim().toLowerCase();
  if (licMode !== "cc0" && licMode !== "attribution") return [];
  const allowBy = licMode === "attribution";

  const count = Number.isFinite(limit) ? Math.min(16, Math.max(1, Math.trunc(limit))) : 12;
  const searchQuery = kind === "music" && !MUSIC_HINT_RE.test(cleanQuery)
    ? `${cleanQuery} music`
    : cleanQuery;
  const pageSize = Math.min(20, Math.max(12, count + 4));

  const url = new URL(API_URL);
  url.searchParams.set("q", searchQuery);
  url.searchParams.set("license", allowBy ? "cc0,by" : "cc0");
  url.searchParams.set("page_size", String(pageSize));

  const payload = await get(url);
  if (!payload || typeof payload !== "object" || !Array.isArray(payload.results)) return [];

  const seen = new Set();
  const ranked = [];

  for (const item of payload.results) {
    if (!item || typeof item !== "object") continue;
    const rawId = typeof item.id === "string" ? item.id.trim().toLowerCase() : "";
    if (!UUID_RE.test(rawId) || seen.has(rawId)) continue;

    const canonicalLicense = verifyLicense(item, allowBy);
    if (!canonicalLicense) continue;

    const title = cleanTitle(item.title);
    if (!title) continue;

    const tags = extractStrings(item.tags, 12, 40);
    const genres = extractStrings(item.genres, 6, 40);
    if (isSpokenWord(item, title, tags, genres)) continue;

    const rawAuthor = cleanText(item.creator, 120);
    if (!rawAuthor && canonicalLicense !== "CC0-1.0") continue;
    const author = rawAuthor || "Unknown";

    const row = {
      id: `openverse/${rawId}`,
      provider: "openverse",
      kind,
      title,
      author,
      license: canonicalLicense,
      source: `${CANONICAL_BASE}${rawId}`
    };

    const fmt = cleanText(item.filetype, 12).toLowerCase().replace(/^\./, "");
    if (FORMAT_RE.test(fmt)) row.format = fmt;

    if (typeof item.filesize === "number" && Number.isFinite(item.filesize) && item.filesize > 0 && item.filesize <= Number.MAX_SAFE_INTEGER) {
      row.bytes = Math.round(item.filesize);
    }

    if (typeof item.duration === "number" && Number.isFinite(item.duration) && item.duration > 0 && item.duration <= 86400000) {
      const sec = Math.round(item.duration) / 1000;
      if (sec > 0) row.seconds = sec;
    }

    if (tags.length > 0) row.tags = tags;

    seen.add(rawId);
    ranked.push({ row, score: scoreCandidate(kind, item, title, tags, genres, row.seconds) });
  }

  ranked.sort((a, b) => b.score - a.score);
  return ranked.slice(0, count).map((entry) => entry.row);
}
