import {
  CanvasTexture, Color, Mesh, MeshStandardMaterial, NoColorSpace, PlaneGeometry, SRGBColorSpace
} from 'three';
import { hookMaterial } from './material-hooks.js';

function toSrgbCss(hex) {
  const c = new Color(hex).convertLinearToSRGB();
  return `rgb(${Math.round(c.r * 255)},${Math.round(c.g * 255)},${Math.round(c.b * 255)})`;
}

function makeCanvas(px) {
  const c = globalThis.document?.createElement?.('canvas');
  if (!c) throw Error('GroundCanvas requires a browser DOM canvas');
  c.width = px;
  c.height = px;
  return c;
}

/**
 * Interactive persistent ground canvas (live albedo + bump + roughness PBR maps on a pre-subdivided
 * WorldWarp-ready PlaneGeometry) that remembers every rake, footprint, crater, burn or ground stencil!
 */
export class GroundCanvas {
  constructor({
    size = 160,
    resolution = 1024,
    segments = 64,
    baseColor = '#d4c4a8',
    baseSurface = 'flat',
    surfaceScale = 1.0,
    grain = 0.25,
    roughness = 0.92,
    metalness = 0.02,
    bumpScale = 0.22,
    center = [0, 0, 0]
  } = {}) {
    this.size = size;
    this.resolution = resolution;
    this.baseColor = baseColor;
    this.baseSurface = baseSurface;
    this.surfaceScale = Math.max(0.25, Number(surfaceScale) || 1);
    this.grain = grain;
    this.centerX = center[0] ?? 0;
    this.centerZ = center[2] ?? 0;

    this.colorCanvas = makeCanvas(resolution);
    this.bumpCanvas = makeCanvas(resolution);
    this.roughCanvas = makeCanvas(resolution);
    this._cCtx = this.colorCanvas.getContext('2d');
    this._bCtx = this.bumpCanvas.getContext('2d');
    this._rCtx = this.roughCanvas.getContext('2d');

    this.map = new CanvasTexture(this.colorCanvas);
    this.map.colorSpace = SRGBColorSpace;
    this.map.anisotropy = 8;
    this.bumpMap = new CanvasTexture(this.bumpCanvas);
    this.bumpMap.colorSpace = NoColorSpace;
    this.bumpMap.anisotropy = 8;
    this.roughnessMap = new CanvasTexture(this.roughCanvas);
    this.roughnessMap.colorSpace = NoColorSpace;
    this.roughnessMap.anisotropy = 8;

    this.geometry = new PlaneGeometry(size, size, segments, segments);
    this.material = new MeshStandardMaterial({
      map: this.map,
      bumpMap: this.bumpMap,
      bumpScale,
      roughnessMap: this.roughnessMap,
      roughness,
      metalness
    });
    this.mesh = new Mesh(this.geometry, this.material);
    this.mesh.name = 'GroundCanvas';
    this.mesh.rotation.x = -Math.PI / 2;
    this.mesh.position.set(this.centerX, center[1] ?? 0, this.centerZ);
    this.mesh.receiveShadow = true;

    // For procedural baseSurface modes, inject razor-sharp world-meter procedural grain & architectural seams
    // via onBeforeCompile so even 320m WorldWarp grounds stay razor-sharp right at the camera's feet!
    if (this.baseSurface && this.baseSurface !== 'flat') {
      const modeMap = { concrete: 1, sand: 2, plaster: 3, asphalt: 4 };
      const surfMode = modeMap[this.baseSurface] ?? 0;
      if (surfMode > 0) {
        const surfScale = this.surfaceScale;
        hookMaterial(this.material, `salt-ground-${this.baseSurface}-v2`, patch => patch
          .uniforms({ uSaltGcSurf: { value: surfMode }, uSaltGcScale: { value: surfScale } })
          .vertex('common', 'varying vec3 vSaltGcWPos;')
          .vertex('begin_vertex', 'vSaltGcWPos = (modelMatrix * vec4(position, 1.0)).xyz;')
          .fragment('common', `uniform int uSaltGcSurf;
uniform float uSaltGcScale;
varying vec3 vSaltGcWPos;
float saltGcHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float saltGcNoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(saltGcHash(i), saltGcHash(i + vec2(1.0, 0.0)), f.x),
             mix(saltGcHash(i + vec2(0.0, 1.0)), saltGcHash(i + vec2(1.0, 1.0)), f.x), f.y);
}`)
          .fragment('map_fragment', `if (uSaltGcSurf == 1) {
  // World-meter architectural board-form concrete: crisp 6m expansion joints + fine mineral aggregate (never stretches!)
  vec2 wp = vSaltGcWPos.xz * uSaltGcScale;
  vec2 slab = wp / 6.0;
  vec2 fw = max(fwidth(slab), vec2(0.002));
  vec2 dist = abs(fract(slab - 0.5) - 0.5);
  float seam = 1.0 - min(min(dist.x / (fw.x * 1.6), dist.y / (fw.y * 1.6)), 1.0);
  float slabVar = (saltGcHash(floor(slab)) - 0.5) * 0.055;
  float macro = (saltGcNoise(wp * 0.14) - 0.5) * 0.07;
  float grit = (saltGcNoise(wp * 2.4) - 0.5) * 0.045;
  diffuseColor.rgb *= (1.0 + slabVar + macro + grit - seam * 0.14);
} else if (uSaltGcSurf == 2) {
  // Wind-sculpted desert sand ripples at true meter scale
  vec2 wp = vSaltGcWPos.xz * uSaltGcScale;
  float rip = sin(wp.y * 2.6 + sin(wp.x * 0.45) * 2.2) * 0.5 + 0.5;
  float grit = (saltGcNoise(wp * 3.5) - 0.5) * 0.05;
  diffuseColor.rgb *= (0.95 + rip * 0.09 + grit);
} else if (uSaltGcSurf == 3) {
  // Chalky Venetian plaster trowel clouds
  vec2 wp = vSaltGcWPos.xz * uSaltGcScale;
  float cloud = (saltGcNoise(wp * 0.35) - 0.5) * 0.08 + (saltGcNoise(wp * 1.6) - 0.5) * 0.03;
  diffuseColor.rgb *= (1.0 + cloud);
} else if (uSaltGcSurf == 4) {
  // Weathered tarmac aggregate
  vec2 wp = vSaltGcWPos.xz * uSaltGcScale;
  float grit = (saltGcNoise(wp * 5.2) - 0.5) * 0.10 + (saltGcNoise(wp * 0.4) - 0.5) * 0.06;
  diffuseColor.rgb *= (1.0 + grit);
}`));
      }
    }

    // Only canvases with new marks are uploaded again.
    this._dirty = new Set();
    this.clear();
  }

