import {
  BufferAttribute,
  BufferGeometry,
  CanvasTexture,
  Color,
  DoubleSide,
  ExtrudeGeometry,
  Group,
  Mesh,
  MeshStandardMaterial,
  PlaneGeometry,
  Shape,
  SRGBColorSpace
} from 'three';

// Crisp architectural geometric block-letter stroke table in normalized [0..1, 0..1] glyph space.
// Each stroke is [x0, y0, x1, y1] (0,0 = bottom-left, 1,1 = top-right).
const GLYPHS = {
  A: [[0.06, 0, 0.5, 1], [0.94, 0, 0.5, 1], [0.22, 0.36, 0.78, 0.36]],
  B: [[0.1, 0, 0.1, 1], [0.1, 1, 0.72, 1], [0.72, 1, 0.88, 0.84], [0.88, 0.84, 0.88, 0.64], [0.88, 0.64, 0.72, 0.52], [0.1, 0.52, 0.76, 0.52], [0.76, 0.52, 0.92, 0.38], [0.92, 0.38, 0.92, 0.16], [0.92, 0.16, 0.76, 0], [0.1, 0, 0.76, 0]],
  C: [[0.9, 0.84, 0.74, 1], [0.74, 1, 0.26, 1], [0.26, 1, 0.1, 0.84], [0.1, 0.84, 0.1, 0.16], [0.1, 0.16, 0.26, 0], [0.26, 0, 0.74, 0], [0.74, 0, 0.9, 0.16]],
  D: [[0.1, 0, 0.1, 1], [0.1, 1, 0.68, 1], [0.68, 1, 0.9, 0.78], [0.9, 0.78, 0.9, 0.22], [0.9, 0.22, 0.68, 0], [0.1, 0, 0.68, 0]],
  E: [[0.12, 0, 0.12, 1], [0.12, 1, 0.9, 1], [0.12, 0.52, 0.76, 0.52], [0.12, 0, 0.9, 0]],
  F: [[0.12, 0, 0.12, 1], [0.12, 1, 0.9, 1], [0.12, 0.52, 0.76, 0.52]],
  G: [[0.9, 0.84, 0.74, 1], [0.74, 1, 0.26, 1], [0.26, 1, 0.1, 0.84], [0.1, 0.84, 0.1, 0.16], [0.1, 0.16, 0.26, 0], [0.26, 0, 0.76, 0], [0.76, 0, 0.9, 0.16], [0.9, 0.16, 0.9, 0.48], [0.54, 0.48, 0.9, 0.48]],
  H: [[0.12, 0, 0.12, 1], [0.88, 0, 0.88, 1], [0.12, 0.52, 0.88, 0.52]],
  I: [[0.5, 0, 0.5, 1], [0.22, 1, 0.78, 1], [0.22, 0, 0.78, 0]],
  J: [[0.82, 1, 0.82, 0.2], [0.82, 0.2, 0.64, 0], [0.64, 0, 0.28, 0], [0.28, 0, 0.12, 0.18]],
  K: [[0.12, 0, 0.12, 1], [0.88, 1, 0.16, 0.46], [0.36, 0.6, 0.9, 0]],
  L: [[0.14, 1, 0.14, 0], [0.14, 0, 0.9, 0]],
  M: [[0.08, 0, 0.08, 1], [0.08, 1, 0.5, 0.34], [0.5, 0.34, 0.92, 1], [0.92, 1, 0.92, 0]],
  N: [[0.12, 0, 0.12, 1], [0.12, 1, 0.88, 0], [0.88, 0, 0.88, 1]],
  O: [[0.26, 1, 0.74, 1], [0.74, 1, 0.9, 0.84], [0.9, 0.84, 0.9, 0.16], [0.9, 0.16, 0.74, 0], [0.74, 0, 0.26, 0], [0.26, 0, 0.1, 0.16], [0.1, 0.16, 0.1, 0.84], [0.1, 0.84, 0.26, 1]],
  P: [[0.12, 0, 0.12, 1], [0.12, 1, 0.74, 1], [0.74, 1, 0.9, 0.84], [0.9, 0.84, 0.9, 0.62], [0.9, 0.62, 0.74, 0.48], [0.12, 0.48, 0.74, 0.48]],
  Q: [[0.26, 1, 0.74, 1], [0.74, 1, 0.9, 0.84], [0.9, 0.84, 0.9, 0.2], [0.9, 0.2, 0.74, 0], [0.74, 0, 0.26, 0], [0.26, 0, 0.1, 0.16], [0.1, 0.16, 0.1, 0.84], [0.1, 0.84, 0.26, 1], [0.6, 0.26, 0.96, -0.04]],
  R: [[0.12, 0, 0.12, 1], [0.12, 1, 0.74, 1], [0.74, 1, 0.9, 0.84], [0.9, 0.84, 0.9, 0.62], [0.9, 0.62, 0.74, 0.48], [0.12, 0.48, 0.74, 0.48], [0.58, 0.48, 0.92, 0]],
  S: [[0.88, 0.86, 0.72, 1], [0.72, 1, 0.26, 1], [0.26, 1, 0.1, 0.84], [0.1, 0.84, 0.1, 0.64], [0.1, 0.64, 0.26, 0.52], [0.26, 0.52, 0.74, 0.48], [0.74, 0.48, 0.9, 0.36], [0.9, 0.36, 0.9, 0.16], [0.9, 0.16, 0.74, 0], [0.74, 0, 0.26, 0], [0.26, 0, 0.1, 0.14]],
  T: [[0.06, 1, 0.94, 1], [0.5, 1, 0.5, 0]],
  U: [[0.12, 1, 0.12, 0.18], [0.12, 0.18, 0.28, 0], [0.28, 0, 0.72, 0], [0.72, 0, 0.88, 0.18], [0.88, 0.18, 0.88, 1]],
  V: [[0.08, 1, 0.5, 0], [0.92, 1, 0.5, 0]],
  W: [[0.06, 1, 0.26, 0], [0.26, 0, 0.5, 0.62], [0.5, 0.62, 0.74, 0], [0.74, 0, 0.94, 1]],
  X: [[0.1, 1, 0.9, 0], [0.9, 1, 0.1, 0]],
  Y: [[0.08, 1, 0.5, 0.48], [0.92, 1, 0.5, 0.48], [0.5, 0.48, 0.5, 0]],
  Z: [[0.1, 1, 0.9, 1], [0.9, 1, 0.1, 0], [0.1, 0, 0.9, 0]],
  '0': [[0.26, 1, 0.74, 1], [0.74, 1, 0.88, 0.84], [0.88, 0.84, 0.88, 0.16], [0.88, 0.16, 0.74, 0], [0.74, 0, 0.26, 0], [0.26, 0, 0.12, 0.16], [0.12, 0.16, 0.12, 0.84], [0.12, 0.84, 0.26, 1], [0.2, 0.2, 0.8, 0.8]],
  '1': [[0.54, 0, 0.54, 1], [0.26, 0.78, 0.54, 1], [0.22, 0, 0.84, 0]],
  '2': [[0.12, 0.82, 0.28, 1], [0.28, 1, 0.74, 1], [0.74, 1, 0.88, 0.84], [0.88, 0.84, 0.88, 0.62], [0.88, 0.62, 0.12, 0], [0.12, 0, 0.9, 0]],
  '3': [[0.14, 0.86, 0.3, 1], [0.3, 1, 0.74, 1], [0.74, 1, 0.88, 0.84], [0.88, 0.84, 0.88, 0.64], [0.88, 0.64, 0.72, 0.52], [0.4, 0.52, 0.72, 0.52], [0.72, 0.52, 0.9, 0.36], [0.9, 0.36, 0.9, 0.16], [0.9, 0.16, 0.74, 0], [0.74, 0, 0.28, 0], [0.28, 0, 0.12, 0.14]],
  '4': [[0.72, 0, 0.72, 1], [0.72, 1, 0.1, 0.34], [0.1, 0.34, 0.92, 0.34]],
  '5': [[0.86, 1, 0.16, 1], [0.16, 1, 0.14, 0.54], [0.14, 0.54, 0.74, 0.54], [0.74, 0.54, 0.9, 0.38], [0.9, 0.38, 0.9, 0.16], [0.9, 0.16, 0.74, 0], [0.74, 0, 0.26, 0], [0.26, 0, 0.12, 0.14]],
  '6': [[0.84, 0.88, 0.68, 1], [0.68, 1, 0.28, 1], [0.28, 1, 0.12, 0.82], [0.12, 0.82, 0.12, 0.16], [0.12, 0.16, 0.28, 0], [0.28, 0, 0.74, 0], [0.74, 0, 0.88, 0.16], [0.88, 0.16, 0.88, 0.42], [0.88, 0.42, 0.72, 0.54], [0.12, 0.54, 0.72, 0.54]],
  '7': [[0.1, 1, 0.9, 1], [0.9, 1, 0.36, 0]],
  '8': [[0.26, 1, 0.74, 1], [0.74, 1, 0.88, 0.84], [0.88, 0.84, 0.88, 0.64], [0.88, 0.64, 0.74, 0.52], [0.26, 0.52, 0.74, 0.52], [0.26, 0.52, 0.12, 0.64], [0.12, 0.64, 0.12, 0.84], [0.12, 0.84, 0.26, 1], [0.74, 0.52, 0.9, 0.38], [0.9, 0.38, 0.9, 0.16], [0.9, 0.16, 0.74, 0], [0.74, 0, 0.26, 0], [0.26, 0, 0.1, 0.16], [0.1, 0.16, 0.1, 0.38], [0.1, 0.38, 0.26, 0.52]],
  '9': [[0.16, 0.12, 0.32, 0], [0.32, 0, 0.72, 0], [0.72, 0, 0.88, 0.18], [0.88, 0.18, 0.88, 0.84], [0.88, 0.84, 0.72, 1], [0.72, 1, 0.26, 1], [0.26, 1, 0.12, 0.84], [0.12, 0.84, 0.12, 0.58], [0.12, 0.58, 0.28, 0.46], [0.28, 0.46, 0.88, 0.46]],
  '!': [[0.5, 1, 0.5, 0.3], [0.5, 0.12, 0.5, 0]],
  '?': [[0.16, 0.82, 0.32, 1], [0.32, 1, 0.72, 1], [0.72, 1, 0.86, 0.84], [0.86, 0.84, 0.86, 0.64], [0.86, 0.64, 0.5, 0.44], [0.5, 0.44, 0.5, 0.3], [0.5, 0.12, 0.5, 0]],
  '.': [[0.5, 0.12, 0.5, 0]],
  ',': [[0.54, 0.14, 0.42, -0.08]],
  '-': [[0.18, 0.5, 0.82, 0.5]],
  '-': [[0.05, 0.5, 0.95, 0.5]],
  ':': [[0.5, 0.72, 0.5, 0.6], [0.5, 0.14, 0.5, 0.02]],
  '\'': [[0.5, 1, 0.5, 0.72]],
  '"': [[0.34, 1, 0.34, 0.74], [0.66, 1, 0.66, 0.74]],
  '/': [[0.18, 0, 0.82, 1]],
  '|': [[0.5, 0, 0.5, 1]],
  '+': [[0.5, 0.2, 0.5, 0.8], [0.18, 0.5, 0.82, 0.5]],
  '(': [[0.68, 1, 0.42, 0.74], [0.42, 0.74, 0.42, 0.26], [0.42, 0.26, 0.68, 0]],
  ')': [[0.32, 1, 0.58, 0.74], [0.58, 0.74, 0.58, 0.26], [0.58, 0.26, 0.32, 0]]
};

