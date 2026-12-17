import { Color } from 'three';

/**
 * Curated film & game color palettes (inspired by unified palette.json art direction).
 * Every palette defines cohesive architectural, natural, accent, shadow, and light tokens
 * so all meshes, props, clothes, and lights share one harmonic color language.
 */
export const PALETTES = Object.freeze({
  'coastal-dusk': Object.freeze({
    sky: '#2c3d52', horizon: '#d99864', key: '#ffd9a0', fill: '#5b7fa6',
    ground: '#4a453e', stone: '#6e6a62', wood: '#5b4331', metal: '#4d5860',
    foliage: '#3d5a42', water: '#1d4454', clothA: '#c9933a', clothB: '#35546a',
    accent: '#e05a3a', ember: '#ff8a3d', ink: '#171c22', cream: '#f2e6cf'
  }),
  'golden-piazza': Object.freeze({
    sky: '#5c7fa3', horizon: '#f3be82', key: '#ffe0a8', fill: '#6c8ab5',
    ground: '#524942', stone: '#c8a882', wood: '#69442e', metal: '#4c5257',
    foliage: '#4b6b3e', water: '#2b5563', clothA: '#d4483b', clothB: '#e6b83c',
    accent: '#c9382e', ember: '#ffb35c', ink: '#1d1917', cream: '#faf0dc'
  }),
  'winter-hearth': Object.freeze({
    sky: '#7f8d9c', horizon: '#cad4dc', key: '#ffb96b', fill: '#7c96b2',
    ground: '#d8e0e6', stone: '#666b70', wood: '#5e3927', metal: '#3c4248',
    foliage: '#2f4a3c', water: '#2a4152', clothA: '#b83c35', clothB: '#d99a36',
    accent: '#2f6a4f', ember: '#ff7a2e', ink: '#191c20', cream: '#f7efe0'
  }),
  'alpine-dawn': Object.freeze({
    sky: '#4e7ea6', horizon: '#f4c68c', key: '#ffe4b3', fill: '#709bc2',
    ground: '#7e6a50', stone: '#7a7e82', wood: '#593d2b', metal: '#5a6369',
    foliage: '#2b4d38', water: '#24586b', clothA: '#7a5cc4', clothB: '#e8c443',
    accent: '#e35d34', ember: '#ffcf70', ink: '#122226', cream: '#fff8e8'
  }),
  'temple-amber': Object.freeze({
    sky: '#1d3239', horizon: '#978363', key: '#ffe298', fill: '#355c63',
    ground: '#907558', stone: '#c9ac76', wood: '#553d29', metal: '#ac7040',
    foliage: '#59713e', water: '#026770', clothA: '#237570', clothB: '#ca3213',
    accent: '#edaa41', ember: '#ff5310', ink: '#171021', cream: '#fff1d2'
  }),
  'storm-relay': Object.freeze({
    sky: '#1c2a38', horizon: '#4f6578', key: '#b8d0e3', fill: '#30475c',
    ground: '#2b3238', stone: '#454e56', wood: '#433830', metal: '#58636d',
    foliage: '#2a3d36', water: '#112633', clothA: '#c44b2b', clothB: '#3b4e5c',
    accent: '#ff4f26', ember: '#ff9638', ink: '#0d1318', cream: '#dbe5ec'
  }),
  'museum-stone': Object.freeze({
    sky: '#6a8499', horizon: '#e6c596', key: '#ffdfaa', fill: '#6c8599',
    ground: '#5e5a52', stone: '#bfb6a4', wood: '#5c4635', metal: '#8b7752',
    foliage: '#466147', water: '#1a524d', clothA: '#2d665e', clothB: '#b85a47',
    accent: '#d99e42', ember: '#ffca78', ink: '#151412', cream: '#f4ece0'
  }),
  'deep-biolum': Object.freeze({
    sky: '#020e17', horizon: '#07273b', key: '#7de8ff', fill: '#0b3854',
    ground: '#0a1f2b', stone: '#183342', wood: '#26383e', metal: '#43606e',
    foliage: '#165259', water: '#041c2c', clothA: '#1ea8b8', clothB: '#8e4fc7',
    accent: '#57f2e8', ember: '#ff9447', ink: '#02090f', cream: '#d4f6fa'
  })
});

