import {
  CanvasTexture, Color, DataTexture, DoubleSide, LinearFilter, LinearMipmapLinearFilter, Mesh, MeshStandardMaterial, NoColorSpace,
  PlaneGeometry, RGBAFormat, RepeatWrapping, SRGBColorSpace, UnsignedByteType
} from 'three';
import { hookMaterial } from './material-hooks.js';

function makeRng(seed) {
  let s = (seed | 0) || 1337;
  return () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
}

function createCanvas(size) {
  const c = globalThis.document?.createElement?.('canvas');
  if (!c) throw Error('Procedural surface generators require a browser DOM canvas');
  c.width = size;
  c.height = size;
  return c;
}

function finalizeTexture(canvas, { repeat = [4, 4], colorSpace = SRGBColorSpace, anisotropy = 8 } = {}) {
  const tex = new CanvasTexture(canvas);
  tex.colorSpace = colorSpace;
  tex.wrapS = tex.wrapT = RepeatWrapping;
  const rx = Array.isArray(repeat) ? repeat[0] : repeat;
  const ry = Array.isArray(repeat) ? (repeat[1] ?? rx) : rx;
  tex.repeat.set(rx, ry);
  tex.anisotropy = anisotropy;
  tex.needsUpdate = true;
  return tex;
}

function colorToSrgbChannels(input) {
  const c = new Color(input).convertLinearToSRGB();
  return [Math.round(c.r * 255), Math.round(c.g * 255), Math.round(c.b * 255)];
}

/**
 * Lightweight world-space macro tonal modulation to break up texture tiling on large slabs (100-400m)
 * while composing cleanly with WorldWarp, RealitySwap and InstancedMesh.
 */
function applyMacroVariation(material, amount = 0.24, scale = 0.032) {
  if (!material || !(amount > 0)) return material;
  const u = { uSaltMacroAmt: { value: amount }, uSaltMacroScale: { value: scale } };
  hookMaterial(material, 'salt-macro-var-v2', patch => patch
    .uniforms(u)
    .vertex('common', 'varying vec3 vSaltMacroWPos;')
    .vertex('worldpos_vertex', `vec4 saltMacroWP = vec4( transformed, 1.0 );
      #ifdef USE_INSTANCING
        saltMacroWP = instanceMatrix * saltMacroWP;
      #endif
      saltMacroWP = modelMatrix * saltMacroWP;
      vSaltMacroWPos = saltMacroWP.xyz;`)
    .fragment('common', `uniform float uSaltMacroAmt, uSaltMacroScale;
      varying vec3 vSaltMacroWPos;
      float saltMacroHash(vec2 p){ p = fract(p * vec2(234.34, 435.345)); p += dot(p, p + 34.23); return fract(p.x * p.y); }
      float saltMacroNoise(vec2 p){
        vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
        return mix(mix(saltMacroHash(i), saltMacroHash(i + vec2(1.0, 0.0)), f.x),
                   mix(saltMacroHash(i + vec2(0.0, 1.0)), saltMacroHash(i + vec2(1.0, 1.0)), f.x), f.y);
      }`)
    .fragment('color_fragment', `vec2 saltMp = vSaltMacroWPos.xz * uSaltMacroScale + vSaltMacroWPos.y * uSaltMacroScale * 0.5;
      float saltMn = saltMacroNoise(saltMp) * 0.62 + saltMacroNoise(saltMp * 2.37 + 11.7) * 0.38;
      diffuseColor.rgb *= 1.0 + (saltMn - 0.5) * 2.0 * uSaltMacroAmt;`));
  return material;
}

function wrapOwnedMaterial(mat, textures) {
  const orig = mat.dispose.bind(mat);
  mat.dispose = () => {
    for (const t of textures) t?.dispose();
    orig();
  };
  return mat;
}

/**
 * Procedural poured architectural concrete PBR material (albedo + bump + roughness maps)
 * with board-form panel seams, recessed tie-rod holes, aggregate grain and subtle cracks.
 * Runs 100% offline in <35 ms with zero external files.
 */