function mergeGeometries(geos) {
  const buckets = [[], []];
  let totalCap = 0, totalSide = 0;
  for (const g of geos) {
    const ng = g.index ? g.toNonIndexed() : g;
    const p = ng.attributes.position.array;
    const n = ng.attributes.normal.array;
    const u = ng.attributes.uv?.array;
    const count = ng.attributes.position.count;
    const groups = ng.groups?.length ? ng.groups : [{ start: 0, count, materialIndex: 0 }];
    for (const grp of groups) {
      const s = Math.max(0, grp.start);
      const c = Math.min(count - s, grp.count);
      if (c <= 0) continue;
      const idx = grp.materialIndex === 1 ? 1 : 0;
      buckets[idx].push({
        p: p.slice(s * 3, (s + c) * 3),
        n: n.slice(s * 3, (s + c) * 3),
        u: u ? u.slice(s * 2, (s + c) * 2) : new Float32Array(c * 2),
        count: c
      });
      if (idx === 0) totalCap += c; else totalSide += c;
    }
    if (ng !== g) ng.dispose();
    g.dispose();
  }
  const totalPos = totalCap + totalSide;
  const pos = new Float32Array(totalPos * 3);
  const norm = new Float32Array(totalPos * 3);
  const uv = new Float32Array(totalPos * 2);
  let off = 0;
  for (const list of buckets) {
    for (const seg of list) {
      pos.set(seg.p, off * 3);
      norm.set(seg.n, off * 3);
      uv.set(seg.u, off * 2);
      off += seg.count;
    }
  }
  const out = new BufferGeometry();
  out.setAttribute('position', new BufferAttribute(pos, 3));
  out.setAttribute('normal', new BufferAttribute(norm, 3));
  out.setAttribute('uv', new BufferAttribute(uv, 2));
  if (totalCap > 0) out.addGroup(0, totalCap, 0);
  if (totalSide > 0) out.addGroup(totalCap, totalSide, 1);
  out.computeBoundingBox();
  out.computeBoundingSphere();
  return out;
}

