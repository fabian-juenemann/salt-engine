import {
  ClampToEdgeWrapping, Color, DataTexture, DoubleSide, LinearFilter, Mesh, MeshPhysicalMaterial, PlaneGeometry,
  RedFormat, ShaderMaterial, UniformsLib, UniformsUtils, UnsignedByteType, Vector3, Vector4
} from 'three';
import { hasAerialUniforms } from './aerial.js';
import { HullWake } from './hull-wake.js';
import { claimUnits, hookMaterial, removeTextureUnits, snapshotUnits } from './material-hooks.js';
import { scheduleReflection } from './mirrors.js';
import { PlanarReflection } from './planar.js';
import { RippleField } from './ripples.js';
import { releaseSlopeMap, slopeMap } from './slope-map.js';
import { VIEW_GLSL } from './view-rect.js';

// Zero is a real value for waves and foam. Only missing or invalid input uses the default.
const amount = (value, fallback) => {
  if (value === null || value === undefined) return fallback;
  const n = Number(value);
  return Number.isFinite(n) ? Math.max(0, n) : fallback;
};
const unit = x => (x < 0 ? 0 : x > 1 ? 1 : x);

// Screen-space refraction (Salt 2.0 M3). The water reads the opaque HDR snapshot of the frame (TAAU, taken after
// the opaques and before the transparents) and a linear scene depth, so the bed shows through the surface with
// Beer-Lambert absorption. 0 extra passes: the snapshot is the one TAAU takes anyway; with a lens the depth is
// the soft-particle depth copy (lens.softUniforms), because the main depth texture is attached while the water draws.
/** Beer-Lambert absorption per metre of clear fresh water, linear RGB: red goes first. */
export const WATER_ABSORPTION = Object.freeze([0.45, 0.09, 0.06]);
/** Defaults of setRefraction(): strength of the Snell offset, the largest offset in uv, caustic shimmer 0..1. */
export const WATER_REFRACT_DEFAULTS = Object.freeze({ strength: 1, maxOffset: 0.06, caustics: 1, maxDepth: 4 });
const REFRACT_UNITS = 'salt-water-refract';
const REFRACT_ETA = 1 / 1.333;
const SOFT_LAYER_NUMBER = 30; // lens.js SOFT_LAYER: drawn after the lens copies the depth

function absorptionOf(value, fallback) {
  if (value === null || value === undefined) return fallback;
  if (typeof value === 'number' && Number.isFinite(value) && value >= 0) return [value, value * 0.2, value * 0.13];
  if (Array.isArray(value) && value.length === 3 && value.every(v => Number.isFinite(v) && v >= 0)) return [...value];
  throw RangeError('absorption must be a number >= 0 or [r, g, b] per metre');
}

/** Linear view depth of a raw [0, 1] depth sample (CPU mirror of saltWaterLinear). */
export function waterLinearDepth(raw, near, far, orthographic = false) {
  return orthographic ? near + raw * (far - near) : near * far / Math.max(far - raw * (far - near), 1e-6);
}

/** Beer-Lambert transmittance exp(-sigma * depth) per channel (CPU mirror). depth is clamped to >= 0. */
export function waterTransmittance(sigma, depth, out = [0, 0, 0]) {
  const d = Math.max(0, depth);
  for (let i = 0; i < 3; i++) out[i] = Math.exp(-sigma[i] * d);
  return out;
}

/**
 * CPU mirror of the refracted lookup in saltWaterRefract (without the view-rect clamp). uv: logical [0, 1] screen
 * position; n and i: view-space surface normal and incident direction (unit); waterZ: linear depth of the surface;
 * depthAt(u, v): linear scene depth behind the water; proj: half of projectionMatrix elements 0 and 5.
 * Returns { u, v, depth, guarded }: the tap, the water depth behind it and whether the foreground guard fell back.
 */
export function waterRefractUV(uv, n, i, waterZ, depthAt, { proj = [1, 1], strength = 1, maxOffset = 0.06, maxDepth = 4 } = {}) {
  const sceneZ = depthAt(uv[0], uv[1]);
  const thick = Math.min(Math.max(sceneZ - waterZ, 0), maxDepth);
  const d = n[0] * i[0] + n[1] * i[1] + n[2] * i[2], eta = REFRACT_ETA;
  const k = 1 - eta * eta * (1 - d * d);
  let tx = 0, ty = 0;
  if (k >= 0) {
    const s = eta * d + Math.sqrt(k);
    tx = eta * i[0] - s * n[0] - i[0];
    ty = eta * i[1] - s * n[1] - i[1];
  }
  const scale = thick * strength / Math.max(waterZ + thick, 1e-3);
  let ox = tx * proj[0] * scale, oy = ty * proj[1] * scale;
  const len = Math.hypot(ox, oy);
  if (len > maxOffset) { ox *= maxOffset / len; oy *= maxOffset / len; }
  let u = uv[0] + ox, v = uv[1] + oy, bent = depthAt(u, v), guarded = false;
  if (bent < waterZ) { u = uv[0]; v = uv[1]; bent = sceneZ; guarded = true; }
  return { u, v, depth: Math.max(bent - waterZ, 0), guarded };
}

const OCEAN_TINT = 0x1e3c4c;
const OCEAN_DEEP = 0x071d2c;
const OCEAN_SHALLOW = 0x15566b;
const OCEAN_HOOK = 'salt-ocean-v3';
const POND_UNITS = 'salt-water-pond';

// The default palette fixes how much darker the troughs and how much brighter
// the crests are than the tint. Any other tint keeps these proportions.
function oceanPalette(tint, deepColor, shallowColor) {
  const base = new Color(OCEAN_TINT);
  const wanted = new Color(tint ?? OCEAN_TINT);
  const shade = (explicit, reference) => {
    if (explicit !== null && explicit !== undefined) return new Color(explicit);
    const c = new Color(reference);
    if (wanted.equals(base)) return c;
    c.setRGB(wanted.r * c.r / base.r, wanted.g * c.g / base.g, wanted.b * c.b / base.b);
    const peak = Math.max(c.r, c.g, c.b);
    return peak > 0.9 ? c.multiplyScalar(0.9 / peak) : c;
  };
  return { tint: wanted, deep: shade(deepColor, OCEAN_DEEP), shallow: shade(shallowColor, OCEAN_SHALLOW) };
}

// Direction x, direction z, steepness, wavelength in metres. The vertex shader
// below spells out the same four lines; sample() walks this table.
const OCEAN_WAVES = [
  [0.86, 0.51, 0.22, 18.0],
  [-0.55, 0.83, 0.17, 11.5],
  [0.24, -0.97, 0.12, 6.8],
  [-0.92, -0.39, 0.08, 3.9]
];

// Per wave: unit direction x and z, steepness, wave number, phase speed (deep water).
// Pure: a bundler may drop this table, and the shader strings below, when makeWaterPlane is not used.
const OCEAN_SOLVE = /* @__PURE__ */ OCEAN_WAVES.map(([x, z, steep, length]) => {
  const len = Math.hypot(x, z) || 1, k = (Math.PI * 2) / length;
  return [x / len, z / len, steep, k, Math.sqrt(9.81 / k)];
});