export function makeConcreteMaterial({
  size = 512,
  tint = '#c7beb0',
  formworkSeams = true,
  tieHoles = true,
  panels = [2, 4],
  cracks = 0.3,
  wear = 0.35,
  macroVariation = 0.22,
  repeat = [6, 6],
  roughness = 0.9,
  metalness = 0.04,
  bumpScale = 0.045,
  seed = 101
} = {}) {
  const rnd = makeRng(seed);
  const colCanvas = createCanvas(size), bumpCanvas = createCanvas(size), roughCanvas = createCanvas(size);
  const cCtx = colCanvas.getContext('2d'), bCtx = bumpCanvas.getContext('2d'), rCtx = roughCanvas.getContext('2d');

  const [r0, g0, b0] = colorToSrgbChannels(tint);
  cCtx.fillStyle = `rgb(${r0},${g0},${b0})`;
  cCtx.fillRect(0, 0, size, size);
  bCtx.fillStyle = 'rgb(140,140,140)';
  bCtx.fillRect(0, 0, size, size);
  rCtx.fillStyle = 'rgb(218,218,218)';
  rCtx.fillRect(0, 0, size, size);

  // Subtle tonal mottling + mineral aggregate speckle
  const blotches = Math.round(140 + wear * 260);
  for (let i = 0; i < blotches; i++) {
    const x = rnd() * size, y = rnd() * size, rad = 10 + rnd() * (size * 0.14);
    const delta = (rnd() - 0.5) * 28 * (0.5 + wear);
    const rr = Math.max(0, Math.min(255, Math.round(r0 + delta)));
    const gg = Math.max(0, Math.min(255, Math.round(g0 + delta)));
    const bb = Math.max(0, Math.min(255, Math.round(b0 + delta)));
    cCtx.fillStyle = `rgba(${rr},${gg},${bb},0.16)`;
    cCtx.beginPath(); cCtx.arc(x, y, rad, 0, Math.PI * 2); cCtx.fill();

    const bv = Math.max(60, Math.min(220, Math.round(140 + delta * 1.4)));
    bCtx.fillStyle = `rgba(${bv},${bv},${bv},0.15)`;
    bCtx.beginPath(); bCtx.arc(x, y, rad * 0.7, 0, Math.PI * 2); bCtx.fill();
  }

  // Fine stone aggregate pits
  const specks = Math.round(size * 4.5);
  for (let i = 0; i < specks; i++) {
    const x = rnd() * size, y = rnd() * size, w = 1 + rnd() * 2.5;
    const dark = rnd() > 0.45;
    cCtx.fillStyle = dark ? 'rgba(30,28,24,0.16)' : 'rgba(255,250,242,0.14)';
    cCtx.fillRect(x, y, w, w);
    bCtx.fillStyle = dark ? 'rgba(65,65,65,0.32)' : 'rgba(195,195,195,0.22)';
    bCtx.fillRect(x, y, w, w);
  }

  // Architectural formwork panel seams & tie-rod cone holes
  const [cols, rows] = panels;
  const pw = size / cols, ph = size / rows;
  if (formworkSeams) {
    cCtx.strokeStyle = 'rgba(28,25,21,0.45)';
    cCtx.lineWidth = Math.max(1.5, size / 220);
    bCtx.strokeStyle = 'rgb(40,40,40)';
    bCtx.lineWidth = Math.max(2, size / 180);
    rCtx.strokeStyle = 'rgb(248,248,248)';
    rCtx.lineWidth = Math.max(2, size / 180);
    for (let x = 0; x <= cols; x++) {
      const px = Math.round(x * pw);
      for (const ctx of [cCtx, bCtx, rCtx]) { ctx.beginPath(); ctx.moveTo(px, 0); ctx.lineTo(px, size); ctx.stroke(); }
    }
    for (let y = 0; y <= rows; y++) {
      const py = Math.round(y * ph);
      for (const ctx of [cCtx, bCtx, rCtx]) { ctx.beginPath(); ctx.moveTo(0, py); ctx.lineTo(size, py); ctx.stroke(); }
    }
  }
  if (tieHoles) {
    const holeR = Math.max(2.0, size / 145);
    for (let cx = 0; cx < cols; cx++) {
      for (let cy = 0; cy < rows; cy++) {
        for (const ox of [0.22, 0.78]) {
          const hx = cx * pw + ox * pw, hy = cy * ph + 0.5 * ph;
          cCtx.fillStyle = 'rgba(32,29,25,0.34)';
          cCtx.beginPath(); cCtx.arc(hx, hy, holeR, 0, Math.PI * 2); cCtx.fill();
          bCtx.fillStyle = 'rgb(38,38,38)';
          bCtx.beginPath(); bCtx.arc(hx, hy, holeR * 1.25, 0, Math.PI * 2); bCtx.fill();
        }
      }
    }
  }

  // Hairline concrete cracks
  const crackCount = Math.round(cracks * 10);
  for (let i = 0; i < crackCount; i++) {
    let x = rnd() * size, y = rnd() * size;
    let ang = rnd() * Math.PI * 2;
    cCtx.strokeStyle = 'rgba(32,29,25,0.42)';
    cCtx.lineWidth = 1.1;
    bCtx.strokeStyle = 'rgb(30,30,30)';
    bCtx.lineWidth = 1.6;
    cCtx.beginPath(); cCtx.moveTo(x, y);
    bCtx.beginPath(); bCtx.moveTo(x, y);
    const segs = 6 + Math.floor(rnd() * 12);
    for (let s = 0; s < segs; s++) {
      ang += (rnd() - 0.5) * 0.9;
      x += Math.cos(ang) * (size * 0.035);
      y += Math.sin(ang) * (size * 0.035);
      cCtx.lineTo(x, y); bCtx.lineTo(x, y);
    }
    cCtx.stroke(); bCtx.stroke();
  }

  const map = finalizeTexture(colCanvas, { repeat, colorSpace: SRGBColorSpace });
  const bumpMap = finalizeTexture(bumpCanvas, { repeat, colorSpace: NoColorSpace });
  const roughnessMap = finalizeTexture(roughCanvas, { repeat, colorSpace: NoColorSpace });
  const mat = new MeshStandardMaterial({ map, bumpMap, bumpScale, roughnessMap, roughness, metalness });
  if (macroVariation > 0) applyMacroVariation(mat, macroVariation, 0.032);
  return wrapOwnedMaterial(mat, [map, bumpMap, roughnessMap]);
}

/**
 * Procedural directional brushed steel / brass / rusted metal PBR material (<25 ms offline).
 */
export function makeBrushedMetal({
  size = 512,
  color = '#8e949c',
  scratches = 0.45,
  rust = 0.0,
  repeat = [4, 4],
  roughness = 0.42,
  metalness = 0.84,
  bumpScale = 0.02,
  seed = 202
} = {}) {
  const rnd = makeRng(seed);
  const colCanvas = createCanvas(size), bumpCanvas = createCanvas(size), roughCanvas = createCanvas(size);
  const cCtx = colCanvas.getContext('2d'), bCtx = bumpCanvas.getContext('2d'), rCtx = roughCanvas.getContext('2d');

  cCtx.fillStyle = color; cCtx.fillRect(0, 0, size, size);
  bCtx.fillStyle = 'rgb(128,128,128)'; bCtx.fillRect(0, 0, size, size);
  rCtx.fillStyle = 'rgb(185,185,185)'; rCtx.fillRect(0, 0, size, size);

  const streaks = Math.round(size * (1.2 + scratches * 2.4));
  for (let i = 0; i < streaks; i++) {
    const y = rnd() * size;
    const bright = rnd() > 0.5;
    cCtx.fillStyle = bright ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.08)';
    cCtx.fillRect(0, y, size, 1 + rnd() * 1.5);
    bCtx.fillStyle = bright ? 'rgba(175,175,175,0.2)' : 'rgba(85,85,85,0.2)';
    bCtx.fillRect(0, y, size, 1);
    rCtx.fillStyle = bright ? 'rgba(155,155,155,0.18)' : 'rgba(220,220,220,0.18)';
    rCtx.fillRect(0, y, size, 1.2);
  }
  if (rust > 0) {
    const patches = Math.round(rust * 85);
    for (let i = 0; i < patches; i++) {
      const x = rnd() * size, y = rnd() * size, rad = 8 + rnd() * (size * 0.12);
      cCtx.fillStyle = `rgba(122,56,26,${0.18 + rust * 0.25})`;
      cCtx.beginPath(); cCtx.arc(x, y, rad, 0, Math.PI * 2); cCtx.fill();
      rCtx.fillStyle = 'rgba(250,250,250,0.55)';
      rCtx.beginPath(); rCtx.arc(x, y, rad, 0, Math.PI * 2); rCtx.fill();
    }
  }

  const map = finalizeTexture(colCanvas, { repeat, colorSpace: SRGBColorSpace });
  const bumpMap = finalizeTexture(bumpCanvas, { repeat, colorSpace: NoColorSpace });
  const roughnessMap = finalizeTexture(roughCanvas, { repeat, colorSpace: NoColorSpace });
  const mat = new MeshStandardMaterial({ map, bumpMap, bumpScale, roughnessMap, roughness, metalness });
  return wrapOwnedMaterial(mat, [map, bumpMap, roughnessMap]);
}

/**
 * Procedural wind-rippled sand / granular earth PBR material (<25 ms offline).
 */