function clipPolyHalfPlane(poly, isInside, intersect) {
  if (!poly.length) return poly;
  const out = [];
  let prev = poly[poly.length - 1];
  let prevIn = isInside(prev);
  for (const cur of poly) {
    const curIn = isInside(cur);
    if (curIn) {
      if (!prevIn) out.push(intersect(prev, cur));
      out.push(cur);
    } else if (prevIn) {
      out.push(intersect(prev, cur));
    }
    prev = cur;
    prevIn = curIn;
  }
  return out;
}

function clipPolyToRect(poly, minX, maxX, minY, maxY) {
  let pts = poly;
  pts = clipPolyHalfPlane(pts, p => p[0] >= minX, (a, b) => {
    const t = (minX - a[0]) / (b[0] - a[0] || 1e-8);
    return [minX, a[1] + t * (b[1] - a[1])];
  });
  pts = clipPolyHalfPlane(pts, p => p[0] <= maxX, (a, b) => {
    const t = (maxX - a[0]) / (b[0] - a[0] || 1e-8);
    return [maxX, a[1] + t * (b[1] - a[1])];
  });
  pts = clipPolyHalfPlane(pts, p => p[1] >= minY, (a, b) => {
    const t = (minY - a[1]) / (b[1] - a[1] || 1e-8);
    return [a[0] + t * (b[0] - a[0]), minY];
  });
  pts = clipPolyHalfPlane(pts, p => p[1] <= maxY, (a, b) => {
    const t = (maxY - a[1]) / (b[1] - a[1] || 1e-8);
    return [a[0] + t * (b[0] - a[0]), maxY];
  });
  return pts;
}

