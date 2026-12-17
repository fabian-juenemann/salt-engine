import * as THREE from 'three';

const VERT = /* glsl */ `
in vec3 aOther;
in vec4 aRibbon;
uniform float uHeight;
uniform float uViewportH;
uniform float uWidth;
out vec4 vSeg;
out vec4 vInfo;
out vec2 vMeta;

void main() {
  vSeg=vec4(0.);vInfo=vec4(0.);vMeta=vec2(0.);
  float side = aRibbon.x;
  float end = aRibbon.y;
  vec4 mv0 = modelViewMatrix * vec4(position, 1.0);
  vec4 mv1 = modelViewMatrix * vec4(aOther, 1.0);
  vec3 vA = end < 0.0 ? mv0.xyz : mv1.xyz;
  vec3 vB = end < 0.0 ? mv1.xyz : mv0.xyz;

  bool isPersp = projectionMatrix[2][3] < -0.5;
  float nearP = isPersp ? projectionMatrix[3][2] / (projectionMatrix[2][2] - 1.0) : 0.1;
  float zGuard = -max(nearP * 1.02, 0.15);
  if (vA.z > zGuard && vB.z > zGuard) { gl_Position = vec4(0.0, 0.0, 2.0, 1.0); return; }
  if (vA.z > zGuard) vA = mix(vA, vB, clamp((zGuard - vA.z) / (vB.z - vA.z), 0.0, 1.0));
  if (vB.z > zGuard) vB = mix(vB, vA, clamp((zGuard - vB.z) / (vA.z - vB.z), 0.0, 1.0));

  vec3 vP = end < 0.0 ? vA : vB;
  vec3 vMid = 0.5 * (vA + vB);
  float py = max(abs(projectionMatrix[1][1]), 1e-4) * max(uViewportH, 64.0);
  float pxSize = isPersp ? (2.0 * max(-vP.z, 0.15)) / py : 2.0 / py;
  float pxMid = isPersp ? (2.0 * max(-vMid.z, 0.15)) / py : 2.0 / py;

  float coreW = aRibbon.z;
  float quadW = max(coreW * 8.0, pxSize * 2.5);
  vec3 viewDir = normalize(-vMid);
  vec3 seg = vB - vA;
  vec3 segPlane = seg - viewDir * dot(seg, viewDir);
  float projLen = length(segPlane);
  vec3 upV = projLen > 1e-4
    ? segPlane / projLen
    : normalize(cross(viewDir, abs(viewDir.y) < 0.9 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0)));
  vec3 rightV = normalize(cross(upV, viewDir));

  float capExt = min(0.42 * max(projLen, 1e-3), max(uWidth * 3.5, pxMid * 2.2));
  vec3 vPos = vP + rightV * (side * quadW) + upV * (end * capExt);
  vPos.z = min(vPos.z, zGuard);

  vSeg = vec4(side * quadW, end < 0.0 ? -capExt : projLen + capExt, projLen, max(capExt, 1e-4));
  vInfo = vec4(coreW, pxSize, aRibbon.w, clamp(position.y / max(uHeight, 1.0), 0.0, 1.0));
  vMeta = vec2(quadW, length(vP));
  gl_Position = projectionMatrix * vec4(vPos, 1.0);
}
`;