export function makeSandMaterial({
  size = 512,
  color = '#d8c8ae',
  ripples = 0.55,
  grain = 0.35,
  macroVariation = 0.2,
  repeat = [14, 14],
  roughness = 0.94,
  metalness = 0.02,
  bumpScale = 0.055,
  seed = 303
} = {}) {
  const rnd = makeRng(seed);
  const colCanvas = createCanvas(size), bumpCanvas = createCanvas(size);
  const cCtx = colCanvas.getContext('2d'), bCtx = bumpCanvas.getContext('2d');
  const [r0, g0, b0] = colorToSrgbChannels(color);
  cCtx.fillStyle = `rgb(${r0},${g0},${b0})`; cCtx.fillRect(0, 0, size, size);
  bCtx.fillStyle = 'rgb(128,128,128)'; bCtx.fillRect(0, 0, size, size);

  if (ripples > 0) {
    const bands = 14;
    for (let y = 0; y < size; y += 2) {
      const wave = Math.sin((y / size) * Math.PI * 2 * bands + Math.sin((y / size) * Math.PI * 2) * 1.2);
      const shade = Math.round(wave * 14 * ripples);
      cCtx.fillStyle = shade >= 0 ? `rgba(255,248,236,${shade / 255})` : `rgba(80,65,45,${-shade / 255})`;
      cCtx.fillRect(0, y, size, 2);
      const bv = Math.max(20, Math.min(235, Math.round(128 + wave * 82 * ripples)));
      bCtx.fillStyle = `rgb(${bv},${bv},${bv})`;
      bCtx.fillRect(0, y, size, 2);
    }
  }
  const dots = Math.round(size * (3 + grain * 6));
  for (let i = 0; i < dots; i++) {
    const x = rnd() * size, y = rnd() * size;
    cCtx.fillStyle = rnd() > 0.5 ? 'rgba(255,250,240,0.14)' : 'rgba(70,55,35,0.14)';
    cCtx.fillRect(x, y, 1.5, 1.5);
  }

  const map = finalizeTexture(colCanvas, { repeat, colorSpace: SRGBColorSpace });
  const bumpMap = finalizeTexture(bumpCanvas, { repeat, colorSpace: NoColorSpace });
  const mat = new MeshStandardMaterial({ map, bumpMap, bumpScale, roughness, metalness });
  if (macroVariation > 0) applyMacroVariation(mat, macroVariation, 0.025);
  return wrapOwnedMaterial(mat, [map, bumpMap]);
}

/**
 * Procedural weathered industrial hazard stripe PBR material (<20 ms offline).
 * With worldScale: true (default), stripes stay crisp 45-deg world-space bands on beams of any aspect ratio!
 */
export function makeHazardMaterial({
  size = 512,
  colorA = '#e2a628',
  colorB = '#1e1c1a',
  stripes = 6,
  wear = 0.28,
  worldScale = true,
  stripeWidth = 0.35,
  repeat = [2, 2],
  roughness = 0.72,
  metalness = 0.08,
  seed = 404
} = {}) {
  const rnd = makeRng(seed);
  const colCanvas = createCanvas(size);
  const ctx = colCanvas.getContext('2d');
  ctx.fillStyle = colorA; ctx.fillRect(0, 0, size, size);
  ctx.fillStyle = colorB;
  const step = size / stripes;
  for (let i = -stripes; i < stripes * 2; i++) {
    ctx.beginPath();
    ctx.moveTo(i * step, 0);
    ctx.lineTo(i * step + step * 0.5, 0);
    ctx.lineTo(i * step + step * 0.5 - size, size);
    ctx.lineTo(i * step - size, size);
    ctx.closePath();
    ctx.fill();
  }
  if (wear > 0) {
    const scuffs = Math.round(wear * 900);
    for (let i = 0; i < scuffs; i++) {
      ctx.fillStyle = rnd() > 0.5 ? 'rgba(180,170,155,0.22)' : 'rgba(20,18,16,0.22)';
      ctx.fillRect(rnd() * size, rnd() * size, 2 + rnd() * 6, 1 + rnd() * 3);
    }
  }
  const map = finalizeTexture(colCanvas, { repeat, colorSpace: SRGBColorSpace });
  const mat = new MeshStandardMaterial({ map, roughness, metalness });
  if (worldScale) {
    const u = {
      uHazA: { value: new Color(colorA) },
      uHazB: { value: new Color(colorB) },
      uHazFreq: { value: 1 / Math.max(0.05, stripeWidth * 2) }
    };
    hookMaterial(mat, 'salt-hazard-world-v2', patch => patch
      .uniforms(u)
      .vertex('common', 'varying vec3 vSaltHazPos;')
      .vertex('begin_vertex', 'vSaltHazPos = (modelMatrix * vec4(transformed, 1.0)).xyz;')
      .fragment('common', 'uniform vec3 uHazA, uHazB;\nuniform float uHazFreq;\nvarying vec3 vSaltHazPos;')
      .fragment('map_fragment', `float saltHazPhase = fract((vSaltHazPos.x + vSaltHazPos.y + vSaltHazPos.z) * uHazFreq);
        float saltHazBand = smoothstep(0.47, 0.50, saltHazPhase) - smoothstep(0.97, 1.0, saltHazPhase);
        diffuseColor.rgb = mix(uHazA, uHazB, saltHazBand);`, 'after'));
  }
  return wrapOwnedMaterial(mat, [map]);
}

/**
 * One-line live reactive 3D canvas screen / gauge / redaction / projector-mapped display!
 * Auto-manages CanvasTexture (sRGB), optional HDR emissive glow, dirty redraw() updates, and WorldWarp/RealitySwap compatibility.
 */
export function makeLivingCanvas({
  width = 4,
  height = 2.25,
  pxWidth = 1024,
  pxHeight = 576,
  emissive = true,
  emissiveIntensity = 0.85,
  roughness = 0.35,
  metalness = 0.08,
  segments = 1,
  doubleSided = false,
  draw = null
} = {}) {
  const canvas = globalThis.document?.createElement?.('canvas');
  if (!canvas) throw Error('makeLivingCanvas requires a browser DOM canvas');
  canvas.width = pxWidth;
  canvas.height = pxHeight;
  const ctx = canvas.getContext('2d');

  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  texture.anisotropy = 8;

  const geometry = new PlaneGeometry(width, height, segments, segments);
  const material = new MeshStandardMaterial({
    map: texture,
    ...(emissive ? { emissive: 0xffffff, emissiveMap: texture, emissiveIntensity } : {}),
    roughness,
    metalness,
    side: doubleSided ? DoubleSide : 0
  });
  const mesh = new Mesh(geometry, material);
  mesh.name = 'LivingCanvas';
  mesh.receiveShadow = true;

  let drawFn = typeof draw === 'function' ? draw : null;
  function redraw(fnOrState) {
    if (typeof fnOrState === 'function') {
      drawFn = fnOrState;
      drawFn(ctx, pxWidth, pxHeight);
    } else if (drawFn) {
      drawFn(ctx, pxWidth, pxHeight, fnOrState);
    }
    texture.needsUpdate = true;
    return api;
  }

  const api = {
    mesh,
    canvas,
    ctx,
    texture,
    material,
    redraw,
    dispose() {
      geometry.dispose();
      material.dispose();
      texture.dispose();
    }
  };
  if (drawFn) redraw();
  return api;
}

/**
 * Procedural hand-troweled lime plaster / gallery fresco wall PBR material (exact sRGB + macroVariation, <25 ms offline).
 */