const OCEAN_VERT_GLSL = `
uniform float uOceanTime;
uniform float uOceanAmp;
varying vec3 vOceanWPos;
varying float vOceanCrest;

vec3 saltGerstner(vec4 w, vec3 wp, inout vec3 tanV, inout vec3 binV, inout float crest) {
  float st = w.z * uOceanAmp;
  float wl = w.w;
  float k = 6.2831853 / wl;
  float c = sqrt(9.81 / k);
  vec2 d = normalize(w.xy);
  float f = k * (dot(d, wp.xz) - c * uOceanTime);
  float a = st / k;
  float sf = sin(f), cf = cos(f);
  tanV += vec3(-d.x * d.x * st * sf, d.x * st * cf, -d.x * d.y * st * sf);
  binV += vec3(-d.x * d.y * st * sf, d.y * st * cf, -d.y * d.y * st * sf);
  crest += max(0.0, sf) * st;
  return vec3(d.x * a * cf, a * sf, d.y * a * cf);
}
`;

// Shoreline and wake helpers, shared by the ocean hook (prefix uOcean) and the
// pond shader (prefix u). Each block exists only when its define is set, so a
// plane without a shore or wakes pays no texture unit and no instruction.
const waterGLSL = P => `
#ifdef SALT_WATER_SHORE
uniform sampler2D ${P}Shore;
uniform vec4 ${P}ShoreBox;
uniform vec4 ${P}ShoreLook;
uniform vec3 ${P}ShoreBed;
uniform vec4 ${P}ShoreLevel;
// Water depth in metres from the baked shore texture and the water level. ShoreLevel: metres per texture unit,
// offset in metres (level minus bake level minus rise), depth outside the baked box, which counts as deep.
float saltWaterDepth(vec2 p) {
  vec2 uv = (p - ${P}ShoreBox.xy) * ${P}ShoreBox.zw;
  vec2 inside = step(vec2(0.0), uv) * step(uv, vec2(1.0));
  return max(0.0, mix(${P}ShoreLevel.z, texture(${P}Shore, uv).r * ${P}ShoreLevel.x + ${P}ShoreLevel.y, inside.x * inside.y));
}
// Beer-Lambert transmittance down to the bed and back up. Red is absorbed first.
vec3 saltWaterBed(float depth) {
  return exp(-2.0 * ${P}ShoreLook.y * vec3(1.0, 0.42, 0.3) * depth);
}
// A soft surf band that laps up the slope; lace in 0..1 breaks it into patches.
float saltWaterSurf(float depth, float time, float lace) {
  float band = 1.0 - smoothstep(0.0, ${P}ShoreLook.z, depth);
  float lap = 0.5 + 0.5 * sin(depth * 6.2831853 / max(${P}ShoreLook.z, 0.05) - time * 1.3 + lace * 3.0);
  return band * smoothstep(0.35, 0.9, lap * 0.55 + lace * 0.6) * ${P}ShoreLook.w;
}
#endif
#ifdef SALT_WATER_REFRACT
#define SALT_VIEW 1
${VIEW_GLSL}
uniform sampler2D ${P}RefrColor;
uniform sampler2D ${P}RefrDepth;
// near, far, orthographic, on (snapshot and depth valid this frame)
uniform vec4 ${P}RefrClip;
// absorption per metre (rgb), strength of the Snell offset
uniform vec4 ${P}RefrLook;
// projectionMatrix[0][0] / 2, projectionMatrix[1][1] / 2, largest uv offset, caustics
uniform vec4 ${P}RefrProj;
// largest water depth in metres that bends the tap
uniform float ${P}RefrMaxDepth;
float saltWaterLinear(float raw) {
  float n = ${P}RefrClip.x, f = ${P}RefrClip.y;
  return ${P}RefrClip.z > 0.5 ? n + raw * (f - n) : n * f / max(f - raw * (f - n), 1e-6);
}
float saltWaterSceneZ(vec2 uv) {
  return saltWaterLinear(textureLod(${P}RefrDepth, SV_CLAMP(${P}RefrDepth, uv), 0.0).r);
}
// What lies behind the surface: the opaque snapshot at a Snell-bent tap (offset grows with the water depth and is
// capped), Beer-Lambert absorbed over waterDepth = sceneZ - waterZ, plus in-scattered tint. A tap that lands on an
// object in front of the surface falls back to the straight tap (foreground guard). keep scales the transmitted
// light (1 - Fresnel on a lit surface). Returns fallback while the snapshot or the depth is missing.
vec3 saltWaterRefract(vec3 tint, vec3 fallback, vec3 nView, vec3 iView, float keep, float time, vec2 p) {
  if (${P}RefrClip.w < 0.5) return fallback;
  vec2 uv0 = gl_FragCoord.xy / saltView.zw;
  float waterZ = saltWaterLinear(gl_FragCoord.z);
  float sceneZ = saltWaterSceneZ(uv0);
  float thick = clamp(sceneZ - waterZ, 0.0, ${P}RefrMaxDepth);
  vec3 bend = refract(iView, nView, ${REFRACT_ETA.toFixed(6)});
  bend = dot(bend, bend) > 0.0 ? bend - iView : vec3(0.0);
  vec2 offset = bend.xy * ${P}RefrProj.xy * (thick * ${P}RefrLook.w / max(waterZ + thick, 1e-3));
  float len = length(offset);
  offset *= len > ${P}RefrProj.z ? ${P}RefrProj.z / len : 1.0;
  vec2 uv = uv0 + offset;
  float bentZ = saltWaterSceneZ(uv);
  if (bentZ < waterZ) { uv = uv0; bentZ = sceneZ; }
  float depth = max(bentZ - waterZ, 0.0);
  vec3 trans = exp(-${P}RefrLook.xyz * depth);
  vec3 under = textureLod(${P}RefrColor, SV_CLAMP(${P}RefrColor, uv), 0.0).rgb;
  // Subtle caustic shimmer on a shallow bed: two crossing interference bands, mean close to 1.
  float c = sin(dot(p, vec2(3.1, 2.3)) + time * 1.7) * sin(dot(p, vec2(-1.9, 3.4)) - time * 1.3);
  under *= 1.0 + ${P}RefrProj.w * 0.18 * (c * c - 0.25) * exp(-0.7 * depth);
  return under * trans * keep + tint * (1.0 - trans);
}
#endif
#ifdef SALT_WATER_WAKE
uniform sampler2D ${P}Wake;
uniform vec4 ${P}WakeBox;
uniform vec4 ${P}WakeLook;
// Slopes of the CPU ripple field (after Evan Wallace, WebGL Water, MIT).
// xy is the negative height gradient, z the wake foam. Off until the first wake.
vec3 saltWaterWake(vec2 p) {
  if (${P}WakeLook.w < 0.5) return vec3(0.0);
  vec2 uv = (p - ${P}WakeBox.xy) * ${P}WakeBox.zw;
  vec2 edge = min(uv, 1.0 - uv);
  float fade = smoothstep(0.0, 0.08, min(edge.x, edge.y));
  vec2 s = (textureLod(${P}Wake, uv, 0.0).rg * 255.0 - 128.0) * (${P}WakeLook.x / 127.0) * fade;
  return vec3(s * ${P}WakeLook.y, smoothstep(0.05, 0.3, length(s)) * ${P}WakeLook.z);
}
#endif
`;

