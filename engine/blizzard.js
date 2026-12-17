import {
  DoubleSide, Float32BufferAttribute, GLSL3, InstancedBufferGeometry, Mesh,
  NormalBlending, ShaderMaterial, Sphere, Uint16BufferAttribute, Vector3, Vector4
} from 'three';

const TAU = Math.PI * 2;
const EMPTY = Object.freeze({});
const wrap = (v, m) => ((v % m) + m) % m;

function hashSeed(seed) {
  let s = (Math.floor(seed * 2654435761) ^ Math.floor(seed)) >>> 0;
  s = Math.imul(s ^ (s >>> 16), 0x45d9f3b) >>> 0;
  return (s ^ (s >>> 16)) & 0xffffff;
}

const VERT = `
uniform vec4 uAdvect;
uniform vec4 uPhase;
uniform vec4 uParams;
uniform vec4 uMeta;
out vec2 vUV;
out vec4 vShape;
out vec4 vTint;

uint pcg(uint v) {
  uint s = v * 747796405u + 2891336453u;
  uint w = ((s >> ((s >> 28u) + 4u)) ^ s) * 277803737u;
  return (w >> 22u) ^ w;
}

void main() {
  vUV=vec2(0.);vTint=vec4(0.);vShape=vec4(0.);
  gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
  float rank = float(gl_InstanceID) / uMeta.x;
  float appear = smoothstep(rank * 0.92, rank * 0.92 + 0.08, uParams.y);
  if (appear < 0.002) return;

  uint h0 = pcg(uint(gl_InstanceID) * 1664525u + uint(uMeta.y) * 1013904223u);
  uint h1 = pcg(h0);
  uint h2 = pcg(h1);
  uint h3 = pcg(h2);
  vec4 r = vec4(h0 >> 8u, h1 >> 8u, h2 >> 8u, h3 >> 8u) * (1.0 / 16777216.0);

  // Interleaved layers preserve near/mid/far/tear density at any active count.
  int slot = gl_InstanceID & 31;
  bool isTear = slot >= 29;
  float layer = slot < 11 ? 0.0 : (slot < 22 ? 1.0 : (slot < 29 ? 2.0 : 1.0));
  float box = uParams.x * (layer < 0.5 ? 0.5 : (layer < 1.5 ? 1.0 : 2.0));
  float halfBox = box * 0.5;

  // Rational drag and integer fall cycles keep periodic wrapping seamless.
  float drag = (isTear ? (8.0 + floor(r.w * 3.0)) : (6.0 + floor(r.w * 5.0))) * 0.125;
  float fallCycles = max(1.0, floor((isTear ? 0.55 : (1.1 + 1.5 * r.w)) * 40.0 / box + 0.5));
  float fallVel = fallCycles * box * 0.025;

  vec3 seedPos = r.xyz * box;
  vec2 relXZ = mod(seedPos.xz + uAdvect.xy * drag - cameraPosition.xz + halfBox, box) - halfBox;
  float relY = mod(seedPos.y - uPhase.w * fallCycles * box - cameraPosition.y + halfBox, box) - halfBox;
  vec3 rel = vec3(relXZ.x, relY, relXZ.y);

  vec3 edge = abs(rel) / halfBox;
  float boxFade = 1.0 - smoothstep(0.68, 0.98, max(edge.x, max(edge.y, edge.z)));
  if (boxFade < 0.002) return;

  // Reject flakes whose largest possible turbulent displacement still lies behind the eye.
  vec3 unbent=mat3(viewMatrix)*rel;
  if(unbent.z>4.1)return;
  vec3 worldPos = cameraPosition + rel;
  float windSpd = uMeta.z;
  vec2 windDir = windSpd > 0.05 ? uAdvect.zw / windSpd : vec2(1.0, 0.0);
  float gustArg = dot(worldPos.xz, windDir) * 0.14 - uPhase.x * 2.0 + worldPos.y * 0.09;
  float gustWave = sin(gustArg);

  // World-anchored eddy displacement paired with its exact analytical time derivative.
  float a1 = worldPos.y * 0.35 + worldPos.z * 0.21 + uPhase.y * 2.0 + r.w * 6.283185;
  float a2 = worldPos.x * 0.27 - worldPos.y * 0.31 + uPhase.y * 2.0 + r.x * 6.283185;
  float a3 = worldPos.z * 0.43 + worldPos.x * 0.19 + uPhase.z + r.y * 6.283185;
  float turbAmp = (0.18 + 0.075 * min(windSpd, 20.0)) * (0.65 + 0.35 * uParams.y) * (isTear ? 1.45 : 1.0);
  vec3 turbDisp = vec3(
    sin(a1) * 0.65 + cos(a3) * 0.35,
    sin(a2) * 0.45 + gustWave * 0.35,
    cos(a1) * 0.65 - sin(a3) * 0.35
  ) * turbAmp;
  vec3 turbVel = vec3(
    cos(a1) * 0.5105 - sin(a3) * 0.3665,
    cos(a2) * 0.3534 - cos(gustArg) * 0.0916,
    -sin(a1) * 0.5105 - cos(a3) * 0.3665
  ) * turbAmp;
  worldPos += turbDisp;

  float aboveGround = worldPos.y - uParams.w;
  float groundFade = smoothstep(-0.12, isTear ? 0.75 : 0.35, aboveGround);
  if (groundFade < 0.002) return;

  vec4 viewP = viewMatrix * vec4(worldPos, 1.0);
  float dist = -viewP.z;
  float nearFade = smoothstep(isTear ? 1.1 : 0.25, isTear ? 3.2 : 0.95, dist);
  if (dist < 0.22 || nearFade < 0.002) return;

  // Early clip-space cull skips off-frustum shells before quad expansion.
  vec4 clipC = projectionMatrix * viewP;
  float pad = isTear ? 1.55 : 1.18;
  if (abs(clipC.x) > clipC.w * pad || abs(clipC.y) > clipC.w * pad) return;

  // Perspective-projected motion blur streak aligned with instantaneous 3D velocity.
  float gustBoost = 1.0 + 0.22 * gustWave;
  vec3 velWorld = vec3(uAdvect.z * drag * gustBoost, -fallVel, uAdvect.w * drag * gustBoost) + turbVel;
  vec3 velView = mat3(viewMatrix) * velWorld;
  vec2 streak = (velView.xy - viewP.xy * (velView.z / viewP.z)) * (isTear ? 0.038 : 0.0038);
  float rawLen = length(streak);
  float streakLen = min(rawLen, isTear ? min(2.4, dist * 0.42) : min(0.069, dist * 0.011));
  vec2 axis = rawLen > 1e-4 ? streak / rawLen : vec2(0.0, 1.0);
  vec2 perp = vec2(-axis.y, axis.x);

  float px = (2.0 * dist) / (max(abs(projectionMatrix[1][1]), 0.1) * uParams.z);
  float baseR = isTear
    ? (0.16 + 0.28 * r.w) * (0.75 + 0.55 * uMeta.w)
    : (0.0024 + 0.0058 * r.w * r.w) * (layer < 0.5 ? 0.85 : (layer < 1.5 ? 1.15 : 1.55));
  float halfW = isTear ? min(max(baseR, 2.0 * px), dist * 0.14) : min(max(baseR, 0.94 * px),px*4.5);
  float halfL = halfW + streakLen * 0.5 + (isTear ? halfW * (1.8 + 1.4 * uMeta.w) : 0.0);

  float aa = isTear ? 1.0 : clamp(baseR / halfW, 0.22, 1.0);
  float blurGain = isTear ? 1.0 : halfW / (halfW + streakLen * 0.36);
  float depthAtten = 1.0 - smoothstep(uParams.x * 0.45, uParams.x * 1.05, dist);
  float alpha = appear * boxFade * groundFade * nearFade * depthAtten * aa * blurGain;
  if (isTear) {
    float tearMask = smoothstep(0.15, 0.85, uParams.y) * (0.28 + 0.72 * uMeta.w);
    float surge = 0.55 + 0.45 * smoothstep(-0.3, 0.8, gustWave);
    float groundBoost = 1.0 + 0.45 * (1.0 - smoothstep(0.0, 3.0, aboveGround));
    alpha *= tearMask * surge * groundBoost * 0.072;
  } else {
    alpha *= 0.62 + 0.36 * r.x;
  }
  if (alpha < 0.002) return;

  // Tumbling micro-facet ice crystal glint for near and mid layers.
  float glint = 0.0;
  if (!isTear && layer < 1.5) {
    float k = 2.0 + floor(r.w * 4.0);
    float flash = max(0.0, sin(uPhase.z * k + r.x * 6.283185 + gustArg))
                * max(0.0, cos(uPhase.z * (k - 1.0) + r.y * 6.283185));
    float f2 = flash * flash;
    float f4 = f2 * f2;
    glint = f4 * f4 * f4 * f2 * (1.0 - smoothstep(1.5, max(1.6,uParams.x * 0.55), dist)) * step(0.55, r.z);
  }

  vec3 col = mix(vec3(0.92, 0.96, 1.04), vec3(0.66, 0.76, 0.88), clamp(dist / uParams.x, 0.0, 1.0));
  if (isTear) col = mix(col, vec3(0.84, 0.90, 0.97), 0.5);

  viewP.xy += axis * (position.x * halfL) + perp * (position.y * halfW);
  vUV = position.xy;
  vShape = vec4(halfL / halfW, alpha, isTear ? 1.0 : 0.0, r.w * 6.283185);
  vTint = vec4(col, glint * (0.65 + 0.35 * uParams.y));
  gl_Position = projectionMatrix * viewP;
}
`;