  _mark(...textures) {
    for (const texture of textures) this._dirty.add(texture);
  }

  /** Convert world (x, z) meters to canvas (u, v) pixels. */
  worldToPx(x, z) {
    const u = ((x - this.centerX) / this.size + 0.5) * this.resolution;
    const v = ((z - this.centerZ) / this.size + 0.5) * this.resolution;
    return [u, v];
  }

  /** Reset canvas cleanly to untouched grainy ground surface (exact sRGB match to Three.js MeshStandardMaterial). */
  clear() {
    const px = this.resolution;
    this._mark(this.map, this.bumpMap, this.roughnessMap);
    this._cCtx.fillStyle = toSrgbCss(this.baseColor);
    this._cCtx.fillRect(0, 0, px, px);
    this._bCtx.fillStyle = 'rgb(168,168,168)';
    this._bCtx.fillRect(0, 0, px, px);
    this._rCtx.fillStyle = 'rgb(225,225,225)';
    this._rCtx.fillRect(0, 0, px, px);

    if (this.baseSurface && this.baseSurface !== 'flat') {
      // Subtle macro tonal variation in the base canvas (razor-sharp meter-scale seams & grain come from the world-space shader hook!)
      let s = 4093;
      const rnd = () => { s = (s * 16807) % 2147483647; return (s - 1) / 2147483646; };
      const patches = 48;
      for (let i = 0; i < patches; i++) {
        const x = rnd() * px, y = rnd() * px, rad = (0.05 + rnd() * 0.12) * px;
        const bright = rnd() > 0.5;
        this._cCtx.fillStyle = bright ? 'rgba(255,252,246,0.032)' : 'rgba(58,50,42,0.035)';
        this._cCtx.beginPath(); this._cCtx.arc(x, y, rad, 0, Math.PI * 2); this._cCtx.fill();
      }
      if (this.baseSurface === 'asphalt') {
        this._rCtx.fillStyle = 'rgb(205,205,205)';
        this._rCtx.fillRect(0, 0, px, px);
      }
    }

    if (this.grain > 0) {
      let s = 2026;
      const rnd = () => { s = (s * 16807) % 2147483647; return (s - 1) / 2147483646; };
      const dots = Math.round(px * 4 * this.grain);
      for (let i = 0; i < dots; i++) {
        const x = rnd() * px, y = rnd() * px, sz = 1 + rnd() * 2.5;
        this._cCtx.fillStyle = rnd() > 0.5 ? 'rgba(255,250,240,0.12)' : 'rgba(60,48,35,0.12)';
        this._cCtx.fillRect(x, y, sz, sz);
        this._bCtx.fillStyle = rnd() > 0.5 ? 'rgba(190,190,190,0.22)' : 'rgba(138,138,138,0.22)';
        this._bCtx.fillRect(x, y, sz, sz);
      }
    }
    return this.commit();
  }