const OCEAN_FRAG_GLSL = `
uniform float uOceanTime;
uniform float uOceanAmp;
uniform float uOceanFoam;
uniform vec3 uOceanDeep;
uniform vec3 uOceanShallow;
uniform sampler2D uOceanSlope;
varying vec3 vOceanWPos;
varying float vOceanCrest;
${/* @__PURE__ */ waterGLSL('uOcean')}`;

// Three taps of the shared slope map (slope-map.js) replace the twelve value
// noises of Salt 1.3.2. The fine layers fade with the pixel footprint and hand
// their slope energy to the variance, which widens the highlight (LEAN mapping,
// Olano and Baker 2010) instead of letting it sparkle at the horizon.
const OCEAN_COLOR_GLSL = `vec2 saltP = vOceanWPos.xz;
        vec2 saltFw = fwidth(saltP);
        float saltFoot = max(saltFw.x, saltFw.y);
        vec4 saltMA = texture(uOceanSlope, saltP * 0.33 + uOceanTime * vec2(0.031, -0.022));
        vec4 saltMB = texture(uOceanSlope, mat2(0.6, 0.8, -0.8, 0.6) * saltP * 0.81 + uOceanTime * vec2(-0.047, 0.036));
        vec4 saltMC = texture(uOceanSlope, mat2(0.8, -0.6, 0.6, 0.8) * saltP * 0.11 + uOceanTime * vec2(0.012, 0.009));
        vec2 saltSA = 2.0 * saltMA.rg - 1.0;
        vec2 saltSB = (2.0 * saltMB.rg - 1.0) * mat2(0.6, 0.8, -0.8, 0.6);
        vec2 saltSC = (2.0 * saltMC.rg - 1.0) * mat2(0.8, -0.6, 0.6, 0.8);
        float saltKeepA = 1.0 - smoothstep(0.12, 1.4, saltFoot);
        float saltKeepB = 1.0 - smoothstep(0.05, 0.5, saltFoot);
        float saltVar = 0.25 * max(0.0, 2.0 * saltMA.b - saltKeepA * saltKeepA * dot(saltSA, saltSA))
          + 0.12 * max(0.0, 2.0 * saltMB.b - saltKeepB * saltKeepB * dot(saltSB, saltSB))
          + 0.05 * max(0.0, 2.0 * saltMC.b - dot(saltSC, saltSC));
        vec2 saltTilt = -(0.5 * saltKeepA * saltSA + 0.34 * saltKeepB * saltSB + 0.22 * saltSC);
        float saltRip = (saltMA.a * 0.62 + saltMB.a * 0.38) * 2.0 - 1.0;
        float saltLace = clamp(0.46 + (saltMC.a - 0.5) * 1.15 + saltRip * 0.06, 0.0, 1.0);
        float saltCrestMix = clamp(vOceanCrest * 1.35 + saltRip * 0.10, 0.0, 1.0);
        vec3 saltBody = mix(uOceanDeep, uOceanShallow, smoothstep(0.10, 0.78, saltCrestMix));
        float saltFoamMask = smoothstep(0.42, 0.80, vOceanCrest * 1.45 + (saltLace - 0.42) * 0.72) * smoothstep(0.32, 0.68, saltLace) * uOceanFoam;
        vec3 saltWake = vec3(0.0);
        #ifdef SALT_WATER_SHORE
        float saltDepth = saltWaterDepth(saltP);
        saltBody = mix(saltBody, uOceanShoreBed, saltWaterBed(saltDepth));
        saltFoamMask = max(saltFoamMask, saltWaterSurf(saltDepth, uOceanTime, saltLace));
        #endif
        #ifdef SALT_WATER_WAKE
        saltWake = saltWaterWake(saltP);
        saltFoamMask = max(saltFoamMask, saltWake.z);
        #endif
        diffuseColor.rgb = mix(saltBody, vec3(0.93, 0.96, 0.99), clamp(saltFoamMask, 0.0, 0.90));`;

// Before opaque_fragment: the lit body becomes the in-scatter of saltWaterRefract, the snapshot the transmitted
// light (times 1 - Fresnel); specular, sheen and clearcoat stay.
const OCEAN_REFRACT_GLSL = `#ifdef SALT_WATER_REFRACT
        {
          vec3 saltIv = isOrthographic ? vec3(0.0, 0.0, -1.0) : normalize(-vViewPosition);
          float saltNv = clamp(dot(normal, -saltIv), 0.0, 1.0);
          float saltF1 = 1.0 - saltNv, saltF2 = saltF1 * saltF1;
          float saltFr = 0.02 + 0.98 * saltF2 * saltF2 * saltF1;
          // Surf and wake foam float on top: they keep the lit body instead of the transmitted bed.
          vec3 saltSeen = saltWaterRefract(totalDiffuse, totalDiffuse, normal, saltIv, 1.0 - saltFr, uOceanTime, vOceanWPos.xz);
          outgoingLight += mix(saltSeen, totalDiffuse, clamp(saltFoamMask, 0.0, 0.90)) - totalDiffuse;
        }
        #endif`;