export function makePlasterMaterial({
  size = 512,
  color = '#ebe3d5',
  trowel = 0.45,
  macroVariation = 0.18,
  repeat = [4, 4],
  roughness = 0.88,
  metalness = 0.01,
  bumpScale = 0.032,
  seed = 505
} = {}) {
  const rnd = makeRng(seed);
  const colCanvas = createCanvas(size), bumpCanvas = createCanvas(size);
  const cCtx = colCanvas.getContext('2d'), bCtx = bumpCanvas.getContext('2d');
  const [r0, g0, b0] = colorToSrgbChannels(color);
  cCtx.fillStyle = `rgb(${r0},${g0},${b0})`; cCtx.fillRect(0, 0, size, size);
  bCtx.fillStyle = 'rgb(132,132,132)'; bCtx.fillRect(0, 0, size, size);

  const strokes = Math.round(90 + trowel * 220);
  for (let i = 0; i < strokes; i++) {
    const x = rnd() * size, y = rnd() * size;
    const rx = 24 + rnd() * (size * 0.22), ry = 10 + rnd() * (size * 0.09);
    const ang = (rnd() - 0.5) * Math.PI;
    const d = (rnd() - 0.5) * 24 * (0.4 + trowel);
    const rr = Math.max(0, Math.min(255, Math.round(r0 + d)));
    const gg = Math.max(0, Math.min(255, Math.round(g0 + d)));
    const bb = Math.max(0, Math.min(255, Math.round(b0 + d * 0.9)));
    cCtx.save(); cCtx.translate(x, y); cCtx.rotate(ang);
    cCtx.fillStyle = `rgba(${rr},${gg},${bb},0.18)`;
    cCtx.beginPath(); cCtx.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2); cCtx.fill();
    cCtx.restore();

    const bv = Math.max(70, Math.min(210, Math.round(132 + d * 2.1)));
    bCtx.save(); bCtx.translate(x, y); bCtx.rotate(ang);
    bCtx.fillStyle = `rgba(${bv},${bv},${bv},0.22)`;
    bCtx.beginPath(); bCtx.ellipse(0, 0, rx * 0.85, ry * 0.75, 0, 0, Math.PI * 2); bCtx.fill();
    bCtx.restore();
  }

  const map = finalizeTexture(colCanvas, { repeat, colorSpace: SRGBColorSpace });
  const bumpMap = finalizeTexture(bumpCanvas, { repeat, colorSpace: NoColorSpace });
  const mat = new MeshStandardMaterial({ map, bumpMap, bumpScale, roughness, metalness });
  if (macroVariation > 0) applyMacroVariation(mat, macroVariation, 0.04);
  return wrapOwnedMaterial(mat, [map, bumpMap]);
}

/**
 * Procedural glazed architectural ceramic / porcelain / terracotta tile PBR material (<25 ms offline).
 */
export function makeCeramicMaterial({
  size = 512,
  color = '#d9e3e8',
  groutColor = '#5b6168',
  tiles = [4, 4],
  glazeVariation = 0.22,
  repeat = [4, 4],
  roughness = 0.24,
  metalness = 0.06,
  bumpScale = 0.035,
  seed = 606
} = {}) {
  const rnd = makeRng(seed);
  const colCanvas = createCanvas(size), bumpCanvas = createCanvas(size), roughCanvas = createCanvas(size);
  const cCtx = colCanvas.getContext('2d'), bCtx = bumpCanvas.getContext('2d'), rCtx = roughCanvas.getContext('2d');
  const [r0, g0, b0] = colorToSrgbChannels(color);
  const [gr, gg, gb] = colorToSrgbChannels(groutColor);

  cCtx.fillStyle = `rgb(${gr},${gg},${gb})`; cCtx.fillRect(0, 0, size, size);
  bCtx.fillStyle = 'rgb(36,36,36)'; bCtx.fillRect(0, 0, size, size);
  rCtx.fillStyle = 'rgb(235,235,235)'; rCtx.fillRect(0, 0, size, size);

  const [cols, rows] = Array.isArray(tiles) ? tiles : [tiles, tiles];
  const tw = size / Math.max(1, cols), th = size / Math.max(1, rows);
  const pad = Math.max(2, Math.round(size / 140));
  for (let cx = 0; cx < cols; cx++) {
    for (let cy = 0; cy < rows; cy++) {
      const shift = (rnd() - 0.5) * 34 * glazeVariation;
      const rr = Math.max(0, Math.min(255, Math.round(r0 + shift)));
      const g1 = Math.max(0, Math.min(255, Math.round(g0 + shift)));
      const b1 = Math.max(0, Math.min(255, Math.round(b0 + shift * 1.1)));
      const x = cx * tw + pad, y = cy * th + pad, w = tw - pad * 2, h = th - pad * 2;
      cCtx.fillStyle = `rgb(${rr},${g1},${b1})`; cCtx.fillRect(x, y, w, h);
      bCtx.fillStyle = 'rgb(212,212,212)'; bCtx.fillRect(x, y, w, h);
      const rv = Math.max(30, Math.min(180, Math.round(80 + (rnd() - 0.5) * 40)));
      rCtx.fillStyle = `rgb(${rv},${rv},${rv})`; rCtx.fillRect(x, y, w, h);
    }
  }

  const map = finalizeTexture(colCanvas, { repeat, colorSpace: SRGBColorSpace });
  const bumpMap = finalizeTexture(bumpCanvas, { repeat, colorSpace: NoColorSpace });
  const roughnessMap = finalizeTexture(roughCanvas, { repeat, colorSpace: NoColorSpace });
  const mat = new MeshStandardMaterial({ map, bumpMap, bumpScale, roughnessMap, roughness, metalness });
  return wrapOwnedMaterial(mat, [map, bumpMap, roughnessMap]);
}

// ---------------------------------------------------------------------------------------------------------------------
// CPU surface generator (Salt 1.5). Typed arrays instead of a canvas, so it runs in a worker or in Node, is
// deterministic for a seed, and every field is periodic: the maps tile without seams. Each material packs ambient
// occlusion, roughness and metalness into one texture (R, G, B), as Three reads aoMap.r, roughnessMap.g, metalnessMap.b.

function hash32(x) {
  // lowbias32 integer hash (Chris Wellons, public domain).
  x = Math.imul(x ^ (x >>> 16), 0x7feb352d);
  x = Math.imul(x ^ (x >>> 15), 0x846ca68b);
  return (x ^ (x >>> 16)) >>> 0;
}
const smooth5 = t => t * t * t * (t * (t * 6 - 15) + 10);
const clampUnit = v => (v < 0 ? 0 : v > 1 ? 1 : v);
const smoothstep = (a, b, v) => {
  const t = clampUnit((v - a) / (b - a));
  return t * t * (3 - 2 * t);
};

