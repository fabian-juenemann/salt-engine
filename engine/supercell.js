import * as THREE from 'three';

const TAU = Math.PI * 2;
const DEFAULT_SUN = Object.freeze({ x: -0.4, y: 0.3, z: -0.8 });
const clamp01 = (v) => (v > 0 ? (v < 1 ? v : 1) : 0);
const smooth = (a, b, x) => {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};

// Periodic 2-octave smooth R8 noise fallback when no 128x128 texture is supplied.
function createFallbackNoise(size = 128) {
  const data = new Uint8Array(size * size);
  const hash = (x, y, g, s) => {
    let h = (Math.imul(((x % g) + g) % g, 374761393) ^ Math.imul(((y % g) + g) % g, 668265263) ^ s) >>> 0;
    h = Math.imul(h ^ (h >>> 13), 1274126177) >>> 0;
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
  };
  const sample = (u, v, g, s) => {
    const fx = u * g, fy = v * g, ix = Math.floor(fx), iy = Math.floor(fy);
    let tx = fx - ix, ty = fy - iy;
    tx = tx * tx * (3 - 2 * tx); ty = ty * ty * (3 - 2 * ty);
    const a = hash(ix, iy, g, s) + (hash(ix + 1, iy, g, s) - hash(ix, iy, g, s)) * tx;
    const b = hash(ix, iy + 1, g, s) + (hash(ix + 1, iy + 1, g, s) - hash(ix, iy + 1, g, s)) * tx;
    return a + (b - a) * ty;
  };
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const n = sample(x / size, y / size, 8, 17) * 0.65 + sample(x / size, y / size, 20, 91) * 0.35;
      data[y * size + x] = Math.round(n * 255);
    }
  }
  const tex = new THREE.DataTexture(data, size, size, THREE.RedFormat);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.minFilter = tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  return tex;
}