const POND_FRAG_GLSL = `
      uniform sampler2D tRefl;
      // x: the reflection image is valid (enabled and captured at least once).
      uniform vec4 uReflFlags;
      uniform float uTime, uWaves, uPuddles, uRainRings, uIsPuddles;
      uniform vec3 uTint;
      varying vec4 vClip;
      varying vec3 vWorldPos;
      #include <fog_pars_fragment>
      ${/* @__PURE__ */ waterGLSL('u')}
      float hash2(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      float vnoise(vec2 p) {
        vec2 i = floor(p), f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        return mix(mix(hash2(i), hash2(i + vec2(1.0, 0.0)), f.x),
                   mix(hash2(i + vec2(0.0, 1.0)), hash2(i + vec2(1.0, 1.0)), f.x), f.y);
      }
      float fbm(vec2 p) { return vnoise(p) * 0.6 + vnoise(p * 2.13 + 3.1) * 0.28 + vnoise(p * 4.3 + 7.4) * 0.12; }

      void main() {
        vec2 p = vWorldPos.xz;
        float alpha = 1.0;
        if (uIsPuddles > 0.5) {
          float mask = fbm(p * 0.14);
          alpha = smoothstep(1.0 - uPuddles - 0.08, 1.0 - uPuddles + 0.08, mask);
          if (alpha < 0.02) discard;
        }
        // Multi-directional ripple distortion + optional raindrop rings
        float w1 = sin(p.x * 1.9 + uTime * 1.7 + p.y * 0.7) * cos(p.y * 2.3 - uTime * 1.3);
        float w2 = sin(p.x * 4.1 - uTime * 2.4 - p.y * 3.1);
        vec2 ripple = vec2(w1 + w2 * 0.45, cos(p.y * 2.7 + uTime * 1.9) - w2 * 0.4) * (0.008 * uWaves);
        if (uRainRings > 0.01) {
          vec2 cell = floor(p * 0.55);
          vec2 local = fract(p * 0.55) - 0.5;
          float ph = fract(uTime * 0.75 + hash2(cell));
          float ring = sin((length(local) - ph * 0.48) * 48.0) * exp(-abs(length(local) - ph * 0.48) * 18.0) * (1.0 - ph);
          float rLen = length(local);
          ripple += (rLen > 1e-4 ? local / rLen : vec2(0.0)) * ring * 0.012 * uRainRings;
        }
        #ifdef SALT_WATER_WAKE
        vec3 wake = saltWaterWake(p);
        ripple += wake.xy * 0.05;
        #endif
        vec2 uv = vClip.xy / max(vClip.w, 0.0001) * 0.5 + 0.5 + ripple;
        // No reflection before the first capture or while it is off: a stale or black image never shows.
        float reflOn = step(0.5, uReflFlags.x);
        vec3 refl = reflOn > 0.0 ? texture2D(tRefl, clamp(uv, 0.002, 0.998)).rgb : vec3(0.0);
        vec3 toEye = cameraPosition - vWorldPos;
        vec3 viewDir = dot(toEye, toEye) > 1e-12 ? normalize(toEye) : vec3(0.0, 1.0, 0.0);
        float fresnel = pow(max(1.0 - clamp(viewDir.y, 0.0, 1.0), 1e-6), 3.2);
        float reflMix = mix(uIsPuddles > 0.5 ? 0.55 : 0.28, 0.94, fresnel) * reflOn;
        vec3 body = uTint * (0.85 + 0.15 * w1);
        #ifdef SALT_WATER_REFRACT
        vec3 scatter = body;
        #endif
        #ifdef SALT_WATER_SHORE
        float depth = saltWaterDepth(p);
        body = mix(body, uShoreBed, saltWaterBed(depth));
        #endif
        #ifdef SALT_WATER_REFRACT
        // The real bed shows through the snapshot, so the baked shore tint is only the fallback.
        vec3 nRefr = normalize(mat3(viewMatrix) * normalize(vec3(-ripple.x * 6.0, 1.0, -ripple.y * 6.0)));
        // DoubleSide: seen from below, the surface normal faces down.
        nRefr = gl_FrontFacing ? nRefr : -nRefr;
        body = saltWaterRefract(scatter, body, nRefr, normalize(mat3(viewMatrix) * -viewDir), 1.0, uTime, p);
        #endif
        vec3 col = mix(body, refl, reflMix);
        #ifdef SALT_WATER_SHORE
        col = mix(col, vec3(0.92, 0.95, 0.98), saltWaterSurf(depth, uTime, 0.5 + 0.5 * w1) * 0.85);
        #endif
        #ifdef SALT_WATER_WAKE
        col = mix(col, vec3(0.92, 0.95, 0.98), wake.z * 0.7);
        #endif
        gl_FragColor = vec4(col, alpha * (uIsPuddles > 0.5 ? 0.88 : 1.0));
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        #include <fog_fragment>
      }
    `;

/**
 * Bake a shoreline once into a small single-channel depth texture (1 byte per texel).
 * shore: groundHeight(x, z) | { height?, texture?, resolution?, depth?, rise?, center?, size?, absorb?, foamWidth?, foam?, bed? }
 * A texel stores (y + rise - ground) / (depth + rise) in 0..1. rise (default 0) keeps the ground up to rise metres
 * above the water, so setLevel() can flood it with a correct shoreline. Lower levels need no rise.
 */
function makeShore(shore, prefix, { w, h, y }) {
  const o = typeof shore === 'function' ? { height: shore } : shore;
  if (!o || typeof o !== 'object' || (typeof o.height !== 'function' && !o.texture?.isTexture)) {
    throw TypeError('shore expects groundHeight(x, z), { height: groundHeight } or { texture }');
  }
  const depth = amount(o.depth, 6) || 6;
  const rise = amount(o.rise, 0);
  const [cx, cz] = Array.isArray(o.center) ? o.center : [0, 0];
  const [sw, sh] = Array.isArray(o.size) ? o.size : o.size > 0 ? [o.size, o.size] : [w, h];
  if (![cx, cz, sw, sh].every(Number.isFinite) || !(sw > 0 && sh > 0)) throw RangeError('Invalid shore center or size');
  let texture = o.texture?.isTexture ? o.texture : null;
  let bakeMs = 0;
  const owned = !texture;
  if (!texture) {
    const start = performance.now();
    const res = Math.max(8, Math.min(1024, Math.round(amount(o.resolution, 128))));
    const data = new Uint8Array(res * res);
    for (let j = 0; j < res; j++) {
      const z = cz - sh * 0.5 + (j + 0.5) * sh / res;
      for (let i = 0; i < res; i++) {
        const ground = Number(o.height(cx - sw * 0.5 + (i + 0.5) * sw / res, z));
        data[j * res + i] = Math.round(255 * (Number.isFinite(ground) ? unit((y + rise - ground) / (depth + rise)) : 1));
      }
    }
    texture = new DataTexture(data, res, res, RedFormat, UnsignedByteType);
    texture.name = 'Salt shore depth';
    texture.minFilter = texture.magFilter = LinearFilter;
    texture.wrapS = texture.wrapT = ClampToEdgeWrapping;
    texture.needsUpdate = true;
    bakeMs = performance.now() - start;
  }
  const uniforms = {
    [`${prefix}Shore`]: { value: texture },
    [`${prefix}ShoreBox`]: { value: new Vector4(cx - sw * 0.5, cz - sh * 0.5, 1 / sw, 1 / sh) },
    [`${prefix}ShoreLook`]: {
      value: new Vector4(depth, amount(o.absorb, 0.35), Math.max(0.05, amount(o.foamWidth, 1.2)), amount(o.foam, 0.8))
    },
    [`${prefix}ShoreBed`]: { value: new Color(o.bed ?? 0xb9a57c) },
    [`${prefix}ShoreLevel`]: { value: new Vector4(depth + rise, -rise, depth, 0) }
  };
  const levelUniform = uniforms[`${prefix}ShoreLevel`].value;
  let level = y, warned = false;
  const info = {
    texture, depth, rise, box: uniforms[`${prefix}ShoreBox`].value, bakeMs,
    /** Water level the shore shades for, in world metres. */
    get level() { return level; },
    setLevel: null
  };
  return {
    texture, uniforms, bakeMs, info,
    // Only the uniform changes: no texel is written again.
    shade(value) {
      level = value;
      const shift = value - y;
      levelUniform.y = shift - rise;
      levelUniform.z = depth + shift;
      if (!warned && shift > rise + 1e-6) {
        warned = true;
        console.warn(`makeWaterPlane: the shore was baked for levels up to ${(y + rise).toFixed(2)} m. Higher water floods without a shoreline; pass shore.rise to bake more ground.`);
      }
    },
    dispose() { if (owned) texture.dispose(); }
  };
}

// setLevel(y, { move }) of a water handle. The shore shading follows the level on the graphics processor;
// move (default true) also lifts the surface: the mesh, the reflection plane and the height queries.
// A surface under an RGB aerial perspective drops the scalar scene fog, so distance is applied once.
function aerialFog(material, sky) {
  if (sky !== null && !hasAerialUniforms(sky?.aerialUniforms)) throw TypeError('setAerial expects a SkyLUT or null');
  const fog = !sky;
  if (material.fog !== fog) { material.fog = fog; material.needsUpdate = true; }
}

