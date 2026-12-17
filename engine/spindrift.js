import {
  DoubleSide, Float32BufferAttribute, GLSL3, InstancedBufferGeometry, Mesh,
  NormalBlending, ShaderMaterial, Sphere, Uint16BufferAttribute, Vector3, Vector4
} from 'three';

const TAU = Math.PI * 2;
const SEGS = 5;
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
out vec4 vTint;
out vec4 vFlow;

uint pcg(uint v) {
  uint s = v * 747796405u + 2891336453u;
  uint w = ((s >> ((s >> 28u) + 4u)) ^ s) * 277803737u;
  return (w >> 22u) ^ w;
}

void main() {
  vUV = vec2(0.0);
  vTint = vec4(0.0);
  vFlow = vec4(0.0);
  gl_Position = vec4(2.0, 2.0, 2.0, 1.0);

  float rank = float(gl_InstanceID) / uMeta.x;
  float appear = smoothstep(rank * 0.92, rank * 0.92 + 0.08, uParams.y);
  if (appear < 0.002) return;

  uint h0 = pcg(uint(gl_InstanceID) * 1664525u + uint(uMeta.y) * 1013904223u);
  uint h1 = pcg(h0);
  uint h2 = pcg(h1);
  uint h3 = pcg(h2);
  vec4 r = vec4(h0 >> 8u, h1 >> 8u, h2 >> 8u, h3 >> 8u) * (1.0 / 16777216.0);

  // Interleaved near/mid ground layers preserve depth balance at any active count.
  bool isNear = (gl_InstanceID & 31) < 8;
  float box = uParams.x * (isNear ? 1.0 : 2.0);
  float halfBox = box * 0.5;
  float drag = (5.0 + floor(r.w * 4.0)) * 0.125;

  vec2 relXZ = mod(r.xz * box + uAdvect.xy * drag - cameraPosition.xz + halfBox, box) - halfBox;
  float boxFade = 1.0 - smoothstep(halfBox * 0.62, halfBox * 0.98, length(relXZ));
  float altFade = 1.0 - smoothstep(uParams.x * 0.85, uParams.x * 1.9, abs(cameraPosition.y - uParams.w));
  if (boxFade * altFade < 0.002) return;

  float gust = uMeta.w;
  float len = (isNear ? (1.4 + 0.9 * r.x) : (2.2 + 1.5 * r.x)) * (0.75 + 0.45 * gust);
  float width = (isNear ? (0.15 + 0.11 * r.z) : (0.22 + 0.16 * r.z)) * (0.85 + 0.3 * gust);
  float swayAmp = (0.14 + 0.18 * r.w) * (0.7 + 0.5 * gust);
  float baseH = (isNear ? 0.03 : 0.06) + r.y * (0.20 + 0.32 * gust);
  vec3 center = vec3(cameraPosition.x + relXZ.x, uParams.w + baseH, cameraPosition.z + relXZ.y);

  // Conservative view and clip-space cull skips off-screen ribbons before rasterization.
  vec4 viewC = viewMatrix * vec4(center, 1.0);
  float dist = -viewC.z;
  float boundR = len * 0.55 + swayAmp + width;
  if (dist + boundR < 0.4) return;
  float nearLo = min(0.85, uParams.x * 0.12);
  float nearHi = min(2.4, uParams.x * 0.35);
  float nearFade = smoothstep(nearLo, nearHi, dist);
  if (nearFade < 0.002) return;

  vec4 clipC = projectionMatrix * viewC;
  float cw = max(clipC.w, 0.0);
  if (abs(clipC.x) > cw + boundR * (abs(projectionMatrix[0][0]) + 1.0)) return;
  if (abs(clipC.y) > cw + boundR * (abs(projectionMatrix[1][1]) + 1.0)) return;

  vec2 windDir = uMeta.z > 1e-4 ? uAdvect.zw / uMeta.z : vec2(1.0, 0.0);
  vec3 fwd = vec3(windDir.x, 0.0, windDir.y);
  vec3 side = vec3(-windDir.y, 0.0, windDir.x);

  // Sinuous ground-hugging spine that snakes laterally and curls up downwind.
  float u = position.x;
  float v = position.y;
  float wave = dot(center.xz, windDir) * 0.25 + u * (3.2 + 2.2 * r.y) - uPhase.x * 3.0 + r.w * 6.283185;
  float sway = sin(wave) * swayAmp * (0.35 + 0.65 * u);
  float curlWave = sin(dot(center.xz, side.xz) * 0.3 + u * 2.2 - uPhase.y * 2.0 + r.z * 6.283185);
  float curlY = (u * u * (0.14 + 0.28 * gust) + curlWave * 0.06 * u) * (0.6 + 0.4 * r.z);
  vec3 spine = center + fwd * ((u - 0.5) * len) + side * sway + vec3(0.0, curlY, 0.0);

  // Axial cross-axis around wind tangent stays volumetric at grazing and elevated angles.
  vec3 toCam = cameraPosition - spine;
  vec3 viewDir = toCam / max(length(toCam), 1e-4);
  vec2 perp = vec2(viewDir.y, -dot(viewDir, side));
  float perpLen = length(perp);
  vec2 bias = vec2(viewDir.y < 0.0 ? -0.1 : 0.1, 0.0);
  vec2 rawDir = perp + bias * (1.0 - smoothstep(0.05, 0.35, perpLen));
  vec2 dir2 = rawDir * inversesqrt(max(dot(rawDir, rawDir), 1e-8));

  float taper = 4.0 * u * (1.0 - u);
  float halfW = width * 0.5 * taper * (1.45 - 0.45 * taper);
  vec3 crossAxis = side * dir2.x + vec3(0.0, dir2.y, 0.0);
  vec3 worldPos = spine + vec3(0.0, halfW * abs(dir2.y), 0.0) + crossAxis * (v * halfW);
  worldPos.y = max(worldPos.y, uParams.w + 0.01);

  // Stronger optical depth at grazing view angles, softer when viewed from above or head-on.
  float grazing = mix(0.42, 1.0, 1.0 - smoothstep(0.08, 0.72, abs(viewDir.y)));
  float alignFade = 1.0 - 0.45 * smoothstep(0.72, 0.98, abs(dot(viewDir, fwd)));
  float alpha = appear * boxFade * altFade * nearFade * grazing * alignFade * (0.20 + 0.16 * gust) * (isNear ? 0.85 : 1.0);
  float crest = clamp((worldPos.y - uParams.w) / (0.65 + 0.45 * gust), 0.0, 1.0);
  vec3 col = mix(vec3(0.66, 0.74, 0.84), vec3(0.95, 0.98, 1.04), 0.35 + 0.65 * crest) * (0.88 + 0.24 * grazing);
  float detail = smoothstep(4.0, 24.0, (width / max(dist, 0.5)) * uParams.z * 0.5);

  vUV = vec2(u, v);
  vTint = vec4(col, alpha);
  vFlow = vec4(uPhase.w * drag + r.x * 17.0, r.y * 23.0 + float(gl_InstanceID & 7) * 3.7, detail, r.z);
  gl_Position = projectionMatrix * viewMatrix * vec4(worldPos, 1.0);
}
`;

const FRAG = `
in vec2 vUV;
in vec4 vTint;
in vec4 vFlow;
out vec4 fragColor;