// Two-surface merged canopy: continuous stratus-to-collar deck + curved lower arcus shelf.
function buildGeometry() {
  const layers = [[0, 72, 32]];
  const pos = [], nrm = [], band = [], idx = [];
  let base = 0;

  const evalPoint = (layer, u, a) => {
    const s = 1 - u;
    let r, y, brow, ao, asym;
    if (layer === 0) {
      const b1 = Math.exp(-((u - 0.44) * (u - 0.44)) / 0.014);
      const b2 = Math.exp(-((u - 0.72) * (u - 0.72)) / 0.011);
      brow = Math.min(1, b1 * 0.85 + b2);
      r = 0.46 + 8.14 * Math.pow(s, 1.38) + 0.36 * b1 + 0.26 * b2;
      y = -0.23 + 1.32 * Math.pow(s, 0.90) + 0.62 * s*s + 0.08 * b1 + 0.07 * b2;
      ao = 1.0 - Math.exp(-((u - 0.56) * (u - 0.56)) / 0.045) * 0.42 - smooth(0.75, 1.0, u) * 0.34;
      asym = smooth(1.25, 2.4, r) * (1 - smooth(5.4, 8.6, r));
    } else {
      brow = Math.exp(-((u - 0.36) * (u - 0.36)) / 0.038);
      r = 1.45 + 3.55 * Math.pow(s, 0.92) + 0.52 * brow;
      y = -0.04 + 0.50 * Math.pow(s, 1.15) - 0.14 * Math.sin(u * Math.PI);
      ao = 0.96 - 0.48 * smooth(0.32, 0.88, u);
      asym = smooth(1.45, 2.2, r);
    }
    const lobe = 1 + asym * (0.065 * Math.sin(2 * a + 0.6) + 0.045 * Math.sin(3 * a - 1.2) + 0.025 * Math.sin(5 * a + 2.1));
    const rr = r * lobe;
    const x = Math.cos(a) * rr + 0.32 * asym;
    const z = Math.sin(a) * rr + 0.48 * asym;
    return [x, y - 0.07 * asym * Math.sin(a - 0.9), z, brow, ao];
  };

  for (let k = 0; k < layers.length; k++) {
    const [layer, segs, rings] = layers[k];
    for (let i = 0; i <= rings; i++) {
      const u = i / rings;
      const u0 = Math.max(0, u - 0.004), u1 = Math.min(1, u + 0.004);
      for (let j = 0; j <= segs; j++) {
        const a = (j / segs) * TAU;
        const p = evalPoint(layer, u, a);
        const pa0 = evalPoint(layer, u, a - 0.004), pa1 = evalPoint(layer, u, a + 0.004);
        const pu0 = evalPoint(layer, u0, a), pu1 = evalPoint(layer, u1, a);
        const tax = pa1[0] - pa0[0], tay = pa1[1] - pa0[1], taz = pa1[2] - pa0[2];
        const tux = pu1[0] - pu0[0], tuy = pu1[1] - pu0[1], tuz = pu1[2] - pu0[2];
        let nx = tay * tuz - taz * tuy, ny = taz * tux - tax * tuz, nz = tax * tuy - tay * tux;
        const nl = Math.hypot(nx, ny, nz) || 1;
        pos.push(p[0], p[1], p[2]);
        nrm.push(nx / nl, ny / nl, nz / nl);
        band.push(u, p[3], layer, p[4]);
      }
    }
    const stride = segs + 1;
    for (let i = 0; i < rings; i++) {
      for (let j = 0; j < segs; j++) {
        const a0 = base + i * stride + j, a1 = a0 + stride;
        idx.push(a0, a0 + 1, a1, a0 + 1, a1 + 1, a1);
      }
    }
    base += (rings + 1) * stride;
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  geo.setAttribute('aBand', new THREE.Float32BufferAttribute(band, 4));
  geo.setIndex(idx);
  geo.computeBoundingSphere();
  if (geo.boundingSphere) geo.boundingSphere.radius += 0.6;
  return geo;
}

const VERT = `
uniform float uTime;
uniform vec4 uParams;
attribute vec4 aBand;
varying vec3 vLocal;
varying vec3 vWorld;
varying vec3 vNorm;
varying vec4 vBand;

void main() {
  float r = length(position.xz);
  float ang = atan(position.z, position.x);
  float sway = smoothstep(0.95, 2.2, r);
  float breath = (sin(ang * 2.0 - uTime * 0.16 * uParams.z + aBand.x * 4.0) * 0.032
    + cos(ang * 3.0 + uTime * 0.11 * uParams.z - aBand.x * 5.0) * 0.020) * sway;
  vec3 pos = vec3(position.x, position.y + breath * (1.0 + aBand.y * 0.55), position.z);
  vec4 wp = modelMatrix * vec4(pos, 1.0);
  vec3 nv = normalize(normalMatrix * normal);
  vNorm = normalize(vec3(dot(viewMatrix[0].xyz, nv), dot(viewMatrix[1].xyz, nv), dot(viewMatrix[2].xyz, nv)));
  vLocal = pos;
  vWorld = wp.xyz;
  vBand = aBand;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const FRAG = `
uniform sampler2D uNoise;
uniform float uTime;
uniform vec3 uCenter;
uniform vec2 uScale;
uniform vec4 uParams;
uniform vec3 uSun;
varying vec3 vLocal;
varying vec3 vWorld;
varying vec3 vNorm;
varying vec4 vBand;

void main() {
  vec2 p = vLocal.xz;
  float r = length(p);
  float u = vBand.x, brow = vBand.y, layer = vBand.z, ao = vBand.w;
  float spin = uParams.z, t = uTime;

  // Bounded logarithmic spiral curve + 3-tap incommensurate-scale noise (no windup, no tiling).
  float swirl = spin * (0.48 * log(1.0 + r * 0.72) + t * 0.022);
  float cs = cos(swirl), sn = sin(swirl);
  vec2 sp = vec2(p.x * cs - p.y * sn, p.x * sn + p.y * cs);
  vec2 off = vec2(0.37, 0.61) * layer;
  float n1 = texture2D(uNoise, sp * 0.013 + off + vec2(t * 0.0007, -t * 0.00025)).r;

  float a2 = spin * t * 0.018;
  float c2 = cos(a2), s2 = sin(a2);
  vec2 p2 = vec2(sp.x * c2 - sp.y * s2, sp.x * s2 + sp.y * c2);
  vec2 uv2 = mat2(0.80, -0.60, 0.60, 0.80) * (p2 * 0.038) + off;
  float n2 = texture2D(uNoise, uv2 + vec2(n1 - 0.5) * 0.016 + vec2(-t * 0.002, t * 0.0015)).r;

  vec2 uv3 = mat2(-0.53, 0.85, -0.85, -0.53) * (p2 * 0.101);
  float n3 = texture2D(uNoise, uv3 + vec2(n2 - 0.5) * 0.026 + vec2(t * 0.003, t * 0.003)).r;
  float cloud = n1 * 0.54 + n2 * 0.31 + n3 * 0.15;

  // Feathered horizon rim and seamless wall-cloud throat over the funnel top.
  float geomEdge = smoothstep(0.0, 0.04, u) * (1.0 - smoothstep(0.94, 1.0, u));
  float edgeOut = smoothstep(0.14, 0.59, u + (n1 - 0.5) * 0.38 + (n2 - 0.5) * 0.13);
  float edgeIn = 1.0 - smoothstep(0.73, 1., u - (n2 - 0.5) * 0.10);
  float mask = geomEdge * edgeOut * edgeIn;
  float density = clamp((cloud * 0.85 + 0.25 + brow * 0.24 - layer * 0.05) * mask, 0.0, 1.35);
  float alpha = clamp(1.0 - exp(-density * 1.86), 0.0, 0.96) * uParams.x;

  // Physical storm scattering: wrapped diffuse, Beers-powder depth, silver rim, sea bounce.
  vec2 rad = r > 1e-4 ? p / r : vec2(1.0, 0.0);
  vec2 tanv = vec2(-rad.y, rad.x);
  vec3 relief = vec3(rad.x * (n2 - 0.5) + tanv.x * (n3 - 0.5), (n1 - 0.5) * 0.45, rad.y * (n2 - 0.5) + tanv.y * (n3 - 0.5));
  vec3 N = normalize(normalize(vNorm) + relief * (0.42 + 0.22 * brow));
  vec3 L = uSun;
  vec3 V = normalize(vWorld - cameraPosition);

  alpha *= smoothstep(.035,.38,abs(dot(normalize(vNorm),V)));
  float sunUp = clamp(L.y * 1.6 + 0.25, 0.15, 1.0);
  float wrap = clamp((dot(N, L) + 0.55) / 1.55, 0.0, 1.0);
  float beer = exp(-density * (1.25 + 0.45 * (1.0 - brow)));
  float powder = 1.0 - exp(-density * 2.8);
  float direct = wrap * mix(0.28, 1.0, beer) * (0.45 + 0.55 * powder) * sunUp;

  float voL = max(0.0, dot(V, L));
  float v2 = voL * voL, v4 = v2 * v2, v12 = v4 * v4 * v4;
  float silver = (v4 * 0.35 + v12 * 0.40) * exp(-density * 1.15) * (0.45 + 0.55 * brow) * sunUp;

  float cavity = ao * (0.62 + 0.38 * n1);
  vec3 deepBase = vec3(0.042, 0.056, 0.076);
  vec3 midCloud = vec3(0.145, 0.178, 0.218);
  vec3 shelfTint = vec3(0.085, 0.132, 0.152);
  vec3 sunCol = mix(vec3(0.82, 0.72, 0.62), vec3(0.76, 0.79, 0.82), clamp(L.y * 2.2, 0.0, 1.0));

  vec3 col = mix(deepBase, midCloud, cavity * (0.55 + 0.30 * brow));
  col = mix(col, shelfTint, layer * (1.0 - u) * 0.24 * (1.0 - density * 0.35));
  col += vec3(0.032, 0.046, 0.060) * max(0.0, -N.y) * (0.25 + 0.35 * sunUp) * cavity;
  col += sunCol * (direct * 0.52 * cavity + silver * 0.55);

  float coreGlow = exp(-((r - 2.1) * (r - 2.1)) / 9.0) * (0.45 + 0.55 * n2);
  col += vec3(0.46, 0.64, 0.92) * uParams.y * coreGlow * (0.28 + 0.85 * exp(-density * 0.85));

  vec3 mist = mix(vec3(0.14, 0.18, 0.23), vec3(0.24, 0.29, 0.35), sunUp * 0.7);
  col = mix(col, mist, smoothstep(4.2, 8.8, r) * 0.58);

  gl_FragColor = vec4(col, alpha);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

export class Supercell {
  constructor(vortex, { noise } = {}) {
    if (!vortex || typeof vortex.axis !== 'function') {
      throw new TypeError('Supercell requires a Vortex');
    }
    this._vortex = vortex;
    this._disposed = false;
    this._top = { x: 0, y: 0, z: 0, radius: 0 };
    this._ownNoise = noise ? null : createFallbackNoise(128);
    this._uniforms = {
      uNoise: { value: noise || this._ownNoise },
      uTime: { value: 0 },
      uCenter: { value: new THREE.Vector3() },
      uScale: { value: new THREE.Vector2(14, 18) },
      uParams: { value: new THREE.Vector4(1, 0, 1, 0) },
      uSun: { value: new THREE.Vector3(DEFAULT_SUN.x, DEFAULT_SUN.y, DEFAULT_SUN.z).normalize() }
    };
    const mat = new THREE.ShaderMaterial({
      uniforms: this._uniforms,
      vertexShader: VERT,
      fragmentShader: FRAG,
      transparent: true,
      depthWrite: false,
      depthTest: true,
      side: THREE.FrontSide,
      toneMapped: true
    });
    this.mesh = new THREE.Mesh(buildGeometry(), mat);
    this.mesh.name = 'Supercell';
    this.mesh.renderOrder = 1;
    this.update(0);
  }

  update(seconds = 0, opts) {
    if (this._disposed) return this;
    const t = Number.isFinite(seconds) ? seconds : 0;
    const intensity = opts && Number.isFinite(opts.intensity) ? clamp01(opts.intensity) : 1;
    const flash = opts && Number.isFinite(opts.flash) ? Math.max(0, Math.min(4, opts.flash)) : 0;
    const sun = opts && opts.sun ? opts.sun : DEFAULT_SUN;
    let sx = Number.isFinite(sun.x) ? sun.x : DEFAULT_SUN.x;
    let sy = Number.isFinite(sun.y) ? sun.y : DEFAULT_SUN.y;
    let sz = Number.isFinite(sun.z) ? sun.z : DEFAULT_SUN.z;
    const sl = Math.hypot(sx, sy, sz);
    if (sl > 1e-5) { sx /= sl; sy /= sl; sz /= sl; } else { sx = -0.4264; sy = 0.3198; sz = -0.8528; }

    const top = this._vortex.axis(1, this._top);
    const rScale = top.radius > 1 ? top.radius : 14;
    const h = Number.isFinite(this._vortex.height) && this._vortex.height > 0 ? this._vortex.height : 32;
    const yScale = Math.max(rScale * 0.85, Math.min(rScale * 2.1, h * 0.56));
    const spinDir = this._vortex.spin < 0 ? -1 : 1;

    this.mesh.visible = intensity > 1e-4;
    this.mesh.position.set(top.x, top.y, top.z);
    this.mesh.scale.set(rScale, yScale, rScale);
    this._uniforms.uTime.value = t;
    this._uniforms.uCenter.value.set(top.x, top.y, top.z);
    this._uniforms.uScale.value.set(rScale, yScale);
    this._uniforms.uParams.value.set(intensity, flash, spinDir, 0);
    this._uniforms.uSun.value.set(sx, sy, sz);
    return this;
  }

  dispose() {
    if (this._disposed) return;
    this._disposed = true;
    this.mesh.visible = false;
    this.mesh.removeFromParent();
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
    if (this._ownNoise) {
      this._ownNoise.dispose();
      this._ownNoise = null;
    }
  }
}