  /**
   * Carve parallel raked grooves / drag tracks from world (x0, z0) to (x1, z1) with real bump depth.
   */
  rake(x0, z0, x1, z1, {
    width = 3.0,
    teeth = 5,
    depth = 0.75,
    color = '#8e775a',
    opacity = 0.78,
    commit = true
  } = {}) {
    const [u0, v0] = this.worldToPx(x0, z0);
    const [u1, v1] = this.worldToPx(x1, z1);
    const dx = u1 - u0, dy = v1 - v0;
    const len = Math.hypot(dx, dy);
    if (len < 0.2) return commit && this._dirty.size ? this.commit() : this;
    this._mark(this.map, this.bumpMap, this.roughnessMap);
    const nx = -dy / len, ny = dx / len;
    const pxWidth = (width / this.size) * this.resolution;
    const count = Math.max(1, Math.round(teeth));
    const grooveW = Math.max(1.5, (pxWidth / count) * 0.52);
    const bVal = Math.max(12, Math.round(168 - Math.max(0, Math.min(1, depth)) * 135));
    const ridgeVal = Math.min(250, Math.round(168 + Math.max(0, Math.min(1, depth)) * 68));

    this._cCtx.lineCap = this._bCtx.lineCap = this._rCtx.lineCap = 'round';
    for (let i = 0; i < count; i++) {
      const f = count === 1 ? 0 : (i / (count - 1) - 0.5);
      const ox = nx * f * pxWidth, oy = ny * f * pxWidth;
      // Raised ridge beside groove
      this._bCtx.strokeStyle = `rgb(${ridgeVal},${ridgeVal},${ridgeVal})`;
      this._bCtx.lineWidth = grooveW * 1.65;
      this._bCtx.beginPath(); this._bCtx.moveTo(u0 + ox, v0 + oy); this._bCtx.lineTo(u1 + ox, v1 + oy); this._bCtx.stroke();
      // Carved trough
      this._bCtx.strokeStyle = `rgb(${bVal},${bVal},${bVal})`;
      this._bCtx.lineWidth = grooveW;
      this._bCtx.beginPath(); this._bCtx.moveTo(u0 + ox, v0 + oy); this._bCtx.lineTo(u1 + ox, v1 + oy); this._bCtx.stroke();

      this._cCtx.strokeStyle = color;
      this._cCtx.globalAlpha = Math.max(0, Math.min(1, opacity));
      this._cCtx.lineWidth = grooveW * 1.05;
      this._cCtx.beginPath(); this._cCtx.moveTo(u0 + ox, v0 + oy); this._cCtx.lineTo(u1 + ox, v1 + oy); this._cCtx.stroke();
      this._cCtx.globalAlpha = 1.0;

      this._rCtx.strokeStyle = 'rgb(245,245,245)';
      this._rCtx.lineWidth = grooveW;
      this._rCtx.beginPath(); this._rCtx.moveTo(u0 + ox, v0 + oy); this._rCtx.lineTo(u1 + ox, v1 + oy); this._rCtx.stroke();
    }
    return commit ? this.commit() : this;
  }