float hash21(vec2 p) {
  p = fract(p * vec2(0.1031, 0.1030));
  p += dot(p, p.yx + 33.33);
  return fract((p.x + p.y) * p.x);
}

float vnoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = p - i;
  vec2 u = f * f * (3.0 - 2.0 * f);
  vec2 i0 = mod(i, 64.0);
  vec2 i1 = mod(i + 1.0, 64.0);
  float a = hash21(vec2(i0.x, i0.y));
  float b = hash21(vec2(i1.x, i0.y));
  float c = hash21(vec2(i0.x, i1.y));
  float d = hash21(vec2(i1.x, i1.y));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

void main() {
  float alpha = vTint.a;
  if (alpha < 0.002) discard;

  float along = smoothstep(0.0, 0.22, vUV.x) * (1.0 - smoothstep(0.48, 1.0, vUV.x));
  if (along < 0.002) discard;

  // Two sheared value-noise octaves with domain warp form wispy snow tendrils.
  vec2 p = vec2(vUV.x * 3.2 - vFlow.x, vUV.y * 1.9 + vFlow.y);
  float n1 = vnoise(p);
  float n2 = vnoise(vec2(p.x * 2.0 - vFlow.x * 0.5 + n1 * 0.85, p.y * 2.6 + n1 * 0.65));
  float wisp = n1 * 0.58 + n2 * 0.42;

  float edge = abs(vUV.y + (n1 - 0.5) * 0.46);
  float env = along * (1.0 - smoothstep(0.12, 0.96, edge));
  float a = smoothstep(0.20, 0.86, wisp * (0.62 + 0.58 * env)) * env * alpha;
  if (a < 0.002) discard;

  float rough = 0.88 + 0.24 * (n2 - 0.5) * vFlow.z;
  fragColor = vec4(vTint.rgb * rough * a, a);
}
`;

export class Spindrift {
  constructor({ radius = 12, count = 96, seed = 1 } = {}) {
    if (!Number.isInteger(count) || count < 1 || count > 1000000) {
      throw new RangeError('Invalid spindrift count');
    }
    if (!Number.isFinite(seed) || !Number.isFinite(radius) || radius <= 0) {
      throw new RangeError('Invalid spindrift seed or radius');
    }

    const posArr = new Float32Array((SEGS + 1) * 6);
    const idxArr = new Uint16Array(SEGS * 6);
    for (let i = 0; i <= SEGS; i++) {
      const u = i / SEGS;
      const o = i * 6;
      posArr[o] = u; posArr[o + 1] = -1;
      posArr[o + 3] = u; posArr[o + 4] = 1;
    }
    for (let i = 0; i < SEGS; i++) {
      const v = i * 2;
      const o = i * 6;
      idxArr[o] = v; idxArr[o + 1] = v + 2; idxArr[o + 2] = v + 3;
      idxArr[o + 3] = v; idxArr[o + 4] = v + 3; idxArr[o + 5] = v + 1;
    }

    const pos = new Float32BufferAttribute(posArr, 3);
    const idx = new Uint16BufferAttribute(idxArr, 1);
    const geometry = new InstancedBufferGeometry();
    geometry.setAttribute('position', pos);
    geometry.setIndex(idx);
    geometry.instanceCount = 0;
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
    this._spd = 0;
    this._flow = 0;

    this.uniforms = {
      uAdvect: { value: new Vector4(0, 0, 0, 0) },
      uPhase: { value: new Vector4(0, 0, 0, 0) },
      uParams: { value: new Vector4(radius, 0, 1080, 0) },
      uMeta: { value: new Vector4(count, hashSeed(seed), 0, 0) }
    };

    const material = new ShaderMaterial({
      name: 'Spindrift',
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
    this.mesh.name = 'Spindrift';
    this.mesh.visible = false;
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 9101;
  }

  update(seconds, opts = EMPTY) {
    if (this.disposed) return this;
    const { windX = 0, windZ = 0, intensity = 1, ground = 0, pixels = 1080 } = opts || EMPTY;
    if (
      !Number.isFinite(seconds) || !Number.isFinite(windX) || !Number.isFinite(windZ) ||
      !Number.isFinite(intensity) || !Number.isFinite(ground) || !Number.isFinite(pixels) || pixels <= 0
    ) {
      throw new RangeError('Invalid spindrift update parameters');
    }

    const windSpd = Math.hypot(windX, windZ);
    const span = this._wrapSpan;
    if (!this._hasTime) {
      this._ax = wrap(windX * seconds, span);
      this._az = wrap(windZ * seconds, span);
      this._flow = wrap(windSpd * seconds * 0.35, 1024);
      this._hasTime = true;
    } else {
      const dt = seconds - this._t;
      this._ax = wrap(this._ax + 0.5 * (this._wx + windX) * dt, span);
      this._az = wrap(this._az + 0.5 * (this._wz + windZ) * dt, span);
      this._flow = wrap(this._flow + 0.5 * (this._spd + windSpd) * dt * 0.35, 1024);
    }
    this._t = seconds;
    this._wx = windX;
    this._wz = windZ;
    this._spd = windSpd;

    const level = intensity <= 0 ? 0 : (intensity >= 1 ? 1 : intensity);
    const w = Math.min(1, Math.max(0, (windSpd - 0.3) / 6.7));
    const active = level * w * w * (3 - 2 * w);
    const geom = this.mesh.geometry;
    if (active < 0.002) {
      this.mesh.visible = false;
      geom.instanceCount = 0;
      this.uniforms.uParams.value.y = 0;
      this.uniforms.uMeta.value.z = windSpd;
      this.uniforms.uMeta.value.w = 0;
      return this;
    }

    const g = Math.min(1, Math.max(0, (windSpd - 2) / 14));
    const gust = g * g * (3 - 2 * g);
    this.mesh.visible = true;
    geom.instanceCount = Math.min(this.count, Math.max(1, Math.ceil(this.count * Math.min(1, active / 0.92))));

    this.uniforms.uAdvect.value.set(this._ax, this._az, windX, windZ);
    this.uniforms.uPhase.value.set(wrap(seconds / 24, 1) * TAU, wrap(seconds / 10, 1) * TAU, 0, this._flow);
    this.uniforms.uParams.value.set(this.radius, active, pixels, ground);
    this.uniforms.uMeta.value.z = windSpd;
    this.uniforms.uMeta.value.w = gust;
    return this;
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.mesh.visible = false;
    this.mesh.removeFromParent();
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
  }
}