function levelControl(shoreState, mesh, planar, onMove) {
  let surface = mesh.position.y;
  return (value, { move = true } = {}) => {
    const v = Number(value);
    if (!Number.isFinite(v)) throw RangeError('setLevel needs a finite height in metres');
    shoreState?.shade(v);
    if (move && v !== surface) {
      mesh.position.y += v - surface;
      surface = v;
      planar?.setPlane([0, v, 0], [0, 1, 0]);
      onMove?.(v);
    }
  };
}

/**
 * Refraction state of one water material: uniforms (prefix P), the SALT_WATER_REFRACT define, 2 claimed units and
 * the mesh onBeforeRender that resolves the source each frame without allocating. Nothing changes until set().
 */
function refractionControl(material, mesh, P, absorption) {
  const sigma = absorptionOf(absorption, WATER_ABSORPTION);
  const uniforms = {
    [`${P}RefrColor`]: { value: null },
    [`${P}RefrDepth`]: { value: null },
    [`${P}RefrClip`]: { value: new Vector4(0.1, 1000, 0, 0) },
    [`${P}RefrLook`]: { value: new Vector4(sigma[0], sigma[1], sigma[2], WATER_REFRACT_DEFAULTS.strength) },
    [`${P}RefrProj`]: { value: new Vector4(1, 1, WATER_REFRACT_DEFAULTS.maxOffset, WATER_REFRACT_DEFAULTS.caustics) },
    [`${P}RefrMaxDepth`]: { value: WATER_REFRACT_DEFAULTS.maxDepth },
    saltView: { value: new Vector4(1, 1, 1, 1) }
  };
  const color = uniforms[`${P}RefrColor`], depth = uniforms[`${P}RefrDepth`], clip = uniforms[`${P}RefrClip`].value;
  const look = uniforms[`${P}RefrLook`].value, proj = uniforms[`${P}RefrProj`].value, view = uniforms.saltView.value;
  const viewport = new Vector4();
  let source = null, lens = false, soft = null, mask = null, before = null;
  function resolve(renderer, scene, camera, geometry, drawn, group) {
    // A callback that was there before keeps running.
    if (before) before.call(this, renderer, scene, camera, geometry, drawn, group);
    let c = null, d = null;
    if (lens) {
      const snap = source.opaqueSnapshot;
      c = snap?.color ?? null;
      d = soft ? soft.value : snap?.depth ?? null;
    } else { c = source.color ?? null; d = source.depth ?? null; }
    const ok = !!(c?.isTexture && d?.isTexture && (camera?.isPerspectiveCamera || camera?.isOrthographicCamera));
    color.value = ok ? c : null;
    depth.value = ok ? d : null;
    if (!ok) { clip.w = 0; return; }
    clip.set(camera.near, camera.far, camera.isOrthographicCamera ? 1 : 0, 1);
    const e = camera.projectionMatrix.elements;
    proj.x = e[0] * 0.5; proj.y = e[5] * 0.5;
    // Corner convention of view-rect.js: the active viewport over the allocated size of the snapshot.
    renderer.getCurrentViewport(viewport);
    const w = viewport.z || c.image?.width || 1, h = viewport.w || c.image?.height || 1;
    view.set(w / (c.image?.width || w), h / (c.image?.height || h), w, h);
  }
  const off = () => {
    if (!source) return;
    source = null; lens = false; soft = null;
    color.value = depth.value = null; clip.w = 0;
    if (mask !== null) { mesh.layers.mask = mask; mask = null; }
    if (before) mesh.onBeforeRender = before; else delete mesh.onBeforeRender;
    before = null;
    removeTextureUnits(material, REFRACT_UNITS);
    delete material.defines.SALT_WATER_REFRACT;
    material.needsUpdate = true;
  };
  return {
    uniforms,
    get source() { return source; },
    get active() { return clip.w > 0.5; },
    set(next, options = {}) {
      if (next === null || next === undefined) { off(); return; }
      if (typeof next !== 'object') throw TypeError('setRefraction expects a lens with opaqueSnapshot, { color, depth } or null');
      const isLens = 'opaqueSnapshot' in next;
      if (!isLens && !('color' in next && 'depth' in next)) throw TypeError('setRefraction expects a lens with opaqueSnapshot, { color, depth } or null');
      const o = { ...WATER_REFRACT_DEFAULTS, ...(options ?? {}) };
      if (![o.strength, o.maxOffset, o.caustics, o.maxDepth].every(v => Number.isFinite(v) && v >= 0)) throw RangeError('setRefraction options must be finite and >= 0');
      const s = options?.absorption !== undefined ? absorptionOf(options.absorption, sigma) : null;
      if (!source) {
        // Claim first: a refused claim (strict 14-unit cap) leaves the water exactly as it was.
        const restore = snapshotUnits(material, REFRACT_UNITS);
        // With the scene the claim also counts scene.environment and the shadow maps of its lights.
        let root = mesh;
        while (root.parent) root = root.parent;
        claimUnits(material, 2, REFRACT_UNITS, { scene: root.isScene ? root : null });
        try {
          material.defines.SALT_WATER_REFRACT = '';
          material.needsUpdate = true;
          before = Object.hasOwn(mesh, 'onBeforeRender') ? mesh.onBeforeRender : null;
          mesh.onBeforeRender = resolve;
        } catch (error) { restore(); throw error; }
      } else if (mask !== null) { mesh.layers.mask = mask; mask = null; }
      source = next; lens = isLens;
      // A lens draws its soft layer after copying the depth: the water reads that copy and stays out of the
      // prepass and of the opaque snapshot. The first softUniforms read turns the lens late pass on.
      soft = isLens && 'softUniforms' in next ? next.softUniforms?.saltSoftDepth ?? null : null;
      if (soft) { mask = mesh.layers.mask; mesh.layers.set(SOFT_LAYER_NUMBER); }
      look.w = o.strength; proj.z = o.maxOffset; proj.w = o.caustics; uniforms[`${P}RefrMaxDepth`].value = o.maxDepth;
      if (s) look.set(s[0], s[1], s[2], o.strength);
    },
    setAbsorption(value) {
      const s = absorptionOf(value, WATER_ABSORPTION);
      look.set(s[0], s[1], s[2], look.w);
    },
    dispose: off
  };
}

const WAKE_DEFAULTS = { span: 8, size: 160, normal: 1, foam: 0.6, hull: { beam: 1.2, length: 3 } };

function wakeSettings(wakes) {
  const o = wakes && typeof wakes === 'object' ? wakes : {};
  const span = amount(o.span, WAKE_DEFAULTS.span), size = Math.round(amount(o.size, WAKE_DEFAULTS.size));
  if (!(span > 0) || !(size >= 16 && size <= 512)) throw RangeError('wakes needs span > 0 and size from 16 to 512');
  const hull = o.hull === false ? null : { ...WAKE_DEFAULTS.hull, ...(o.hull && typeof o.hull === 'object' ? o.hull : {}) };
  return { span, size, hull, normal: amount(o.normal, WAKE_DEFAULTS.normal), foam: amount(o.foam, WAKE_DEFAULTS.foam) };
}