function makeStrokeGeometry(x0, y0, x1, y1, halfW, depth, bevel, stencilGap = 0, glyphH = 1) {
  const dx = x1 - x0, dy = y1 - y0;
  const len = Math.hypot(dx, dy);
  const nx = len > 1e-5 ? -dy / len : 0;
  const ny = len > 1e-5 ? dx / len : 1;
  const ux = len > 1e-5 ? dx / len : 1;
  const uy = len > 1e-5 ? dy / len : 0;
  const isOrtho = Math.abs(dx) < 1e-4 || Math.abs(dy) < 1e-4;
  // Stencil trims endpoints inward for stencil bridges; ortho strokes extend halfW for crisp 90-deg corners;
  // diagonal strokes extend generously then clip razor-flat to capline/baseline & stem edges (ZERO miter spikes!).
  const cap = stencilGap > 0 ? -Math.min(len * 0.2, stencilGap) : isOrtho ? halfW * 0.96 : halfW * 1.15;
  const ax = x0 - ux * cap, ay = y0 - uy * cap;
  const bx = x1 + ux * cap, by = y1 + uy * cap;
  let poly = [
    [ax + nx * halfW, ay + ny * halfW],
    [bx + nx * halfW, by + ny * halfW],
    [bx - nx * halfW, by - ny * halfW],
    [ax - nx * halfW, ay - ny * halfW]
  ];

  if (stencilGap <= 0 && !isOrtho) {
    const minY = Math.min(y0, y1) - halfW;
    const maxY = Math.max(y0, y1) + halfW;
    const minX = Math.min(x0, x1) - halfW;
    const maxX = Math.max(x0, x1) + halfW;
    const clipped = clipPolyToRect(poly, minX, maxX, minY, maxY);
    if (clipped.length >= 3) poly = clipped;
  } else if (stencilGap <= 0 && isOrtho) {
    // Keep vertical strokes flush with baseline (0) and capline (glyphH)
    if (Math.abs(dx) < 1e-4 && len > 1e-4) {
      const minY = Math.min(y0, y1) - halfW;
      const maxY = Math.max(y0, y1) + halfW;
      const clipped = clipPolyToRect(poly, -1e6, 1e6, minY, maxY);
      if (clipped.length >= 3) poly = clipped;
    }
  }

  const shape = new Shape();
  shape.moveTo(poly[0][0], poly[0][1]);
  for (let i = 1; i < poly.length; i++) shape.lineTo(poly[i][0], poly[i][1]);
  shape.closePath();

  const geo = new ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: bevel > 0,
    bevelThickness: bevel,
    bevelSize: bevel * 0.75,
    bevelSegments: 1,
    curveSegments: 1
  });
  geo.translate(0, 0, -depth * 0.5);
  return geo;
}