  /**
   * Paint a solid, gap-free line stroke from world (x0, z0) to (x1, z1) with crisp color and optional recessed bump depth.
   * Unlike rake(), leaves zero tooth gaps, ideal for bold graphic ground lines and aerial drawings!
   */
  stroke(x0, z0, x1, z1, {
    width = 1.6,
    color = '#c83a24',
    depth = 0.25,
    opacity = 1.0,
    commit = true
  } = {}) {
    const [u0, v0] = this.worldToPx(x0, z0);
    const [u1, v1] = this.worldToPx(x1, z1);
    const pxW = Math.max(1.5, (width / this.size) * this.resolution);
    this._mark(this.map);
    this._cCtx.save();
    this._cCtx.lineCap = 'round';
    this._cCtx.strokeStyle = color;
    this._cCtx.globalAlpha = Math.max(0, Math.min(1, opacity));
    this._cCtx.lineWidth = pxW;
    this._cCtx.beginPath(); this._cCtx.moveTo(u0, v0); this._cCtx.lineTo(u1, v1); this._cCtx.stroke();
    this._cCtx.restore();
    if (depth > 0) {
      this._mark(this.bumpMap);
      const bVal = Math.max(16, Math.round(168 - Math.min(1, depth) * 115));
      this._bCtx.save();
      this._bCtx.lineCap = 'round';
      this._bCtx.strokeStyle = `rgb(${bVal},${bVal},${bVal})`;
      this._bCtx.lineWidth = pxW;
      this._bCtx.beginPath(); this._bCtx.moveTo(u0, v0); this._bCtx.lineTo(u1, v1); this._bCtx.stroke();
      this._bCtx.restore();
    }
    return commit ? this.commit() : this;
  }

  /**
   * Paint a solid filled polygon (array of [x,z], [x,y,z] or Vector3 world points) onto the ground canvas
   * for bold graphic zones, shadow silhouettes or aerial hidden-picture reveals!
   */
  fillPolygon(points, {
    color = '#c83a24',
    depth = 0.2,
    opacity = 0.95,
    commit = true
  } = {}) {
    if (!Array.isArray(points) || points.length < 3) return this;
    const getXZ = p => p?.isVector3 ? [p.x, p.z] : Array.isArray(p) ? (p.length >= 3 ? [p[0], p[2]] : [p[0], p[1]]) : [p.x ?? 0, p.z ?? 0];
    this._mark(this.map);
    const pxPts = points.map(p => { const [x, z] = getXZ(p); return this.worldToPx(x, z); });
    this._cCtx.save();
    this._cCtx.fillStyle = color;
    this._cCtx.globalAlpha = Math.max(0, Math.min(1, opacity));
    this._cCtx.beginPath();
    this._cCtx.moveTo(pxPts[0][0], pxPts[0][1]);
    for (let i = 1; i < pxPts.length; i++) this._cCtx.lineTo(pxPts[i][0], pxPts[i][1]);
    this._cCtx.closePath();
    this._cCtx.fill();
    this._cCtx.restore();
    if (depth > 0) {
      this._mark(this.bumpMap);
      const bVal = Math.max(20, Math.round(168 - Math.min(1, depth) * 105));
      this._bCtx.save();
      this._bCtx.fillStyle = `rgb(${bVal},${bVal},${bVal})`;
      this._bCtx.beginPath();
      this._bCtx.moveTo(pxPts[0][0], pxPts[0][1]);
      for (let i = 1; i < pxPts.length; i++) this._bCtx.lineTo(pxPts[i][0], pxPts[i][1]);
      this._bCtx.closePath();
      this._bCtx.fill();
      this._bCtx.restore();
    }
    return commit ? this.commit() : this;
  }

  /**
   * Carve a continuous multi-point path (array of [x,z], [x,y,z], or Vector3) in a single texture upload.
   */
  tracePath(points, opts = {}) {
    if (!Array.isArray(points) || points.length < 2) return this;
    const { commit = true, ...rest } = opts;
    const getXZ = p => p?.isVector3 ? [p.x, p.z] : Array.isArray(p) ? (p.length >= 3 ? [p[0], p[2]] : [p[0], p[1]]) : [p.x ?? 0, p.z ?? 0];
    let prev = getXZ(points[0]);
    for (let i = 1; i < points.length; i++) {
      const cur = getXZ(points[i]);
      this.rake(prev[0], prev[1], cur[0], cur[1], { ...rest, commit: false });
      prev = cur;
    }
    return commit ? this.commit() : this;
  }