// Shift a square float grid by whole cells: new[i, j] = old[i + di, j + dj], zero where nothing comes in.
function shiftGrid(a, n, di, dj, tmp) {
  tmp.fill(0);
  const x0 = Math.max(0, -di), x1 = Math.min(n, n - di);
  if (x1 > x0) {
    for (let j = 0; j < n; j++) {
      const sj = j + dj;
      if (sj < 0 || sj >= n) continue;
      tmp.set(a.subarray(sj * n + x0 + di, sj * n + x1 + di), j * n + x0);
    }
  }
  a.set(tmp);
}

/**
 * Wakes on a follow region: a RippleField (ripples.js) plus a Kelvin HullWake (hull-wake.js).
 * Nothing is allocated before the first addWake() or stepWave().
 */
// The scene an object is in, for claims that also count scene.environment and the shadow maps; null when detached.
function sceneOf(object) {
  let root = object;
  while (root?.parent) root = root.parent;
  return root?.isScene ? root : null;
}

function wakeRegion(settings, slots, compileLate) {
  let field = null, hull = null, scratch = null, frame = 0, manual = -10, following = false;
  const spot = new Vector3();
  const where = target => {
    if (target === null || target === undefined) return null;
    if (target.isObject3D) { target.getWorldPosition(spot); return spot; }
    if (Number.isFinite(target.x) && Number.isFinite(target.z)) return target;
    throw TypeError('followTarget must be an Object3D or { x, z }');
  };
  const ensure = (x, z) => {
    if (field) return field;
    compileLate();
    const k = settings.span / settings.size;
    field = new RippleField({ size: settings.size, span: settings.span, center: [x, z], hz: Math.max(30, Math.ceil(0.84 / (k * 0.68))) });
    slots.texture.value = field.texture;
    slots.box.value = field.map;
    slots.look.value.set(field.range, settings.normal, settings.foam, 1);
    return field;
  };
  // Re-centre on the target in whole cells once it leaves the middle half, so waves stay put in the world.
  const follow = (x, z) => {
    const n = field.size, half = field.span * 0.5, cx = field.map.x + half, cz = field.map.y + half;
    if (Math.abs(x - cx) < half * 0.5 && Math.abs(z - cz) < half * 0.5) return;
    const di = Math.round((x - cx) / field.cell), dj = Math.round((z - cz) / field.cell);
    if (field.awake) {
      if (Math.abs(di) >= n || Math.abs(dj) >= n) field.reset();
      else {
        scratch ??= new Float32Array(n * n);
        shiftGrid(field.height, n, di, dj, scratch);
        shiftGrid(field.previous, n, di, dj, scratch);
        field.queued = true;
      }
    }
    field.map.x += di * field.cell;
    field.map.y += dj * field.cell;
  };
  return {
    get state() { return field ? { field, hull, span: settings.span } : null; },
    add(x, z, radius = 0.35, strength = 0.012) {
      if (!Number.isFinite(x) || !Number.isFinite(z)) throw RangeError('addWake needs a finite x and z');
      ensure(x, z);
      if (!following) follow(x, z);
      return field.impact(x, z, amount(radius, 0.35) || 0.35, Number.isFinite(strength) ? strength : 0.012);
    },
    step(dt, target) {
      if (!Number.isFinite(dt) || dt < 0) throw RangeError('stepWave needs dt >= 0 in seconds');
      const p = where(target);
      ensure(p ? p.x : 0, p ? p.z : 0);
      manual = frame;
      if (p) {
        following = true;
        follow(p.x, p.z);
        if (settings.hull) (hull ??= new HullWake(field, settings.hull)).move(p.x, p.z, dt);
      }
      return field.update(dt);
    },
    // Called by the stage every frame. Steps the field itself unless stepWave() ran in the last two frames.
    tick(dt) {
      if (!field) return;
      frame++;
      if (frame - manual > 2) field.update(dt);
    },
    dispose() {
      field?.dispose();
      field = hull = scratch = null;
      slots.texture.value = null;
      slots.look.value.w = 0;
    }
  };
}

/**
 * Drop-in living reflective water surface ('pond'), rain-soaked puddles ('puddles'),
 * OR Gerstner 'ocean' built on MeshPhysicalMaterial so it bends natively
 * with WorldWarp AND wipes seamlessly with RealitySwap (1 draw call, zero extra reflection pass).
 * Pond and puddle reflections refresh through the stage's mirror scheduler.
 * Ocean detail comes from the shared slope map (slope-map.js): three texture taps per pixel.
 * Optional: shore (baked depth: Beer-Lambert shallow tint and a soft surf band) and wakes
 * (addWake / stepWave on a follow region, allocated on first use).
 */