function buildGlyphGeometry(ch, width, height, strokeWidth, depth, bevel, stencilGap = 0) {
  const strokes = GLYPHS[ch];
  if (!strokes) return null;
  const halfW = strokeWidth * 0.5;
  // Map normalized [0..1] Y into [halfW .. height - halfW] so outer stroke edges sit EXACTLY at 0..height!
  const innerH = Math.max(height * 0.2, height - strokeWidth);
  const mapY = ny => halfW + ny * innerH;
  const parts = strokes.map(([x0, y0, x1, y1]) =>
    makeStrokeGeometry(x0 * width, mapY(y0), x1 * width, mapY(y1), halfW, depth, bevel, stencilGap, height)
  );
  return mergeGeometries(parts);
}

const SIGN_STYLES = {
  brutalist: { strokeRatio: 0.16, aspect: 0.70, letterSpacing: 0.22, stencilGap: 0 },
  condensed: { strokeRatio: 0.125, aspect: 0.48, letterSpacing: 0.24, stencilGap: 0 },
  stencil:   { strokeRatio: 0.145, aspect: 0.66, letterSpacing: 0.24, stencilGap: 0.08 }
};

/**
 * Create real extruded, beveled 3D architectural typography with zero external font files.
 * Works 100% offline, casts real shadows, supports 3 architectural styles (brutalist, condensed, stencil),
 * multi-line text, separate per-letter meshes, live setText(), and deterministic sign.reveal() choreography.
 */