  /**
   * Stamp a physical indentation ('foot' | 'ring' | 'crack' | 'cross' | 'bar') at world (x, z).
   */
  stamp(x, z, {
    shape = 'ring',
    radius = 2.5,
    rotation = 0,
    depth = 0.8,
    color = '#7a654b',
    opacity = 0.75,
    commit = true
  } = {}) {
    const [u, v] = this.worldToPx(x, z);
    const r = Math.max(2, (radius / this.size) * this.resolution);
    const bVal = Math.max(10, Math.round(168 - Math.max(0, Math.min(1, depth)) * 145));
    this._mark(this.map, this.bumpMap);
    const ridgeVal = Math.min(252, Math.round(168 + Math.max(0, Math.min(1, depth)) * 70));

    for (const [ctx, style, extra] of [
      [this._bCtx, `rgb(${ridgeVal},${ridgeVal},${ridgeVal})`, 1.22],
      [this._bCtx, `rgb(${bVal},${bVal},${bVal})`, 1.0],
      [this._cCtx, color, 1.0]
    ]) {
      ctx.save();
      ctx.translate(u, v);
      ctx.rotate(rotation);
      ctx.fillStyle = style;
      ctx.strokeStyle = style;
      if (ctx === this._cCtx) ctx.globalAlpha = Math.max(0, Math.min(1, opacity));
      if (shape === 'foot') {
        ctx.fillRect(-r * 0.45 * extra, -r * 0.7 * extra, r * 0.9 * extra, r * 1.4 * extra);
      } else if (shape === 'bar') {
        ctx.fillRect(-r * extra, -r * 0.22 * extra, r * 2 * extra, r * 0.44 * extra);
      } else if (shape === 'cross') {
        ctx.lineWidth = Math.max(2, r * 0.22 * extra);
        ctx.beginPath();
        ctx.moveTo(-r, -r); ctx.lineTo(r, r);
        ctx.moveTo(r, -r); ctx.lineTo(-r, r);
        ctx.stroke();
      } else if (shape === 'crack') {
        ctx.lineWidth = Math.max(1.5, r * 0.08 * extra);
        for (let k = 0; k < 6; k++) {
          const a = (k / 6) * Math.PI * 2 + 0.3;
          ctx.beginPath();
          ctx.moveTo(0, 0);
          ctx.lineTo(Math.cos(a) * r * 0.55, Math.sin(a) * r * 0.55);
          ctx.lineTo(Math.cos(a + 0.22) * r, Math.sin(a + 0.22) * r);
          ctx.stroke();
        }
      } else {
        // 'ring' crater
        ctx.lineWidth = Math.max(2, r * 0.24 * extra);
        ctx.beginPath(); ctx.arc(0, 0, r * 0.85, 0, Math.PI * 2); ctx.stroke();
      }
      ctx.restore();
    }
    return commit ? this.commit() : this;
  }

  /** Scorch a radial dark burn / impact blast mark at world (x, z). */
  burn(x, z, { radius = 3.5, intensity = 0.75, commit = true } = {}) {
    const [u, v] = this.worldToPx(x, z);
    const r = Math.max(3, (radius / this.size) * this.resolution);
    const grad = this._cCtx.createRadialGradient(u, v, r * 0.08, u, v, r);
    grad.addColorStop(0, `rgba(18,15,13,${Math.min(0.92, intensity)})`);
    grad.addColorStop(0.55, `rgba(42,34,26,${Math.min(0.6, intensity * 0.55)})`);
    grad.addColorStop(1, 'rgba(42,34,26,0)');
    this._mark(this.map);
    this._cCtx.fillStyle = grad;
    this._cCtx.beginPath(); this._cCtx.arc(u, v, r, 0, Math.PI * 2); this._cCtx.fill();
    return commit ? this.commit() : this;
  }

  /** Stamp or carve crisp world-space text directly onto the ground canvas. */
  drawText(x, z, text, { size = 4.0, color = '#241f1b', depth = 0.6, rotation = 0, commit = true } = {}) {
    const [u, v] = this.worldToPx(x, z);
    this._mark(this.map, this.bumpMap);
    const fontPx = Math.max(12, Math.round((size / this.size) * this.resolution));
    const bVal = Math.max(18, Math.round(168 - Math.max(0, Math.min(1, depth)) * 130));
    for (const [ctx, fill] of [[this._cCtx, color], [this._bCtx, `rgb(${bVal},${bVal},${bVal})`]]) {
      ctx.save();
      ctx.translate(u, v);
      ctx.rotate(rotation);
      ctx.font = `900 ${fontPx}px "Segoe UI", Arial, sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = fill;
      ctx.fillText(String(text), 0, 0);
      ctx.restore();
    }
    return commit ? this.commit() : this;
  }

  /**
   * Upload the canvases that changed. Without any recorded mark, after drawing on a canvas
   * directly, all three are uploaded.
   */
  commit() {
    const textures = this._dirty.size ? this._dirty : [this.map, this.bumpMap, this.roughnessMap];
    for (const texture of textures) texture.needsUpdate = true;
    this._dirty.clear();
    return this;
  }

  dispose() {
    this.geometry.dispose();
    this.material.dispose();
    this.map.dispose();
    this.bumpMap.dispose();
    this.roughnessMap.dispose();
  }
}