export function makeWaterPlane(rig, {
  kind = 'pond',
  size = [40, 40],
  y = 0.02,
  waves = 0.35,
  puddles = 0.45,
  tint = OCEAN_TINT,
  deepColor = null,
  shallowColor = null,
  foam = 0.65,
  segments = 96,
  rippleSpeed = 1.1,
  rainRings = 0.0,
  width = 512,
  height = 288,
  hdr = false,
  refreshHz = 30,
  overscan = 1.15,
  only = null,
  shore = null,
  wakes = false,
  seed = 1,
  absorption = null
} = {}) {
  const stage = rig?.stage ?? rig;
  const scene = rig?.scene ?? stage?.scene;
  if (!stage?.use || !scene) throw TypeError('makeWaterPlane requires a createStageRig() handle or Stage');
  absorptionOf(absorption, WATER_ABSORPTION);

  const [w, h] = Array.isArray(size) ? size : [size, size];
  const isOcean = kind === 'ocean';
  const prefix = isOcean ? 'uOcean' : 'u';
  const wakeOptions = wakes ? wakeSettings(wakes) : wakeSettings({});
  const shoreState = shore && kind !== 'puddles' ? makeShore(shore, prefix, { w, h, y }) : null;
  const wakeSlots = {
    texture: { value: null },
    box: { value: new Vector4(0, 0, 0, 0) },
    look: { value: new Vector4(0, 0, 0, 0) }
  };
  const wakeUniforms = {
    [`${prefix}Wake`]: wakeSlots.texture, [`${prefix}WakeBox`]: wakeSlots.box, [`${prefix}WakeLook`]: wakeSlots.look
  };
  const defines = {};
  if (shoreState) defines.SALT_WATER_SHORE = '';
  if (wakes) defines.SALT_WATER_WAKE = '';

  // 'ocean': MeshPhysicalMaterial + analytical 4-wave Gerstner swells + slope-map micro detail + Jacobian foam.
  // Hooks <begin_vertex> / <beginnormal_vertex> BEFORE WorldWarp (<project_vertex>) & RealitySwap (<opaque_fragment>)!
  if (isOcean) {
    const segs = Math.max(16, Math.min(220, Math.round(segments)));
    const geo = stage.own(new PlaneGeometry(w, h, segs, segs));
    geo.rotateX(-Math.PI / 2);

    const palette = oceanPalette(tint, deepColor, shallowColor);
    const detail = slopeMap({ profile: 'ocean', size: 256, seed });
    const uniforms = {
      uOceanTime: { value: 0 },
      uOceanAmp: { value: amount(waves, 0.35) },
      uOceanFoam: { value: amount(foam, 0.65) },
      uOceanDeep: { value: palette.deep },
      uOceanShallow: { value: palette.shallow },
      uOceanSlope: { value: detail },
      ...shoreState?.uniforms,
      ...wakeUniforms
    };

    const mat = stage.own(new MeshPhysicalMaterial({
      color: palette.tint,
      roughness: 0.08,
      metalness: 0.04,
      ior: 1.333,
      envMapIntensity: 1.4,
      side: DoubleSide
    }));
    Object.assign(mat.defines, defines);
    // Pipeline grafts (rain film, snow) leave the ocean alone: it is water already.
    mat.userData.saltWeather = false;
    // The ocean's own samplers (slope map, shore field, wake field), claimed through claimUnits so the strict
    // 14-unit cap also holds for a wake field compiled in late.
    const oceanUnits = wake => 1 + ('SALT_WATER_SHORE' in mat.defines) + (wake || 'SALT_WATER_WAKE' in mat.defines);
    let mesh = null;
    const claimOcean = count => claimUnits(mat, count, OCEAN_HOOK, { scene: sceneOf(mesh) });
    claimOcean(oceanUnits(false));
    mesh = new Mesh(geo, mat);
    const refr = refractionControl(mat, mesh, 'uOcean', absorption);
    const hookUniforms = { ...uniforms, ...refr.uniforms };
    hookMaterial(mat, OCEAN_HOOK, patch => patch
      .uniforms(hookUniforms)
      .vertex('common', OCEAN_VERT_GLSL)
      .vertex('beginnormal_vertex', `vec3 saltOcW0 = (modelMatrix * vec4(position, 1.0)).xyz;
        vec3 saltOcT = vec3(1.0, 0.0, 0.0);
        vec3 saltOcB = vec3(0.0, 0.0, 1.0);
        float saltOcCrest = 0.0;
        vec3 saltOcOff = vec3(0.0);
        saltOcOff += saltGerstner(vec4(0.86, 0.51, 0.22, 18.0), saltOcW0, saltOcT, saltOcB, saltOcCrest);
        saltOcOff += saltGerstner(vec4(-0.55, 0.83, 0.17, 11.5), saltOcW0, saltOcT, saltOcB, saltOcCrest);
        saltOcOff += saltGerstner(vec4(0.24, -0.97, 0.12, 6.8), saltOcW0, saltOcT, saltOcB, saltOcCrest);
        saltOcOff += saltGerstner(vec4(-0.92, -0.39, 0.08, 3.9), saltOcW0, saltOcT, saltOcB, saltOcCrest);
        objectNormal = normalize(cross(saltOcB, saltOcT));`)
      .vertex('begin_vertex', `transformed += saltOcOff;
        vOceanWPos = saltOcW0 + saltOcOff;
        vOceanCrest = saltOcCrest;`)
      .fragment('common', OCEAN_FRAG_GLSL)
      .fragment('color_fragment', OCEAN_COLOR_GLSL)
      // The chunk is called roughnessmap_fragment. The hidden slope variance widens the lobe
      // (alpha^2 grows by the variance), and foam is rough exactly where it is white.
      .fragment('roughnessmap_fragment', `float saltGain = 0.30 + 0.32 * uOceanAmp;
        float saltAlpha = roughnessFactor * roughnessFactor;
        roughnessFactor = sqrt(sqrt(saltAlpha * saltAlpha + saltVar * saltGain * saltGain));
        roughnessFactor = mix(roughnessFactor, 0.80, clamp(saltFoamMask, 0.0, 0.88));`)
      .fragment('normal_fragment_maps', `// Slope-map capillaries and wakes tilt the shading normal only, so heightAt() stays exact.
        vec2 saltTiltAll = saltTilt * saltGain + saltWake.xy;
        normal = normalize(normal + mat3(viewMatrix) * vec3(saltTiltAll.x, 0.0, saltTiltAll.y));`)
      .fragment('opaque_fragment', OCEAN_REFRACT_GLSL, 'before'));

    mesh.name = 'SaltOceanPlane';
    mesh.position.y = y;
    mesh.receiveShadow = true;
    // Deliberately NO noWarp / NO noSwap so WorldWarp & RealitySwap transform the ocean natively!
    scene.add(mesh);

    let warned = false;
    const region = wakeRegion(wakeOptions, wakeSlots, () => {
      if ('SALT_WATER_WAKE' in mat.defines) return;
      // Claim first: over the cap this throws and the ocean stays as it was (no wake field, no recompile).
      claimOcean(oceanUnits(true));
      if (!warned) {
        warned = true;
        console.warn('makeWaterPlane: wakes were not compiled in, so the ocean compiles again now. Pass wakes: true to compile them during warmup.');
      }
      mat.defines.SALT_WATER_WAKE = '';
      mat.needsUpdate = true;
    });

    let lastT = 0, surfaceY = y;
    const setLevel = levelControl(shoreState, mesh, null, v => { surfaceY = v; });
    const unsub = stage.use((frame, dt) => {
      lastT = frame.time * rippleSpeed;
      uniforms.uOceanTime.value = lastT;
      region.tick(dt);
    });

    // Fixed-point inversion of the horizontal Gerstner (dx, dz) displacement: find the rest
    // point that the vertex shader moves to (x, z). It contracts by the summed steepness
    // (under 0.6 per step at waves 1), so it stops when the step is below 10 micrometres.
    // The result is left in `at`: height, crest and the tangent and binormal sums.
    const at = { dy: 0, crest: 0, tx: 1, ty: 0, tz: 0, bx: 0, by: 0, bz: 1 };
    function solve(x, z, tSec) {
      const amp = uniforms.uOceanAmp.value;
      let qx = x, qz = z;
      for (let iter = 0; iter < 12; iter++) {
        let ox = 0, oz = 0, dy = 0, crest = 0;
        let tx = 1, ty = 0, tz = 0, bx = 0, by = 0, bz = 1;
        for (const [dx, dz, stBase, k, c] of OCEAN_SOLVE) {
          const st = stBase * amp;
          const f = k * (dx * qx + dz * qz - c * tSec);
          const sf = Math.sin(f), cf = Math.cos(f);
          const a = st / k;
          ox += dx * a * cf;
          dy += a * sf;
          oz += dz * a * cf;
          crest += Math.max(0, sf) * st;
          tx -= dx * dx * st * sf; ty += dx * st * cf; tz -= dx * dz * st * sf;
          bx -= dx * dz * st * sf; by += dz * st * cf; bz -= dz * dz * st * sf;
        }
        at.dy = dy; at.crest = crest; at.tx = tx; at.ty = ty; at.tz = tz; at.bx = bx; at.by = by; at.bz = bz;
        const nx = x - ox, nz = z - oz;
        const moved = Math.abs(nx - qx) + Math.abs(nz - qz);
        qx = nx;
        qz = nz;
        if (moved < 1e-5) break;
      }
      return at;
    }

    function sample(x, z, tSec = lastT) {
      const { dy, crest, tx, ty, tz, bx, by, bz } = solve(x, z, tSec);
      const nx = by * tz - bz * ty;
      const ny = bz * tx - bx * tz;
      const nz = bx * ty - by * tx;
      const nLen = Math.hypot(nx, ny, nz) || 1;
      return {
        y: surfaceY + dy,
        normal: new Vector3(nx / nLen, ny / nLen, nz / nLen),
        foam: Math.max(0, Math.min(1, crest * 1.45 * uniforms.uOceanFoam.value))
      };
    }

    // Same height as sample(), without building a normal.
    function heightAt(x, z, tSec = lastT) {
      return surfaceY + solve(x, z, tSec).dy;
    }

    let disposed = false;
    const handle = {
      kind,
      mesh,
      planar: null,
      material: mat,
      uniforms,
      slopeMap: detail,
      shore: shoreState?.info ?? null,
      get wave() { return region.state; },
      get level() { return surfaceY; },
      setLevel(value, options) { setLevel(value, options); return handle; },
      heightAt,
      sample,
      setWaves(v) { uniforms.uOceanAmp.value = amount(v, 0); return handle; },
      // The LensPass applies the RGB aerial perspective of a SkyLUT to the surface; the scalar fog goes.
      setAerial(sky) { aerialFog(mat, sky); return handle; },
      setFoam(v) { uniforms.uOceanFoam.value = amount(v, 0); return handle; },
      setTint(v) {
        const next = oceanPalette(v, deepColor, shallowColor);
        mat.color.copy(next.tint);
        uniforms.uOceanDeep.value.copy(next.deep);
        uniforms.uOceanShallow.value.copy(next.shallow);
        return handle;
      },
      addWake(x, z, radius, strength) { return region.add(x, z, radius, strength); },
      stepWave(dt, followTarget = null) { region.step(dt, followTarget); return handle; },
      get refraction() { return refr.source; },
      get refracting() { return refr.active; },
      setRefraction(source, options) { refr.set(source, options); return handle; },
      setAbsorption(value) { refr.setAbsorption(value); return handle; },
      dispose() {
        if (disposed) return;
        disposed = true;
        refr.dispose();
        unsub?.();
        mesh.removeFromParent();
        region.dispose();
        shoreState?.dispose();
        releaseSlopeMap(detail);
        geo.dispose();
        mat.dispose();
      }
    };
    if (shoreState) shoreState.info.setLevel = (value, options) => { setLevel(value, options); return shoreState.info; };
    mesh.userData.saltKind = 'water';
    mesh.userData.saltHandle = handle;
    stage.own(handle);
    return handle;
  }

  const geo = stage.own(new PlaneGeometry(w, h, 1, 1));
  const mesh = new Mesh(geo, null);
  mesh.name = kind === 'puddles' ? 'SaltWetPuddles' : 'SaltWaterPlane';
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.y = y;

  const planar = stage.own(new PlanarReflection({
    point: [0, y, 0], normal: [0, 1, 0], width, height, hdr, overscan, exclude: [mesh]
  }));

  const isPuddles = kind === 'puddles';
  const mat = stage.own(new ShaderMaterial({
    transparent: isPuddles,
    depthWrite: !isPuddles,
    fog: true,
    side: DoubleSide,
    defines,
    uniforms: {
      ...UniformsUtils.clone(UniformsLib.fog),
      tRefl: planar.uniforms.planarView,
      uReflFlags: planar.uniforms.planarFlags,
      uVP: planar.uniforms.planarVP,
      uTime: { value: 0 },
      uWaves: { value: amount(waves, 0.35) },
      uPuddles: { value: Math.max(0.05, Math.min(0.95, puddles)) },
      uTint: { value: new Color(tint) },
      uRainRings: { value: amount(rainRings, 0) },
      uIsPuddles: { value: isPuddles ? 1.0 : 0.0 },
      ...shoreState?.uniforms,
      ...wakeUniforms
    },
    vertexShader: `
      uniform mat4 uVP;
      varying vec4 vClip;
      varying vec3 vWorldPos;
      #include <fog_pars_vertex>
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        vClip = uVP * wp;
        gl_Position = projectionMatrix * viewMatrix * wp;
        vec4 mvPosition = viewMatrix * wp;
        #include <fog_vertex>
      }
    `,
    fragmentShader: POND_FRAG_GLSL
  }));

  mesh.material = mat;
  // The pond's own samplers (mirror, shore field, wake field), so claims on it see the real total. Claimed
  // through claimUnits: the strict 14-unit cap also holds for a wake field compiled in late.
  const pondUnits = wake => 1 + ('SALT_WATER_SHORE' in mat.defines) + (wake || 'SALT_WATER_WAKE' in mat.defines);
  const claimPond = count => claimUnits(mat, count, POND_UNITS, { scene: sceneOf(mesh) });
  claimPond(pondUnits(false));
  const refr = refractionControl(mat, mesh, 'u', absorption);
  Object.assign(mat.uniforms, refr.uniforms);
  mesh.userData.noWarp = true;
  mesh.userData.noSwap = true;
  scene.add(mesh);

  let warned = false;
  const region = wakeRegion(wakeOptions, wakeSlots, () => {
    if ('SALT_WATER_WAKE' in mat.defines) return;
    // Claim first: over the cap this throws and the pond stays as it was (no wake field, no recompile).
    claimPond(pondUnits(true));
    if (!warned) {
      warned = true;
      console.warn('makeWaterPlane: wakes were not compiled in, so the water compiles again now. Pass wakes: true to compile them during warmup.');
    }
    mat.defines.SALT_WATER_WAKE = '';
    mat.needsUpdate = true;
  });

  const mirror = scheduleReflection(rig, planar, mesh, { refreshHz, only });
  let surfaceY = y;
  const setLevel = levelControl(shoreState, mesh, planar, v => { surfaceY = v; });
  const unsub = stage.use((frame, dt) => {
    mat.uniforms.uTime.value = frame.time * rippleSpeed;
    region.tick(dt);
  });

  let disposed = false;
  const handle = {
    kind,
    mesh,
    planar,
    mirror,
    material: mat,
    uniforms: mat.uniforms,
    shore: shoreState?.info ?? null,
    get wave() { return region.state; },
    get level() { return surfaceY; },
    setLevel(value, options) { setLevel(value, options); return handle; },
    setWaves(v) { mat.uniforms.uWaves.value = amount(v, 0); return handle; },
    setTint(v) { mat.uniforms.uTint.value.set(v); return handle; },
    setRainRings(v) { mat.uniforms.uRainRings.value = amount(v, 0); return handle; },
    // RGB aerial perspective of a SkyLUT inside the reflection (planar.setAerial); the surface itself
    // gets it from the LensPass, so the scalar fog goes. null restores both. Call before warmup.
    setAerial(sky, options) { planar.setAerial(sky, options); aerialFog(mat, sky); return handle; },
    addWake(x, z, radius, strength) { return region.add(x, z, radius, strength); },
    stepWave(dt, followTarget = null) { region.step(dt, followTarget); return handle; },
    get refraction() { return refr.source; },
    get refracting() { return refr.active; },
    setRefraction(source, options) { refr.set(source, options); return handle; },
    setAbsorption(value) { refr.setAbsorption(value); return handle; },
    dispose() {
      if (disposed) return;
      disposed = true;
      refr.dispose();
      unsub?.();
      mirror.remove();
      mesh.removeFromParent();
      region.dispose();
      shoreState?.dispose();
      planar.dispose();
      geo.dispose();
      mat.dispose();
    }
  };
  if (shoreState) shoreState.info.setLevel = (value, options) => { setLevel(value, options); return shoreState.info; };
  mesh.userData.saltKind = 'water';
  mesh.userData.saltHandle = handle;
  stage.own(handle);
  return handle;
}