const FRAG = `
in vec2 vUV;
in vec4 vShape;
in vec4 vTint;
out vec4 fragColor;

void main() {
  float aspect = vShape.x;
  float dx = max(0.0, abs(vUV.x) * aspect - (aspect - 1.0));
  float d2 = dx * dx + vUV.y * vUV.y;
  if (d2 >= 1.0) discard;

  float isTear = vShape.z;
  float t = 1.0 - d2;
  float soft = mix(1.0 - smoothstep(0.08, 1.0, d2), t * t, isTear);
  if (isTear > 0.5) {
    soft *= 0.62 + 0.38 * sin(vUV.x * 6.5 + vShape.w) * cos(vUV.y * 4.2 - vShape.w * 0.7);
  }
  float a = soft * vShape.y;
  float core = (1.0 - smoothstep(0.0, 0.42, d2)) * vTint.w;
  // Premultiplied linear HDR output preserves bright specular crystal glints.
  vec3 rgb = vTint.rgb * a + vec3(3.2, 3.6, 4.4) * (core * vShape.y);
  fragColor = vec4(rgb, a);
}
`;

export class Blizzard {
  constructor({ count = 8192, seed = 1, radius = 20 } = {}) {
    if (!Number.isInteger(count) || count < 1 || count > 1000000) {
      throw new RangeError('Invalid blizzard particle count');
    }
    if (!Number.isFinite(seed) || !Number.isFinite(radius) || radius <= 0) {
      throw new RangeError('Invalid blizzard seed or radius');
    }
    const pos = new Float32BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3);
    const idx = new Uint16BufferAttribute(new Uint16Array([0, 1, 2, 2, 3, 0]), 1);
    const geometry = new InstancedBufferGeometry();
    geometry.setAttribute('position', pos);
    geometry.setIndex(idx);
    geometry.instanceCount = count;
    geometry.boundingSphere = new Sphere(new Vector3(), radius * 2);

