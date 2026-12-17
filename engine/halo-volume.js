import {
  AdditiveBlending,
  BufferGeometry,
  Color,
  DoubleSide,
  Float32BufferAttribute,
  Mesh,
  ShaderMaterial,
  Sphere,
  Vector2,
  Vector3
} from 'three';

const VERT = `
uniform float uRadius;
varying vec3 vWorldPos;
varying vec3 vCenter;
varying float vRadius;

void main() {
  vec3 center = (modelMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
  float r = uRadius * length(modelMatrix[0].xyz);
  vec3 toCam = cameraPosition - center;
  float dist = length(toCam);
  vec3 fwd = dist > 1e-4 ? toCam / dist : vec3(0.0, 0.0, 1.0);
  vec3 camUp = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
  vec3 right = cross(camUp, fwd);
  float rLen = length(right);
  if (rLen < 1e-4) {
    vec3 camRight = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
    right = normalize(cross(fwd, camRight));
  } else {
    right /= rLen;
  }
  vec3 up = cross(fwd, right);
  // Perspective-tight quad extent so the sphere silhouette never clips at the edges.
  float sinMax = min(r / max(dist, 1e-4), 0.975);
  float halfSize = dist * sinMax * inversesqrt(1.0 - sinMax * sinMax);
  vec3 worldPos = center + (right * position.x + up * position.y) * halfSize;
  vWorldPos = worldPos;
  vCenter = center;
  vRadius = r;
  gl_Position = projectionMatrix * viewMatrix * vec4(worldPos, 1.0);
}
`;

const FRAG = `
uniform vec3 uColor;
uniform vec2 uDrift;
uniform vec2 uWind;
uniform vec3 uSeed;
uniform float uTime;
uniform float uIntensity;
uniform float uPower;

varying vec3 vWorldPos;
varying vec3 vCenter;
varying float vRadius;

float hash3(vec3 p) {
  p = mod(p, 256.0);
  p = fract(p * vec3(0.1031, 0.1030, 0.0973));
  p += dot(p, p.yxz + 33.33);
  return fract((p.x + p.y) * p.z);
}

float noise3(vec3 p) {
  vec3 i = floor(p);
  vec3 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  float n000 = hash3(i);
  float n100 = hash3(i + vec3(1.0, 0.0, 0.0));
  float n010 = hash3(i + vec3(0.0, 1.0, 0.0));
  float n110 = hash3(i + vec3(1.0, 1.0, 0.0));
  float n001 = hash3(i + vec3(0.0, 0.0, 1.0));
  float n101 = hash3(i + vec3(1.0, 0.0, 1.0));
  float n011 = hash3(i + vec3(0.0, 1.0, 1.0));
  float n111 = hash3(i + vec3(1.0, 1.0, 1.0));
  return mix(
    mix(mix(n000, n100, f.x), mix(n010, n110, f.x), f.y),
    mix(mix(n001, n101, f.x), mix(n011, n111, f.x), f.y),
    f.z
  );
}

float hg(float mu, float g) {
  float g2 = g * g;
  float d = max(1.0 + g2 - 2.0 * g * mu, 1e-4);
  return (1.0 - g2) * inversesqrt(d) / (12.5663706 * d);
}

float ign(vec2 p) {
  return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715))));
}

void main() {
  float R = max(vRadius, 1e-4);
  float gain = uPower * uIntensity;
  if (gain <= 1e-5) { gl_FragColor = vec4(0.0); return; }

  vec3 vDir = normalize(vWorldPos - cameraPosition);
  vec3 oc = vCenter - cameraPosition;
  float t0 = dot(oc, vDir);
  vec3 q = vDir * t0 - oc;
  float b2 = dot(q, q);
  float R2 = R * R;
  if (b2 >= R2) { gl_FragColor = vec4(0.0); return; }

  float L = sqrt(R2 - b2);
  float sMin = max(-L, 0.02 - t0);
  if (L <= sMin) { gl_FragColor = vec4(0.0); return; }

  // Equi-angular sampling along the ray chord inside the mist sphere.
  float invR2 = 1.0 / R2;
  float a = 0.11 * R;
  float bEff = sqrt(b2 + a * a);
  float phi0 = atan(sMin, bEff);
  float dPhi = (atan(L, bEff) - phi0) * 0.25;
  float stepW = (dPhi * R) / bEff;

  float mist = clamp(uIntensity, 0.0, 1.5);
  float wBroad = mix(0.36, 0.50, clamp(mist, 0.0, 1.0));
  float freq1 = 1.35 / clamp(R, 0.45, 2.5);
  float freq2 = freq1 * 2.15;

  float speed = length(uWind);
  vec3 wDir = normalize(vec3(uWind.x, -1.35, uWind.y));
  float stretch = mix(0.22, 0.62, speed / (speed + 3.2));
  vec3 adv1 = vec3(uDrift.x, -uTime * 0.16, uDrift.y);
  vec3 adv2 = vec3(uDrift.x * 1.25, -uTime * 0.72, uDrift.y * 1.25);

  vec3 accum = vec3(0.0);
  for (int i = 0; i < 4; i++) {
    float phi = phi0 + (float(i) + 0.5) * dPhi;
    float sn = sin(phi);
    float s = bEff * (sn / cos(phi));
    float u2 = min((b2 + s * s) * invR2, 1.0);
    float win = (1.0 - u2) * (1.0 - u2);
    float rNorm = sqrt(u2);

    float phase = (1.0 - wBroad) * hg(-sn, 0.66) + wBroad * hg(-sn, 0.16);
    vec3 pW = vCenter + q + vDir * s;
    float n1 = noise3((pW - adv1) * freq1 + uSeed);
    vec3 p2 = (pW - adv2) * freq2 + uSeed * 1.7;
    p2 -= wDir * (dot(p2, wDir) * stretch);
    float n2 = noise3(p2);

    float contrast = mix(0.28, 0.44, rNorm) * mix(0.75, 1.0, clamp(mist, 0.0, 1.0));
    float med = 1.0 + (n1 * 0.66 + n2 * 0.34 - 0.5) * 2.0 * contrast;
    vec3 ext = exp(-rNorm * (0.40 + 0.45 * mist) * vec3(0.55, 0.90, 1.45));
    vec3 tint = mix(uColor, vec3(1.0), 0.22 * (1.0 - smoothstep(0.0, 0.32, rNorm)));
    accum += tint * ext * (win * phase * med);
  }

  vec3 rad = accum * (stepW * 0.36 * gain);
  float peak = max(rad.r, max(rad.g, rad.b));
  float alpha = 1.0 - exp(-peak * 1.25);
  gl_FragColor = vec4(rad / max(alpha, 1e-5), alpha);
  #include <tonemapping_fragment>
  vec3 preCs = gl_FragColor.rgb;
  #include <colorspace_fragment>
  // Apply sub-LSB dither only on sRGB direct output to eliminate 8-bit banding.
  float isSrgb = smoothstep(0.01, 0.06, dot(abs(gl_FragColor.rgb - preCs), vec3(1.0)));
  float dither = (ign(gl_FragCoord.xy) - 0.5) * (1.25 / 255.0) * isSrgb * smoothstep(0.0, 0.008, alpha);
  gl_FragColor.a = clamp(alpha + dither, 0.0, 1.0);
}
`;