// Periodic gradient noise: px x py lattice cells across the texture. Adds weight * noise into out.
// Walks each row cell by cell, so the four corner gradients load once per cell span instead of once per texel.
function addNoise(out, size, px, py, weight, seed) {
  const gx = new Float32Array(px * py), gy = new Float32Array(px * py);
  for (let j = 0; j < py; j++) {
    for (let i = 0; i < px; i++) {
      const a = hash32(i ^ hash32((j + Math.imul(seed, 0x9e3779b9)) | 0)) / 4294967296 * Math.PI * 2;
      gx[j * px + i] = Math.cos(a);
      gy[j * px + i] = Math.sin(a);
    }
  }
  const tx = new Float32Array(size), ux = new Float32Array(size), start = new Int32Array(px + 1);
  let cell = 0;
  for (let x = 0; x < size; x++) {
    const f = (x + 0.5) * px / size, i = Math.floor(f);
    tx[x] = f - i;
    ux[x] = smooth5(f - i);
    while (cell < i) start[++cell] = x;
  }
  while (cell < px) start[++cell] = size;
  for (let y = 0; y < size; y++) {
    const f = (y + 0.5) * py / size, j = Math.floor(f), ty = f - j, v = smooth5(ty);
    const r0 = (j % py) * px, r1 = ((j + 1) % py) * px, row = y * size;
    for (let i = 0; i < px; i++) {
      const i1 = i + 1 === px ? 0 : i + 1;
      const ax = gx[r0 + i], ka = gy[r0 + i] * ty, bx = gx[r0 + i1], kb = gy[r0 + i1] * ty;
      const cx = gx[r1 + i], kc = gy[r1 + i] * (ty - 1), dx = gx[r1 + i1], kd = gy[r1 + i1] * (ty - 1);
      for (let x = start[i], end = start[i + 1]; x < end; x++) {
        const t = tx[x], u = ux[x];
        const a = ax * t + ka, b = bx * (t - 1) + kb, c = cx * t + kc, d = dx * (t - 1) + kd;
        out[row + x] += weight * (a + (b - a) * u + v * ((c - a) + (a - b - c + d) * u));
      }
    }
  }
}

// Fractal sum of periodic noise, roughly in -1..1. stretch > 1 makes streaks along u (fewer cells along u than v).
function fbm(size, period, octaves, seed, { stretch = 1, gain = 0.5, ridged = false } = {}) {
  const out = new Float32Array(size * size), limit = Math.max(2, size >> 1), layer = ridged ? new Float32Array(size * size) : null;
  let w = 1, sum = 0;
  for (let o = 0; o < octaves; o++) {
    const px = Math.min(period << o, limit), py = Math.min(Math.round((period << o) * stretch), limit);
    if (ridged) {
      layer.fill(0);
      addNoise(layer, size, px, py, 1, seed + o * 1013);
      for (let i = 0; i < out.length; i++) out[i] += w * Math.abs(layer[i]);
    } else {
      addNoise(out, size, px, py, w, seed + o * 1013);
    }
    sum += w;
    w *= gain;
  }
  const k = (ridged ? 1.5 : 1.6) / sum;
  for (let i = 0; i < out.length; i++) out[i] *= k;
  return out;
}

// Rank a field into an even 0..1 spread, so a threshold t covers a share t of the texture.
function toUniform(field) {
  let lo = Infinity, hi = -Infinity;
  for (let i = 0; i < field.length; i++) {
    if (field[i] < lo) lo = field[i];
    if (field[i] > hi) hi = field[i];
  }
  const BINS = 4096, hist = new Float64Array(BINS), scale = (BINS - 1) / Math.max(hi - lo, 1e-9);
  for (let i = 0; i < field.length; i++) hist[((field[i] - lo) * scale) | 0]++;
  for (let b = 0, below = 0; b < BINS; b++) {
    const n = hist[b];
    hist[b] = (below + n * 0.5) / field.length;
    below += n;
  }
  for (let i = 0; i < field.length; i++) field[i] = hist[((field[i] - lo) * scale) | 0];
  return field;
}

/**
 * Turn a periodic height field (size x size values, 0..1) into tileable maps.
 * normal: RGBA8 tangent-space normal map from a Sobel gradient (OpenGL convention, +v = green, as Three reads it).
 * ao: horizon-based ambient occlusion 0..1 from 8 directions, computed at half resolution and filtered back up.
 * curvature: -1 (cavity) .. 1 (ridge), height minus the mean of its ring at two texels.
 * depth is the relief in texels for a height step of 1; aoRadius is the search radius in texels.
 */
export function heightToMaps(height, size, { depth = 4, aoRadius = 16, aoStrength = 1 } = {}) {
  const N = size | 0;
  if (!(height?.length >= N * N) || N < 4) throw TypeError('heightToMaps expects size * size height values and size >= 4');
  const normal = new Uint8Array(N * N * 4), curvature = new Float32Array(N * N), ao = new Float32Array(N * N);
  const k = depth / 8;
  const col = new Int32Array(5 * N); // periodic column indices for x - 2 .. x + 2
  for (let x = 0; x < N; x++) for (let d = 0; d < 5; d++) col[d * N + x] = (x + d - 2 + N) % N;
  for (let y = 0; y < N; y++) {
    const ym = ((y - 1 + N) % N) * N, y0 = y * N, yp = ((y + 1) % N) * N;
    const ym2 = ((y - 2 + N) % N) * N, yp2 = ((y + 2) % N) * N;
    for (let x = 0; x < N; x++) {
      const xm2 = col[x], xm = col[N + x], xp = col[3 * N + x], xp2 = col[4 * N + x];
      const a = height[ym + xm], b = height[ym + x], c = height[ym + xp];
      const d = height[y0 + xm], e = height[y0 + x], f = height[y0 + xp];
      const g = height[yp + xm], h = height[yp + x], i = height[yp + xp];
      const nx = -((c + 2 * f + i) - (a + 2 * d + g)) * k, ny = -((g + 2 * h + i) - (a + 2 * b + c)) * k;
      const inv = 1 / Math.sqrt(nx * nx + ny * ny + 1), o = (y0 + x) * 4;
      normal[o] = (nx * inv * 127.5 + 128) | 0;
      normal[o + 1] = (ny * inv * 127.5 + 128) | 0;
      normal[o + 2] = (inv * 127.5 + 128) | 0;
      normal[o + 3] = 255;
      const ring = (height[ym2 + xm2] + height[ym2 + x] + height[ym2 + xp2] + height[y0 + xm2] +
        height[y0 + xp2] + height[yp2 + xm2] + height[yp2 + x] + height[yp2 + xp2]) * 0.125;
      const cv = (e - ring) * depth;
      curvature[y0 + x] = cv < -1 ? -1 : cv > 1 ? 1 : cv;
    }
  }
  // Horizon occlusion at half resolution: in 8 directions, the steepest rise within the radius sets the horizon angle.
  // The half-resolution field is padded by the search reach on every side, so the inner loop needs no wrap arithmetic.
  const H = Math.max(2, N >> 1), reach = Math.max(1, Math.round(aoRadius / 2)), P = H + 2 * reach;
  const low = new Float32Array(P * P), occl = new Float32Array(H * H);
  for (let y = 0; y < P; y++) {
    const ly = (((y - reach) % H) + H) % H, sy = Math.min(ly * 2, N - 1), sy1 = (sy + 1) % N;
    for (let x = 0; x < P; x++) {
      const lx = (((x - reach) % H) + H) % H, sx = Math.min(lx * 2, N - 1), sx1 = (sx + 1) % N;
      low[y * P + x] = (height[sy * N + sx] + height[sy * N + sx1] + height[sy1 * N + sx] + height[sy1 * N + sx1]) * 0.25;
    }
  }
  const steps = [...new Set([0.125, 0.25, 0.42, 0.66, 1].map(t => Math.max(1, Math.round(t * reach))))];
  const S = steps.length, offset = new Int32Array(8 * S), weight = new Float32Array(8 * S);
  const rise = depth * H / N; // a height step of 1 is depth texels, depth * H / N half-resolution texels
  for (let dir = 0; dir < 8; dir++) {
    const ang = dir * Math.PI / 4;
    for (let s = 0; s < S; s++) {
      const dx = Math.round(Math.cos(ang) * steps[s]), dy = Math.round(Math.sin(ang) * steps[s]);
      offset[dir * S + s] = dy * P + dx;
      weight[dir * S + s] = rise / Math.hypot(dx, dy);
    }
  }
  const fade = aoStrength / 8;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < H; x++) {
      const p = (y + reach) * P + x + reach, h0 = low[p];
      let sum = 0;
      for (let dir = 0, q = 0; dir < 8; dir++) {
        let best = 0;
        for (let s = 0; s < S; s++, q++) {
          const t = (low[p + offset[q]] - h0) * weight[q];
          if (t > best) best = t;
        }
        sum += best / Math.sqrt(1 + best * best);
      }
      const v = 1 - fade * sum;
      occl[y * H + x] = v < 0 ? 0 : v > 1 ? 1 : v;
    }
  }
  const scale = H / N, c0s = new Int32Array(N), c1s = new Int32Array(N), txs = new Float32Array(N);
  for (let x = 0; x < N; x++) {
    const fx = (x + 0.5) * scale - 0.5, x0 = Math.floor(fx);
    c0s[x] = (x0 + H) % H; c1s[x] = (x0 + 1) % H; txs[x] = fx - x0;
  }
  for (let y = 0; y < N; y++) {
    const fy = (y + 0.5) * scale - 0.5, y0 = Math.floor(fy), ty = fy - y0, r0 = ((y0 + H) % H) * H, r1 = ((y0 + 1) % H) * H;
    for (let x = 0; x < N; x++) {
      const c0 = c0s[x], c1 = c1s[x], tx = txs[x];
      const top = occl[r0 + c0] + (occl[r0 + c1] - occl[r0 + c0]) * tx;
      const bottom = occl[r1 + c0] + (occl[r1 + c1] - occl[r1 + c0]) * tx;
      ao[y * N + x] = top + (bottom - top) * ty;
    }
  }
  return { normal, ao, curvature };
}