export function makeSign3D(text, options = {}) {
  const stylePreset = SIGN_STYLES[options.style] ?? SIGN_STYLES.brutalist;
  const {
    height = 1.2,
    maxWidth = null,
    depth = 0.24,
    bevel = 0.025,
    strokeRatio = stylePreset.strokeRatio,
    aspect = stylePreset.aspect,
    letterSpacing = stylePreset.letterSpacing,
    lineHeight = 1.38,
    align = 'center',
    vAlign = 'center',
    color = 0xe8e2d5,
    sideColor = undefined,
    roughness = 0.65,
    metalness = 0.08,
    material: userMaterial = null,
    sideMaterial: userSideMaterial = null,
    castShadow = true,
    receiveShadow = true,
    separateLetters = true
  } = options;
  const stencilGap = stylePreset.stencilGap * height;

  const group = new Group();
  group.name = 'Sign3D';
  group.userData.saltSign3D = true;
  const ownsMaterial = !userMaterial;
  const material = userMaterial ?? new MeshStandardMaterial({ color, roughness, metalness });
  let sideMaterial = userSideMaterial ?? null;
  let ownsSideMaterial = false;
  if (!sideMaterial && !userMaterial && sideColor !== null) {
    if (sideColor !== undefined) {
      sideMaterial = new MeshStandardMaterial({ color: sideColor, roughness: Math.min(1, roughness + 0.08), metalness });
      ownsSideMaterial = true;
    } else {
      const faceCol = new Color(color);
      const luma = 0.2126 * faceCol.r + 0.7152 * faceCol.g + 0.0722 * faceCol.b;
      if (luma < 0.14) {
        const autoSide = faceCol.clone().offsetHSL(0, 0, 0.18);
        sideMaterial = new MeshStandardMaterial({ color: autoSide, roughness: Math.min(1, roughness + 0.1), metalness });
        ownsSideMaterial = true;
      }
    }
  }
  const letterMat = sideMaterial ? [material, sideMaterial] : material;
  const ownedGeos = [];
  let letters = [];
  let currentText = '';
  let shatterState = null;
  let currentBounds = { width: 0, height: 0, depth };

  function findAttached(key) {
    if (material?.userData?.[key]) return material.userData[key];
    let o = group;
    while (o) {
      if (o.userData?.[key]) return o.userData[key];
      o = o.parent;
    }
    return null;
  }

  function clear() {
    while (group.children.length) group.remove(group.children[0]);
    for (const g of ownedGeos) g.dispose();
    ownedGeos.length = 0;
    letters = [];
    shatterState = null;
  }

  function setText(nextText) {
    const normalized = String(nextText ?? '').toUpperCase();
    if (normalized === currentText && group.children.length) return api;
    currentText = normalized;
    clear();

    const lines = normalized.split('\n');
    // Optional maxWidth auto-fit so live setText() swaps NEVER overhang a monolith or gantry!
    const rawGlyphW = height * aspect;
    const rawStepX = rawGlyphW * (1 + letterSpacing);
    const rawSpaceW = rawGlyphW * 0.65;
    let rawMaxLineW = 0;
    for (const line of lines) {
      let lw = 0;
      for (const ch of line) lw += (ch === ' ' ? rawSpaceW : rawStepX);
      if (line.length && line[line.length - 1] !== ' ') lw -= rawGlyphW * letterSpacing;
      if (lw > rawMaxLineW) rawMaxLineW = lw;
    }
    const fitScale = (Number.isFinite(maxWidth) && maxWidth > 0 && rawMaxLineW > maxWidth) ? (maxWidth / rawMaxLineW) : 1;
    const effH = height * fitScale;
    const effBevel = bevel * fitScale;
    const effGap = stencilGap * fitScale;
    const glyphW = effH * aspect;
    const strokeW = effH * strokeRatio;
    const stepX = glyphW * (1 + letterSpacing);
    const spaceW = glyphW * 0.65;
    const totalH = (lines.length - 1) * effH * lineHeight + effH;

    const glyphCache = new Map();
    const getGeo = ch => {
      if (!glyphCache.has(ch)) {
        const g = buildGlyphGeometry(ch, glyphW, effH, strokeW, depth, effBevel, effGap);
        if (g) ownedGeos.push(g);
        glyphCache.set(ch, g);
      }
      return glyphCache.get(ch);
    };

    const mergedParts = [];
    let maxLineW = 0;
    for (let li = 0; li < lines.length; li++) {
      const line = lines[li];
      let lineW = 0;
      const slots = [];
      for (const ch of line) {
        if (ch === ' ') {
          slots.push({ ch, x: lineW, w: spaceW });
          lineW += spaceW;
        } else {
          slots.push({ ch, x: lineW, w: glyphW });
          lineW += stepX;
        }
      }
      if (slots.length && slots[slots.length - 1].ch !== ' ') lineW -= glyphW * letterSpacing;
      if (lineW > maxLineW) maxLineW = lineW;
      const offsetX = align === 'left' ? 0 : align === 'right' ? -lineW : -lineW * 0.5;
      // vAlign: 'bottom' puts bottom baseline at y=0 (flush on plinths/walls!); 'top' puts capline at y=0; 'center' centers around y=0
      const topLineY = vAlign === 'bottom' ? (totalH - effH) : vAlign === 'top' ? -effH : (totalH * 0.5 - effH);
      const offsetY = topLineY - li * effH * lineHeight;

      for (let ci = 0; ci < slots.length; ci++) {
        const s = slots[ci];
        if (s.ch === ' ') continue;
        const g = getGeo(s.ch);
        if (!g) continue;
        if (separateLetters) {
          const mesh = new Mesh(g, letterMat);
          mesh.name = `glyph_${li}_${ci}_${s.ch}`;
          mesh.position.set(offsetX + s.x, offsetY, 0);
          mesh.castShadow = castShadow;
          mesh.receiveShadow = receiveShadow;
          mesh.userData = { char: s.ch, line: li, index: ci, basePos: mesh.position.clone(), saltSign3D: true };
          group.add(mesh);
          letters.push(mesh);
        } else {
          const clone = g.clone();
          clone.translate(offsetX + s.x, offsetY, 0);
          mergedParts.push(clone);
        }
      }
    }

    if (!separateLetters && mergedParts.length) {
      const merged = mergeGeometries(mergedParts);
      ownedGeos.push(merged);
      const mesh = new Mesh(merged, letterMat);
      mesh.userData.saltSign3D = true;
      mesh.castShadow = castShadow;
      mesh.receiveShadow = receiveShadow;
      group.add(mesh);
      letters.push(mesh);
    }

    currentBounds = { width: maxLineW, height: totalH, depth: depth + bevel * 2 };
    // Automatically re-apply any attached WorldWarp / RealitySwap so live setText() NEVER silently vanishes or loses curved shadows!
    const attachedWarp = findAttached('__saltWarp');
    if (attachedWarp && typeof attachedWarp.apply === 'function') {
      attachedWarp.apply(group);
    }
    const attachedSwap = findAttached('__saltSwap');
    if (attachedSwap && typeof attachedSwap.apply === 'function') {
      attachedSwap.apply(group);
    }
    return api;
  }

  function buildShatterPlan({ speed = 6.0, spread = 4.2, up = 4.5, spin = 5.2, gravity = 16.0, floorY = null, seed = 42 } = {}) {
    let s = (seed | 0) || 42;
    const rnd = () => { s = (s * 16807) % 2147483647; return (s - 1) / 2147483646; };
    const n = letters.length;
    const bodies = letters.map((m, i) => {
      const base = m.userData?.basePos ?? m.position.clone();
      const biasX = n > 1 ? (i / (n - 1) - 0.5) * 2 : 0;
      const vx = biasX * spread + (rnd() - 0.5) * speed * 0.85;
      const vy = up * (0.55 + rnd() * 0.9);
      const vz = (rnd() - 0.35) * speed;
      const rx = (rnd() - 0.5) * spin * 2;
      const ry = (rnd() - 0.5) * spin * 2;
      const rz = (rnd() - 0.5) * spin * 2;
      return { mesh: m, base: base.clone(), vx, vy, vz, rx, ry, rz };
    });
    return { bodies, gravity, floorY, elapsed: 0 };
  }

  function sampleShatter(elapsedSec, options) {
    if (!shatterState || options) shatterState = buildShatterPlan(options);
    const t = Math.max(0, Number(elapsedSec) || 0);
    shatterState.elapsed = t;
    const { bodies, gravity, floorY } = shatterState;
    for (const b of bodies) {
      const m = b.mesh;
      m.visible = true;
      let y = b.base.y + b.vy * t - 0.5 * gravity * t * t;
      let damp = 1;
      if (floorY !== null && y < floorY) {
        y = floorY;
        damp = 0.25;
      }
      m.position.set(b.base.x + b.vx * t, y, b.base.z + b.vz * t);
      m.rotation.set(b.rx * t * damp, b.ry * t * damp, b.rz * t * damp);
      m.scale.set(1, 1, 1);
    }
    return api;
  }

  function shatter(options = {}) {
    shatterState = buildShatterPlan(options);
    return api;
  }

  function updateShatter(dt = 1 / 60) {
    if (!shatterState) return api;
    return sampleShatter(shatterState.elapsed + Math.max(0, dt));
  }

  function resetShatter() {
    shatterState = null;
    for (const m of letters) {
      const base = m.userData?.basePos;
      if (base) m.position.copy(base);
      m.rotation.set(0, 0, 0);
      m.scale.set(1, 1, 1);
      m.visible = true;
    }
    return api;
  }

  function reveal(modeOrProgress = 'stomp', progress = 1) {
    const mode = typeof modeOrProgress === 'number' ? 'stomp' : (modeOrProgress || 'stomp');
    const p = Math.max(0, Math.min(1, typeof modeOrProgress === 'number' ? modeOrProgress : progress));
    const n = letters.length;
    if (!n) return api;
    for (let i = 0; i < n; i++) {
      const m = letters[i];
      const base = m.userData?.basePos;
      if (!base) continue;
      const start = (i / Math.max(n, 1)) * 0.65;
      const local = Math.max(0, Math.min(1, (p - start) / 0.35));
      const smooth = local * local * (3 - 2 * local);
      if (mode === 'typewriter') {
        m.visible = p >= (i + 0.5) / n;
        m.position.copy(base);
        m.scale.set(1, 1, 1);
        m.rotation.set(0, 0, 0);
      } else if (mode === 'stomp') {
        m.visible = local > 0.01;
        m.position.set(base.x, base.y + (1 - smooth) * height * 0.7, base.z + (1 - smooth) * depth * 3.5);
        const s = 0.4 + 0.6 * smooth;
        m.scale.set(s, s, s);
        m.rotation.set(0, 0, 0);
      } else if (mode === 'rise') {
        m.visible = local > 0.01;
        m.position.set(base.x, base.y - (1 - smooth) * height * 1.1, base.z);
        m.scale.set(1, Math.max(0.01, smooth), 1);
        m.rotation.set((1 - smooth) * 0.6, 0, 0);
      } else {
        // 'wave'
        m.visible = true;
        m.position.set(base.x, base.y + Math.sin(p * Math.PI * 2 + i * 0.55) * height * 0.14, base.z);
        m.scale.set(1, 1, 1);
        m.rotation.set(0, 0, 0);
      }
    }
    return api;
  }

  const api = {
    group,
    get letters() { return letters; },
    get text() { return currentText; },
    get bounds() { return { ...currentBounds }; },
    material,
    sideMaterial,
    setText,
    reveal,
    shatter,
    sampleShatter,
    updateShatter,
    resetShatter,
    dispose() {
      clear();
      if (ownsMaterial) material.dispose();
      if (ownsSideMaterial && sideMaterial) sideMaterial.dispose();
    }
  };

  setText(text);
  return api;
}