    this.count = count;
    this.radius = radius;
    this.bytes = pos.array.byteLength + idx.array.byteLength;
    this._wrapSpan = radius * 16;
    this._hasTime = false;
    this._t = 0;
    this._wx = 0;
    this._wz = 0;
    this._ax = 0;
    this._az = 0;

    this.uniforms = {
      uAdvect: { value: new Vector4(0, 0, 0, 0) },
      uPhase: { value: new Vector4(0, 0, 0, 0) },
      uParams: { value: new Vector4(radius, 1, 1080, 0) },
      uMeta: { value: new Vector4(count, hashSeed(seed), 0, 0) }
    };

    const material = new ShaderMaterial({
      name: 'Blizzard',
      glslVersion: GLSL3,
      vertexShader: VERT,
      fragmentShader: FRAG,
      uniforms: this.uniforms,
      side: DoubleSide,
      transparent: true,
      depthWrite: false,
      blending: NormalBlending,
      premultipliedAlpha: true,
      toneMapped: false,
      forceSinglePass: true
    });

    this.mesh = new Mesh(geometry, material);
    this.mesh.name = 'Blizzard';
    this.mesh.visible = false;
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 9102;
  }

  update(seconds, opts = EMPTY) {
    if(this.disposed)return this;
    const o = opts || EMPTY;
    const { windX = 0, windZ = 0, intensity = 1, pixels = 1080, ground = 0 } = o;
    if (
      !Number.isFinite(seconds) || !Number.isFinite(windX) || !Number.isFinite(windZ) ||
      !Number.isFinite(intensity) || !Number.isFinite(pixels) || pixels <= 0 || !Number.isFinite(ground)
    ) {
      throw new RangeError('Invalid blizzard update parameters');
    }

    // Trapezoidal wind integration avoids teleportation when gusts vary smoothly.
    const span = this._wrapSpan;
    if (!this._hasTime) {
      this._ax = wrap(windX * seconds, span);
      this._az = wrap(windZ * seconds, span);
      this._hasTime = true;
    } else {
      const dt = seconds - this._t;
      this._ax = wrap(this._ax + 0.5 * (this._wx + windX) * dt, span);
      this._az = wrap(this._az + 0.5 * (this._wz + windZ) * dt, span);
    }
    this._t = seconds;
    this._wx = windX;
    this._wz = windZ;

    const level = intensity <= 0 ? 0 : (intensity >= 1 ? 1 : intensity);
    const geom = this.mesh.geometry;
    if (level === 0) {
      this.mesh.visible = false;
      geom.instanceCount = 0;
      this.uniforms.uParams.value.y = 0;
      return this;
    }

    this.mesh.visible = true;
    geom.instanceCount = Math.min(this.count, Math.ceil(this.count * Math.min(1, level / 0.92)));

    const windSpd = Math.hypot(windX, windZ);
    const g = Math.min(1, Math.max(0, (windSpd - 2) / 12));
    const gust = g * g * (3 - 2 * g);

    this.uniforms.uAdvect.value.set(this._ax, this._az, windX, windZ);
    this.uniforms.uPhase.value.set(
      wrap(seconds / 48, 1) * TAU,
      wrap(seconds / 16, 1) * TAU,
      wrap(seconds / 6, 1) * TAU,
      wrap(seconds / 40, 1)
    );
    this.uniforms.uParams.value.set(this.radius, level, pixels, ground);
    this.uniforms.uMeta.value.z = windSpd;
    this.uniforms.uMeta.value.w = gust;
    return this;
  }

  dispose() {
    if(this.disposed)return;
    this.disposed=true;
    this.mesh.visible=false;
    this.mesh.removeFromParent();
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
  }
}