function dataTexture(data, size, repeat, srgb, name) {
  const tex = new DataTexture(data, size, size, RGBAFormat, UnsignedByteType);
  tex.wrapS = tex.wrapT = RepeatWrapping;
  const rx = Array.isArray(repeat) ? repeat[0] : repeat;
  const ry = Array.isArray(repeat) ? (repeat[1] ?? rx) : rx;
  tex.repeat.set(rx, ry);
  tex.magFilter = LinearFilter;
  tex.minFilter = LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = 8;
  tex.colorSpace = srgb ? SRGBColorSpace : NoColorSpace;
  tex.name = name;
  tex.needsUpdate = true;
  return tex;
}

const toByte = v => (v <= 0 ? 0 : v >= 1 ? 255 : (v * 255 + 0.5) | 0);

// Shared last step: relief maps from the height, edge wear and cavity shading from curvature and AO, byte packing,
// three owned textures and the material. rgb holds sRGB colour 0..1; rough and metal hold 0..1 (metal may be null).
function finishSurface(name, N, { height, rgb, rough, metal = null, depth, repeat, wear = 0.1, cavity = 0.25, aoStrength = 1, metalness = 0 }) {
  const maps = heightToMaps(height, N, { depth, aoStrength, aoRadius: Math.max(8, N / 32) });
  const albedo = new Uint8Array(N * N * 4), orm = new Uint8Array(N * N * 4), curv = maps.curvature, aoField = maps.ao;
  for (let i = 0, o = 0; i < N * N; i++, o += 4) {
    const ridge = curv[i] > 0 ? curv[i] : 0, occ = aoField[i];
    const shade = (1 - cavity * (1 - occ)) * (1 + wear * ridge);
    albedo[o] = toByte(rgb[i * 3] * shade);
    albedo[o + 1] = toByte(rgb[i * 3 + 1] * shade);
    albedo[o + 2] = toByte(rgb[i * 3 + 2] * shade);
    albedo[o + 3] = 255;
    orm[o] = toByte(occ);
    orm[o + 1] = toByte(rough[i] - wear * 0.5 * ridge);
    orm[o + 2] = metal === null ? 0 : toByte(metal[i]);
    orm[o + 3] = 255;
  }
  const map = dataTexture(albedo, N, repeat, true, `${name}-color`);
  const normalMap = dataTexture(maps.normal, N, repeat, false, `${name}-normal`);
  const ormMap = dataTexture(orm, N, repeat, false, `${name}-orm`);
  const mat = new MeshStandardMaterial({
    map, normalMap, roughnessMap: ormMap, aoMap: ormMap, metalnessMap: metal ? ormMap : null,
    roughness: 1, metalness: metal ? 1 : metalness
  });
  mat.name = name;
  mat.userData.saltSurface = name;
  return wrapOwnedMaterial(mat, [map, normalMap, ormMap]);
}

const srgbOf = input => colorToSrgbChannels(input).map(c => c / 255);
const sizeOf = size => Math.max(16, Math.min(4096, Math.round(Number(size) || 512)));

/**
 * Wooden floor planks: staggered end joints, dark gaps, growth rings bent by noise, fine pores, worn edges.
 * planks = rows per texture tile, joints = planks along one row. Each generator here takes a few tens of
 * milliseconds at 512 on a laptop CPU.
 */