const FRAG = /* glsl */ `
uniform float uFlash;
uniform float uDistance;
in vec4 vSeg;
in vec4 vInfo;
in vec2 vMeta;
out vec4 fragColor;

void main() {
  float dy = vSeg.y - clamp(vSeg.y, 0.0, vSeg.z);
  float r = length(vec2(vSeg.x, dy));
  float quadW = max(vMeta.x, 1e-4);
  if (r >= quadW) discard;

  float f = clamp(uFlash, 0.0, 1.25);
  float env = 1.0-exp2(-10.0*f);
  float energy = vInfo.z;
  float heat = smoothstep(0.0, 1.0, energy * (0.28 + 0.92 * env) - (1.0 - env) * (1.0 - energy) * 0.42) * env;
  if (heat < 1e-4) discard;

  // Partition-of-unity axial blend avoids additive joint beads
  float e = vSeg.w;
  float ax = smoothstep(-e, e, vSeg.y) * (1.0 - smoothstep(vSeg.z - e, vSeg.z + e, vSeg.y));
  float edge = 1.0 - smoothstep(0.68, 1.0, r / quadW);

  float coreW = max(vInfo.x, 1e-4);
  float px = max(vInfo.y, 1e-4);
  float rCore = max(coreW, px * 0.65);
  float uCore = r / rCore;
  float core = exp(-uCore * uCore * 2.2) * clamp(coreW / rCore, 0.0, 1.0);

  float rInner = max(coreW * 2.8, px * 1.3);
  float inner = exp(-(r / rInner) * 2.2) * clamp((coreW * 2.8) / rInner, 0.0, 1.0);

  float rHalo = max(coreW * 7.5, px * 2.2);
  float halo = exp(-(r / rHalo) * 2.4) * clamp((coreW * 7.5) / rHalo, 0.0, 1.0);

  float alt = vInfo.w;
  float cloud = 1.0 - smoothstep(.85,1.0,alt);
  float ground = 1.0 + 0.22 * (1.0-smoothstep(0.0,0.03,alt)) * smoothstep(0.75, 1.0, energy);

  vec3 col =
    vec3(0.96, 0.98, 1.00) * (core * heat * heat * 13.5 * cloud * ground) +
    vec3(0.32, 0.58, 1.00) * (inner * pow(heat, 1.25) * 2.64 * (0.35 + 0.65 * cloud)) +
    vec3(0.34, 0.22, 0.96) * (halo * pow(heat, 0.9) * 0.52 * (0.5 + 0.5 * cloud));

  float km = min(max(vMeta.y, uDistance) * 0.001, 30.0);
  col *= exp(-km * vec3(0.06, 0.038, 0.02)) * ax * edge;
  col = min(col, vec3(12.0));
  if (max(col.r, max(col.g, col.b)) < 1e-4) discard;
  fragColor = vec4(col, 1.0);
}
`;

function hashStrike(seed, strike) {
  let h = (seed | 0) ^ 0x9e3779b9;
  if (typeof strike === 'string') {
    for (let i = 0; i < strike.length; i++) h = Math.imul(h ^ strike.charCodeAt(i), 0x85ebca6b);
  } else {
    const n = Number.isFinite(strike) ? strike : 0;
    h = Math.imul(h ^ (Math.floor(n) | 0), 0x85ebca6b);
    h = Math.imul(h ^ (Math.floor((n % 1) * 1e6) | 0), 0xc2b2ae35);
  }
  return ((h ^ (h >>> 16)) >>> 0) || 1;
}