export const PALETTE_NAMES = Object.freeze(Object.keys(PALETTES));

function normalizeHex(v) {
  if (v instanceof Color) return '#' + v.getHexString();
  if (typeof v === 'number' && Number.isFinite(v)) return '#' + new Color(v).getHexString();
  if (typeof v === 'string' && v.trim()) return '#' + new Color(v.trim()).getHexString();
  throw TypeError(`Invalid palette color value: ${v}`);
}

/**
 * Create a unified art-direction palette from a named preset, custom map, or both.
 * @param {string | Record<string, string | number | Color>} [presetOrMap='coastal-dusk']
 * @param {Record<string, string | number | Color>} [overrides]
 */
export function makePalette(presetOrMap = 'coastal-dusk', overrides = null) {
  let raw;
  if (typeof presetOrMap === 'string') {
    const base = PALETTES[presetOrMap];
    if (!base) throw RangeError(`Unknown palette "${presetOrMap}". Available: ${PALETTE_NAMES.join(', ')}`);
    raw = { ...base, ...(overrides || {}) };
  } else if (presetOrMap && typeof presetOrMap === 'object') {
    raw = { ...presetOrMap, ...(overrides || {}) };
  } else {
    throw TypeError('Expected a palette preset name or color map');
  }

  const hex = {};
  const int = {};
  const colors = {};
  for (const [k, v] of Object.entries(raw)) {
    const h = normalizeHex(v);
    const c = new Color(h);
    hex[k] = h;
    int[k] = c.getHex();
    colors[k] = c;
  }

  const keys = Object.freeze(Object.keys(hex));

  return Object.freeze({
    name: typeof presetOrMap === 'string' ? presetOrMap : 'custom',
    keys,
    hex: Object.freeze(hex),
    int: Object.freeze(int),
    /** Return a cloned Three.js Color for token (safe to mutate). */
    color(token, lightnessShift = 0) {
      const c = colors[token];
      if (!c) throw RangeError(`Unknown palette token "${token}". Available: ${keys.join(', ')}`);
      const out = c.clone();
      if (lightnessShift) out.offsetHSL(0, 0, lightnessShift);
      return out;
    },
    /** Return integer hex (0xRRGGBB) for Three.js material constructors. */
    get(token) {
      if (!(token in int)) throw RangeError(`Unknown palette token "${token}". Available: ${keys.join(', ')}`);
      return int[token];
    },
    /** Blend two palette tokens into a new Color. */
    mix(tokenA, tokenB, t = 0.5) {
      return this.color(tokenA).lerp(this.color(tokenB), Math.max(0, Math.min(1, t)));
    },
    /** Apply a palette token directly onto a Three.js material's color (and optional emissive). */
    apply(material, token, { emissive = null, emissiveIntensity = null, lightnessShift = 0 } = {}) {
      if (material?.color?.copy) material.color.copy(this.color(token, lightnessShift));
      if (emissive && material?.emissive?.copy) {
        material.emissive.copy(this.color(emissive));
        if (emissiveIntensity != null) material.emissiveIntensity = emissiveIntensity;
      }
      return material;
    },
    /** Return a deterministic sequence of clothing/prop accents from the palette. */
    pick(index, pool = ['clothA', 'clothB', 'accent', 'stone', 'foliage', 'wood', 'cream']) {
      const valid = pool.filter(k => k in colors);
      const list = valid.length ? valid : keys;
      const k = list[((index % list.length) + list.length) % list.length];
      return this.color(k);
    }
  });
}