export function makeWoodPlanksMaterial({
  size = 512, color = '#8f5e36', planks = 6, joints = 2, gap = 0.006, grain = 1, repeat = [2, 2],
  roughness = 0.58, depth = 3, seed = 11
} = {}) {
  const N = sizeOf(size), rnd = makeRng(seed), rows = Math.max(1, planks | 0), segs = Math.max(1, joints | 0);
  const shift = Float32Array.from({ length: rows }, () => rnd());
  const tone = Float32Array.from({ length: rows * segs }, () => rnd() - 0.5);
  const phase = Float32Array.from({ length: rows * segs }, () => rnd() * 8);
  const rings = Float32Array.from({ length: rows * segs }, () => 2.5 + rnd() * 4);
  const warp = fbm(N, 2, 4, seed + 1, { stretch: 6 }), pores = fbm(N, 6, 2, seed + 2, { stretch: 12 });
  const [r0, g0, b0] = srgbOf(color);
  const height = new Float32Array(N * N), rgb = new Float32Array(N * N * 3), rough = new Float32Array(N * N);
  const half = gap * N / 2, bevel = Math.max(1.5, N / rows * 0.06), plankH = N / rows, plankW = N / segs;
  for (let y = 0; y < N; y++) {
    const fr = (y + 0.5) / N * rows, r = Math.floor(fr), fv = fr - r, dv = Math.min(fv, 1 - fv) * plankH;
    for (let x = 0; x < N; x++) {
      const i = y * N + x, fu0 = ((x + 0.5) / N + shift[r]) * segs, k = Math.floor(fu0), fu = fu0 - k;
      const id = r * segs + (k % segs), du = Math.min(fu, 1 - fu) * plankW;
      const body = smoothstep(0, bevel, Math.min(du, dv) - half);
      const s = 0.5 + 0.5 * Math.sin((fv * rings[id] + warp[i] * 1.4 * grain + phase[id]) * Math.PI * 2);
      const late = s * s * s * s * grain, pore = pores[i];
      height[i] = body * (0.82 + 0.1 * (1 - late) + 0.03 * pore + 0.05 * (1 - (fv - 0.5) * (fv - 0.5) * 4));
      const light = (1 + tone[id] * 0.28) * (1 - 0.3 * late) * (1 + 0.06 * pore), dark = 0.22;
      const m = dark + (light - dark) * body;
      rgb[i * 3] = r0 * m;
      rgb[i * 3 + 1] = g0 * m * (1 - 0.04 * late);
      rgb[i * 3 + 2] = b0 * m * (1 - 0.08 * late);
      rough[i] = 0.95 + (roughness + 0.08 * late + 0.05 * pore - 0.95) * body;
    }
  }
  return finishSurface('wood-planks', N, { height, rgb, rough, depth, repeat, wear: 0.12, cavity: 0.3 });
}

/**
 * Brick masonry in running bond: per-brick tone, a few darker burnt bricks, chipped edges, recessed sandy mortar.
 * rows must be even to tile (rounded up); columns = bricks per row; mortar = joint width as a share of the brick height.
 */
export function makeBrickMasonryMaterial({
  size = 512, color = '#9a4b33', mortarColor = '#b7afa1', rows = 8, columns = 4, mortar = 0.12, variation = 0.5,
  repeat = [2, 2], roughness = 0.82, depth = 5, seed = 21
} = {}) {
  const N = sizeOf(size), rnd = makeRng(seed), R = Math.max(2, Math.ceil(rows / 2) * 2), C = Math.max(1, columns | 0);
  const tone = Float32Array.from({ length: R * C }, () => rnd() - 0.5);
  const burnt = Float32Array.from({ length: R * C }, () => (rnd() < 0.12 ? 0.55 + rnd() * 0.25 : 1));
  const mottle = fbm(N, 4, 4, seed + 1), fine = fbm(N, 64, 2, seed + 2), chips = fbm(N, 12, 3, seed + 3);
  const [r0, g0, b0] = srgbOf(color), [mr, mg, mb] = srgbOf(mortarColor);
  const height = new Float32Array(N * N), rgb = new Float32Array(N * N * 3), rough = new Float32Array(N * N);
  const brickH = N / R, brickW = N / C, half = mortar * brickH / 2, bevel = Math.max(1.5, brickH * 0.08);
  for (let y = 0; y < N; y++) {
    const fr = (y + 0.5) / N * R, r = Math.floor(fr), fv = fr - r, dv = Math.min(fv, 1 - fv) * brickH, off = (r & 1) * 0.5;
    for (let x = 0; x < N; x++) {
      const i = y * N + x, fc = (x + 0.5) / N * C + off, c = Math.floor(fc), fu = fc - c, id = r * C + (c % C);
      const edge = Math.min(Math.min(fu, 1 - fu) * brickW, dv) - half + chips[i] * bevel * 0.9;
      const b = smoothstep(0, bevel, edge), n = fine[i];
      height[i] = 0.18 + 0.04 * n + (0.62 + 0.08 * mottle[i] + 0.04 * n) * b;
      const t = (1 + tone[id] * 0.35 * variation) * burnt[id] * (1 + 0.1 * mottle[i]) * (1 + 0.06 * n);
      const m = 1 + 0.07 * n;
      rgb[i * 3] = mr * m + (r0 * t - mr * m) * b;
      rgb[i * 3 + 1] = mg * m + (g0 * t - mg * m) * b;
      rgb[i * 3 + 2] = mb * m + (b0 * t - mb * m) * b;
      rough[i] = 0.95 + (roughness + 0.06 * n - 0.95) * b;
    }
  }
  return finishSurface('brick-masonry', N, { height, rgb, rough, depth, repeat, wear: 0.16, cavity: 0.35 });
}

/**
 * Rusted steel: brushed metal with rust patches that cover about `rust` of the surface, a dark oxide halo around them,
 * raised flakes, pitting and rust streaks that run down the texture (towards v = 0). Has a metalness map.
 */
export function makeRustedSteelMaterial({
  size = 512, color = '#8b8e92', rustColor = '#7b3b1c', rust = 0.45, streaks = 0.5, repeat = [2, 2],
  roughness = 0.32, depth = 2.5, seed = 31
} = {}) {
  const N = sizeOf(size), amount = clampUnit(Number(rust) || 0);
  const patches = fbm(N, 3, 5, seed + 1), fine = fbm(N, 32, 3, seed + 2), brush = fbm(N, 2, 3, seed + 3, { stretch: 48 });
  const tint = fbm(N, 8, 3, seed + 4), drip = fbm(N, 48, 2, seed + 5, { stretch: 1 / 24 });
  for (let i = 0; i < patches.length; i++) patches[i] += fine[i] * 0.3;
  toUniform(patches);
  const [r0, g0, b0] = srgbOf(color), [rr, rg, rb] = srgbOf(rustColor);
  const height = new Float32Array(N * N), rgb = new Float32Array(N * N * 3), rough = new Float32Array(N * N), metal = new Float32Array(N * N);
  const mask = new Float32Array(N * N), stain = new Float32Array(N * N), edge = 1 - amount;
  for (let i = 0; i < N * N; i++) mask[i] = amount > 0 ? smoothstep(edge - 0.03, edge + 0.03, patches[i]) : 0;
  // Streaks: rust carried downwards (towards lower rows) with a decay; two passes close the loop across the wrap.
  const decay = 1 - 6 / N;
  for (let x = 0; x < N; x++) {
    let s = 0;
    for (let pass = 0; pass < 2; pass++) {
      for (let y = N - 1; y >= 0; y--) {
        const i = y * N + x;
        s = Math.max(mask[i], s * decay);
        if (pass) stain[i] = s;
      }
    }
  }
  for (let i = 0; i < N * N; i++) {
    const m = mask[i], p = patches[i], f = fine[i] * 0.5 + 0.5, br = brush[i];
    const halo = smoothstep(edge - 0.14, edge - 0.01, p) * (1 - m) * (amount > 0 ? 1 : 0);
    const run = clampUnit((stain[i] - m) * streaks * (0.5 + 0.8 * drip[i])) * (1 - m);
    const pit = smoothstep(0.86, 0.95, f) * (halo + run * 0.5);
    height[i] = 0.3 + 0.012 * br - 0.12 * pit + m * (0.18 + 0.22 * f);
    const steel = (0.93 + 0.07 * br) * (1 - 0.45 * halo - 0.25 * run - 0.4 * pit);
    const warm = clampUnit(tint[i] * 0.6 + 0.5), rustTone = (0.62 + 0.75 * warm) * (0.85 + 0.3 * f);
    const oxide = halo * 0.45 + run * 0.6;
    const sr = r0 * steel + (rr * 0.7 - r0 * steel) * oxide, sg = g0 * steel + (rg * 0.7 - g0 * steel) * oxide;
    const sb = b0 * steel + (rb * 0.7 - b0 * steel) * oxide;
    rgb[i * 3] = sr + (rr * rustTone - sr) * m;
    rgb[i * 3 + 1] = sg + (rg * rustTone - sg) * m;
    rgb[i * 3 + 2] = sb + (rb * rustTone - sb) * m;
    rough[i] = (roughness + 0.06 * br + 0.35 * halo + 0.3 * run) * (1 - m) + (0.86 + 0.08 * f) * m;
    metal[i] = (1 - 0.35 * halo - 0.5 * run) * (1 - m);
  }
  return finishSurface('rusted-steel', N, { height, rgb, rough, metal, depth, repeat, wear: 0.08, cavity: 0.2 });
}