function applyPos(target, src) {
  const x = src?.x ?? src?.[0] ?? 0;
  const y = src?.y ?? src?.[1] ?? 0;
  const z = src?.z ?? src?.[2] ?? 0;
  if (!Number.isFinite(x + y + z)) throw new RangeError('Expected finite halo position');
  target.set(x, y, z);
}

// Physically subtle volumetric mist halo for a point lantern using one tightly bounded quad.
export class HaloVolume {
  constructor({ position = new Vector3(), color = 0xffa64c, radius = 1, power = 1, seed = 1 } = {}) {
    if (!(radius > 0 && power >= 0 && Number.isFinite(radius + power + seed))) {
      throw new RangeError('Invalid HaloVolume parameters');
    }
    const geo = new BufferGeometry();
    geo.setAttribute('position', new Float32BufferAttribute([-1, -1, 0, 1, -1, 0, -1, 1, 0, 1, 1, 0], 3));
    geo.setIndex([0, 1, 2, 2, 1, 3]);
    geo.boundingSphere = new Sphere(new Vector3(), radius);

    const wrap = v => ((v % 256) + 256) % 256;
    const uniforms = {
      uRadius: { value: radius },
      uColor: { value: new Color(color) },
      uDrift: { value: new Vector2() },
      uWind: { value: new Vector2() },
      uSeed: { value: new Vector3(wrap(seed * 17.31), wrap(seed * 31.17), wrap(seed * 47.53)) },
      uTime: { value: 0 },
      uIntensity: { value: 1 },
      uPower: { value: power }
    };

    const mat = new ShaderMaterial({
      uniforms,
      vertexShader: VERT,
      fragmentShader: FRAG,
      transparent: true,
      blending: AdditiveBlending,
      depthTest: true,
      depthWrite: false,
      side: DoubleSide,
      toneMapped: true
    });

    this._geometry = geo;
    this._material = mat;
    this._uniforms = uniforms;
    this._drift = uniforms.uDrift.value;
    this._time = null;
    this._power = power;
    this._intensity = 1;

    this.mesh = new Mesh(geo, mat);
    this.mesh.name = 'HaloVolume';
    this.mesh.castShadow = false;
    this.mesh.receiveShadow = false;
    this.mesh.renderOrder = 1;
    this.mesh.visible = power > 1e-5;
    applyPos(this.mesh.position, position);
  }

  update(seconds, { windX = 0, windZ = 0, intensity, power } = {}) {
    const t = Number.isFinite(seconds) ? seconds : 0;
    const wx = Number.isFinite(windX) ? windX : 0;
    const wz = Number.isFinite(windZ) ? windZ : 0;
    if (t === 0) {
      this._drift.set(0, 0);
    } else if (this._time !== null) {
      const dt = Math.max(-5, Math.min(5, t - this._time));
      this._drift.x += wx * dt;
      this._drift.y += wz * dt;
    }
    this._time = t;

    if (intensity !== undefined && Number.isFinite(intensity)) this._intensity = Math.max(0, intensity);
    if (power !== undefined && Number.isFinite(power)) this._power = Math.max(0, power);

    const u = this._uniforms;
    u.uTime.value = t;
    u.uWind.value.set(wx, wz);
    u.uIntensity.value = this._intensity;
    u.uPower.value = this._power;
    this.mesh.visible = this._power > 1e-5 && this._intensity > 1e-5;
    return this;
  }

  dispose() {
    if (!this._geometry) return;
    this.mesh.visible=false;this.mesh.removeFromParent();
    this._geometry.dispose();
    this._material.dispose();
    this._geometry = null;
    this._material = null;
  }
}