/**
 * Create a high-DPI surface stencil / concrete rule plaque mesh with optional weathered concrete wear
 * and polygonOffset (zero z-fighting on walls or floors).
 */
export function makeStencilDecal(text, options = {}) {
  const {
    width = 4.0,
    height = 1.2,
    pxWidth = 1024,
    pxHeight = Math.max(128, Math.round(1024 * (height / Math.max(0.1, width)))),
    color = '#1b1815',
    bg = null,
    border = null,
    borderWidth = 10,
    font = '900 {size}px "Barlow", "Segoe UI", Arial, sans-serif',
    align = 'center',
    wear = 0.18,
    roughness = 0.88,
    metalness = 0.04,
    opacity = 1.0,
    doubleSided = false,
    segments = 1,
    segmentsX = segments,
    segmentsY = segments
  } = options;

  const canvas = globalThis.document?.createElement?.('canvas');
  if (!canvas) throw Error('makeStencilDecal requires a browser DOM canvas');
  canvas.width = pxWidth;
  canvas.height = pxHeight;
  const ctx = canvas.getContext('2d');

  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  texture.anisotropy = 8;

  const geometry = new PlaneGeometry(width, height, segmentsX, segmentsY);
  const material = new MeshStandardMaterial({
    map: texture,
    transparent: bg === null || opacity < 1,
    opacity,
    roughness,
    metalness,
    side: doubleSided ? DoubleSide : 0,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
    depthWrite: bg !== null && opacity >= 0.99
  });
  const mesh = new Mesh(geometry, material);
  mesh.receiveShadow = true;

  function draw(nextText) {
    ctx.clearRect(0, 0, pxWidth, pxHeight);
    if (bg) {
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, pxWidth, pxHeight);
    }
    if (border) {
      ctx.strokeStyle = border;
      ctx.lineWidth = borderWidth;
      ctx.strokeRect(borderWidth * 0.5, borderWidth * 0.5, pxWidth - borderWidth, pxHeight - borderWidth);
    }
    const normalized = Array.isArray(nextText) ? nextText.join('\n') : String(nextText ?? '');
    const lines = normalized.split('\n');
    const padX = pxWidth * 0.07;
    const padY = pxHeight * 0.14;
    const availW = pxWidth - padX * 2;
    const availH = pxHeight - padY * 2;
    let fontSize = Math.floor(availH / Math.max(1, lines.length * 1.12));

    // Shrink font until widest line fits cleanly inside availW
    while (fontSize > 14) {
      ctx.font = font.replace('{size}', String(fontSize));
      const widest = Math.max(...lines.map(l => ctx.measureText(l).width));
      if (widest <= availW) break;
      fontSize = Math.floor(fontSize * 0.9);
    }

    ctx.font = font.replace('{size}', String(fontSize));
    ctx.fillStyle = color;
    ctx.textBaseline = 'middle';
    ctx.textAlign = align === 'left' ? 'left' : align === 'right' ? 'right' : 'center';
    const anchorX = align === 'left' ? padX : align === 'right' ? pxWidth - padX : pxWidth * 0.5;
    const lineStep = fontSize * 1.15;
    const startY = pxHeight * 0.5 - ((lines.length - 1) * lineStep) * 0.5;
    for (let i = 0; i < lines.length; i++) {
      ctx.fillText(lines[i], anchorX, startY + i * lineStep);
    }

    // Subtle deterministic weathered stencil erosion (concrete grit specks)
    if (wear > 0) {
      ctx.save();
      ctx.globalCompositeOperation = 'destination-out';
      let seed = 1337;
      const rnd = () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };
      const specks = Math.round(wear * 900);
      ctx.fillStyle = 'rgba(0,0,0,0.45)';
      for (let i = 0; i < specks; i++) {
        const x = rnd() * pxWidth, y = rnd() * pxHeight;
        const r = 1 + rnd() * (3.5 * wear + 1);
        ctx.fillRect(x, y, r, r * (0.4 + rnd() * 1.6));
      }
      ctx.restore();
    }
    texture.needsUpdate = true;
  }

  draw(text);

  return {
    mesh,
    texture,
    material,
    canvas,
    setText(nextText) { draw(nextText); return this; },
    dispose() {
      geometry.dispose();
      material.dispose();
      texture.dispose();
    }
  };
}