/**
 * Polished marble: soft clouding with a main set of veins and thinner secondary veins bent by turbulence.
 * veins 0..1 sets their strength. The surface is nearly flat and glossy.
 */
export function makeMarbleMaterial({
  size = 512, color = '#ebe7df', veinColor = '#57534f', veins = 0.6, repeat = [1, 1], roughness = 0.1, depth = 0.6, seed = 41
} = {}) {
  const N = sizeOf(size), strength = clampUnit(Number(veins) || 0);
  const turb = fbm(N, 2, 6, seed + 1, { ridged: true }), cloud = fbm(N, 3, 4, seed + 2), fineT = fbm(N, 6, 4, seed + 3, { ridged: true });
  const [r0, g0, b0] = srgbOf(color), [vr, vg, vb] = srgbOf(veinColor);
  const height = new Float32Array(N * N), rgb = new Float32Array(N * N * 3), rough = new Float32Array(N * N);
  const TAU = Math.PI * 2;
  for (let y = 0; y < N; y++) {
    const v = (y + 0.5) / N;
    for (let x = 0; x < N; x++) {
      const i = y * N + x, u = (x + 0.5) / N;
      const main = 1 - smoothstep(0, 0.16, Math.abs(Math.sin(TAU * (u + 2 * v) * 0.5 + turb[i] * 3.2)));
      const thin = 1 - smoothstep(0, 0.06, Math.abs(Math.sin(TAU * (3 * u - v) * 0.5 + fineT[i] * 4 + cloud[i] * 1.5)));
      const vein = Math.max(main, thin * 0.55) * strength, c = cloud[i];
      const base = 0.95 + 0.06 * c, grey = 1 - 0.08 * clampUnit(c + 0.3);
      rgb[i * 3] = r0 * base * grey + (vr - r0 * base * grey) * vein;
      rgb[i * 3 + 1] = g0 * base * grey + (vg - g0 * base * grey) * vein;
      rgb[i * 3 + 2] = b0 * base * (grey + 0.02) + (vb - b0 * base * (grey + 0.02)) * vein;
      height[i] = 0.8 - 0.25 * vein + 0.02 * c;
      rough[i] = roughness + 0.02 * fineT[i] + 0.08 * vein;
    }
  }
  return finishSurface('marble', N, { height, rgb, rough, depth, repeat, wear: 0, cavity: 0.1 });
}

/**
 * Woven cloth in plain weave: warp threads (along v) and weft threads (along u) pass over and under each other, with
 * twisted fibres, per-thread tone and fuzz. threads = threads per texture tile in each direction. Pairs well with
 * applyFabricSheen.
 */
export function makeWovenMaterial({
  size = 512, color = '#3d5a80', colorB = null, threads = 16, repeat = [6, 6], roughness = 0.8, depth = 4, seed = 51
} = {}) {
  const N = sizeOf(size), rnd = makeRng(seed), T = Math.max(2, threads | 0);
  const warpTone = Float32Array.from({ length: T }, () => rnd() - 0.5), weftTone = Float32Array.from({ length: T }, () => rnd() - 0.5);
  const fuzz = fbm(N, 64, 2, seed + 1), slub = fbm(N, 4, 2, seed + 2);
  const [ar, ag, ab] = srgbOf(color);
  const [br, bg, bb] = colorB === null || colorB === undefined ? [ar * 0.8, ag * 0.8, ab * 0.8] : srgbOf(colorB);
  const height = new Float32Array(N * N), rgb = new Float32Array(N * N * 3), rough = new Float32Array(N * N);
  const profile = t => {
    const d = (t - 0.5) / 0.44;
    return d * d < 1 ? Math.sqrt(1 - d * d) : 0;
  };
  for (let y = 0; y < N; y++) {
    const fv = (y + 0.5) / N * T, j = Math.floor(fv), lv = fv - j, archV = Math.sin(Math.PI * lv);
    for (let x = 0; x < N; x++) {
      const i = y * N + x, fu = (x + 0.5) / N * T, k = Math.floor(fu), lu = fu - k, archU = Math.sin(Math.PI * lu);
      const warpOver = ((k + j) & 1) === 0;
      const hw = profile(lu) * (warpOver ? 0.6 + 0.4 * archV : 0.45 * (1 - 0.5 * archV));
      const hf = profile(lv) * (warpOver ? 0.45 * (1 - 0.5 * archU) : 0.6 + 0.4 * archU);
      const warp = hw >= hf, h = warp ? hw : hf;
      const fibre = 0.5 + 0.5 * Math.sin(Math.PI * 2 * (warp ? lv * 3 + lu * 1.3 : lu * 3 + lv * 1.3));
      height[i] = h * (0.92 + 0.08 * fibre) + 0.02 * slub[i];
      const t = (1 + (warp ? warpTone[k] : weftTone[j]) * 0.14) * (0.88 + 0.12 * fibre) * (1 + 0.07 * fuzz[i]) * (0.55 + 0.45 * Math.min(1, h * 2.2));
      rgb[i * 3] = (warp ? ar : br) * t;
      rgb[i * 3 + 1] = (warp ? ag : bg) * t;
      rgb[i * 3 + 2] = (warp ? ab : bb) * t;
      rough[i] = roughness + 0.06 * fuzz[i] + 0.05 * (1 - fibre);
    }
  }
  return finishSurface('woven', N, { height, rgb, rough, depth, repeat, wear: 0.05, cavity: 0.3 });
}

export { applyTriplanar } from './reality-swap.js';
export { makeStencilDecal } from './type3d.js';