export class SkyBolt {
  constructor({ seed = 1, segments = 480, width = 1.2 } = {}) {
    this._seed = (Number.isFinite(seed) ? Math.floor(seed) : 1) | 0;
    if(!Number.isInteger(segments)||segments<16||segments>16384||!Number.isFinite(width)||width<=0||!Number.isFinite(seed))throw RangeError("Invalid bolt geometry");
    this._maxSegs = Math.max(16, Math.floor(Number.isFinite(segments) ? segments : 480));
    this._width = Math.max(0.05, Number.isFinite(width) ? width : 1.2);

    const vCount = this._maxSegs * 4;
    const iCount = this._maxSegs * 6;
    this._pos = new Float32Array(vCount * 3);
    this._other = new Float32Array(vCount * 3);
    this._rib = new Float32Array(vCount * 4);
    const idx = vCount <= 65535 ? new Uint16Array(iCount) : new Uint32Array(iCount);
    for (let s = 0; s < this._maxSegs; s++) {
      const b = s * 4, o = s * 6;
      idx[o] = b; idx[o + 1] = b + 1; idx[o + 2] = b + 2;
      idx[o + 3] = b + 2; idx[o + 4] = b + 1; idx[o + 5] = b + 3;
    }

    this._posAttr = new THREE.BufferAttribute(this._pos, 3);
    this._otherAttr = new THREE.BufferAttribute(this._other, 3);
    this._ribAttr = new THREE.BufferAttribute(this._rib, 4);
    this._geometry = new THREE.BufferGeometry();
    this._geometry.setAttribute('position', this._posAttr);
    this._geometry.setAttribute('aOther', this._otherAttr);
    this._geometry.setAttribute('aRibbon', this._ribAttr);
    this._geometry.setIndex(new THREE.BufferAttribute(idx, 1));
    this._geometry.setDrawRange(0, 0);
    this._sphere = new THREE.Sphere();
    this._geometry.boundingSphere = this._sphere;
    this.bytes = this._pos.byteLength + this._other.byteLength + this._rib.byteLength + idx.byteLength;

    let ts = 8;
    while (ts * 2 <= this._maxSegs * 0.34 && ts < 256) ts *= 2;
    this._trunkSegs = Math.min(ts, this._maxSegs);
    this._pts = new Float32Array((this._trunkSegs + 1) * 3);
    this._qCap = Math.max(64, this._maxSegs);
    this._queue = new Float32Array(this._qCap * 9);
    this._vp = new THREE.Vector4();

    this._uniforms = {
      uFlash: { value: 0 },
      uHeight: { value: 800 },
      uViewportH: { value: 1080 },
      uWidth: { value: this._width },
      uDistance: { value: 0 }
    };
    this._material = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3,
      uniforms: this._uniforms,
      vertexShader: VERT,
      fragmentShader: FRAG,
      transparent: true,
      depthWrite: false,
      depthTest: true,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,forceSinglePass:true,
      toneMapped: false
    });
    this.mesh = new THREE.Mesh(this._geometry, this._material);
    this.mesh.name = 'SkyBolt';
    this.mesh.visible = false;
    this.mesh.onBeforeRender = (renderer) => {
      if (renderer && typeof renderer.getCurrentViewport === 'function') {
        renderer.getCurrentViewport(this._vp);
        if (this._vp.w > 0) this._uniforms.uViewportH.value = this._vp.w;
      }
    };

    this._rng = 1;
    this._lastStrike = NaN;
    this._flash = 0;
    this._segCount = 0;
    this._disposed = false;
    this._minX = this._minY = this._minZ = 0;
    this._maxX = this._maxY = this._maxZ = 0;
  }

  _rand() {
    this._rng = (this._rng + 0x6d2b79f5) | 0;
    let t = Math.imul(this._rng ^ (this._rng >>> 15), 1 | this._rng);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  _sRand() { return this._rand() + this._rand() - 1; }

  _emit(ax, ay, az, bx, by, bz, wa, wb, ea, eb) {
    if (this._segCount >= this._maxSegs) return false;
    const v = this._segCount++ * 4, p = this._pos, o = this._other, r = this._rib;
    for (let k = 0; k < 4; k++) {
      const i3 = (v + k) * 3, i4 = (v + k) * 4, isB = k >= 2;
      p[i3] = isB ? bx : ax; p[i3 + 1] = isB ? by : ay; p[i3 + 2] = isB ? bz : az;
      o[i3] = isB ? ax : bx; o[i3 + 1] = isB ? ay : by; o[i3 + 2] = isB ? az : bz;
      r[i4] = (k & 1) ? 1 : -1; r[i4 + 1] = isB ? 1 : -1;
      r[i4 + 2] = isB ? wb : wa; r[i4 + 3] = isB ? eb : ea;
    }
    if (ax < this._minX) this._minX = ax; if (ax > this._maxX) this._maxX = ax;
    if (bx < this._minX) this._minX = bx; if (bx > this._maxX) this._maxX = bx;
    if (ay < this._minY) this._minY = ay; if (ay > this._maxY) this._maxY = ay;
    if (by < this._minY) this._minY = by; if (by > this._maxY) this._maxY = by;
    if (az < this._minZ) this._minZ = az; if (az > this._maxZ) this._maxZ = az;
    if (bz < this._minZ) this._minZ = bz; if (bz > this._maxZ) this._maxZ = bz;
    return true;
  }

  _generate(strike, height) {
    this._rng = hashStrike(this._seed, strike);
    this._segCount = 0;
    this._minX = this._maxX = this._minY = this._maxY = this._minZ = this._maxZ = 0;

    const N = this._trunkSegs, pts = this._pts, halfW = this._width * 0.5;
    pts[0] = 0; pts[1] = 0; pts[2] = 0;
    pts[N * 3] = this._sRand() * height * 0.16;
    pts[N * 3 + 1] = height;
    pts[N * 3 + 2] = this._sRand() * height * 0.16;

    // Fractal midpoint displacement for main stepped-leader trunk
    let step = N, amp = height * 0.14;
    while (step > 1) {
      const half = step >> 1;
      for (let i = 0; i < N; i += step) {
        const a = i * 3, b = (i + step) * 3, m = (i + half) * 3;
        pts[m] = 0.5 * (pts[a] + pts[b]) + this._sRand() * amp;
        pts[m + 1] = 0.5 * (pts[a + 1] + pts[b + 1]) + this._sRand() * amp * 0.18;
        pts[m + 2] = 0.5 * (pts[a + 2] + pts[b + 2]) + this._sRand() * amp;
      }
      step = half;
      amp *= 0.54;
    }

    let prevW = halfW * 1.05, prevE = 1.0;
    for (let i = 0; i < N; i++) {
      const a = i * 3, b = a + 3, alt = (i + 1) / N;
      const w = halfW * (0.9 + 0.2 * this._rand()) * (1 - 0.12 * alt);
      const e = 0.94 + 0.06 * this._rand();
      this._emit(pts[a], pts[a + 1], pts[a + 2], pts[b], pts[b + 1], pts[b + 2], prevW, w, prevE, e);
      prevW = w; prevE = e;
    }

    // Stratified primary forks plus BFS secondary and tertiary branches
    const q = this._queue, qCap = this._qCap;
    let qHead = 0, qTail = 0;
    const push = (px, py, pz, dx, dy, dz, bw, be, depth) => {
      if (qTail >= qCap) return;
      const o = qTail++ * 9;
      q[o] = px; q[o + 1] = py; q[o + 2] = pz;
      q[o + 3] = dx; q[o + 4] = dy; q[o + 5] = dz;
      q[o + 6] = bw; q[o + 7] = be; q[o + 8] = depth;
    };

    const nPrimary = Math.min(16, Math.max(4, Math.floor((this._maxSegs - N) / 22)));
    for (let j = 0; j < nPrimary; j++) {
      const f0 = 0.048 + (0.813 * (j + this._rand())) / nPrimary;
      const idx = Math.max(1, Math.min(N - 2, Math.floor(f0 * N))) * 3;
      const phi = this._rand() * Math.PI * 2;
      const out = 0.56 + 0.57 * this._rand(), down = -(0.39 + 0.4 * this._rand());
      const inv = 1 / Math.hypot(out, down);
      push(pts[idx], pts[idx + 1], pts[idx + 2], Math.cos(phi) * out * inv, down * inv, Math.sin(phi) * out * inv,
        halfW * (0.43 + 0.29 * this._rand()), 0.73 + 0.18 * this._rand(), 1);
    }

    while (qHead < qTail && this._segCount < this._maxSegs) {
      const o = qHead++ * 9;
      let px = q[o], py = q[o + 1], pz = q[o + 2];
      let dx = q[o + 3], dy = q[o + 4], dz = q[o + 5];
      const bw = q[o + 6], be = q[o + 7], depth = q[o + 8];
      const alt = Math.max(0.15, Math.min(1, py / height));
      const baseSegs = depth === 1 ? 8 + this._rand() * 10 * alt : depth === 2 ? 4 + this._rand() * 6 : 3 + this._rand() * 3;
      const bSegs = Math.min(Math.floor(baseSegs), this._maxSegs - this._segCount);
      const stepLen = height * (depth === 1 ? 0.027 : depth === 2 ? 0.016 : 0.009) * (0.65 + 0.7 * this._rand());

      for (let k = 0; k < bSegs; k++) {
        if (py < height * 0.03) break;
        dx += this._sRand() * 0.42; dy = Math.min(-0.18, dy + this._sRand() * 0.22 - 0.14); dz += this._sRand() * 0.42;
        const inv = 1 / Math.hypot(dx, dy, dz);
        dx *= inv; dy *= inv; dz *= inv;
        const nx = px + dx * stepLen, ny = Math.max(height * 0.02, py + dy * stepLen), nz = pz + dz * stepLen;
        const t0 = k / bSegs, t1 = (k + 1) / bSegs;
        const w0 = bw * (1 - 0.66 * t0), w1 = bw * (1 - 0.66 * t1);
        const e0 = be * (1 - 0.61 * t0), e1 = be * (1 - 0.61 * t1);
        if (!this._emit(px, py, pz, nx, ny, nz, w0, w1, k === 0 ? e0 * 0.9 : e0, e1)) break;

        if (depth < 3 && k >= 1 && k < bSegs - 1 && this._rand() < (depth === 1 ? 0.3 : 0.22)) {
          const phi = this._rand() * Math.PI * 2;
          let cx = dx + Math.cos(phi) * 0.65, cy = Math.min(-0.22, dy - 0.12 + this._sRand() * 0.25), cz = dz + Math.sin(phi) * 0.65;
          const ci = 1 / Math.hypot(cx, cy, cz);
          push(nx, ny, nz, cx * ci, cy * ci, cz * ci, w1 * (0.58 + 0.16 * this._rand()), e1 * (0.64 + 0.18 * this._rand()), depth + 1);
        }
        px = nx; py = ny; pz = nz;
      }
    }

    this._geometry.setDrawRange(0, this._segCount * 6);
    this._posAttr.needsUpdate = true;
    this._otherAttr.needsUpdate = true;
    this._ribAttr.needsUpdate = true;
    this._sphere.center.set(0.5 * (this._minX + this._maxX), 0.5 * (this._minY + this._maxY), 0.5 * (this._minZ + this._maxZ));
    this._sphere.radius = 0.5 * Math.hypot(this._maxX - this._minX, this._maxY - this._minY, this._maxZ - this._minZ) + this._width * 10;
    this._uniforms.uHeight.value = height;
  }

  update(state, { x = 0, y = 0, z = 0, height = 800 } = {}) {
    if (this._disposed || !state) { this.mesh.visible = false; return; }
    const rawFlash = Number.isFinite(state.flash) ? Math.max(0, state.flash) : 0;
    if (rawFlash <= .002) {
      this._flash = 0;
      this._uniforms.uFlash.value = 0;
      this.mesh.visible = false;
      return;
    }

    const strike = state.strike ?? 0;
    const h = Math.max(10, Number.isFinite(height) ? height : 800);
    const bounded = Math.min(1.25, rawFlash);
    if (strike !== this._lastStrike || h !== this._uniforms.uHeight.value) {
      this._generate(strike, h);
      this._lastStrike = strike;
    }
    // Tempest already supplies a time-based, continuous pulse.
    this._flash = bounded;

    const sx = Number.isFinite(state.strikeX) ? state.strikeX : 0;
    const sz = Number.isFinite(state.strikeZ) ? state.strikeZ : 0;
    this.mesh.position.set((Number.isFinite(x) ? x : 0) + sx, Number.isFinite(y) ? y : 0, (Number.isFinite(z) ? z : 0) + sz);
    this._uniforms.uFlash.value = this._flash;
    this._uniforms.uDistance.value = Number.isFinite(state.distance) ? Math.max(0, state.distance) : 0;
    this.mesh.visible = this._flash > 0.002 && this._segCount > 0;
  }

  dispose() {
    if (this._disposed) return;
    this._disposed = true;
    this.mesh.visible = false;
    this.mesh.removeFromParent();
    this._geometry.dispose();
    this._material.dispose();
  }
}
