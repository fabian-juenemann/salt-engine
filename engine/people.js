import {
  Bone, BufferAttribute, BufferGeometry, Color, DataTexture, DynamicDrawUsage, Euler, FloatType, Group, InstancedBufferAttribute, InstancedMesh, LinearFilter, LinearMipmapLinearFilter,
  Matrix4, MeshDepthMaterial, MeshDistanceMaterial, MeshPhysicalMaterial, MeshStandardMaterial, NearestFilter, Object3D, Quaternion, RedFormat, RepeatWrapping,
  RGBADepthPacking, RGBAFormat, Skeleton, SkinnedMesh, Sphere, Vector2, Vector3, Vector4
} from 'three';
import { CrowdAgent, CrowdTiers, FAR_MOTION, FAR_TONE_GLSL, TIER, cameraHook, farMotionGLSL, packTone } from './crowd-agents.js';
import { uploadInstances } from './crowd-stream.js';
import { InstanceStream } from './instance-stream.js';
import { hookMaterial } from './material-hooks.js';
import { FACE_BONES, FACE_END, FACE_FIELD, FACE_PIXEL, Gaze, HAIR_STYLES, HEAD, JAW, PART, PersonFace, faceUniforms, headFrame, mixTone, readFeatures, sculptHead, tone } from './person-face.js';
import { HIGH, LOW, LodSculpt, MID, PersonLod, bell, lodIndices, lodView, setGeometryLod, setLodIndices, smooth, track } from './person-lod.js';
import { hookSkin } from './skin.js';

// Procedural people. Everything is generated in code: no model files, no fetches, one 64 x 64 weave texture.
//
// Conventions: 1 unit = 1 metre, a figure stands on local y = 0, faces local +Z, and its own left hand is at +X.
//
//   makePerson  2 draw calls     one skinned cloth mesh + one skinned body mesh (skin, hair, eyes, mouth, shoes)
//   makeCrowd   5 to 11 calls    torsos, limb segments, heads, hands, shoes, a close-up copy of them, one far mesh
//
// Both share one CPU pose solver. Detail levels are index buffers over one vertex buffer (person-lod.js), the acting
// face lives in person-face.js, and every shader change is a hook, so other patches can chain in any order.

const TAU = Math.PI * 2;
const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
const lerp = (a, b, t) => a + (b - a) * t;
const wrapAngle = a => a - TAU * Math.round(a / TAU);
const spow = (v, e) => Math.sign(v) * Math.abs(v) ** e;

export function randomFrom(seed) {
  let a = (Math.floor(Number(seed) || 0) * 2654435761 + 0x9e3779b9) >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function readPoint(v, out, name) {
  if (v?.isObject3D) return v.getWorldPosition(out);
  if (Array.isArray(v)) out.set(+v[0], +(v[1] ?? 0), +(v[2] ?? 0));
  else if (v && typeof v === 'object') out.set(+v.x, +(v.y ?? 0), +(v.z ?? 0));
  else throw TypeError(`${name} expects a Vector3, [x, y, z] or Object3D`);
  if (!Number.isFinite(out.x + out.y + out.z)) throw TypeError(`${name} received a non-finite coordinate`);
  return out;
}

// Body proportions

const AGE_NAMES = /* @__PURE__ */ Object.freeze({ child: 4.6, teen: 13, adult: 30, elder: 70 });
// age, standing height (m), heads per height, upper-back stoop (rad)
const growth = /* @__PURE__ */ track([
  [4, 1.02, 5.2, 0], [6, 1.15, 5.7, 0], [9, 1.34, 6.3, 0], [13, 1.58, 6.9, 0], [16, 1.69, 7.2, 0],
  [20, 1.74, 7.5, 0], [50, 1.74, 7.5, 0.01], [70, 1.66, 7.3, 0.2], [85, 1.6, 7.15, 0.34]
]);

function readAge(age) {
  if (typeof age === 'string') {
    if (!Object.hasOwn(AGE_NAMES, age)) throw RangeError(`Unknown age "${age}". Allowed: ${Object.keys(AGE_NAMES).join(', ')} or a number 4..85`);
    return AGE_NAMES[age];
  }
  if (!Number.isFinite(age)) throw TypeError("age expects 'child', 'teen', 'adult', 'elder' or a number 4..85");
  return clamp(age, 4, 85);
}

const SHOULDER = 0.101; // half shoulder-joint width of an adult, as a fraction of height

export function makeBody(age, height, build) {
  const [tall, heads, stoop] = growth(age);
  const H = height ?? tall, m = clamp((age - 4) / 14, 0, 1);
  const head = H / heads, chin = H - head, hipY = H * lerp(0.478, 0.525, m), kneeY = hipY * 0.54, ankleY = 0.045 * H;
  const shoulderY = chin - 0.067 * H, hand = 0.106 * H * lerp(0.95, 1, m);
  return {
    age, H, m, build, stoop, head, chin, hipY, kneeY, ankleY, shoulderY, hand,
    neckY: chin - 0.03 * H,
    spineY: lerp(hipY, shoulderY, 0.25), chestY: lerp(hipY, shoulderY, 0.6), skullY: chin + 0.22 * head,
    shoulderX: SHOULDER * H * lerp(0.92, 1, m) * build ** 0.4, hipX: 0.05 * H * build ** 0.3,
    upper: 0.172 * H * lerp(0.93, 1, m), fore: 0.146 * H * lerp(0.93, 1, m),
    thigh: hipY - kneeY, shin: kneeY - ankleY,
    girth: H * lerp(1.04, 1, m) * build, limb: H * lerp(1.04, 1, m) * build ** 0.6
  };
}

// Pose solver

const HIPS = 0, SPINE = 1, CHEST = 2, NECK = 3;
const ARM = 5, LEG = 17, BONES = 23; // arm: upper, fore, hand, fingers, tips, thumb (x2). leg: thigh, shin, foot (x2)
const CLAVICLE = FACE_END, ALL_BONES = FACE_END + 2; // 23..29 are the facial bones, 30 and 31 the collarbones

// Pose channels. Lengths are fractions of body height, hand offsets fractions of arm length, angles radians.
const PX = 0, PY = 1, PZ = 2, PITCH = 3, YAW = 4, ROLL = 5, S_PITCH = 6, S_YAW = 7, S_ROLL = 8;
const H_PITCH = 9, H_YAW = 10, H_ROLL = 11;
const FOOT = 12;       // x, z, lift, pitch, yaw (x2)
const HANDS = 22;      // x outward, y, z, palm x inward, palm y, palm z, finger curl, grip-axis weight (x2)
const SHRUG = 38, BREATH = 39, FOOT_ROLL = 40, CHANNELS = 42; // foot roll (x2): eversion > 0, inversion < 0

const STRIDE = 0.35, STANCE = 0.6;
const walkPeriod = B => 1.06 * Math.sqrt(B.H / 1.74);
const WADE_STRIDE = 0.26, wadePeriod = B => 1.9 * walkPeriod(B), wadeSpeedOf = B => (WADE_STRIDE * B.H) / (STANCE * wadePeriod(B));
const walkSpeedOf = B => (STRIDE * B.H) / (STANCE * walkPeriod(B));

function setFoot(S, i, x, z, lift, pitch, yaw) {
  const o = FOOT + i * 5;
  S[o] = x; S[o + 1] = z; S[o + 2] = lift; S[o + 3] = pitch; S[o + 4] = yaw;
}
function setHand(S, i, x, y, z, px, py, pz, curl, axis = 0) {
  const o = HANDS + i * 8;
  S[o] = x; S[o + 1] = y; S[o + 2] = z; S[o + 3] = px; S[o + 4] = py; S[o + 5] = pz; S[o + 6] = curl; S[o + 7] = axis;
}

function stepFoot(S, i, phase, k, stride = STRIDE, high = 0.042) {
  const half = stride * 0.5 * k, x = i ? -0.042 : 0.042, yaw = i ? -0.08 : 0.08;
  if (phase < STANCE) {
    const s = phase / STANCE;
    const heel = -0.3 * (1 - smooth(0, 0.18, s)), toe = 0.72 * Math.max(0, (s - 0.66) / 0.34) ** 1.5;
    setFoot(S, i, x, lerp(half, -half, s), 0, (heel + toe) * k, yaw);
  } else {
    const u = (phase - STANCE) / (1 - STANCE), e = 0.5 - 0.5 * Math.cos(Math.PI * u);
    setFoot(S, i, x, lerp(-half, half, e), high * Math.sin(Math.PI * u) * k, lerp(0.72, -0.3, smooth(0, 0.85, u)) * k, yaw);
  }
}

// Walking. Stance feet keep the stepFoot path, so person.walkSpeed stays free of sliding. The swing lifts the heel
// first, so the knee folds in early swing (about 1 rad), and toes clear the floor by a few centimetres.
function walkFoot(S, i, phase, k) {
  const m = i ? -1 : 1;
  if (phase < STANCE) {
    const s = phase / STANCE;
    stepFoot(S, i, phase, k);
    // Heel strike on the outer edge, rolling inwards over mid stance, back onto the big toe at push-off.
    S[FOOT_ROLL + i] = (-0.06 + 0.11 * smooth(0, 0.3, s) - 0.08 * smooth(0.6, 1, s)) * k;
    return;
  }
  const half = STRIDE * 0.5 * k, u = (phase - STANCE) / (1 - STANCE), e = 0.5 - 0.5 * Math.cos(Math.PI * u);
  setFoot(S, i, m * 0.042, lerp(-half, half, e), 0.03 * Math.sin(Math.PI * u) * k, lerp(0.72, -0.3, smooth(0, 0.85, u)) * k, m * 0.08);
  S[FOOT_ROLL + i] = lerp(-0.03, -0.06, u) * k;
}
const _gait = /* @__PURE__ */ new Float32Array(CHANNELS);
/** Feet and pelvis turn of the walk at left-foot phase L (all channels that decide where the hip joints sit). */
function walkFrame(S, L, k) {
  const mid = Math.cos(TAU * (L - 0.3));
  walkFoot(S, 0, L, k); walkFoot(S, 1, (L + 0.5) % 1, k);
  S[PX] = 0.015 * mid * Math.min(1, k); S[ROLL] = 0.05 * mid * k; S[PITCH] = 0.045 * k; S[YAW] = -0.11 * Math.cos(TAU * L) * k;
  return S;
}
/** Pelvis channel PY that holds knee i at flexion `flex` over the ankle that solveBody builds for foot i on a flat floor. */
function legHip(S, B, i, flex) {
  const H = B.H, o = FOOT + 5 * i, m = i ? -1 : 1, p = S[o + 3], edge = (p > 0 ? 0.094 : -0.038) * H, a = B.thigh, b = B.shin;
  const ay = S[o + 2] * H + B.ankleY * Math.cos(p) + edge * Math.sin(p);
  const az = S[o + 1] * H + Math.cos(S[o + 4]) * (edge * (1 - Math.cos(p)) + B.ankleY * Math.sin(p));
  const dx = S[o] * H - (S[PX] * H + m * B.hipX * Math.cos(S[YAW])), dz = az - (S[PZ] * H - m * B.hipX * Math.sin(S[YAW]));
  return (ay + Math.sqrt(Math.max(0, a * a + b * b + 2 * a * b * Math.cos(flex) - dx * dx - dz * dz)) - m * B.hipX * Math.sin(S[ROLL]) - B.hipY) / H;
}
/**
 * Pelvis height of the walk, two lifts per cycle: highest in mid stance over a straight leg, lowest in double
 * support. It sinks from mid stance to where the next heel lands on a nearly straight knee, dips a little further while
 * the heel rocker lowers the foot (the stance knee takes the loading response there, about 0.3 rad), then rises.
 */
function walkPelvis(B, L, k) {
  const h = L < 0.5 ? L : L - 0.5;
  const high = legHip(walkFrame(_gait.fill(0), 0.3, k), B, 0, 0.04);
  const low = Math.min(high, legHip(walkFrame(_gait.fill(0), 0, k), B, 0, 0.07));
  if (h >= 0.3) return lerp(high, low, smooth(0.34, 0.5, h));
  return lerp(low, high, smooth(0.1, 0.3, h)) - 0.002 * Math.min(1, k) * Math.sin(Math.PI * Math.min(1, h / 0.2)) ** 2;
}

const POSTURES = {
  stand(S, t, B, k, ph) {
    const sway = Math.sin(t * 0.55 + ph), breath = Math.sin(t * 1.75 + ph * 1.7);
    S[PX] = 0.011 * sway * k; S[PY] = -0.005 - 0.003 * Math.abs(sway); S[PZ] = -0.004;
    S[ROLL] = 0.03 * sway * k; S[S_ROLL] = -0.045 * sway * k; S[YAW] = 0.045 * Math.sin(t * 0.31 + ph * 2.1) * k;
    S[S_PITCH] = 0.012 * breath; S[S_YAW] = -0.03 * sway * k;
    S[H_PITCH] = 0.02 + 0.03 * Math.sin(t * 0.41 + ph); S[H_YAW] = 0.14 * Math.sin(t * 0.23 + ph * 1.3) * k;
    S[H_ROLL] = 0.02 * sway; S[SHRUG] = 0.0022 * breath; S[BREATH] = 0.013 * breath;
    setFoot(S, 0, 0.06, 0.006, 0, 0, 0.16); setFoot(S, 1, -0.06, -0.008, 0, 0, -0.16);
    setHand(S, 0, 0.17, -0.94, 0.08 + 0.015 * sway, 1, 0, -0.3, 0.24);
    setHand(S, 1, 0.17, -0.94, 0.08 - 0.015 * sway, 1, 0, -0.3, 0.24);
  },
  walk(S, t, B, k) {
    // L: phase of the left foot, 0 at its heel strike, toe-off at STANCE. Mid stance of the left foot is L = 0.3.
    const p = t / walkPeriod(B), L = p - Math.floor(p), c = Math.cos(TAU * L), mid = Math.cos(TAU * (L - 0.3));
    // Figure eight of the pelvis: a lateral shift over the stance foot once per cycle, the swing hip dropping a little,
    // and two lifts per cycle (highest in mid stance, lowest at double support).
    walkFrame(S, L, k);
    // Pelvis and thorax turn against each other; the head keeps looking ahead.
    S[S_YAW] = 0.22 * c * k; S[S_ROLL] = -0.055 * mid * k; S[S_PITCH] = 0.02 + 0.012 * k;
    S[PY] = walkPelvis(B, L, k);
    S[H_PITCH] = 0.02 + 0.01 * Math.cos(2 * TAU * (L - 0.3)); S[H_YAW] = -0.3 * (S[YAW] + S[S_YAW]); S[H_ROLL] = 0.02 * mid * k;
    S[BREATH] = 0.01 * Math.sin(t * 2.6); S[SHRUG] = 0.002 * Math.cos(2 * TAU * L);
    // Arms swing against the legs with a small lag, hang relaxed and bend more on the forward swing.
    const ca = Math.cos(TAU * (L - 0.04));
    for (let i = 0; i < 2; i++) {
      const a = (i ? 0.5 : -0.5) * ca * k + 0.05, ahead = Math.max(0, Math.sin(a)), reach = 0.975 - 0.2 * ahead - 0.025 * Math.max(0, -Math.sin(a));
      setHand(S, i, 0.15 - 0.12 * ahead, -Math.cos(a) * reach, Math.sin(a) * reach + 0.045, 1, 0, -0.15, 0.36 + 0.06 * ahead);
    }
  },
  pull(S, t, B, k) {
    const heave = 0.5 + 0.5 * Math.sin(t * 2.7), tug = heave * heave * (3 - 2 * heave) * k;
    S[PY] = -0.062 * k - 0.02 * tug; S[PZ] = -0.1 * k - 0.045 * tug; S[PITCH] = -0.24 * k - 0.13 * tug;
    S[S_PITCH] = 0.1 * k - 0.08 * tug; S[S_YAW] = -0.1; S[H_PITCH] = -0.04 - 0.07 * tug; S[SHRUG] = 0.006 * tug; S[BREATH] = 0.016 * tug;
    const wide = 0.35 + 0.65 * Math.min(1, k);
    setFoot(S, 0, 0.075, 0.17 * wide, 0, 0, 0.12); setFoot(S, 1, -0.085, -0.1 * wide, 0, 0, -0.5);
    setHand(S, 0, -0.3, -0.4, 0.74 - 0.12 * tug, 0.6, 0, 0, 0.96, 1);
    setHand(S, 1, -0.3, -0.4, 0.4 - 0.12 * tug, 0.6, 0, 0, 0.96, 1);
  },
  sit(S, t, B, k, ph) {
    const breath = Math.sin(t * 1.6 + ph);
    S[PY] = (B.kneeY + 0.02 * B.H - B.hipY) / B.H; S[PZ] = -0.11; S[PITCH] = -0.04; S[S_PITCH] = 0.1 + 0.012 * breath;
    S[H_PITCH] = 0.04; S[H_YAW] = 0.16 * Math.sin(t * 0.27 + ph) * k; S[BREATH] = 0.013 * breath; S[SHRUG] = 0.002 * breath;
    const knee = B.thigh / B.H - 0.108;
    setFoot(S, 0, 0.075, knee, 0, 0, 0.1); setFoot(S, 1, -0.07, knee - 0.02, 0, 0, -0.12);
    setHand(S, 0, 0, -0.7, 0.47, 0.1, -1, 0, 0.2); setHand(S, 1, 0, -0.7, 0.45, 0.1, -1, 0, 0.2);
  },
  wave(S, t, B, k, ph) {
    POSTURES.stand(S, t, B, k, ph);
    const w = Math.sin(t * 6.2) * k;
    S[S_ROLL] += 0.06 * k; S[H_ROLL] = -0.08 * k; S[H_YAW] *= 0.3; S[H_PITCH] = -0.03; S[SHRUG] += 0.004;
    setHand(S, 1, 0.44 + 0.2 * w, 0.64 - 0.05 * Math.abs(w), 0.24, 0, 0, 1, 0.03);
  },
  reach(S, t, B, k, ph) {
    POSTURES.stand(S, t, B, k, ph);
    S[PITCH] = 0.07 * k; S[PZ] = -0.012; S[S_PITCH] += 0.05 * k; S[H_YAW] *= 0.3;
    const drift = 0.012 * Math.sin(t * 1.1 + ph);
    setHand(S, 0, -0.14, -0.06 + drift, 0.88 * k, 0.45, -0.8, 0, 0.12); setHand(S, 1, -0.14, -0.06 - drift, 0.88 * k, 0.45, -0.8, 0, 0.12);
  },
  cheer(S, t, B, k, ph) {
    POSTURES.stand(S, t, B, k, ph);
    const a = Math.sin(t * 7 + ph), hop = Math.max(0, a) * 0.034 * k, bend = Math.max(0, -a) * 0.03 * k;
    S[PY] = hop - 0.006 - bend; S[H_PITCH] = -0.16; S[S_PITCH] = -0.05 * k; S[SHRUG] = 0.016;
    S[FOOT + 2] = hop; S[FOOT + 7] = hop; S[FOOT + 3] = S[FOOT + 8] = hop * 8;
    setHand(S, 0, 0.26, 0.76 + 0.1 * a * k, 0.2, 0.2, 0, 1, 0.7); setHand(S, 1, 0.22, 0.8 - 0.08 * a * k, 0.16, 0.2, 0, 1, 0.7);
  },
  /** Wide and low against wind, a swell or a shove. */
  brace(S, t, B, k, ph) {
    const push = Math.sin(t * 1.9 + ph) * 0.6 + Math.sin(t * 3.1 + ph * 2) * 0.4, breath = Math.sin(t * 2.4 + ph);
    S[PY] = (-0.058 - 0.008 * push) * k; S[PZ] = (0.012 + 0.006 * push) * k; S[PITCH] = (0.15 + 0.03 * push) * k; S[YAW] = -0.16 * k; S[S_YAW] = 0.1 * k;
    S[S_PITCH] = 0.14 * k + 0.014 * breath; S[ROLL] = 0.02 * push * k; S[H_PITCH] = 0.1 * k; S[SHRUG] = 0.008 * k; S[BREATH] = 0.015 * breath;
    setFoot(S, 0, 0.085, 0.15 * k, 0, 0, 0.2); setFoot(S, 1, -0.085, -0.14 * k, 0, 0, -0.55);
    setHand(S, 0, 0.3, -0.46 + 0.03 * push, 0.5, 0.5, -0.7, 0.3, 0.3); setHand(S, 1, 0.42, -0.52 - 0.03 * push, 0.3, 0.5, -0.7, 0.3, 0.3);
  },
  /** Leaning forward on a rail or a table. Combine it with holdBoth() on the real rail. */
  lean(S, t, B, k, ph) {
    const sway = Math.sin(t * 0.5 + ph), breath = Math.sin(t * 1.6 + ph * 1.7);
    S[PX] = 0.012 * sway; S[PY] = -0.016 * k; S[PZ] = -0.05 * k; S[PITCH] = 0.24 * k; S[S_PITCH] = 0.16 * k + 0.012 * breath; S[ROLL] = 0.03 * sway * k;
    S[H_PITCH] = 0.06; S[H_YAW] = 0.2 * Math.sin(t * 0.23 + ph) * k; S[SHRUG] = 0.01 * k; S[BREATH] = 0.013 * breath;
    setFoot(S, 0, 0.06, 0.05 * k, 0, 0, 0.14); setFoot(S, 1, -0.07, -0.13 * k, 0, 0.25 * k, -0.2);
    setHand(S, 0, 0.02, -0.74, 0.52, 0.2, -1, 0, 0.55); setHand(S, 1, 0.02, -0.74, 0.52, 0.2, -1, 0, 0.55);
  },
  /** Slow high steps through water or snow. Move the group with person.wadeSpeed. */
  wade(S, t, B, k) {
    const p = t / wadePeriod(B), L = p - Math.floor(p), R = (L + 0.5) % 1, c = Math.cos(TAU * L), mid = Math.cos(TAU * (L - 0.3));
    S[PX] = 0.026 * mid; S[PY] = -0.03 * k + 0.008 * Math.cos(2 * TAU * (L - 0.3)) * k; S[PITCH] = 0.09 * k; S[ROLL] = 0.06 * mid * k;
    S[YAW] = -0.2 * c * k; S[S_YAW] = 0.34 * c * k; S[S_ROLL] = -0.09 * mid * k; S[S_PITCH] = 0.06 * k; S[H_PITCH] = 0.08; S[SHRUG] = 0.012 * k; S[BREATH] = 0.014 * Math.sin(t * 2.2);
    stepFoot(S, 0, L, k, WADE_STRIDE, 0.11); stepFoot(S, 1, R, k, WADE_STRIDE, 0.11);
    for (let i = 0; i < 2; i++) { const a = (i ? 1 : -1) * c * k; setHand(S, i, 0.56, -0.3 + 0.08 * Math.sin(TAU * L + i * 2), 0.12 + 0.3 * a, 0.2, -1, 0, 0.18); }
  },
  /** Treading water: shoulders at person.floatLine, feet off the ground. */
  float(S, t, B, k, ph) {
    const p = t * 2.1 + ph, bob = Math.sin(p * 0.5), scull = Math.sin(p);
    S[PY] = 0.012 * bob * k; S[PITCH] = 0.1 + 0.02 * bob; S[S_PITCH] = -0.06; S[ROLL] = 0.03 * scull * k; S[YAW] = 0.05 * Math.sin(p * 0.31); S[H_PITCH] = -0.1; S[SHRUG] = 0.016; S[BREATH] = 0.018 * bob;
    for (let i = 0; i < 2; i++) {
      const a = p + i * Math.PI;
      setFoot(S, i, (i ? -1 : 1) * (0.07 + 0.02 * Math.sin(a)), -0.03 + 0.09 * Math.cos(a) * k, 0.11 + 0.055 * Math.sin(a) * k, 0.75 + 0.25 * Math.sin(a), i ? -0.2 : 0.2);
      setHand(S, i, 0.52 + 0.16 * scull * k, -0.16 + 0.05 * Math.cos(p * 2) * k, 0.4 - 0.08 * scull * k, -0.25 * scull, -1, 0.1, 0.1);
    }
  },
  /** Both arms around a load in front of the body. Put the load between person.hands. */
  carry(S, t, B, k, ph) {
    POSTURES.stand(S, t, B, k, ph);
    S[PITCH] = -0.045 * k; S[S_PITCH] -= 0.03 * k; S[PZ] = -0.012; S[SHRUG] += 0.004; S[H_YAW] *= 0.5;
    setHand(S, 0, -0.1, -0.55, 0.5, 1, 0.45, 0, 0.3); setHand(S, 1, -0.1, -0.55, 0.5, 1, 0.45, 0, 0.3);
  },
  /** Arms wrapped around the chest, shoulders up, a fine uneven tremor. */
  shiver(S, t, B, k, ph) {
    POSTURES.stand(S, t, B, k, ph);
    const gust = 0.45 + 0.55 * smooth(-0.4, 0.9, Math.sin(t * 1.3 + ph) + 0.4 * Math.sin(t * 0.7)), q = (Math.sin(t * 57 + ph) + Math.sin(t * 41)) * 0.5 * gust * k;
    S[PX] += 0.0018 * q; S[PY] = -0.012 * k; S[PITCH] = 0.04 * k; S[S_PITCH] = 0.2 * k + 0.008 * q; S[S_YAW] += 0.012 * q; S[SHRUG] = 0.018 * k + 0.0012 * q; S[H_PITCH] = 0.16 * k; S[H_YAW] = S[H_YAW] * 0.4 + 0.012 * q; S[H_ROLL] = 0.012 * q;
    setFoot(S, 0, 0.04, 0.004, 0, 0, 0.02); setFoot(S, 1, -0.04, -0.004, 0, 0, -0.02);
    setHand(S, 0, -0.56, -0.6 + 0.004 * q, 0.27, -0.3, 0.2, -1, 0.6); setHand(S, 1, -0.5, -0.5 - 0.004 * q, 0.34, -0.3, 0.2, -1, 0.6);
  },
  /** Down on the right knee. */
  kneel(S, t, B, k, ph) {
    const breath = Math.sin(t * 1.6 + ph);
    S[PY] = (B.thigh + 0.034 * B.H - B.hipY) / B.H; S[PZ] = -0.015; S[PITCH] = 0.06; S[S_PITCH] = 0.1 + 0.012 * breath; S[YAW] = -0.06; S[H_PITCH] = 0.08; S[H_YAW] = 0.14 * Math.sin(t * 0.27 + ph) * k; S[BREATH] = 0.013 * breath; S[SHRUG] = 0.002 * breath;
    setFoot(S, 0, 0.065, 0.19, 0, 0, 0.1); setFoot(S, 1, -0.06, -0.21, 0, 1.2, -0.04);
    setHand(S, 0, 0.0, -0.6, 0.52, 0.1, -1, 0, 0.25); setHand(S, 1, 0.06, -0.86, 0.22, 0.6, -0.6, 0, 0.22);
  }
};
/** Postures that own no ground contact, so terrain never moves their feet. */
const AFLOAT = /* @__PURE__ */ Object.freeze({ float: 1 });

export function writePosture(S, name, t, B, intensity, phase) {
  S.fill(0);
  POSTURES[name](S, t, B, intensity, phase);
}

export function makePose() {
  return {
    pos: Array.from({ length: BONES }, () => new Vector3()), quat: Array.from({ length: BONES }, () => new Quaternion()),
    collar: [new Vector3(), new Vector3()], collarQuat: [new Quaternion(), new Quaternion()], footReach: [true, true], footError: [0, 0],
    shoulder: [new Vector3(), new Vector3()], rest: [new Vector3(), new Vector3()], socket: [new Vector3(), new Vector3()], grip: [new Vector3(), new Vector3()], gripQuat: [new Quaternion(), new Quaternion()],
    reachable: [true, true], curl: [0, 0], breath: 0, lookYaw: 0, lookPitch: 0
  };
}
/** Per-figure control state in figure-local space: held hand targets, gaze, placed feet and the ground under them. */
export function makeControl() {
  const hold = () => ({ weight: 0, curl: 1, point: new Vector3(), axis: new Vector3(), hasAxis: false, pole: new Vector3(), hasPole: false, quat: new Quaternion(), hasQuat: false });
  const foot = () => ({ weight: 0, point: new Vector3(), height: 0, pitch: 0, roll: 0 });
  return { hold: [hold(), hold()], look: new Vector3(), lookWeight: 0, turn: new Vector3(), turnWeight: 0, foot: [foot(), foot()], pelvis: 0, nudge: { yaw: 0, pitch: 0, roll: 0 } };
}

const UP = /* @__PURE__ */ new Vector3(0, 1, 0), FORWARD = /* @__PURE__ */ new Vector3(0, 0, 1), IDENTITY = /* @__PURE__ */ new Quaternion();
const _e = /* @__PURE__ */ new Euler(), _m = /* @__PURE__ */ new Matrix4(), _x = /* @__PURE__ */ new Vector3(), _y = /* @__PURE__ */ new Vector3(), _z = /* @__PURE__ */ new Vector3(), _v = /* @__PURE__ */ new Vector3();
const _t = /* @__PURE__ */ new Vector3(), _b = /* @__PURE__ */ new Vector3(), _pole = /* @__PURE__ */ new Vector3(), _palm = /* @__PURE__ */ new Vector3(), _f = /* @__PURE__ */ new Vector3(), _w = /* @__PURE__ */ new Vector3(), _w2 = /* @__PURE__ */ new Vector3();
const _q = /* @__PURE__ */ new Quaternion(), _q2 = /* @__PURE__ */ new Quaternion(), _headQ = /* @__PURE__ */ new Quaternion(), _goal = /* @__PURE__ */ new Vector3();
const _knee = [/* @__PURE__ */ new Vector3(), /* @__PURE__ */ new Vector3()];
const joint = { mid: /* @__PURE__ */ new Vector3(), end: /* @__PURE__ */ new Vector3(), hinge: /* @__PURE__ */ new Vector3(), reachable: true };

const turn = (q, pitch, yaw, roll) => q.setFromEuler(_e.set(pitch, yaw, roll, 'YXZ'));

const NEAR = 0.002; // metres: closer than this counts as reached

/** Analytical two-bone solve (law of cosines). `side` = 1 for elbows (bend behind), -1 for knees (bend ahead). */
function solveTwoBone(root, target, a, b, pole, side) {
  _t.subVectors(target, root);
  const d = _t.length();
  if (d > 1e-6) _t.multiplyScalar(1 / d); else _t.set(0, -1, 0);
  joint.reachable = d <= a + b + NEAR && d >= Math.abs(a - b) - NEAR;
  const dc = clamp(d, Math.abs(a - b) + 1e-5, (a + b) * 0.99995);
  _b.copy(pole).addScaledVector(_t, -pole.dot(_t));
  if (_b.lengthSq() < 1e-5) _b.copy(Math.abs(_t.z) < 0.9 ? FORWARD : UP).addScaledVector(_t, -(Math.abs(_t.z) < 0.9 ? _t.z : _t.y));
  _b.normalize();
  const cos = clamp((a * a + dc * dc - b * b) / (2 * a * dc), -1, 1), sin = Math.sqrt(1 - cos * cos);
  joint.mid.copy(root).addScaledVector(_t, a * cos).addScaledVector(_b, a * sin);
  joint.end.copy(root).addScaledVector(_t, dc);
  joint.hinge.crossVectors(_t, _b).multiplyScalar(side);
  return joint;
}

/** Frame whose -Y runs from `from` to `to`, with X kept on the hinge. */
function aim(q, from, to, hinge) {
  _y.subVectors(from, to).normalize();
  _z.crossVectors(hinge, _y).normalize();
  _x.crossVectors(_y, _z);
  return q.setFromRotationMatrix(_m.makeBasis(_x, _y, _z));
}

/** Hand frame along forearm direction `f`. An optional palm direction or grip axis sets the roll. */
function handFrame(q, f, hinge, m, palm) {
  _y.copy(f).negate();
  if (palm && palm.lengthSq() > 1e-6) {
    _x.copy(palm).addScaledVector(f, -palm.dot(f));
    if (_x.lengthSq() > 1e-5) _x.normalize().multiplyScalar(-m); else _x.copy(hinge);
  } else _x.copy(hinge);
  _z.crossVectors(_x, _y).normalize();
  _x.crossVectors(_y, _z);
  return q.setFromRotationMatrix(_m.makeBasis(_x, _y, _z));
}
function gripFrame(q, f, axis, prefer) {
  // Align the finger-curl axis with the rope or bar. The wrist contributes at most 50 degrees.
  _x.copy(axis);
  if (_x.dot(prefer) < 0) _x.negate();
  const along = _x.dot(f);
  _z.copy(_x).addScaledVector(f, -along);
  const across = _z.length();
  if (across > 1e-3) _z.multiplyScalar(1 / across);
  else _z.copy(prefer).addScaledVector(f, -prefer.dot(f)).normalize();
  const bend = clamp(Math.atan2(along, across), -0.87, 0.87);
  _z.multiplyScalar(Math.cos(bend)).addScaledVector(f, Math.sin(bend));
  _y.copy(f).addScaledVector(_z, -_z.dot(f)).normalize().negate();
  _x.crossVectors(_y, _z);
  return q.setFromRotationMatrix(_m.makeBasis(_x, _y, _z));
}

/** Centre of the closed fist, in hand space (wrist at the origin, fingers along -Y). */
const gripPoint = (B, m, out) => out.set(-m * 0.13 * B.hand, -0.52 * B.hand, 0);

/**
 * Solve the body, then let it give way: while a held point is out of arm range, the torso straightens and the pelvis
 * shifts towards it, within balance limits and on planted feet. Continuous, because the correction starts at zero.
 */
export function solvePose(B, S, P, control, fingers) {
  const x0 = S[PX], y0 = S[PY], z0 = S[PZ], pitch0 = S[PITCH];
  for (let pass = 0; ; pass++) {
    solveBody(B, S, P, control, fingers);
    if (!pass) for (let i = 0; i < 2; i++) P.rest[i].copy(P.socket[i]); // shoulders before the body gives way
    if (pass === 6) return P;
    let x = 0, y = 0, z = 0;
    for (let i = 0; i < 2; i++) {
      const { weight, point } = control.hold[i];
      if (weight <= 0 || P.reachable[i]) continue;
      x += (point.x - P.grip[i].x) * weight; y += (point.y - P.grip[i].y) * weight; z += (point.z - P.grip[i].z) * weight;
    }
    if (x * x + y * y + z * z < 1e-6) return P;
    const { PX: px, PY: py, PZ: pz } = SHIFT, c = Math.cos(S[YAW]), s = Math.sin(S[YAW]), k = 0.6 / B.H;
    S[PITCH] = clamp(S[PITCH] + (1.7 / B.H) * ((z * c + x * s) * Math.cos(S[PITCH]) - y * Math.sin(S[PITCH])), pitch0 - 0.15, pitch0 + 0.4);
    S[PX] = clamp(S[PX] + x * k, x0 - px, x0 + px); S[PY] = clamp(S[PY] + y * k, y0 - py, y0 + py); S[PZ] = clamp(S[PZ] + z * k, z0 - pz, z0 + pz);
  }
}
const SHIFT = /* @__PURE__ */ Object.freeze({ PX: 0.05, PY: 0.08, PZ: 0.1 });

function solveBody(B, S, P, control, fingers) {
  const { pos, quat } = P, H = B.H;
  // Feet first: they own the ground contact. A pitched foot rolls around its toe or heel edge, never through the floor.
  for (let i = 0; i < 2; i++) {
    const o = FOOT + i * 5, foot = control.foot[i], pitch = S[o + 3] + foot.pitch, yaw = S[o + 4], edge = (S[o + 3] > 0 ? 0.094 : -0.038) * H, at = LEG + 3 * i + 2;
    turn(quat[at], pitch, yaw, foot.roll + ((i ? -S[FOOT_ROLL + 1] : S[FOOT_ROLL]) || 0)); // pre-1.5.2 arrays have 40 channels
    pos[at].set(S[o] * H + Math.sin(yaw) * edge, S[o + 2] * H + foot.height - foot.pitch * edge, S[o + 1] * H + Math.cos(yaw) * edge)
      .sub(_v.set(0, -B.ankleY, edge).applyQuaternion(quat[at]));
    if (foot.weight > 0) pos[at].lerp(_v.set(0, B.ankleY, 0).applyQuaternion(quat[at]).add(foot.point), foot.weight);
  }
  // Pelvis: lowered until both ankles are within leg length.
  const hips = pos[HIPS].set(S[PX] * H, B.hipY + S[PY] * H + control.pelvis, S[PZ] * H);
  turn(quat[HIPS], S[PITCH], S[YAW], S[ROLL]);
  const leg = (B.thigh + B.shin) * 0.999;
  let drop = 0;
  for (let i = 0; i < 2; i++) {
    _v.set(i ? -B.hipX : B.hipX, 0, 0).applyQuaternion(quat[HIPS]).add(hips);
    const ankle = pos[LEG + 3 * i + 2], flat2 = (_v.x - ankle.x) ** 2 + (_v.z - ankle.z) ** 2;
    drop = Math.max(drop, _v.y - ankle.y - Math.sqrt(Math.max(0, leg * leg - flat2)));
  }
  hips.y -= Math.min(drop, 0.34 * H);
  for (let i = 0; i < 2; i++) {
    const at = LEG + 3 * i, m = i ? -1 : 1, yaw = lerp(S[YAW], S[FOOT + i * 5 + 4], 0.6);
    pos[at].set(m * B.hipX, 0, 0).applyQuaternion(quat[HIPS]).add(hips);
    _pole.set(Math.sin(yaw) + m * 0.06, 0.12, Math.cos(yaw));
    solveTwoBone(pos[at], pos[at + 2], B.thigh, B.shin, _pole, -1);
    pos[at + 1].copy(joint.mid);
    P.footReach[i] = joint.reachable; P.footError[i] = joint.reachable ? 0 : joint.end.distanceTo(pos[at + 2]);
    if (!joint.reachable) pos[at + 2].copy(joint.end); // the shin never stretches
    _knee[i].copy(joint.hinge);
    aim(quat[at], pos[at], pos[at + 1], _knee[i]);
    aim(quat[at + 1], pos[at + 1], pos[at + 2], _knee[i]);
  }
  // Spine
  let twist = S[S_YAW], bend = S[S_PITCH] + B.stoop;
  if (control.turnWeight > 0) { // the upper body joins a long look
    _v.copy(control.turn).sub(hips);
    twist += clamp(wrapAngle(Math.atan2(_v.x, _v.z) - S[YAW] - twist), -1.3, 1.3) * control.turnWeight;
    bend += clamp(-Math.atan2(_v.y - 0.3 * H, Math.hypot(_v.x, _v.z)), -0.5, 0.5) * 0.35 * control.turnWeight;
  }
  const chestYaw = S[YAW] + twist;
  turn(_q, bend * 0.4, twist * 0.5, S[S_ROLL] * 0.5);
  pos[SPINE].set(0, B.spineY - B.hipY, 0).applyQuaternion(quat[HIPS]).add(hips);
  quat[SPINE].copy(quat[HIPS]).multiply(_q);
  turn(_q, bend * 0.6, twist * 0.5, S[S_ROLL] * 0.5);
  pos[CHEST].set(0, B.chestY - B.spineY, 0).applyQuaternion(quat[SPINE]).add(pos[SPINE]);
  quat[CHEST].copy(quat[SPINE]).multiply(_q);
  pos[NECK].set(0, B.neckY - B.chestY, 0).applyQuaternion(quat[CHEST]).add(pos[CHEST]);
  P.breath = S[BREATH];
  // Head: the gaze is level by default and independent of torso lean, like a real vestibular reflex.
  let yaw = chestYaw * 0.35 + S[H_YAW], pitch = S[H_PITCH] + B.stoop * 0.15;
  if (control.lookWeight > 0) {
    _v.copy(control.look).sub(pos[NECK]); _v.y -= B.skullY - B.neckY + 0.28 * B.head;
    const toYaw = chestYaw + clamp(wrapAngle(Math.atan2(_v.x, _v.z) - chestYaw), -1.2, 1.2);
    const toPitch = clamp(-Math.atan2(_v.y, Math.hypot(_v.x, _v.z)), -0.7, 0.6);
    yaw = lerp(yaw, toYaw, control.lookWeight); pitch = lerp(pitch, toPitch, control.lookWeight);
  }
  P.lookYaw = yaw; P.lookPitch = pitch;
  // Gestures of an outer controller (nod, shake, flinch) ride on top of the gaze; the eyes, aimed from this head, hold their target.
  const nudge = control.nudge;
  turn(_headQ, pitch + nudge.pitch, yaw + nudge.yaw, S[H_ROLL] + nudge.roll);
  quat[HEAD].copy(_headQ);
  quat[NECK].copy(quat[CHEST]).slerp(_headQ, 0.5);
  pos[HEAD].set(0, B.skullY - B.neckY, 0).applyQuaternion(quat[NECK]).add(pos[NECK]);
  // Arms
  const reach = B.upper + B.fore, cy = Math.cos(chestYaw), sy = Math.sin(chestYaw);
  const toChest = (v, x, y, z) => v.set(x * cy + z * sy, y, z * cy - x * sy);
  for (let i = 0; i < 2; i++) {
    const m = i ? -1 : 1, at = ARM + 6 * i, o = HANDS + 8 * i, hold = control.hold[i], w = hold.weight;
    const shoulder = P.shoulder[i].set(m * B.shoulderX, B.shoulderY - B.chestY + S[SHRUG] * H, 0).applyQuaternion(quat[CHEST]).add(pos[CHEST]);
    P.socket[i].copy(shoulder);
    toChest(_pole, m * 0.35, -0.7, -0.62);
    toChest(_w, m * S[o] * reach, S[o + 1] * reach, S[o + 2] * reach).add(shoulder);
    // The collarbone lifts and swings with the arm, so a raised hand never pulls a square shoulder along.
    _goal.copy(_w); if (w > 0) _goal.lerp(hold.point, w);
    _goal.sub(shoulder); const far = Math.max(_goal.length(), reach * 0.6), up = _goal.y / far, ahead = (_goal.x * sy + _goal.z * cy) / far;
    const lift = 0.4 * smooth(-0.35, 1, up) ** 1.4 + S[SHRUG] * 9, swing = 0.2 * clamp(ahead, -0.6, 1) * smooth(-0.9, 0, up);
    P.collarQuat[i].copy(quat[CHEST]).multiply(turn(_q, 0, -m * swing, m * lift));
    P.collar[i].set(m * 0.018 * H, B.shoulderY - B.chestY + 0.012 * H, 0.004 * H).applyQuaternion(quat[CHEST]).add(pos[CHEST]);
    shoulder.set(m * (B.shoulderX - 0.018 * H), -0.012 * H, -0.004 * H).applyQuaternion(P.collarQuat[i]).add(P.collar[i]);
    toChest(_w, m * S[o] * reach, S[o + 1] * reach, S[o + 2] * reach).add(shoulder);
    const handQ = quat[at + 2];
    if (w < 1) {
      solveTwoBone(shoulder, _w, B.upper, B.fore, _pole, 1);
      _f.subVectors(joint.end, joint.mid).normalize();
      toChest(_palm, -m * S[o + 3], S[o + 4], S[o + 5]);
      handFrame(handQ, _f, joint.hinge, m, _palm);
      if (S[o + 7] > 0) handQ.slerp(gripFrame(_q2, _f, toChest(_v, 0, 0, 1), toChest(_goal, -m * 0.6, 0.7, 0.4)), S[o + 7]);
    }
    let reachable = joint.reachable;
    if (w > 0) {
      if (hold.hasPole) _pole.copy(hold.pole);
      _f.subVectors(hold.point, shoulder).normalize();
      joint.hinge.set(cy, 0, -sy);
      // The wrist sits one grip offset away from the target. The last pass uses a fixed hand frame, so it is exact.
      for (let pass = 0; pass < 3; pass++) {
        if (hold.hasQuat) _q.copy(hold.quat); else if (hold.hasAxis) gripFrame(_q, _f, hold.axis, toChest(_goal, -m * 0.6, 0.7, 0.4)); else handFrame(_q, _f, joint.hinge, m, null);
        _w2.copy(hold.point).sub(gripPoint(B, m, _v).applyQuaternion(_q));
        solveTwoBone(shoulder, _w2, B.upper, B.fore, _pole, 1);
        _f.subVectors(joint.end, joint.mid).normalize();
      }
      reachable = joint.reachable;
      if (w < 1) { _w.lerp(_w2, w); handQ.slerp(_q, w); solveTwoBone(shoulder, _w, B.upper, B.fore, _pole, 1); } else handQ.copy(_q);
    }
    P.reachable[i] = reachable;
    pos[at].copy(shoulder); pos[at + 1].copy(joint.mid); pos[at + 2].copy(joint.end);
    _w2.copy(joint.hinge);
    aim(quat[at], shoulder, joint.mid, _w2);
    aim(quat[at + 1], pos[at + 1], pos[at + 2], _w2);
    gripPoint(B, m, P.grip[i]).applyQuaternion(handQ).add(pos[at + 2]);
    P.gripQuat[i].copy(handQ);
    const curl = P.curl[i] = lerp(S[o + 6], hold.curl, w);
    if (!fingers) continue;
    pos[at + 3].set(0, -0.49 * B.hand, 0).applyQuaternion(handQ).add(pos[at + 2]);
    quat[at + 3].copy(handQ).multiply(_q.setFromAxisAngle(FORWARD, -m * 1.3 * curl));
    pos[at + 4].set(0, -0.2 * B.hand, 0).applyQuaternion(quat[at + 3]).add(pos[at + 3]);
    quat[at + 4].copy(quat[at + 3]).multiply(_q.setFromAxisAngle(FORWARD, -m * 1.45 * curl));
    pos[at + 5].set(-m * 0.03 * B.hand, -0.1 * B.hand, 0.12 * B.hand).applyQuaternion(handQ).add(pos[at + 2]);
    _v.set(-m * 0.11, -0.42, 0.24).normalize(); _goal.set(-m * 0.34, -0.38, 0.03).normalize();
    quat[at + 5].copy(handQ).multiply(_q.setFromUnitVectors(_v, _goal).slerp(IDENTITY, 1 - curl));
  }
  return P;
}

export function bindPositions(B) {
  const at = Array.from({ length: BONES }, () => new Vector3());
  at[HIPS].y = B.hipY; at[SPINE].y = B.spineY; at[CHEST].y = B.chestY; at[NECK].y = B.neckY; at[HEAD].y = B.skullY;
  for (let i = 0; i < 2; i++) {
    const m = i ? -1 : 1, a = ARM + 6 * i, l = LEG + 3 * i, x = m * B.shoulderX, wrist = B.shoulderY - B.upper - B.fore;
    at[a].set(x, B.shoulderY, 0); at[a + 1].set(x, B.shoulderY - B.upper, 0); at[a + 2].set(x, wrist, 0);
    at[a + 3].set(x, wrist - 0.49 * B.hand, 0); at[a + 4].set(x, wrist - 0.69 * B.hand, 0);
    at[a + 5].set(x - m * 0.03 * B.hand, wrist - 0.1 * B.hand, 0.12 * B.hand);
    at[l].set(m * B.hipX, B.hipY, 0); at[l + 1].set(m * B.hipX, B.kneeY, 0); at[l + 2].set(m * B.hipX, B.ankleY, 0);
  }
  return at;
}

// Sculpting. One HIGH sculpt per part; MID and LOW are strides over the same vertices (see person-lod.js).

const OUTFITS = /* @__PURE__ */ Object.freeze({
  coat: { hem: 0.345, flare: [0.126, 0.1], thick: 0.005, boots: true },
  tunic: { hem: 0.425, flare: [0.122, 0.094], thick: 0.002, boots: false },
  poncho: { hem: 0.475, flare: [0.1, 0.078], thick: 0, boots: true },
  casual: { hem: 0.492, flare: [0.1, 0.073], thick: 0.003, boots: false }
});

/** Landmark-driven torso silhouette shared by the garment, its buttons, belt and the crowd. The shoulders slope from the neck. */
function torsoShape(B, outfit) {
  const { hem, flare, thick } = OUTFITS[outfit], { H, girth: G } = B, hemY = (hem / 0.525) * B.hipY, waist = lerp(B.hipY, B.shoulderY, 0.33);
  const wide = B.shoulderX / (SHOULDER * H), T = thick * H, S = B.shoulderY;
  const at = track([
    [hemY, flare[0] * G + T, flare[1] * G + T, 0],
    [Math.max(hemY + 0.012 * H, B.hipY + 0.004 * H), 0.099 * G + T, 0.073 * G + T, -0.003 * H],
    [waist, 0.083 * G + T, 0.059 * G + T, 0],
    [lerp(B.hipY, S, 0.72), 0.0985 * G + T, 0.069 * G + T, 0.003 * H],
    [S - 0.03 * H, 0.1075 * H * wide + T * 0.5, 0.0615 * G + T, 0.001 * H],
    [S - 0.01 * H, 0.1035 * H * wide + T * 0.5, 0.055 * G + T, 0],
    [S + 0.004 * H, 0.0925 * H * wide + T * 0.5, 0.05 * G + T, -0.001 * H],
    [S + 0.015 * H, 0.077 * H * wide + T * 0.4, 0.046 * G + T, -0.003 * H],
    [S + 0.025 * H, 0.06 * H * wide + T * 0.3, 0.0425 * G + T * 0.5, -0.005 * H],
    [B.neckY + 0.002 * H, 0.0415 * H, 0.0405 * H, -0.006 * H]
  ]);
  return { at, hemY, waist, T };
}

/** Torso skinning: pelvis to chest, the skirt to both legs and the shoulder line to the collarbones. */
function torsoWeights(w, B, p) {
  const { H } = B, y = p.y, ax = Math.abs(p.x), side = p.x > 0 ? 0 : 1;
  const spine = smooth(B.hipY + 0.02 * H, B.spineY + 0.02 * H, y), chest = smooth(B.spineY, B.chestY + 0.02 * H, y);
  const skirt = 0.94 * smooth(B.hipY + 0.045 * H, B.hipY - 0.05 * H, y), left = smooth(-0.045 * H, 0.045 * H, p.x);
  const collar = chest * 0.92 * smooth(0.028 * H, 0.088 * H, ax) * smooth(B.shoulderY - 0.075 * H, B.shoulderY - 0.012 * H, y);
  w.add(HIPS, (1 - spine) * (1 - skirt)).add(SPINE, spine * (1 - chest)).add(CHEST, spine * chest - collar).add(CLAVICLE + side, collar).add(LEG, skirt * left).add(LEG + 3, skirt * (1 - left));
}

const FRONT = 0.45; // packs torso columns towards the front
const frontAngle = u => TAU * u - FRONT * Math.sin(TAU * u);
/** Rows of `ys` that lie on a colour edge. Every level keeps them. */
const edgeRows = (ys, edges, gap, from = 0) => { const out = []; ys.forEach((y, j) => { if (edges.some(e => Math.abs(y - e) < gap * 1.5)) out.push(j + from); }); return out; };

function sculptGarment(sc, B, look) {
  const { H } = B, { outfit, color, accent, trousers, rnd } = look, shape = torsoShape(B, outfit), weigh = (w, p) => torsoWeights(w, B, p), gap = 0.0004 * H, C = 72;
  const a1 = rnd() * TAU, a2 = rnd() * TAU;
  const fold = (a, y) => {
    const drape = smooth(shape.waist, shape.hemY, y) * smooth(0, 0.06 * H, B.hipY + 0.03 * H - shape.hemY);
    return H * (drape * 0.0056 * (Math.sin(5 * a + a1) + 0.55 * Math.sin(9 * a + a2 + (y / H) * 9)) +
      0.0021 * bell(y - shape.waist, 0.035 * H) * Math.sin((y / H) * 190 + 2.2 * Math.sin(a * 2 + a1)) +
      0.0013 * Math.sin(3 * a + a2) * smooth(B.shoulderY, B.chestY, y));
  };
  const top = B.neckY + 0.002 * H, trim = outfit === 'tunic' ? [shape.hemY + 0.006 * H, shape.hemY + 0.022 * H] : outfit === 'casual' ? [shape.hemY + 0.018 * H, B.chestY + 0.012 * H, B.chestY + 0.046 * H] : [];
  const ys = LodSculpt.heights(top, shape.hemY, 36, trim, gap), rows = [[B.neckY - 0.012 * H, 0.033 * H, 0.034 * H, 0, -0.006 * H], [B.neckY + 0.014 * H, 0.0355 * H, 0.0365 * H, 0, -0.006 * H], [B.neckY + 0.015 * H, 0.0405 * H, 0.041 * H, 0, -0.006 * H]];
  for (const y of ys) { const r = shape.at(y); rows.push([y, r[0], r[1], 0, r[2]]); }
  const end = rows[rows.length - 1];
  rows.push([end[0] + 0.001 * H, end[1] - 0.005 * H, end[2] - 0.005 * H, 0, end[4]], [end[0] + 0.05 * H, end[1] * 0.84, end[2] * 0.84, 0, end[4]]);
  const inside = rows.length - 2, belt = outfit === 'tunic' ? shape.waist - 0.004 * H : null;
  // One angle table: the fold is needed for the shape and again for its shading.
  const angles = Array.from({ length: C + 1 }, (_, i) => wrapAngle(frontAngle(i / C)));
  sc.loft(rows, C, {
    front: FRONT, square: 0.94, step: [3, 3, 6, 6], hold: [2, 3, inside - 1, ...edgeRows(ys, trim, gap, 3)],
    relief: (a, y, j) => (j > 2 && j <= inside ? fold(a, y) : 0) + (outfit === 'coat' && j > 2 && j < inside ? 0.0026 * H * smooth(0.02, 0.07, wrapAngle(a)) * smooth(0.6, 0.45, wrapAngle(a)) : 0),
    weigh,
    paint: (c, p, u, j) => {
      if (j >= inside) return tone(c, color, j > inside ? 0.22 : 0.6);
      const a = angles[Math.round(u * C)], hemward = p.y - shape.hemY;
      let k = 1 - 0.3 * bell(p.y - B.neckY, 0.016 * H) - 0.2 * smooth(0.084 * H, 0.108 * H, Math.abs(p.x)) * bell(p.y - (B.shoulderY - 0.06 * H), 0.05 * H);
      k *= 1 + 5 * (fold(a, p.y) / H);
      if (outfit === 'coat') k *= 1 - 0.45 * bell(a - 0.035, 0.03);
      if (outfit === 'tunic' && hemward < 0.022 * H && hemward > 0.006 * H) return tone(c, accent, k);
      if (outfit === 'casual') {
        if (hemward < 0.018 * H) return tone(c, color, 0.74 * k);
        const s = (p.y - B.chestY) / H;
        if (s > 0.012 && s < 0.046) return tone(c, accent, k);
      }
      tone(c, color, k);
    }
  });
  // Hip volume under the hem, so the space between the legs never opens up.
  const pelvis = [[B.hipY + 0.05 * H, 0.076 * B.girth, 0.052 * B.girth], [B.hipY, 0.084 * B.girth, 0.058 * B.girth], [B.hipY - 0.028 * H, 0.074 * B.girth, 0.052 * B.girth], [B.hipY - 0.046 * H, 0.036 * B.girth, 0.036 * B.girth], [B.hipY - 0.051 * H, 0, 0]];
  sc.loft(pelvis, 24, { step: [2, 1, 4, 2], paint: c => tone(c, trousers, 1.05), weigh: (w, p) => { const s = 0.35 * smooth(B.hipY, B.hipY - 0.06 * H, p.y), l = smooth(-0.04 * H, 0.04 * H, p.x); w.add(HIPS, 1 - s).add(LEG, s * l).add(LEG + 3, s * (1 - l)); } });
  if (belt !== null) {
    const r = shape.at(belt);
    sc.loft([[belt + 0.013 * H, r[0] - 0.004 * H, r[1] - 0.004 * H], [belt + 0.012 * H, r[0] + 0.005 * H, r[1] + 0.005 * H], [belt - 0.012 * H, r[0] + 0.006 * H, r[1] + 0.006 * H], [belt - 0.013 * H, r[0] - 0.004 * H, r[1] - 0.004 * H]], C, { front: FRONT, square: 0.94, step: [3, 1, 6, 1], relief: a => fold(a, belt), paint: c => tone(c, accent, 0.72), weigh });
  }
  if (outfit === 'coat' || outfit === 'poncho') { // soft scarf roll that closes the neck line
    const R = 0.045 * H, r = 0.0135 * H;
    sc.grid(48, 13, (u, j, p) => {
      const a = TAU * u, b = (TAU * j) / 12, wr = r * (1 + 0.16 * Math.sin(a * 5 + a1 + b) + 0.08 * Math.sin(a * 9 + b * 2)), d = R + wr * Math.cos(b) * 0.95;
      p.set(Math.sin(a) * d, B.neckY + 0.001 * H + wr * 1.3 * Math.sin(b) - 0.012 * H * Math.cos(a), Math.cos(a) * d * 1.02 - 0.002 * H);
    }, { step: [2, 2, 4, 4], paint: (c, p, u, j) => tone(c, accent, 0.86 + 0.16 * Math.sin((TAU * j) / 12)), weigh: w => w.add(CHEST, 0.75).add(NECK, 0.25) });
  }
  if (outfit === 'coat') for (let k = 0; k < 6; k++) {
    const y = lerp(B.shoulderY - 0.035 * H, B.hipY - 0.05 * H, k / 5), r = shape.at(y), a = 0.2, c = new Vector3(spow(Math.sin(a), 0.94) * r[0], y, Math.cos(a) * r[1] + r[2] + fold(a, y) + 0.0028 * H);
    sc.ball(c, 0.0062 * H, 0.0062 * H, 0.0026 * H, 10, 5, { tiers: 1, paint: t => tone(t, accent, 0.7), weigh });
  }
  if (outfit === 'poncho') {
    const R = track([
      [(0.5 / 0.525) * B.hipY, 0.186, 0.142], [B.hipY + 0.1 * H, 0.17, 0.118], [B.shoulderY - 0.05 * H, 0.148, 0.087], [B.shoulderY, 0.125, 0.066], [B.shoulderY + 0.015 * H, 0.098, 0.055], [B.shoulderY + 0.027 * H, 0.066, 0.047], [B.neckY + 0.004 * H, 0.042, 0.042]
    ]);
    const hem = (0.5 / 0.525) * B.hipY, edges = [0.03, 0.052, 0.062, 0.07].map(e => hem + e * H), py = LodSculpt.heights(B.neckY + 0.004 * H, hem, 30, edges, gap), M = py.length, list = [];
    for (const y of py) { const r = R(y); list.push([y, r[0] * H, r[1] * B.girth]); }
    const e = list[M - 1]; list.push([e[0] + 0.001 * H, e[1] - 0.006 * H, e[2] - 0.006 * H], [e[0] + 0.07 * H, e[1] * 0.86, e[2] * 0.8]);
    const relief = (a, y, j) => (j > M ? 0 : H * 0.0085 * smooth(B.shoulderY, hem, y) * (Math.sin(7 * a + a1) + 0.5 * Math.sin(12 * a + a2)));
    sc.grid(C, list.length, (u, j, p) => {
      const [y, rx, rz] = list[j], a = TAU * u, r = relief(a, y, j), s = Math.sin(a), c = Math.cos(a), drop = smooth(B.shoulderY, hem, y) * 0.05 * H * (1 - Math.abs(s));
      p.set(s * (rx + r), y - drop, c * (rz + r) - 0.004 * H * smooth(B.shoulderY - 0.05 * H, B.neckY, y));
    }, {
      step: [3, 3, 6, 6], hold: [M - 1, ...edgeRows(py, edges, gap)],
      paint: (c, p, u, j) => {
        const d = j < M ? (py[j] - hem) / H : 0, k = 1 + (7 * relief(TAU * u, p.y, j)) / H;
        if (j >= M) return tone(c, color, j > M ? 0.2 : 0.6);
        tone(c, (d > 0.03 && d < 0.052) || (d > 0.062 && d < 0.07) ? accent : color, k);
      },
      weigh: (w, p) => {
        const side = p.x > 0 ? 0 : 1, ax = Math.abs(p.x), s = 0.58 * smooth(0.03 * H, 0.17 * H, ax) * smooth(B.shoulderY + 0.02 * H, B.shoulderY - 0.06 * H, p.y), k = (1 - s) * 0.85 * smooth(0.03 * H, 0.1 * H, ax) * smooth(B.shoulderY - 0.1 * H, B.shoulderY - 0.02 * H, p.y);
        w.add(CHEST, 1 - s - k).add(CLAVICLE + side, k).add(ARM + 6 * side, s);
      }
    });
  }
  for (let i = 0; i < 2; i++) { sculptSleeve(sc, B, look, i); sculptTrouser(sc, B, look, i); }
}

function sculptSleeve(sc, B, { color, accent, outfit, rnd }, i) {
  const { H, limb: L } = B, m = i ? -1 : 1, peak = B.shoulderY + 0.001 * H, top = B.shoulderY - 0.036 * H, elbow = B.shoulderY - B.upper, wrist = elbow - B.fore, T = OUTFITS[outfit].thick * 0.45 * H, ph = rnd() * TAU;
  const x = m * B.shoulderX, cuff = wrist + 0.004 * H, R = 0.0322 * L + T, rows = [], gap = 0.0004 * H;
  const r = track([[cuff, 0.0188 * L + T], [lerp(elbow, wrist, 0.45), 0.0245 * L + T], [elbow, 0.0262 * L + T], [lerp(top, elbow, 0.5), 0.0298 * L + T], [top, R]]);
  // The deltoid is a long, low dome whose crown leans in under the slope of the shoulder, so no corner stands above it.
  for (let k = 0; k < 7; k++) { const a = (k / 7) * Math.PI * 0.5, c = Math.cos(a), s = Math.sin(a); rows.push([lerp(top, peak, c), R * s ** 0.8, R * s ** 0.8 * 1.04, x - m * 0.024 * H * c ** 1.6, -0.002 * H * c]); }
  const edges = outfit === 'tunic' ? [cuff + 0.02 * H] : outfit === 'casual' ? [cuff + 0.016 * H] : [], ys = LodSculpt.heights(top, cuff, 20, edges, gap);
  for (const y of ys) { const w = r(y)[0]; rows.push([y, w, w * 1.04, x, 0]); }
  const out = rows.length, w = rows[out - 1][1];
  rows.push([cuff + 0.0005 * H, w - 0.0035 * H, w - 0.0035 * H, x, 0], [cuff + 0.03 * H, w * 0.72, w * 0.72, x, 0]);
  const rise = (a, y, j) => (j > 6 && j < out ? H * (0.0017 * bell(y - elbow, 0.042 * H) * Math.sin((y / H) * 230 + Math.sin(a + ph) * 2) + 0.0009 * Math.sin(3 * a + (y / H) * 40 + ph) + 0.001 * bell(y - cuff, 0.03 * H) * Math.sin((y / H) * 330 + ph + Math.sin(a * 2))) : 0);
  sc.loft(rows, 20, {
    step: [2, 4, 4, 9], hold: [7, out - 1, ...edgeRows(ys, edges, gap, 7)], relief: rise,
    paint: (c, p, u, j) => {
      if (j >= out) return tone(c, color, j > out ? 0.2 : 0.55);
      if (outfit === 'tunic' && p.y < cuff + 0.02 * H) return tone(c, accent);
      if (outfit === 'casual' && p.y < cuff + 0.016 * H) return tone(c, color, 0.74);
      tone(c, color, (1 - 0.12 * bell(p.y - elbow, 0.02 * H)) * (1 + 9 * rise(TAU * u, p.y, j) / H));
    },
    weigh: (w, p, u, j) => { const f = smooth(elbow + 0.032 * H, elbow - 0.032 * H, p.y), k = 0.5 * smooth(top - 0.01 * H, peak, p.y) * smooth(0.01 * H, -0.024 * H, m * (p.x - x)); w.add(CLAVICLE + i, k).add(ARM + 6 * i, (1 - f) * (1 - k)).add(ARM + 6 * i + 1, f); }
  });
}

function sculptTrouser(sc, B, { trousers, outfit, rnd }, i) {
  const { H, limb: L } = B, m = i ? -1 : 1, x = m * B.hipX, ph = rnd() * TAU, boots = OUTFITS[outfit].boots;
  const end = boots ? B.ankleY + 0.1 * H : B.ankleY + 0.004 * H;
  const r = track([[B.ankleY, boots ? 0.026 * L : 0.0305 * L], [lerp(B.kneeY, B.ankleY, 0.35), 0.0345 * L], [B.kneeY, 0.0355 * L], [lerp(B.hipY, B.kneeY, 0.45), 0.0425 * L], [B.hipY - 0.02 * H, 0.0415 * L], [B.hipY + 0.03 * H, 0.033 * L]]);
  const rows = [], N = 22, at = (y, rr) => [y, rr, rr * 1.06, x, 0.004 * H * bell(y - B.kneeY, 0.08 * H) - 0.004 * H * bell(y - lerp(B.kneeY, B.ankleY, 0.4), 0.06 * H)];
  for (let k = 0; k <= N; k++) { const y = lerp(B.hipY + 0.03 * H, end, k / N); rows.push(at(y, r(y)[0])); }
  const out = rows.length; rows.push(at(end + 0.001 * H, rows[out - 1][1] * 0.86), at(end + 0.03 * H, rows[out - 1][1] * 0.7));
  const rise = (a, y, j) => (j < out ? H * (0.0016 * bell(y - B.kneeY, 0.05 * H) * Math.sin((y / H) * 190 + 2 * Math.sin(a + ph)) + 0.0021 * bell(y - end, 0.04 * H) * Math.sin((y / H) * 260 + Math.sin(a * 2 + ph)) + 0.0007 * Math.sin(2 * a + (y / H) * 22 + ph)) : 0);
  sc.loft(rows, 20, {
    step: [2, 4, 4, 11], hold: [out - 1], relief: rise,
    paint: (c, p, u, j) => tone(c, trousers, j >= out ? 0.25 : (1 - 0.2 * smooth(B.hipY - 0.08 * H, B.hipY, p.y)) * (1 + 9 * rise(TAU * u, p.y, j) / H)),
    weigh: (w, p) => { const k = smooth(B.kneeY + 0.04 * H, B.kneeY - 0.04 * H, p.y), h = 0.7 * smooth(B.hipY - 0.03 * H, B.hipY + 0.03 * H, p.y); w.add(HIPS, h).add(LEG + 3 * i, (1 - k) * (1 - h)).add(LEG + 3 * i + 1, k * (1 - h)); }
  });
}

/** Shoe with a flat sole, upright welt, toe spring and an instep that rises into the ankle. */
function sculptShoe(sc, B, { leather, sole, boots }, i, centred = false) {
  const { H, limb: L } = B, x = centred ? 0 : (i ? -1 : 1) * B.hipX, back = -0.046 * H, tip = 0.106 * H, N = 17;
  const wide = track([[0, 0.019], [0.14, 0.0255], [0.42, 0.0245], [0.7, 0.0325], [0.9, 0.0265], [1, 0.016]]);
  const tall = track([[0, 0.034], [0.12, 0.054], [0.36, 0.056], [0.6, 0.036], [0.85, 0.023], [1, 0.013]]);
  const welt = 0.0095 * H, ring = [];
  for (let j = 0; j < N + 2; j++) { const k = clamp((j - 1) / (N - 1), 0, 1), s = 0.5 - 0.5 * Math.cos(Math.PI * k), cap = j === 0 || j === N + 1 ? 0 : 1; ring.push({ s, cap, w: wide(s)[0] * L * cap, h: Math.max(welt * 1.2, tall(s)[0] * H) * (cap || 0.6), spring: 0.0055 * H * smooth(0.82, 1, s) }); }
  sc.grid(20, N + 2, (u, j, p) => {
    const { s, cap, w, h, spring } = ring[j], a = TAU * u, c = Math.cos(a), n = Math.sin(a);
    const y = n >= 0 ? welt + (h - welt) * n ** 0.85 : welt * (1 - Math.min(1, -n * 3.2));
    p.set(x + spow(c, 0.7) * w * (n < 0 ? 1.07 : 1), y + spring, lerp(back, tip, s) + (cap ? 0 : j ? 0.003 * H : -0.003 * H));
  }, {
    step: [2, 3, 4, 6], hold: [1, N], bone: LEG + 3 * i + 2,
    paint: (c, p) => (p.y < welt * 1.02 + 0.0055 * H * smooth(0.07 * H, tip, p.z) ? tone(c, sole, 1, PART.MATTE) : tone(c, leather, (0.86 + 0.25 * smooth(0.02 * H, 0.05 * H, p.y)) * (1 - 0.3 * bell(p.z - 0.062 * H, 0.0022 * H) * smooth(0.02 * H, 0.028 * H, p.y)), PART.MATTE))
  });
  if (centred && !boots) return;
  const top = boots ? B.ankleY + 0.135 * H : B.ankleY + 0.022 * H, r = boots ? 0.0395 * L : 0.0285 * L;
  sc.loft([[0.034 * H, 0.0235 * L, 0.029 * L, x, -0.008 * H], [B.ankleY + 0.004 * H, 0.0245 * L, 0.0285 * L, x, -0.006 * H], [lerp(B.ankleY, top, 0.5), boots ? 0.032 * L : 0.025 * L, boots ? 0.035 * L : 0.028 * L, x, -0.004 * H], [top, r, r * 1.05, x, -0.002 * H], [top + 0.0015 * H, r - 0.003 * H, r, x, -0.002 * H], [top - 0.03 * H, r * 0.8, r * 0.8, x, 0]], 20, {
    step: [2, 1, 4, 2], hold: [3], paint: (c, p, u, j) => tone(c, leather, j > 3 ? 0.5 : 0.95, PART.MATTE),
    weigh: (w, p) => { const s = smooth(B.ankleY - 0.004 * H, B.ankleY + 0.035 * H, p.y); w.add(LEG + 3 * i + 2, 1 - s).add(LEG + 3 * i + 1, s); }
  });
}

/** Fingers as [offset across the palm, length], index to little finger, in hand lengths. */
export const DIGITS = /* @__PURE__ */ Object.freeze([[0.165, 0.4], [0.056, 0.45], [-0.054, 0.42], [-0.158, 0.33]]);

/**
 * Hand with palm, four jointed fingers, thumb, knuckles and nails. `fine` is the close-up version of makeHands.
 * `bones(k, joint)` maps finger k (0..3, 4 is the thumb) and joint 0..2 to a bone; the body rig shares three bones.
 * `pivots` receives the joint positions: three per finger, two for the thumb.
 */
export function sculptHand(sc, B, { skin }, i, { curl = 0.06, twoSided = false, fine = false, bones = null, pivots = null } = {}) {
  const m = i ? -1 : 1, h = B.hand, x = m * B.shoulderX, y0 = B.shoulderY - B.upper - B.fore, at = ARM + 6 * i, warm = new Color(skin.r * 1.02, skin.g * 0.76, skin.b * 0.7), nail = new Color(Math.min(1, skin.r * 1.06 + 0.03), skin.g * 0.86 + 0.03, skin.b * 0.84 + 0.03);
  const spot = (a, b, c) => new Vector3(x - m * a * h, y0 + b * h, c * h), wristBone = bones ? bones(-1, 0) : at + 1, palmBone = bones ? bones(-1, 1) : at + 2;
  const joint = bones ?? ((k, j) => (k === 4 ? at + 5 : j ? at + 4 : at + 3)), part = PART.LID;
  const palm = [[0.24, 0.135, 0.15], [0.1, 0.122, 0.145], [0, 0.104, 0.142], [-0.06, 0.1, 0.155], [-0.12, 0.1, 0.175], [-0.2, 0.099, 0.2], [-0.3, 0.092, 0.22], [-0.38, 0.087, 0.228], [-0.44, 0.078, 0.23], [-0.5, 0.062, 0.222], [-0.54, 0.035, 0.2], [-0.55, 0, 0]];
  const back = (p, r) => smooth(0.2, 0.9, (m * (p.x - x)) / r); // 1 on the back of the hand, 0 on the palm
  sc.loft(palm.map(([y, a, b]) => [y0 + y * h, a * h, b * h, x, 0.005 * h]), fine ? 28 : 16, {
    square: 0.82, twoSided, step: [2, 2, 4, 5], tiers: 7,
    // Palm side: ball of the thumb, heel of the hand and a hollow between them. Back: tendons towards each finger.
    relief: (a, y) => { const d = (y - y0) / h, z = Math.cos(a), side = -m * Math.sin(a), pad = smooth(0.2, 0.9, side) * smooth(0.02, -0.08, d); let e = pad * h * (0.03 * bell(z - 0.62, 0.35) * bell(d + 0.17, 0.12) + 0.018 * bell(z + 0.6, 0.35) * bell(d + 0.2, 0.15) - 0.014 * bell(z, 0.4) * bell(d + 0.28, 0.12) + 0.014 * bell(d + 0.45, 0.05)); for (const [f] of DIGITS) e += smooth(0.3, 0.9, -side) * h * (0.006 * smooth(-0.1, -0.3, d) + 0.012 * bell(d + 0.455, 0.035)) * bell(z * 0.22 - f, 0.032); return e; },
    paint: (c, p) => { const d = (p.y - y0) / h; mixTone(c, skin, warm, 0.45 * bell(d + 0.46, 0.06) * back(p, 0.08 * h) + 0.25 * (1 - back(p, 0.05 * h)) * smooth(0, -0.1, d), 1, part); },
    weigh: (w, p) => { const s = smooth(0.16 * h, -0.1 * h, p.y - y0); w.add(wristBone, 1 - s).add(palmBone, s); }
  });
  const steps = fine ? 14 : 8, cols = fine ? 14 : 8;
  DIGITS.forEach(([z, len], k) => {
    const pts = [], radii = []; let a = 0, b = -0.45;
    for (let j = 0; j <= steps; j++) {
      const s = j / steps, dir = curl * (0.9 * smooth(0, 0.2, s) + 1.6 * smooth(0.3, 0.75, s)) + 0.12 * s;
      pts.push(spot(a + 0.008, b, z * (1 + 0.05 * s))); radii.push(h * lerp(0.051, 0.037, s) * (1 + 0.09 * bell(s - 0.47, 0.07) + 0.06 * bell(s - 0.76, 0.06) - 0.04 * bell(s - 0.3, 0.1)) * (k === 3 ? 0.88 : 1));
      a += (Math.sin(dir) * len) / steps; b -= (Math.cos(dir) * len) / steps;
    }
    const total = steps + 3;
    if (pivots) pivots[k] = [pts[0].clone(), pts[Math.round(0.47 * steps)].clone(), pts[Math.round(0.76 * steps)].clone()]; // knuckle, middle and end joint
    sc.tube(pts, radii, cols, {
      twoSided, side: FORWARD, step: [2, 3, 4, steps], hold: [steps],
      paint: (c, p, u, j) => {
        const s = j / steps, line = pts[Math.min(steps, j)], up = (m * (p.x - line.x)) / (0.04 * h), tip = smooth(0.72, 0.8, s) * smooth(0.35, 0.75, up);
        mixTone(c, skin, warm, 0.5 * smooth(0.82, 1, s) * (1 - tip) + 0.3 * (bell(s - 0.47, 0.06) + bell(s - 0.76, 0.05)) * smooth(0, 0.6, up), 1 - 0.1 * (bell(s - 0.47, 0.03) + bell(s - 0.76, 0.03)), part);
        if (tip > 0 && j < total - 1) { c[0] = lerp(c[0], nail.r, tip); c[1] = lerp(c[1], nail.g, tip); c[2] = lerp(c[2], nail.b, tip); }
      },
      weigh: (w, p, u, j) => {
        const d = (p.y - y0) / h;
        if (bones) { const s = j / steps, f = smooth(-0.04, 0.06, s), t = smooth(0.42, 0.52, s), q = smooth(0.72, 0.8, s); w.add(palmBone, 1 - f).add(joint(k, 0), f * (1 - t)).add(joint(k, 1), t * (1 - q)).add(joint(k, 2), q); } else { const f = smooth(-0.45, -0.53, d), t = smooth(-0.65, -0.73, d); w.add(palmBone, 1 - f).add(joint(k, 0), f * (1 - t)).add(joint(k, 1), f * t); }
      }
    });
  });
  const c = clamp(curl * 1.1, 0, 1), thumb = [spot(0.02, -0.06, 0.09), spot(lerp(0.045, 0.08, c), -0.15, lerp(0.175, 0.17, c)), spot(lerp(0.07, 0.13, c), -0.23, lerp(0.235, 0.2, c)), spot(lerp(0.095, 0.185, c), -0.32, lerp(0.29, 0.185, c)), spot(lerp(0.115, 0.225, c), -0.39, lerp(0.32, 0.155, c)), spot(lerp(0.135, 0.26, c), -0.48, lerp(0.345, 0.095, c))];
  if (pivots) pivots[4] = [thumb[1].clone(), thumb[2].clone().lerp(thumb[3], 0.5)];
  sc.tube(thumb, [0.078, 0.073, 0.064, 0.058, 0.055, 0.041].map(r => r * h), cols, {
    twoSided, step: [2, 2, 4, 5], hold: [5], paint: (t, p, u, j) => mixTone(t, skin, warm, 0.5 * smooth(3.6, 5.5, j) * (1 - 0.6 * back(p, 0.1 * h)) + 0.2 * bell(j - 3, 0.6), 1, part),
    weigh: (w, p, u, j) => { const s = smooth(-0.08, -0.2, (p.y - y0) / h); if (bones) { const t = smooth(2.4, 3.4, j); w.add(palmBone, 1 - s).add(joint(4, 0), s * (1 - t)).add(joint(4, 1), s * t); } else w.add(palmBone, 1 - s).add(at + 5, s); }
  });
}

// Materials

let weave = null, weaveUsers = 0;
/** One shared 64 x 64 single-channel twill height map (about 5 KB with mips), released with the last figure. */
function acquireWeave() {
  weaveUsers++;
  if (weave) return weave;
  const n = 64, threads = 4, data = new Uint8Array(n * n);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const u = (x / n) * threads, v = (y / n) * threads, cu = Math.floor(u), cv = Math.floor(v), warp = (cu + cv) % 4 < 2;
    const across = Math.sin(Math.PI * (warp ? u - cu : v - cv)), along = Math.sin(Math.PI * (warp ? v - cv : u - cu));
    const fibre = 0.05 * Math.sin(TAU * (warp ? u * 4 + v : v * 4 + u));
    data[y * n + x] = Math.round(255 * clamp(0.12 + 0.72 * Math.sqrt(Math.abs(across)) * (0.72 + 0.28 * along) + fibre, 0, 1));
  }
  weave = new DataTexture(data, n, n, RedFormat);
  weave.name = 'salt-people-weave';
  weave.wrapS = weave.wrapT = RepeatWrapping;
  weave.magFilter = LinearFilter; weave.minFilter = LinearMipmapLinearFilter; weave.generateMipmaps = true;
  weave.anisotropy = 8; weave.needsUpdate = true;
  return weave;
}
export function releaseWeave() {
  if (--weaveUsers > 0) return;
  weaveUsers = 0; weave?.dispose(); weave = null;
}

// Shared by both materials. Relief is a height in metres over the bind pose, so it sticks to the body while it moves.
const VERTEX_PARS = /* glsl */`
varying vec3 vSaltBind;
varying vec2 vSaltUv;
varying float vSaltSeed;
uniform vec2 saltSeed; // pattern offset, metres per geometry unit
`;
const VERTEX_BIND = /* glsl */`
vSaltBind = position * saltSeed.y;
vSaltUv = uv;
vSaltSeed = saltSeed.x;
#if defined( USE_INSTANCING_COLOR )
  // Instances are compacted per frame, so the seed follows the instance colour, not the row.
  vSaltSeed += fract( dot( instanceColor, vec3( 12.9898, 78.233, 37.719 ) ) * 43.7585 ) * 17.0;
#elif defined( USE_INSTANCING )
  vSaltSeed += fract( float( gl_InstanceID ) * 0.618 ) * 17.0;
#endif
`;
const FRAGMENT_PARS = /* glsl */`
varying vec3 vSaltBind;
varying vec2 vSaltUv;
varying float vSaltSeed;
uniform vec3 saltWet; // amount, water line above the soles, softness (metres)
float saltHash( ivec3 c ) {
  uvec3 q = uvec3( c ) * uvec3( 1597334673u, 3812015801u, 2798796415u );
  uint n = ( q.x ^ q.y ^ q.z ) * 1597334673u;
  return float( n >> 8u ) / 16777215.0;
}
// Value noise around zero in w, its exact gradient in xyz. One call replaces three taps for a bump.
vec4 saltNoise( vec3 p ) {
  vec3 f = floor( p );
  ivec3 i = ivec3( f );
  f = p - f;
  vec3 u = f * f * ( 3.0 - 2.0 * f );
  vec3 d = 6.0 * f * ( 1.0 - f );
  float a = saltHash( i );
  float b = saltHash( i + ivec3( 1, 0, 0 ) );
  float c = saltHash( i + ivec3( 0, 1, 0 ) );
  float e = saltHash( i + ivec3( 0, 0, 1 ) );
  float k4 = a - b - c + saltHash( i + ivec3( 1, 1, 0 ) );
  float k5 = a - c - e + saltHash( i + ivec3( 0, 1, 1 ) );
  float k6 = a - b - e + saltHash( i + ivec3( 1, 0, 1 ) );
  float k7 = saltHash( i + ivec3( 1, 1, 1 ) ) - b - c - e + 2.0 * a - k4 - k5 - k6;
  vec3 k = vec3( b, c, e ) - a;
  return vec4( d * ( k + vec3( k4, k5, k6 ) * u.yzx + vec3( k6, k4, k5 ) * u.zxy + k7 * u.yzx * u.zxy ),
    a - 0.5 + dot( k, u ) + k4 * u.x * u.y + k5 * u.y * u.z + k6 * u.z * u.x + k7 * u.x * u.y * u.z );
}
// Tilt a view-space normal by a height field. dx and dy are screen derivatives of the position, dh of the height.
vec3 saltTilt( vec3 n, vec3 dx, vec3 dy, vec2 dh ) {
  vec3 r1 = cross( dy, n );
  vec3 r2 = cross( n, dx );
  float det = dot( dx, r1 );
  return normalize( abs( det ) * n - sign( det ) * ( dh.x * r1 + dh.y * r2 ) + n * 1e-12 );
}
float saltSoak() { return saltWet.x * ( 1.0 - smoothstep( saltWet.y - saltWet.z, saltWet.y + saltWet.z, vSaltBind.y ) ); }
`;
const DERIVATIVES = /* glsl */`
vec3 saltPx = dFdx( vSaltBind );
vec3 saltPy = dFdy( vSaltBind );
vec3 saltVx = - dFdx( vViewPosition );
vec3 saltVy = - dFdy( vViewPosition );
float saltPixel = max( length( saltPx ), length( saltPy ) ); // metres covered by one pixel
vec2 saltDh = vec2( 0.0 );
float saltSoaked = saltSoak();
`;

const clothHook = uniforms => patch => patch.uniforms(uniforms)
  .vertex('common', VERTEX_PARS).vertex('uv_vertex', VERTEX_BIND)
  .fragment('common', FRAGMENT_PARS)
  .fragment('emissivemap_fragment', /* glsl */`
    #ifdef USE_BUMPMAP
      // Shade the gaps between threads. Mipmaps fade this to the plain garment colour with distance.
      diffuseColor.rgb *= 0.74 + 0.4 * texture2D( bumpMap, vBumpMapUv ).x;
    #endif
    ${DERIVATIVES}
    float saltFolds = 1.0 - smoothstep( 0.008, 0.03, saltPixel );
    if ( saltFolds > 0.0 ) {
      // Soft drape: long vertical folds with a finer crumple on top.
      vec3 saltAt = vSaltBind + vSaltSeed;
      vec3 saltLong = vec3( 13.0, 4.0, 13.0 );
      vec3 saltFine = vec3( 33.0, 19.0, 33.0 );
      vec4 saltA = saltNoise( saltAt * saltLong );
      vec4 saltB = saltNoise( saltAt * saltFine + saltA.w * 1.5 );
      vec3 saltGrade = saltA.xyz * saltLong * 0.0075 + saltB.xyz * saltFine * 0.0017;
      saltDh = saltFolds * vec2( dot( saltGrade, saltPx ), dot( saltGrade, saltPy ) );
      diffuseColor.rgb *= 1.0 + saltFolds * ( 0.16 * saltA.w + 0.1 * saltB.w );
    }
    normal = normalize( mix( normal, nonPerturbedNormal, 0.7 * saltSoaked ) );
    normal = saltTilt( normal, saltVx, saltVy, saltDh * ( 1.0 + 0.8 * saltSoaked ) );
    diffuseColor.rgb *= 1.0 - 0.55 * saltSoaked;
    roughnessFactor = mix( roughnessFactor, 0.34, saltSoaked );`)
  .fragment('lights_physical_fragment', /* glsl */`
    #ifdef USE_SHEEN
      material.sheenColor *= 1.0 - saltSoaked;
    #endif`);

const SKIN_PIXEL = /* glsl */`
  // Skin
  saltField = vec4( 1.0, 0.35, 0.85, 0.75 );
  roughnessFactor = 0.46;
  float saltEar = smoothstep( 0.30, 0.34, abs( saltQ.x ) ) * step( abs( saltQ.y ), 0.2 );
  saltField.g = max( saltEar, saltQ.y < - 0.8 ? 0.6 : 0.35 );
  vec4 saltMottle = saltNoise( vSaltBind * 90.0 );
  diffuseColor.rgb *= vec3( 1.0 + 0.04 * saltMottle.w, 1.0 + 0.08 * saltMottle.w, 1.0 + 0.08 * saltMottle.w );
  vec3 saltGrade = vec3( 0.0 );
  float saltNear = 1.0 - smoothstep( 0.005, 0.013, saltPixel );
  if ( saltNear > 0.0 && saltPart > 0.975 && saltQ.z > 0.05 && abs( saltQ.y ) < 0.5 ) {
    float x = abs( saltQ.x );
    float y = saltQ.y;
    float face = saltNear * smoothstep( 0.05, 0.14, saltQ.z );
    float lip = saltLipMask( x, y ) * face;
    float brow = saltBrowMask( x, y ) * face;
    float flush = saltFlush( x, y, saltQ.z ) * face;
    float crease = saltCrease( x, y );
    vec3 base = diffuseColor.rgb;
    diffuseColor.gb *= 1.0 - vec2( 0.17, 0.15 ) * flush;
    diffuseColor.rgb = mix( diffuseColor.rgb, base * vec3( 0.86, 0.50, 0.50 ), lip * 0.8 );
    // Brow hairs lean outwards. They merge into one soft tone when a hair is thinner than a pixel.
    float hairs = saltNoise( vec3( saltQ.x * 130.0 + y * 60.0, y * 60.0 - saltQ.x * 10.0, 3.0 ) ).w * ( 1.0 - smoothstep( 0.0006, 0.0018, saltPixel ) );
    diffuseColor.rgb = mix( diffuseColor.rgb, saltBrow, min( 1.0, brow * ( 0.84 + 0.8 * hairs ) ) * 0.88 );
    diffuseColor.rgb *= 1.0 - saltShade( x, y ) * face - 0.22 * crease * face;
    roughnessFactor = mix( mix( 0.46 - 0.06 * saltBell( saltQ.x, 0.07 ) * face, 0.34, lip ), 0.7, brow );
    saltField.a = mix( saltField.a, 0.1, max( lip, brow ) );
    saltField.r = 1.0 - 0.7 * brow;
    if ( crease > 0.01 ) {
      const float e = 0.0015;
      vec2 slope = vec2( saltCrease( abs( saltQ.x + e ), y ), saltCrease( x, y + e ) ) - crease;
      saltGrade.xy -= slope * ( 0.0028 * face / e );
    }
    // Fine vertical lines of the lips.
    saltGrade.x += lip * 0.10 * sin( saltQ.x * 520.0 + 3.0 * sin( y * 60.0 ) ) * ( 1.0 - smoothstep( 0.0003, 0.0009, saltPixel ) );
  }
  float saltPores = 1.0 - smoothstep( 0.00022, 0.0008, saltPixel );
  if ( saltPores > 0.0 ) {
    vec4 pore = saltNoise( vSaltBind * 1250.0 );
    vec4 line = saltNoise( vSaltBind * vec3( 640.0, 420.0, 640.0 ) + pore.w );
    saltGrade += saltPores * ( 0.17 * pore.xyz + 0.16 * line.xyz );
    diffuseColor.rgb *= 1.0 + saltPores * 0.07 * min( 0.0, pore.w + 0.1 );
    roughnessFactor += saltPores * 0.12 * pore.w;
  }
  saltDh = vec2( dot( saltGrade, saltPx ), dot( saltGrade, saltPy ) );
  roughnessFactor = mix( roughnessFactor, 0.2, 0.8 * saltSoaked );
  saltField.a *= 1.0 - 0.8 * saltSoaked;
`;

const HAIR_PIXEL = /* glsl */`
  // Hair: fibres run along the second uv coordinate.
  if ( saltPart < 0.6 ) diffuseColor.rgb = saltHair( floor( fract( vColor.r * 256.0 ) * 8.0 ) ) * ( 1.0 + ( saltPart - 0.5 ) * 5.0 );
  float saltSpread = max( abs( saltTx.x ), abs( saltTy.x ) );
  vec4 coarse = saltNoise( vec3( vSaltUv.x * 6.0, vSaltUv.y * 2.4, vSaltSeed ) );
  vec4 fine = saltNoise( vec3( vSaltUv.x * 21.0, vSaltUv.y * 3.2, vSaltSeed + 7.0 ) );
  float saltA = 1.0 - smoothstep( 0.06, 0.2, saltSpread );
  float saltB = 1.0 - smoothstep( 0.02, 0.06, saltSpread );
  diffuseColor.rgb *= ( 1.0 + 0.9 * coarse.w * saltA + 0.7 * fine.w * saltB ) * mix( 1.0, 0.6, saltSoaked );
  saltDh = 0.00045 * saltA * vec2( coarse.x * 6.0 * saltTx.x, coarse.x * 6.0 * saltTy.x ) + 0.00016 * saltB * vec2( fine.x * 21.0 * saltTx.x, fine.x * 21.0 * saltTy.x );
  vec3 along = saltVx * saltTy.x - saltVy * saltTx.x;
  float size = length( along );
  saltStrand = size > 1e-12 ? vec4( along / size, ( 1.0 + 0.8 * fine.w * saltB ) * mix( 1.0, 2.2, saltSoaked ) ) : vec4( 0.0 );
  roughnessFactor = mix( 0.56, 0.3, saltSoaked );
`;

const EYE_PIXEL = /* glsl */`
  // Eye: iris, pupil and limbal ring in the plane of the bind pose, sunk behind a clear cornea.
  float side = vSaltBind.x < saltHead.x ? - 1.0 : 1.0;
  vec2 q = ( vSaltBind.xy - vec2( saltHead.x + side * ( saltEye.x - saltHead.x ), saltEye.y ) ) / saltEye.w;
  vec3 r1 = cross( saltVy, normal );
  vec3 r2 = cross( normal, saltVx );
  float det = dot( saltVx, r1 );
  vec3 view = normalize( vViewPosition );
  float facing = max( 0.35, dot( view, normal ) );
  if ( abs( det ) > 1e-14 ) {
    vec2 sink = vec2( dot( view, r1 ), dot( view, r2 ) ) / det;
    q -= ( sink.x * saltPx.xy + sink.y * saltPy.xy ) * ( 0.14 / facing ) * smoothstep( 0.6, 0.3, length( q ) );
  }
  float r = length( q );
  float edge = saltPixel / saltEye.w * 0.7;
  vec2 dir = q / max( r, 1e-4 );
  float fibre = saltNoise( vec3( dir * 8.0, r * 2.5 ) ).w + 0.6 * saltNoise( vec3( dir * 19.0, r * 5.0 + 4.0 ) ).w + 0.5;
  vec3 iris = saltIris * ( 0.55 + 0.95 * fibre ) * ( 0.75 + 0.9 * smoothstep( 0.3, - 0.35, q.y ) );
  iris = mix( iris, saltIris * 1.5 + vec3( 0.10, 0.06, 0.02 ), 0.5 * saltBell( r - 0.22, 0.05 ) );
  iris = mix( iris, vec3( 0.012, 0.010, 0.010 ), 0.8 * smoothstep( 0.33, 0.44, r ) );
  iris = mix( vec3( 0.004 ), iris, smoothstep( 0.17 - 0.015 - edge, 0.17 + 0.015 + edge, r ) );
  vec3 white = mix( vec3( 0.74, 0.71, 0.68 ), vec3( 0.62, 0.30, 0.25 ), 0.5 * smoothstep( 0.65, 1.1, abs( q.x ) ) + 0.15 * smoothstep( 0.55, 0.9, abs( q.y ) ) );
  diffuseColor.rgb = mix( iris, white, smoothstep( 0.435 - 0.03 - edge, 0.435 + 0.03 + edge, r ) );
  // Shade under the upper lid and in both corners. The lids move, so their angles are uniforms.
  float rise = asin( clamp( ( vSaltBind.y - saltEye.y ) / saltEye.w, - 1.0, 1.0 ) ) - saltLids.z;
  float shade = 0.55 * smoothstep( 0.07, 0.43, rise + saltLids.x ) + 0.2 * smoothstep( - 0.2, - 0.4, rise - saltLids.y ) + 0.3 * smoothstep( 0.8, 1.15, abs( q.x ) );
  diffuseColor.rgb *= 1.0 - min( 0.85, shade );
  saltAo = 1.0 - 0.6 * min( 1.0, shade );
  roughnessFactor = mix( 0.06, 0.2, smoothstep( 0.42, 0.55, r ) );
  saltCatch = 1.0 - min( 1.0, 1.3 * shade );
`;

const bodyHook = uniforms => patch => patch.uniforms(uniforms)
  .vertex('common', VERTEX_PARS + /* glsl */`
    #ifdef USE_SKINNING
      ${FACE_FIELD}
      vec3 saltMove( float x, float y, float side ) { return vec3( saltDX( x, y, side ), saltDY( x, y, side ), saltDZ( x, y, side ) ); }
    #endif`)
  .vertex('uv_vertex', VERTEX_BIND)
  .vertex('beginnormal_vertex', /* glsl */`
    #ifdef USE_SKINNING
      // Expressions displace the bind pose before skinning. The normal follows through two finite differences.
      vec3 saltShift = vec3( 0.0 );
      vec3 saltAt = ( position - saltHead.xyz ) / saltHead.w;
      #ifdef USE_COLOR_ALPHA
        bool saltActs = color.a > 0.975 || abs( color.a - 0.3 ) < 0.02;
      #else
        bool saltActs = false;
      #endif
      vec4 saltSum = abs( saltFaceA ) + abs( saltFaceB ) + abs( saltFaceC );
      if ( saltActs && saltAt.z > 0.02 && abs( saltAt.y ) < 0.5 && saltSum.x + saltSum.y + saltSum.z + saltSum.w > 0.001 ) {
        const float e = 0.004;
        float mirror = saltAt.x < 0.0 ? - 1.0 : 1.0;
        float x = abs( saltAt.x );
        float side = saltAt.y > saltLipY( x ) ? 1.0 : - 1.0;
        float share = smoothstep( 0.02, 0.12, saltAt.z );
        vec3 d = saltMove( x, saltAt.y, side );
        vec3 gx = ( saltMove( x + e, saltAt.y, side ) - d ) * ( share / e );
        vec3 gy = ( saltMove( x, saltAt.y + e * side, side ) - d ) * ( share * side / e );
        vec3 n = vec3( objectNormal.x * mirror, objectNormal.yz );
        n = normalize( n - vec3( dot( gx, n ), dot( gy, n ), 0.0 ) );
        objectNormal = vec3( n.x * mirror, n.yz );
        saltShift = vec3( d.x * mirror, d.yz ) * ( share * saltHead.w );
      }
    #endif`)
  .vertex('begin_vertex', /* glsl */`
    #ifdef USE_SKINNING
      transformed += saltShift;
    #endif`)
  .fragment('common', FRAGMENT_PARS + FACE_FIELD + FACE_PIXEL + /* glsl */`
    uniform vec4 saltEye;
    uniform vec4 saltLids; // upper lid, lower lid, eye pitch, blink
    uniform vec3 saltIris;
    uniform vec3 saltBrow;
    vec4 saltField;  // skin coverage, thinness, scattering, dielectric
    vec4 saltStrand; // hair fibre direction in view space, highlight strength
    // Crowd hair: the palette index travels in the low bits of the per-instance skin tint (see encodeHair).
    vec3 saltHair( float code ) {
      if ( code < 0.5 ) return vec3( 0.010, 0.008, 0.007 );
      if ( code < 1.5 ) return vec3( 0.026, 0.015, 0.010 );
      if ( code < 2.5 ) return vec3( 0.062, 0.031, 0.016 );
      if ( code < 3.5 ) return vec3( 0.135, 0.045, 0.016 );
      if ( code < 4.5 ) return vec3( 0.340, 0.205, 0.085 );
      if ( code < 5.5 ) return vec3( 0.210, 0.200, 0.190 );
      if ( code < 6.5 ) return vec3( 0.560, 0.540, 0.510 );
      return vec3( 0.040, 0.022, 0.015 );
    }`)
  .fragment('emissivemap_fragment', /* glsl */`
    float saltPart = 1.0;
    #ifdef USE_COLOR_ALPHA
      saltPart = vColor.a;
    #endif
    ${DERIVATIVES}
    vec2 saltTx = dFdx( vSaltUv );
    vec2 saltTy = dFdy( vSaltUv );
    vec3 saltQ = ( vSaltBind - saltHead.xyz ) / saltHead.w;
    float saltAo = 1.0;
    float saltCatch = 0.0;
    saltField = vec4( 0.0 );
    saltStrand = vec4( 0.0 );
    if ( saltPart > 0.85 ) {
      ${SKIN_PIXEL}
    } else if ( saltPart > 0.7 ) {
      roughnessFactor = mix( 0.62, 0.3, saltSoaked );
      diffuseColor.rgb *= 1.0 - 0.45 * saltSoaked;
    } else if ( saltPart > 0.42 ) {
      ${HAIR_PIXEL}
    } else if ( saltPart > 0.33 ) {
      roughnessFactor = 0.22; // teeth, with a soft line between neighbours
      diffuseColor.rgb *= 1.0 - 0.3 * smoothstep( 0.8, 1.0, abs( cos( saltQ.x * 150.0 ) ) ) * ( 1.0 - smoothstep( 0.0006, 0.002, saltPixel ) );
      saltAo = 0.65;
    } else if ( saltPart > 0.2 ) {
      roughnessFactor = 0.32; // inside of the mouth
      saltAo = 0.35;
    } else {
      ${EYE_PIXEL}
    }
    normal = saltTilt( normal, saltVx, saltVy, saltDh );`)
  .fragment('lights_fragment_end', /* glsl */`
    reflectedLight.indirectDiffuse *= saltAo * mix( vec3( 1.0 ), vec3( 1.07, 0.99, 0.94 ), saltField.r );
    reflectedLight.directDiffuse *= mix( 1.0, saltAo, 0.5 );
    reflectedLight.indirectSpecular *= saltAo;
    if ( saltCatch > 0.0 ) {
      // A soft window in the cornea. It only reflects light that reaches the eye, so it never glows in the dark.
      vec3 bounce = reflect( - geometryViewDir, geometryNormal );
      float pane = smoothstep( 0.16, 0.07, abs( bounce.x + 0.42 ) ) * smoothstep( 0.20, 0.10, abs( bounce.y - 0.52 ) ) * step( 0.0, bounce.z );
      vec3 received = ( reflectedLight.directDiffuse + reflectedLight.indirectDiffuse ) / max( diffuseColor.rgb, vec3( 0.03 ) );
      reflectedLight.directSpecular += min( received, vec3( 4.0 ) ) * ( 0.55 * pane * saltCatch );
    }`);

// Two highlights along a fibre, a clear one and one tinted by the pigment. Both use the shadowed light.
const HAIR_LIGHT = /* glsl */`
  if ( saltStrand.w > 0.0 ) {
    float saltTL = dot( saltStrand.xyz, directLight.direction );
    float saltTV = dot( saltStrand.xyz, geometryViewDir );
    float saltCone = max( 0.0, sqrt( max( 0.0, 1.0 - saltTL * saltTL ) * max( 0.0, 1.0 - saltTV * saltTV ) ) - saltTL * saltTV );
    reflectedLight.directSpecular += directLight.color * ( saltStrand.w * smoothstep( - 0.1, 0.45, saltNL ) ) *
      ( vec3( 0.035 * pow( saltCone, 110.0 ) ) + material.diffuseColor * ( 0.32 * pow( saltCone, 24.0 ) ) );
  }
`;

const seedOf = (seed, metres = 1) => ({ value: new Vector2((Math.abs(seed) % 61) * 1.37, metres) });
const dry = () => ({ value: new Vector3(0, 1e3, 0.05) });

/** Woven cloth with drape, crumple and an optional soaked part. */
export function clothMaterial(sheen, { seed = 1, metres = 1, wet = dry() } = {}) {
  const m = new MeshPhysicalMaterial({ vertexColors: true, roughness: 0.86, metalness: 0, sheen: 0.55, sheenRoughness: 0.72, sheenColor: sheen, bumpMap: acquireWeave(), bumpScale: 0.9 });
  m.name = 'salt-people-cloth';
  hookMaterial(m, 'salt-people-cloth', clothHook({ saltSeed: seedOf(seed, metres), saltWet: wet }));
  return m;
}

const NOWHERE = /* @__PURE__ */ Object.freeze({ centre: /* @__PURE__ */ new Vector3(0, 1e4, 0), h: 1, eye: /* @__PURE__ */ new Vector3(0, 1e4, 0), radius: 1 });
/** Skin, hair, eyes, mouth and shoes of one figure. The vertex alpha selects the part. `face` comes from faceUniforms(). */
export function bodyMaterial({ seed = 1, metres = 1, wet = dry(), face = faceUniforms(NOWHERE, { iris: new Color('#3a2415'), brow: new Color('#2e221b') }) } = {}) {
  const m = new MeshStandardMaterial({ vertexColors: true, roughness: 0.5, metalness: 0 });
  m.name = 'salt-people-body';
  hookMaterial(m, 'salt-people-body', bodyHook({ ...face, saltSeed: seedOf(seed, metres), saltWet: wet }));
  hookSkin(m, { coverage: 'saltField', direct: HAIR_LIGHT });
  return m;
}
/** Quantize red to 8 bits and store a 3-bit hair index below it. The tint shift stays under 1/256. */
const encodeHair = (red, code) => (Math.floor(clamp(red, 0, 0.995) * 256) + (code + 0.5) / 8) / 256;

const sheenOf = color => new Color(color).lerp(new Color(1, 1, 1), 0.2).multiplyScalar(0.34);
function trouserTone(color) {
  const hsl = new Color(color).getHSL({});
  return new Color().setHSL((hsl.h + 0.02) % 1, hsl.s * 0.4, clamp(hsl.l * 0.42, 0.07, 0.2));
}

export function positive(value, fallback, name, min, max) {
  if (value === undefined || value === null) return fallback;
  if (!Number.isFinite(value) || value < min || value > max) throw RangeError(`${name} expects a number ${min}..${max}`);
  return value;
}
function checkPosture(name, extra = []) {
  if (!Object.hasOwn(POSTURES, name) && !extra.includes(name)) throw RangeError(`Unknown posture "${name}". Allowed: ${[...Object.keys(POSTURES), ...extra].join(', ')}`);
  return name;
}

// Person

const BLEND = 0.35;
const INNER = /* @__PURE__ */ new WeakMap(); // person -> internals used by linkHands
const FOOT_SLOPE = 0.75; // steeper differences under one sole are treated as a step edge
const _local = /* @__PURE__ */ new Vector3(), _head = /* @__PURE__ */ new Vector3(), _hq = /* @__PURE__ */ new Quaternion();
// person.move(): smoothed speed (m/s) that starts the walk above START and ends it below STOP, its time constant,
// the turn ease (1/s) and the stride range as a fraction of the posture stride.
const GAIT = /* @__PURE__ */ Object.freeze({ START: 0.1, STOP: 0.05, TAU: 0.1, TURN: 8, TURN_MIN: 0.05, K_MIN: 0.35, K_MAX: 1.4 });

/**
 * One expressive procedural person: two draw calls, three detail levels, a speaking face, articulated fingers,
 * analytical arm and leg IK. Stands on local y = 0 and faces local +Z.
 */
export function makePerson({
  age = 'adult', height, build = 1, seed = 1, skin = '#d8a98a', outfit = 'coat', color = '#3c5870', accent = '#c85a32',
  hair, hairStyle = 'auto', features = null, posture = 'stand', castShadow = true, groundHeight = null, wetness = 0, soakLine = null,
  expression = 'neutral', autoBlink = true, lod = 'auto'
} = {}) {
  const years = readAge(age), rnd = randomFrom(seed);
  if (!Object.hasOwn(OUTFITS, outfit)) throw RangeError(`Unknown outfit "${outfit}". Allowed: ${Object.keys(OUTFITS).join(', ')}`);
  if (hairStyle !== 'auto' && !HAIR_STYLES.includes(hairStyle)) throw RangeError(`Unknown hairStyle "${hairStyle}". Allowed: auto, ${HAIR_STYLES.join(', ')}`);
  checkPosture(posture);
  const B = makeBody(years, positive(height, undefined, 'height', 0.3, 12), positive(build, 1, 'build', 0.6, 1.8));
  const phase = rnd() * TAU, styles = years > 60 ? ['short', 'bun', 'short', 'hat'] : ['short', 'bob', 'bun', 'short', 'ponytail', 'beanie'];
  const garment = new Color(color), leather = new Color(outfit === 'tunic' ? '#6b4a30' : '#33241b'), detail = rnd() * 0.4;
  const look = {
    outfit, rnd, color: garment, accent: new Color(accent), trousers: trouserTone(color), skin: new Color(skin),
    hair: new Color(hair ?? (years > 60 ? '#b9b4ac' : '#2e221b')), hairStyle: hairStyle === 'auto' ? styles[Math.floor(rnd() * styles.length)] : hairStyle,
    iris: new Color().setHSL(0.06 + detail * 0.05, 0.55, 0.12 + detail * 0.14), leather, sole: new Color(outfit === 'casual' ? '#d8d2c6' : '#17120f'), boots: OUTFITS[outfit].boots
  };
  const traits = readFeatures(randomFrom(Math.floor(Number(seed) || 0) * 31 + 17), features), frame = headFrame(B, traits);

  // Both builders share one scratch memory, so each part is copied out before the next one starts.
  const cloth = new LodSculpt(1); sculptGarment(cloth, B, look);
  const geometries = [cloth.build({ skinned: true })], body = new LodSculpt(1);
  sculptHead(body, B, look, frame);
  for (let i = 0; i < 2; i++) { sculptHand(body, B, look, i); sculptShoe(body, B, look, i); }
  geometries.push(body.build({ skinned: true }));

  const group = new Group(), rig = new Group(), bones = [], bind = bindPositions(B);
  group.name = 'Person'; rig.name = 'PersonRig';
  for (let k = 0; k < BONES; k++) { const b = new Bone(); b.position.copy(bind[k]); rig.add(b); bones.push(b); }
  bones[HEAD].name = 'head';
  const pivots = [frame.jaw, frame.eye, null, frame.eye, null, frame.eye, null];
  FACE_BONES.forEach((name, k) => {
    const b = new Bone(), right = !pivots[k], p = pivots[k] ?? pivots[k - 1];
    b.name = name; b.position.set(right ? -p.x : p.x, p.y, p.z).sub(bind[HEAD]); b.userData.z = b.position.z; bones[HEAD].add(b); bones.push(b);
  });
  for (let i = 0; i < 2; i++) { const b = new Bone(); b.name = i ? 'collarR' : 'collarL'; b.position.set((i ? -0.018 : 0.018) * B.H, B.shoulderY + 0.012 * B.H, 0.004 * B.H); rig.add(b); bones.push(b); }
  group.add(rig); // before the meshes, so bone matrices are current whenever bounds are measured
  group.updateMatrixWorld(true);
  const wet = { value: new Vector3(0, 1e3, 0.05) }, lines = smooth(38, 74, years);
  const faceValues = faceUniforms(frame, { features: traits, lines, adult: B.m, iris: look.iris, brow: new Color().copy(look.hair).lerp(look.skin, 0.1).multiplyScalar(0.62) });
  const skeleton = new Skeleton(bones), materials = [clothMaterial(sheenOf(color), { seed, wet }), bodyMaterial({ seed, wet, face: faceValues })];
  const meshes = geometries.map((geometry, k) => {
    const mesh = new SkinnedMesh(geometry, materials[k]);
    mesh.name = k ? 'PersonBody' : 'PersonCloth';
    mesh.castShadow = !!castShadow; mesh.receiveShadow = true;
    group.add(mesh); mesh.bind(skeleton, new Matrix4());
    mesh.boundingSphere = new Sphere(new Vector3(0, B.H * 0.52, 0), B.H * 0.95); // covers every reachable pose
    mesh.computeBoundingBox = function () { // always measure the current pose and placement
      group.updateWorldMatrix(true, false); group.updateMatrixWorld(true);
      SkinnedMesh.prototype.computeBoundingBox.call(this);
    };
    return mesh;
  });
  const hands = { left: new Object3D(), right: new Object3D() }, sides = [hands.left, hands.right];
  hands.left.name = 'handLeft'; hands.right.name = 'handRight'; group.add(hands.left, hands.right);

  const pose = makePose(), control = makeControl(), now = new Float64Array(CHANNELS), before = new Float64Array(CHANNELS), layer = new Float64Array(CHANNELS), inverse = new Matrix4();
  const current = { name: posture, speed: 1, intensity: 1, arms: null, gait: false }, previous = { ...current }, world = new Vector3();
  // person.move(): 'walk' rules with gait = true read this clock, which advances with distance instead of time.
  const gait = { clock: 0, speed: 0, moving: false };
  const held = [0, 1].map(() => ({ active: false, source: null, point: new Vector3(), curl: 1, axis: new Vector3(), hasAxis: false, pole: new Vector3(), hasPole: false, quat: new Quaternion(), hasQuat: false, releasedAt: -Infinity }));
  const planted = [0, 1].map(() => ({ active: false, source: null, point: new Vector3(), weight: 1, from: 0, at: -Infinity }));
  const ground = { feet: [0, 1].map(() => ({ y: 0, pitch: 0, roll: 0 })), pelvis: 0, fresh: true, warned: false };
  const gaze = new Gaze(), eyes = { yawL: 0, yawR: 0, pitch: 0, weight: 0 }, face = new PersonFace(bones.slice(JAW, FACE_END), faceValues, 1 + Math.floor(phase * 1000));
  let time = 0, started = false, changedAt = -Infinity, disposed = false, terrain = null;
  face.autoBlink = !!autoBlink;
  // Progress since an event. Seeking before the event counts as finished, so absolute scrubbing stays repeatable.
  const since = at => { const d = time - at; return d < 0 || d >= BLEND ? 1 : smooth(0, BLEND, d); };

  function writeRule(S, rule) {
    const t = rule.gait ? gait.clock : time * rule.speed;
    writePosture(S, rule.name, t, B, rule.intensity, phase);
    if (!rule.arms) return;
    writePosture(layer, rule.arms, t, B, rule.intensity, phase);
    for (let k = HANDS; k <= SHRUG; k++) S[k] = layer[k];
  }

  /** Height of the terrain below a local point, in local space. */
  function heightUnder(x, z) {
    const p = _local.set(x, 0, z).applyMatrix4(group.matrixWorld), y = terrain(p.x, p.z);
    if (!Number.isFinite(y)) return null;
    p.y = y; return p.applyMatrix4(inverse).y;
  }
  function plantFeet(dt, snap, mix) {
    const H = B.H, on = 1 - lerp(AFLOAT[previous.name] ?? 0, AFLOAT[current.name] ?? 0, mix), seated = lerp(previous.name === 'sit' ? 1 : 0, current.name === 'sit' ? 1 : 0, mix);
    const ease = snap || ground.fresh ? 1 : 1 - Math.exp(-dt / 0.05), slow = snap || ground.fresh ? 1 : 1 - Math.exp(-dt / 0.09), e = group.matrixWorld.elements, scale = Math.hypot(e[4], e[5], e[6]) || 1, floor = e[13];
    let low = Infinity, high = -Infinity;
    for (let i = 0; i < 2; i++) {
      const o = FOOT + 5 * i, foot = control.foot[i], state = ground.feet[i], yaw = now[o + 4], s = Math.sin(yaw), c = Math.cos(yaw), x = now[o] * H, z = now[o + 1] * H, swing = smooth(0.004, 0.02, now[o + 2]);
      const at = (side, ahead) => heightUnder(x + (s * ahead + c * side) * H, z + (c * ahead - s * side) * H);
      const heel = at(0, -0.038), toe = at(0, 0.094), left = at(0.022, 0.02), right = at(-0.022, 0.02);
      if (heel === null || toe === null || left === null || right === null) { foot.height = foot.pitch = foot.roll = 0; low = Math.min(low, 0); high = Math.max(high, 0); continue; } // outside the terrain
      const along = (toe - heel) / (0.132 * H), across = (left - right) / (0.044 * H);
      let height, pitch = 0, roll = 0;
      if (Math.abs(along) < FOOT_SLOPE && Math.abs(across) < FOOT_SLOPE) { height = lerp(heel, toe, 0.038 / 0.132); pitch = -Math.atan(along); roll = Math.atan(across); } else height = Math.max(heel, toe, left, right);
      if (swing > 0) { const next = at(0, 0.2); if (next !== null && next > height) height = lerp(height, next, swing); } // clear the next step early
      const goal = height * scale + floor; // damped in world space, so a planted sole never swims while the body moves
      state.y += (goal - state.y) * ease; state.pitch += (pitch * (1 - swing) - state.pitch) * ease; state.roll += (roll * (1 - swing) - state.roll) * ease;
      foot.height = ((state.y - floor) / scale) * on; foot.pitch = state.pitch * on; foot.roll = state.roll * on;
      low = Math.min(low, foot.height); high = Math.max(high, foot.height);
    }
    const rest = (low + 0.25 * (high - low)) * (1 - seated) * scale + floor;
    ground.pelvis += (rest - ground.pelvis) * slow; control.pelvis = (ground.pelvis - floor) / scale; ground.fresh = false;
  }

  function solve(dt = 0, snap = false) {
    writeRule(now, current);
    const mix = started ? since(changedAt) : 1;
    if (mix < 1) { writeRule(before, previous); for (let k = 0; k < CHANNELS; k++) now[k] = lerp(before[k], now[k], mix); }
    if (face.speech > 0) { now[H_PITCH] += 0.035 * face.speech * Math.sin(time * 5.1 + phase); now[H_YAW] += 0.02 * face.speech * Math.sin(time * 3.3); }
    group.updateWorldMatrix(true, false); inverse.copy(group.matrixWorld).invert();
    if (terrain) plantFeet(dt, snap, mix);
    for (let i = 0; i < 2; i++) {
      const h = held[i], c = control.hold[i], f = planted[i], foot = control.foot[i];
      foot.weight = lerp(f.from, f.active ? f.weight : 0, started ? since(f.at) : 1);
      if (foot.weight > 0) { if (f.source) f.source.getWorldPosition(f.point); foot.point.copy(f.point).applyMatrix4(inverse); }
      c.weight = h.active ? 1 : started ? 1 - since(h.releasedAt) : 0;
      if (c.weight <= 0) continue;
      if (h.source) h.source.getWorldPosition(h.point);
      c.point.copy(h.point).applyMatrix4(inverse); c.curl = h.curl;
      c.hasAxis = h.hasAxis; if (h.hasAxis) c.axis.copy(h.axis).transformDirection(inverse);
      c.hasPole = h.hasPole; if (h.hasPole) c.pole.copy(h.pole).transformDirection(inverse);
      c.hasQuat = h.hasQuat; if (h.hasQuat) c.quat.copy(_hq.setFromRotationMatrix(_m.extractRotation(group.matrixWorld)).invert()).multiply(h.quat);
    }
    if (!started) gaze.settle();
    const [eye, head, chest] = gaze.sample(time);
    control.lookWeight = head.weight; if (head.weight > 0) control.look.copy(head.point).applyMatrix4(inverse);
    control.turnWeight = chest.weight; if (chest.weight > 0) control.turn.copy(chest.point).applyMatrix4(inverse);
    solvePose(B, now, pose, control, true);
    for (let k = 0; k < BONES; k++) { bones[k].position.copy(pose.pos[k]); bones[k].quaternion.copy(pose.quat[k]); }
    for (let i = 0; i < 2; i++) { bones[CLAVICLE + i].position.copy(pose.collar[i]); bones[CLAVICLE + i].quaternion.copy(pose.collarQuat[i]); sides[i].position.copy(pose.grip[i]); sides[i].quaternion.copy(pose.gripQuat[i]); }
    bones[CHEST].scale.set(1 + pose.breath * 0.5, 1, 1 + pose.breath * 1.6);
    // The eyes aim from the solved head, so they hold the target while the head is still on its way.
    eyes.weight = eye.weight;
    if (eye.weight > 0) {
      _head.copy(eye.point).applyMatrix4(inverse).sub(pose.pos[HEAD]).applyQuaternion(_hq.copy(pose.quat[HEAD]).invert());
      for (let i = 0; i < 2; i++) {
        const p = bones[JAW + 1 + i].position, x = _head.x - p.x, y = _head.y - p.y, z = _head.z - p.z, yaw = Math.atan2(x, z);
        if (i) eyes.yawR = yaw; else { eyes.yawL = yaw; eyes.pitch = -Math.atan2(y, Math.hypot(x, z)); }
      }
      eyes.weight *= smooth(2.4, 1.3, Math.abs(eyes.yawL + eyes.yawR) / 2); // nobody strains at something behind them
    }
    face.update(time, dt, eyes, snap);
    meshes[0].boundingBox = meshes[1].boundingBox = null;
  }
  function advance(dt, snap) { solve(dt, snap); for (const link of inner.links) link.follow(inner); }
  function hold(i, target, { grip = 1, pole = null, axis = null, orientation = null } = {}, name) {
    const h = held[i];
    readPoint(target, h.point, name);
    h.source = target?.isObject3D ? target : null; h.active = true; h.curl = clamp(Number(grip) || 0, 0, 1);
    h.hasPole = !!pole; if (pole) readPoint(pole, h.pole, `${name} pole`);
    h.hasAxis = !!axis; if (axis) readPoint(axis, h.axis, `${name} axis`);
    h.hasQuat = !!orientation; if (orientation) h.quat.copy(orientation);
  }
  function report(i) {
    const error = world.copy(pose.grip[i]).applyMatrix4(group.matrixWorld).distanceTo(held[i].point);
    return { reachable: pose.reachable[i], error };
  }
  function reportFoot(i) {
    const f = planted[i]; if (!f.active) return { reachable: true, error: 0 };
    const error = pose.footError[i] * group.matrixWorld.getMaxScaleOnAxis(); return { reachable: pose.footReach[i], error };
  }
  function unlink(i) { for (const link of [...inner.links]) if (link.uses(inner, i)) link.drop(); }
  function release(i) { const h = held[i]; if (h.active) { h.active = false; h.releasedAt = time; } }
  function watch(target, weights, blink) {
    const point = target === null || target === undefined ? null : target.isObject3D ? target : readPoint(target, new Vector3(), 'gaze');
    const shift = gaze.set(time, point, weights, world.copy(pose.pos[HEAD]).applyMatrix4(group.matrixWorld));
    if (started && (blink === true || (blink === undefined && shift > 0.45))) face.blink(); // people blink through a large shift
    if (!started) solve(); // later, the ramp starts at zero: the next update shows it
    return person;
  }
  function setGround(fn) {
    if (fn !== null && fn !== undefined && typeof fn !== 'function') throw TypeError('groundHeight expects a function (x, z) => y in world space');
    terrain = fn ?? null; ground.fresh = true;
    if (!terrain) { control.pelvis = 0; for (const f of control.foot) f.height = f.pitch = f.roll = 0; }
  }
  /** Switch posture for person.move(): keeps the arms layer and crossfades over BLEND from the next update() on. */
  function drive(name, intensity) {
    Object.assign(previous, current);
    current.name = name; current.speed = 1; current.intensity = intensity; current.gait = name === 'walk';
    if (current.arms === name) current.arms = null;
    changedAt = time;
  }
  function move(vx, vz, dt, { groundHeight: under, turnRate = 5 } = {}) {
    if (!Number.isFinite(vx) || !Number.isFinite(vz)) throw TypeError('move expects a finite velocity vx, vz in metres per second');
    if (!Number.isFinite(dt) || dt < 0) throw RangeError('move expects a time step dt >= 0 in seconds');
    const rate = positive(turnRate, 5, 'turnRate', 0, 1000), fn = under === undefined ? terrain : under;
    if (fn !== null && typeof fn !== 'function') throw TypeError('move groundHeight expects a function (x, z) => y in world space, or null');
    if (disposed || dt === 0) return person;
    const raw = Math.hypot(vx, vz), walkSpeed = walkSpeedOf(B);
    gait.speed += (raw - gait.speed) * (1 - Math.exp(-dt / GAIT.TAU));
    if (gait.speed < 1e-6) gait.speed = 0;
    gait.moving = gait.moving ? gait.speed >= GAIT.STOP : gait.speed > GAIT.START;
    // Stride and cadence both grow with sqrt(speed); the clock advances by distance over the stride, so stance feet stay put.
    const k = clamp(Math.sqrt(gait.speed / walkSpeed), GAIT.K_MIN, GAIT.K_MAX);
    gait.clock += (raw * dt) / (walkSpeed * k);
    if (gait.moving) {
      if (current.name !== 'walk' || !current.gait) drive('walk', k); else current.intensity = k;
    } else if (current.name === 'walk') drive('stand', 1);
    const p = group.position;
    p.x += vx * dt; p.z += vz * dt;
    if (raw > GAIT.TURN_MIN) {
      const delta = wrapAngle(Math.atan2(vx, vz) - group.rotation.y), most = rate * dt;
      group.rotation.y = wrapAngle(group.rotation.y + clamp(delta * (1 - Math.exp(-GAIT.TURN * dt)), -most, most));
    }
    if (fn) {
      const parent = group.parent;
      _local.copy(p); if (parent) { parent.updateWorldMatrix(true, false); parent.localToWorld(_local); }
      const y = fn(_local.x, _local.z);
      if (Number.isFinite(y)) { _local.y = y; if (parent) parent.worldToLocal(_local); p.y = _local.y; }
    }
    return person;
  }
  function soak(amount, line) {
    wet.value.x = positive(amount, 0, 'wetness', 0, 1); wet.value.y = line === null || line === undefined ? 1e3 : positive(line, 0, 'soakLine', -1, 20);
  }

  const person = {
    group, object: group, height: B.H, age: years, hands, head: bones[HEAD], face, features: Object.freeze({ ...traits }), bones: Object.freeze(bones.slice()),
    /** Detail control: mode 'auto' | 'high' | 'mid' | 'low', the level of the last pass, triangles per level. */
    lod: new PersonLod(meshes, B.H, { mode: lod }),
    /** Hip height of the 'sit' posture above the ground, and the group speed that keeps 'walk' free of foot sliding. */
    seatHeight: B.kneeY + 0.02 * B.H - 0.06 * B.girth, walkSpeed: walkSpeedOf(B), wadeSpeed: wadeSpeedOf(B),
    /** Distance from the soles to the water surface for 'float': group.y = water height - floatLine. */
    floatLine: B.shoulderY - 0.015 * B.H, eyeHeight: frame.eye.y,
    get posture() { return current.name; },
    /** `arms` takes the arms from a second posture, for example setPosture('walk', { arms: 'carry' }). */
    setPosture(name, { speed = 1, intensity = 1, arms = null } = {}) {
      checkPosture(name); if (arms !== null) checkPosture(arms);
      const next = { name, speed: positive(speed, 1, 'speed', 0, 10), intensity: positive(intensity, 1, 'intensity', 0, 1.5), arms: arms === name ? null : arms, gait: false };
      if (next.name === current.name && next.speed === current.speed && next.intensity === current.intensity && next.arms === current.arms && !current.gait) return person;
      Object.assign(previous, current); Object.assign(current, next); changedAt = time; gait.moving = false; gait.speed = 0; solve();
      return person;
    },
    /**
     * Walk with a velocity (vx, vz) in m/s in the parent frame of group, for dt seconds: moves group.position, turns
     * group.rotation.y toward the motion (at most turnRate rad/s, eased), sets group.position.y from groundHeight
     * (options, else person.groundHeight) and switches 'stand' <-> 'walk' with hysteresis. The stride follows the distance,
     * so planted feet do not slide. Call update() as usual to pose the figure; setPosture() ends move control until the next move().
     */
    move,
    /** Smoothed ground speed of move() in m/s. */
    get speed() { return gait.speed; },
    /** True while move() drives the walk (hysteresis on speed). */
    get moving() { return gait.moving; },
    /** Turn head and eyes to a world point or object, null to let go. */
    lookAt(target, weight = 1) { const w = clamp(Number(weight) || 0, 0, 1); return watch(target, { eyes: w, head: w, chest: 0.12 * w }); },
    /** Acted gaze: the eyes jump first, the head follows, the upper body joins last. */
    gaze(target, { weight = 1, eyes: e = 1, head: h = 1, body: b = 0.35, blink } = {}) {
      const w = positive(weight, 1, 'weight', 0, 1);
      return watch(target, { eyes: w * positive(e, 1, 'eyes', 0, 1), head: w * positive(h, 1, 'head', 0, 1), chest: w * positive(b, 0.35, 'body', 0, 1) }, blink);
    },
    /**
     * One-shot or held acting on top of the rest expression: express('smile', 0.8, { hold: 2 }) returns to rest
     * after 2 s, express(null) returns now. Takes effect on the next update().
     */
    express(name, weight, options) { face.express(name, weight, options); return person; },
    /** Persistent rest expression (name or mix) that express() cues return to; crossfades in `fade` seconds (default 1). */
    rest(name, weight, options) { face.rest(name, weight, options); return person; },
    /** Move the mouth with a voice handle (read every frame; visemes() shapes the mouth), a function, a level 0..1, or null to stop. */
    speak(voiceOrLevel) { face.speak(voiceOrLevel); return person; },
    /** Extra head turn from an outer controller such as PresenceRig, in radians (pitch > 0 looks down), applied on the next update. */
    headOffset({ yaw = 0, pitch = 0, roll = 0 } = {}) {
      if (!Number.isFinite(yaw + pitch + roll)) throw TypeError('headOffset expects finite angles in radians');
      const n = control.nudge; n.yaw = clamp(yaw, -1, 1); n.pitch = clamp(pitch, -0.8, 0.8); n.roll = clamp(roll, -0.6, 0.6);
      return person;
    },
    reachLeft(target, options) { unlink(0); hold(0, target, options, 'reachLeft'); solve(); return report(0); },
    reachRight(target, options) { unlink(1); hold(1, target, options, 'reachRight'); solve(); return report(1); },
    holdBoth(leftTarget, rightTarget, options = {}) {
      unlink(0); unlink(1);
      hold(0, leftTarget, options, 'holdBoth'); hold(1, rightTarget, options, 'holdBoth');
      const span = new Vector3().subVectors(held[1].point, held[0].point);
      if (!options.axis && !options.orientation && span.length() > 0.02) for (const h of held) { h.axis.copy(span).normalize(); h.hasAxis = true; }
      solve();
      const left = report(0), right = report(1);
      return { left, right, reachable: left.reachable && right.reachable, error: Math.max(left.error, right.error) };
    },
    /** Let go with both hands. Ends a linkHands() connection too. */
    releaseHands() { unlink(0); unlink(1); release(0); release(1); solve(); return person; },
    /** Put the soles on world points or objects (the floor under the ankle). null gives a foot back to the posture. */
    setFootTargets(left, right, { weight = 1 } = {}) {
      [left, right].forEach((target, i) => {
        if (target === undefined) return;
        const f = planted[i], w = positive(weight, 1, 'weight', 0, 1);
        if (target !== null) { readPoint(target, f.point, 'setFootTargets'); f.source = target.isObject3D ? target : null; }
        if (f.active === (target !== null) && f.weight === w) return; // a moving target never restarts the fade
        f.from = control.foot[i].weight; f.at = time; f.active = target !== null; f.weight = w;
      });
      solve();
      const a = reportFoot(0), b = reportFoot(1);
      return { left: a, right: b, reachable: a.reachable && b.reachable, error: Math.max(a.error, b.error) };
    },
    releaseFeet() { person.setFootTargets(null, null); return person; },
    /** World terrain (x, z) => y under the soles, or null for a flat floor. */
    get groundHeight() { return terrain; },
    set groundHeight(fn) { setGround(fn); solve(0, true); },
    /** 0 dry .. 1 soaked. `soakLine` limits it to the part below a height above the soles (metres), null soaks everything. */
    get wetness() { return wet.value.x; }, set wetness(v) { soak(v, person.soakLine); },
    get soakLine() { return wet.value.y > 100 ? null : wet.value.y; }, set soakLine(v) { soak(wet.value.x, v); },
    update(value = 0, isAbsolute = false) {
      if (disposed) return person;
      if (!Number.isFinite(value)) throw TypeError('update expects a finite time in seconds');
      const last = time, seek = !started;
      time = isAbsolute ? value : time + value; started = true; const dt = time - last;
      advance(dt, seek || dt < 0 || dt > 0.25); return person;
    },
    dispose() {
      if (disposed) return;
      unlink(0); unlink(1);
      disposed = true; group.removeFromParent();
      for (const m of meshes) m.geometry.dispose();
      for (const m of materials) m.dispose();
      skeleton.dispose(); releaseWeave();
    }
  };
  const inner = { person, B, pose, group, held, release, solve, links: new Set(), gait: () => (current.name === 'walk' ? Math.sin((TAU * (current.gait ? gait.clock : time * current.speed)) / walkPeriod(B)) : 0) };
  INNER.set(person, inner);
  setGround(groundHeight); soak(wetness, soakLine); face.rest(expression, 1, { fade: 0 });
  solve(0, true);
  return person;
}

/**
 * Build several people at once. Returns an array with `group`, `update(value, isAbsolute)` and `dispose()` added.
 * All figures share the scratch memory of the builder, the weave texture and two shader programs.
 */
export function makePeople(specs, { group = new Group() } = {}) {
  if (!Array.isArray(specs) || !specs.length) throw TypeError('makePeople expects a non-empty array of makePerson options');
  const people = [];
  try { for (const { position = null, yaw = 0, ...spec } of specs) {
    const person = makePerson(spec); people.push(person); group.add(person.group);
    if (position) readPoint(position, person.group.position, 'position'); person.group.rotation.y = yaw;
  } } catch (error) { for (const person of people) person.dispose(); throw error; }
  if (!group.name) group.name = 'People';
  return Object.assign(people, {
    group,
    update(value, isAbsolute) { for (const person of people) person.update(value, isAbsolute); return people; },
    dispose() { for (const person of people) person.dispose(); group.removeFromParent(); }
  });
}

// Holding hands

const _sa = /* @__PURE__ */ new Vector3(), _sb = /* @__PURE__ */ new Vector3(), _side = /* @__PURE__ */ new Vector3(), _ahead = /* @__PURE__ */ new Vector3(), _meet = /* @__PURE__ */ new Vector3(), _down = /* @__PURE__ */ new Vector3(), _fa = /* @__PURE__ */ new Vector3(), _pa = /* @__PURE__ */ new Vector3(), _qa = /* @__PURE__ */ new Quaternion(), _qb = /* @__PURE__ */ new Quaternion();
/** Hand rotation from finger direction `f` and the direction `p` the palm faces. */
function handBasis(q, f, p, i) {
  _y.copy(f).normalize().negate(); _x.copy(p).multiplyScalar(i ? 1 : -1); _x.addScaledVector(_y, -_x.dot(_y)).normalize();
  return q.setFromRotationMatrix(_m.makeBasis(_x, _y, _z.crossVectors(_x, _y)));
}

/**
 * Two people hold hands. The meeting point follows both shoulders, so it works for walking side by side, for an adult
 * with a child and for standing face to face. Both wrists turn palm to palm. `hands` is 'auto' or [handOfA, handOfB].
 */
export function linkHands(personA, personB, { hands = 'auto', grip = 0.62, swing = 1, height = null } = {}) {
  const a = INNER.get(personA), b = INNER.get(personB), index = { left: 0, right: 1 };
  if (!a || !b || a === b) throw TypeError('linkHands expects two different people from makePerson');
  if (hands !== 'auto' && !(Array.isArray(hands) && hands.length === 2 && hands.every(h => Object.hasOwn(index, h)))) throw RangeError("hands expects 'auto' or two of 'left', 'right'");
  positive(grip, 0.62, 'grip', 0, 1); positive(swing, 1, 'swing', 0, 3); positive(height, 1, 'height', 0, 10);
  a.group.updateWorldMatrix(true, false); b.group.updateWorldMatrix(true, false);
  const nearer = (me, other) => (other.group.getWorldPosition(new Vector3()).applyMatrix4(new Matrix4().copy(me.group.matrixWorld).invert()).x >= 0 ? 0 : 1);
  const side = hands === 'auto' ? [nearer(a, b), nearer(b, a)] : hands.map(h => index[h]), members = [a, b], meet = new Vector3();
  for (let k = 0; k < 2; k++) for (const link of [...members[k].links]) if (link.uses(members[k], side[k])) link.drop();
  let active = true, reachable = true;

  function place() {
    const scale = members.map(m => m.group.matrixWorld.getMaxScaleOnAxis()), arm = members.map((m, k) => (m.B.upper + m.B.fore + 0.5 * m.B.hand) * scale[k]);
    _sa.copy(a.pose.rest[side[0]]).applyMatrix4(a.group.matrixWorld); _sb.copy(b.pose.rest[side[1]]).applyMatrix4(b.group.matrixWorld);
    _side.subVectors(_sb, _sa).setY(0); const gap = _side.length();
    if (gap > 1e-4) _side.multiplyScalar(1 / gap); else _side.set(1, 0, 0).transformDirection(a.group.matrixWorld);
    _ahead.set(0, 0, 1).transformDirection(a.group.matrixWorld).add(_v.set(0, 0, 1).transformDirection(b.group.matrixWorld)).setY(0);
    _ahead.addScaledVector(_side, -_ahead.dot(_side)); if (_ahead.lengthSq() < 0.05) _ahead.crossVectors(_side, UP); _ahead.normalize();
    // Each arm can hang this low at its horizontal distance. The hands meet above the lower limit of both.
    const share = arm[0] / (arm[0] + arm[1]), flat = [gap * share, gap * (1 - share)], floor = [_sa.y, _sb.y].map((y, k) => y - Math.sqrt(Math.max(0, (0.965 * arm[k]) ** 2 - flat[k] ** 2)));
    reachable = flat[0] < 0.99 * arm[0] && flat[1] < 0.99 * arm[1];
    meet.copy(_sa).addScaledVector(_side, flat[0]); meet.y = height === null ? Math.max(floor[0], floor[1]) + 0.01 : (a.group.matrixWorld.elements[13] + b.group.matrixWorld.elements[13]) / 2 + height;
    meet.addScaledVector(_ahead, 0.035 + 0.075 * swing * (a.gait() || b.gait()));
    // Arms down: fingers cross and the palms face each other. Arms stretched out: the hands hook, one palm up, one down.
    const wide = smooth(0.62, 0.9, Math.max(flat[0] / arm[0], flat[1] / arm[1]));
    for (let k = 0; k < 2; k++) {
      const m = members[k], i = side[k], dir = k ? -1 : 1, h = m.held[i], cross = 0.5 * dir;
      _pa.copy(_side).multiplyScalar(dir); _fa.set(0, -Math.cos(cross), 0).addScaledVector(_ahead, Math.sin(cross)); handBasis(_qa, _fa, _pa, i);
      if (wide > 0) { _fa.copy(_side).multiplyScalar(dir); _pa.set(0, dir, 0); _qa.slerp(handBasis(_qb, _fa, _pa, i), wide); }
      h.active = true; h.source = null; h.point.copy(meet); h.curl = grip; h.hasAxis = h.hasPole = false; h.hasQuat = true; h.quat.copy(_qa);
    }
  }
  const link = {
    uses: (m, i) => (m === a && i === side[0]) || (m === b && i === side[1]),
    /** Called after one member moved: both get the same meeting point, the other one is solved again in place. */
    follow(m) { if (!active) return; m.group.updateWorldMatrix(true, false); (m === a ? b : a).group.updateWorldMatrix(true, false); place(); a.solve(); b.solve(); },
    drop() { if (!active) return; active = false; a.links.delete(link); b.links.delete(link); a.release(side[0]); b.release(side[1]); }
  };
  a.links.add(link); b.links.add(link); link.follow(a);
  const gripError = (m, i) => _meet.copy(m.pose.grip[i]).applyMatrix4(m.group.matrixWorld).distanceTo(meet);
  return {
    hands: side.map(i => (i ? 'right' : 'left')),
    /** World point where both palms meet. Read it, for example, to hang a lantern between two people. */
    point: meet,
    get active() { return active; },
    get reachable() { return active && reachable && a.pose.reachable[side[0]] && b.pose.reachable[side[1]]; },
    /** Larger distance of the two palms from the meeting point, in metres. */
    get error() { return Math.max(gripError(a, side[0]), gripError(b, side[1])); },
    /** Solve again after moving one of the groups without calling update(). */
    refresh() { link.follow(a); return this; },
    release() { if (active) { link.drop(); a.solve(); b.solve(); } }
  };
}


// Crowd

const ACTIONS = /* @__PURE__ */ Object.freeze({ stand: 'stand', walk: 'walk', pull: 'pull', sit: 'sit', gather: 'stand', cheer: 'cheer', wave: 'wave', brace: 'brace', shiver: 'shiver', kneel: 'kneel' });
const AGE_RANGES = /* @__PURE__ */ Object.freeze({ child: [4.6, 9], teen: [12, 16], adult: [21, 52], elder: [66, 82] });
const PER = /* @__PURE__ */ Object.freeze([1, 8, 1, 2, 2]); // instance rows per agent in each classic mesh
const PART_NAMES = /* @__PURE__ */ Object.freeze(['CrowdTorsos', 'CrowdLimbs', 'CrowdHeads', 'CrowdHands', 'CrowdShoes']);
const TIER_NAMES = /* @__PURE__ */ Object.freeze(['Near', 'Mid', 'Low']);
const SMALL_CROWD = 32;     // larger crowds draw hands and shoes without shadows
const CROWD_METRES = 1.74;  // the unit figure is 1 high; surface patterns are sized for an adult
const FAR_LEVEL = MID;      // index level of the far figure; its shadow uses LOW

/** Compose one instance matrix: agent placement (cos, sin, position) times a local rotation, translation and scale. */
function putMatrix(out, o, c, s, at, p, q, sx, sy, sz) {
  const { x, y, z, w } = q, x2 = x + x, y2 = y + y, z2 = z + z;
  const xx = x * x2, xy = x * y2, xz = x * z2, yy = y * y2, yz = y * z2, zz = z * z2, wx = w * x2, wy = w * y2, wz = w * z2;
  const ax = (1 - yy - zz) * sx, az = (xz - wy) * sx, bx = (xy - wz) * sy, bz = (yz + wx) * sy, cx = (xz + wy) * sz, cz = (1 - xx - yy) * sz;
  out[o] = c * ax + s * az; out[o + 1] = (xy + wz) * sx; out[o + 2] = c * az - s * ax; out[o + 3] = 0;
  out[o + 4] = c * bx + s * bz; out[o + 5] = (1 - xx - zz) * sy; out[o + 6] = c * bz - s * bx; out[o + 7] = 0;
  out[o + 8] = c * cx + s * cz; out[o + 9] = (yz - wx) * sz; out[o + 10] = c * cz - s * cx; out[o + 11] = 0;
  out[o + 12] = at.x + c * p.x + s * p.z; out[o + 13] = at.y + p.y; out[o + 14] = at.z + c * p.z - s * p.x; out[o + 15] = 1;
}

/** The five parts of the unit figure (height 1). Each carries HIGH, MID and LOW index levels over one vertex buffer. */
function crowdGeometry() {
  const B = makeBody(30, 1, 1), white = new Color(1, 1, 1), rnd = randomFrom(3), M = CROWD_METRES, geometries = [];
  const shape = torsoShape(B, 'casual'), N = 12, rows = [[B.neckY - 0.01, 0.033, 0.034], [B.neckY + 0.016, 0.037, 0.039]];
  for (let j = 0; j < N; j++) { const y = lerp(B.neckY + 0.002, shape.hemY, j / (N - 1)), r = shape.at(y); rows.push([y, r[0], r[1], 0, r[2]]); }
  const e = rows[rows.length - 1]; rows.push([e[0] - 0.012, e[1] * 0.93, e[2] * 0.92, 0, e[4]], [e[0] - 0.018, 0, 0, 0, e[4]]);
  const torso = new LodSculpt(M), last = rows.length - 1;
  torso.loft(rows, 28, {
    square: 0.92, step: [2, 2, 4, 3], hold: [0, 1, 2, last - 1, last],
    paint: (c, p, u, j) => {
      if (j >= N + 3) return tone(c, white, 0.3);
      if (j < 3) return tone(c, white, 1.18);
      const dark = 0.62 * bell(p.y - shape.waist + 0.004, 0.012) + 0.2 * bell(p.y - B.neckY, 0.02) + 0.18 * smooth(0.085, 0.11, Math.abs(p.x)) * bell(p.y - B.shoulderY + 0.05, 0.05);
      tone(c, white, 1 - dark);
    }
  });
  geometries.push(torso.build({ origin: new Vector3(0, B.hipY, 0) }));
  // One limb segment serves upper arm, forearm, thigh and shin: length 1 along -Y, radius widened to 0.16 so the weave stays metric.
  const limb = new LodSculpt(0.35), list = [[0.1, 0], [0.07, 0.62], [0, 0.98]], R = 10;
  for (let k = 1; k < R; k++) list.push([-k / R, lerp(1, 0.78, (k / R) ** 1.2)]);
  list.push([-1, 0.76], [-1.05, 0.5], [-1.07, 0]);
  const end = list.length - 1;
  limb.loft(list.map(([y, r]) => [y, r * 0.16]), 16, { step: [2, 3, 4, 9], hold: [0, 1, 2, end - 2, end - 1, end], paint: (c, p) => tone(c, white, 1 - 0.12 * smooth(-0.8, -1, p.y)) });
  geometries.push(limb.build());
  const frame = headFrame(B, null, true), head = new LodSculpt(M), skull = new Vector3(0, B.skullY, 0);
  sculptHead(head, B, { skin: white, hair: white, iris: new Color('#3a2415'), accent: white, hairStyle: 'short', rnd, coded: true }, frame);
  geometries.push(head.build({ origin: skull }));
  // One hand serves both sides: the right one is a mirrored instance, so every triangle also exists with flipped winding.
  const hand = new LodSculpt(M);
  sculptHand(hand, B, { skin: white }, 0, { curl: 0.62, twoSided: true });
  geometries.push(hand.build({ origin: new Vector3(B.shoulderX, B.shoulderY - B.upper - B.fore, 0) }));
  const shoe = new LodSculpt(M);
  sculptShoe(shoe, B, { leather: new Color('#4a3527'), sole: new Color('#17120f'), boots: false }, 0, true);
  geometries.push(shoe.build({ origin: new Vector3(0, B.ankleY, 0) }));
  return { B, geometries, frame, skull };
}

// The unit figure is built once. Every crowd gets its own copy of the buffers, so crowds dispose independently.
let template = null;
function copyLevels(g) {
  const copy = new BufferGeometry();
  for (const name in g.attributes) copy.setAttribute(name, g.attributes[name].clone());
  return setLodIndices(copy, lodIndices(g).map(a => a.clone()));
}
function crowdParts() {
  template ??= (() => { const t = crowdGeometry(); t.far = farGeometry(t.B); return t; })();
  return { ...template, geometries: template.geometries.map(copyLevels), far: copyLevels(template.far) };
}

/** Face uniforms of the coded crowd head, in the metre-scaled space of its geometry. */
function crowdFace({ frame, skull }) {
  const at = v => v.clone().sub(skull).multiplyScalar(CROWD_METRES);
  return faceUniforms({ centre: at(frame.centre), h: frame.h * CROWD_METRES, eye: at(frame.eye), radius: frame.radius * CROWD_METRES }, { iris: new Color('#3a2415'), brow: new Color('#2e221b') });
}

/**
 * Far figure: trunk, head, arms, thighs and shins as rigid segments of the unit figure in one mesh. Colour weights
 * pick garment (red), trousers (green) and skin (blue) per instance; zero weights are shoes, or hair on segment + 8.
 */
function farGeometry(B) {
  const sc = new LodSculpt(CROWD_METRES), seg = [], wrist = B.shoulderY - B.upper - B.fore, r = 0.5 * B.head;
  const garment = c => { c[0] = 1; c[1] = 0; c[2] = 0; c[3] = 0; }, legs = c => { c[0] = 0; c[1] = 1; c[2] = 0; c[3] = 0; };
  const skin = c => { c[0] = 0; c[1] = 0; c[2] = 1; c[3] = 0; }, shoe = c => { c[0] = c[1] = c[2] = c[3] = 0; }, hair = c => { c[0] = c[1] = c[2] = 0; c[3] = 1; };
  let from = 0;
  const mark = code => { for (let v = from; v < sc.count; v++) seg[v] = code; from = sc.count; };
  sc.loft([
    [B.hipY - 0.07, 0, 0], [B.hipY - 0.065, 0.07, 0.05], [B.hipY - 0.03, 0.088, 0.062], [B.hipY + 0.02, 0.085, 0.058],
    [lerp(B.hipY, B.shoulderY, 0.4), 0.078, 0.052], [lerp(B.hipY, B.shoulderY, 0.75), 0.092, 0.058], [B.shoulderY - 0.012, 0.102, 0.054],
    [B.shoulderY + 0.01, 0.075, 0.045], [B.neckY - 0.005, 0.03, 0.03], [B.chin + 0.01, 0.027, 0.028]
  ], 10, { step: [2, 2, 2, 3], hold: [0, 9], paint: (c, p) => (p.y > B.neckY - 0.01 ? skin(c) : p.y < B.hipY + 0.005 ? legs(c) : garment(c)) });
  sc.ball(new Vector3(0, B.chin + r * 0.95, 0.004), r * 0.8, r, r * 0.9, 10, 7, {
    step: [2, 2, 2, 3], paint: (c, p) => ((p.y > B.chin + r * 1.35 || (p.z < -r * 0.3 && p.y > B.chin + r * 0.55)) ? hair(c) : skin(c))
  });
  mark(0);
  for (let i = 0; i < 2; i++) {
    const m = i ? -1 : 1, x = m * B.shoulderX, hx = m * B.hipX;
    sc.tube([new Vector3(x, B.shoulderY + 0.012, 0), new Vector3(x, B.shoulderY - B.upper, 0), new Vector3(x, wrist, 0.004), new Vector3(x, wrist - 0.07, 0.008)], [0.03, 0.025, 0.021, 0.019], 6, { step: [2, 1, 3, 1], paint: (c, p) => (p.y < wrist + 0.004 ? skin(c) : garment(c)) });
    mark(1 + i);
    sc.tube([new Vector3(hx, B.hipY + 0.01, 0), new Vector3(hx, B.kneeY, 0)], [0.052, 0.04], 6, { step: [2, 1, 3, 1], paint: legs });
    mark(3 + i);
    sc.tube([new Vector3(hx, B.kneeY + 0.01, 0), new Vector3(hx, B.ankleY + 0.01, -0.004)], [0.038, 0.028], 6, { step: [2, 1, 3, 1], paint: (c, p) => (p.y < B.ankleY + 0.02 ? shoe(c) : legs(c)) });
    sc.ball(new Vector3(hx, B.ankleY * 0.7, 0.03), 0.026, 0.024, 0.062, 6, 4, { step: [2, 1, 3, 2], paint: shoe });
    mark(5 + i);
  }
  const g = sc.build(), color = g.attributes.color, codes = new Float32Array(color.count);
  for (let v = 0; v < color.count; v++) { codes[v] = seg[v] + (color.getW(v) > 0.5 ? 8 : 0); color.setW(v, 1); }
  g.setAttribute('saltSeg', new BufferAttribute(codes, 1));
  return g;
}

/** Colour, depth and distance materials of the far figure. All three run the same motion, so shadows move along. */
function farMaterials(B, uniforms) {
  const motion = farMotionGLSL({ hipX: B.hipX, hipY: B.hipY, kneeY: B.kneeY, shoulderX: B.shoulderX, shoulderY: B.shoulderY, sitDrop: B.kneeY + 0.02 - B.hipY, kneelDrop: B.thigh + 0.034 - B.hipY });
  const pose = patch => patch.uniforms(uniforms).vertex('common', motion).vertex('begin_vertex', 'transformed = saltFarPose( transformed, 1.0 );');
  const color = new MeshStandardMaterial({ vertexColors: true, roughness: 0.82, metalness: 0 });
  color.name = 'salt-crowd-far';
  hookMaterial(color, 'salt-crowd-far', patch => pose(patch).vertex('common', FAR_TONE_GLSL)
    .vertex('beginnormal_vertex', 'objectNormal = saltFarPose( objectNormal, 0.0 );')
    .vertex('color_vertex', /* glsl */`
      #if defined( USE_INSTANCING ) && defined( USE_COLOR_ALPHA )
        vec3 saltRest = floor( saltSeg + 0.5 ) > 7.5 ? saltFarHair( saltTone.w ) : vec3( 0.03, 0.026, 0.023 );
        vColor = vec4( color.r * saltUnpack( saltTone.x ) + color.g * saltUnpack( saltTone.y ) + color.b * saltUnpack( saltTone.z ) +
          max( 0.0, 1.0 - color.r - color.g - color.b ) * saltRest, 1.0 );
      #endif`));
  const depth = new MeshDepthMaterial({ depthPacking: RGBADepthPacking }), distance = new MeshDistanceMaterial();
  depth.name = distance.name = 'salt-crowd-far-shadow';
  hookMaterial(depth, 'salt-crowd-far', pose);
  hookMaterial(distance, 'salt-crowd-far', pose);
  return [color, depth, distance];
}

const _k = /* @__PURE__ */ new Matrix4(), _row = /* @__PURE__ */ new Matrix4(), _scale = /* @__PURE__ */ new Vector3(), _viewport = /* @__PURE__ */ new Vector4();

/**
 * A crowd: every figure has its own age, height, build, colours, pose phase and planted feet. Agent coordinates are
 * local to `group`; `heightAt(x, z)` uses the same space.
 *
 * After update(), the five classic meshes (CrowdTorsos, CrowdLimbs, CrowdHeads, CrowdHands, CrowdShoes) hold every
 * agent in agent order: row = agent index x rows per agent (1, 8, 1, 2, 2), as in 1.3.2. Code may read or edit those
 * rows before the frame is drawn. With `tiers` (the default) they are not drawn themselves: before every camera pass
 * the crowd copies the rows of each visible agent into close-up, middle or low detail meshes, and draws far agents as
 * one GPU-animated figure. Replacing a classic geometry or material makes the crowd draw the classic meshes directly.
 */
export function makeCrowd(count = 60, {
  seed = 7, ages = ['child', 'adult', 'elder'], area = [28, 28], positions = null, heightAt = null,
  palette = ['#c94a38', '#2e6b8a', '#d89b32', '#4c7a56', '#7b4b7a', '#b86342'],
  skinPalette = ['#f0c8a8', '#d8a582', '#b9825d', '#8a593c'], action = 'stand', castShadow = true, tiers = true, detail = null
} = {}) {
  if (!Number.isInteger(count) || count < 1 || count > 5000) throw RangeError('makeCrowd count expects an integer 1..5000');
  if (!Array.isArray(ages) || !ages.length) throw TypeError('ages expects a non-empty array');
  if (!palette?.length || !skinPalette?.length) throw TypeError('palette and skinPalette expect at least one colour');
  if (heightAt !== null && typeof heightAt !== 'function') throw TypeError('heightAt expects a function (x, z) => y');
  if (positions && positions.length < count) throw RangeError(`positions needs ${count} entries, received ${positions.length}`);
  if (typeof tiers !== 'boolean') throw TypeError('tiers expects true or false');
  const readAction = name => { if (!Object.hasOwn(ACTIONS, name)) throw RangeError(`Unknown action "${name}". Allowed: ${Object.keys(ACTIONS).join(', ')}`); return name; };
  readAction(action);
  const rnd = randomFrom(seed), parts = crowdParts(), unit = parts.B, levels = new CrowdTiers(detail ?? {});
  const group = new Group(); group.name = 'Crowd';
  const materials = [clothMaterial(new Color(0.15, 0.145, 0.14), { metres: CROWD_METRES }), bodyMaterial({ metres: CROWD_METRES, face: crowdFace(parts) })];
  const materialOf = k => materials[k < 2 ? 0 : 1];
  let renderer = null, tiered = tiers, direct = false;

  // Triangles per agent at each level, used by the budget.
  const farGeometryLevels = parts.far, tris = parts.geometries.map(g => lodIndices(g).map(a => a.count / 3));
  const cost = Float64Array.from([HIGH, MID, LOW], level => tris.reduce((sum, t, k) => sum + t[level] * PER[k], 0));
  const farTriangles = lodIndices(farGeometryLevels)[FAR_LEVEL].count / 3, costs = Float64Array.of(cost[0], cost[1], cost[2], farTriangles);
  const directLevel = [HIGH, MID, LOW].find(level => count * cost[level] <= levels.budget) ?? LOW;

  const classic = parts.geometries.map((geometry, k) => {
    const rows = count * PER[k], mesh = new InstancedMesh(geometry, materialOf(k), rows);
    mesh.name = PART_NAMES[k]; mesh.castShadow = !!castShadow; mesh.receiveShadow = true; mesh.frustumCulled = false;
    mesh.instanceMatrix.setUsage(DynamicDrawUsage);
    mesh.instanceColor = new InstancedBufferAttribute(new Float32Array(rows * 3).fill(1), 3).setUsage(DynamicDrawUsage);
    mesh.onBeforeRender = (r, s, c, g) => { renderer = r; setGeometryLod(g, directLevel); };
    mesh.onBeforeShadow = (r, o, c, sc, g) => setGeometryLod(g, Math.min(LOW, directLevel + 1));
    return mesh;
  });
  const masks = classic.map(m => m.layers.mask);

  const tierGroup = new Group(), capacity = [count, count, count];
  tierGroup.name = 'CrowdTiers';
  const tierMeshes = [HIGH, MID, LOW].map((level, t) => parts.geometries.map((geometry, k) => {
    const rows = capacity[t] * PER[k], mesh = new InstancedMesh(lodView(geometry, level), materialOf(k), rows), shadow = Math.min(LOW, level + 1);
    mesh.name = PART_NAMES[k] + TIER_NAMES[t]; mesh.frustumCulled = false; mesh.count = 0; mesh.visible = false; mesh.receiveShadow = true;
    mesh.instanceMatrix.setUsage(DynamicDrawUsage);
    mesh.instanceColor = new InstancedBufferAttribute(new Float32Array(rows * 3), 3).setUsage(DynamicDrawUsage);
    mesh.onBeforeRender = (r, s, c, g) => { renderer = r; setGeometryLod(g, level); };
    mesh.onBeforeShadow = (r, o, c, sc, g) => setGeometryLod(g, shadow);
    tierGroup.add(mesh);
    return mesh;
  }));
  const farUniforms = { saltTime: { value: 0 } }, farMaterialSet = farMaterials(unit, farUniforms);
  const far = new InstanceStream(farGeometryLevels, farMaterialSet[0], { capacity: count, columns: ['saltMotion', 'saltTone'], name: 'CrowdFar' });
  const farMesh = far.mesh;
  farMesh.castShadow = !!castShadow; farMesh.receiveShadow = true; farMesh.customDepthMaterial = farMaterialSet[1]; farMesh.customDistanceMaterial = farMaterialSet[2];
  farMesh.onBeforeRender = (r, s, c, g) => { renderer = r; setGeometryLod(g, FAR_LEVEL); };
  farMesh.onBeforeShadow = (r, o, c, sc, g) => setGeometryLod(g, LOW);
  tierGroup.add(farMesh);
  group.add(cameraHook('CrowdCamera', camera => drawFor(camera)), ...classic, tierGroup);

  // Agents
  const trouserPalette = ['#2b2d33', '#3b3a3d', '#4a4036', '#2c3a48', '#5a5347'], garmentColor = new Color(), tint = new Color(), shoeTone = new Color();
  const colors = classic.map(m => m.instanceColor.array), agents = [], state = [];
  const putColor = (k, row, c) => { const a = colors[k], o = row * 3; a[o] = c.r; a[o + 1] = c.g; a[o + 2] = c.b; };
  const motion = new Float32Array(count * 4), tones = new Float64Array(count * 4), fit = new Float32Array(count * 16);
  let current = { action, speed: 1, sync: action === 'pull' ? 1 : 0 };
  for (let i = 0; i < count; i++) {
    const kind = ages[i < ages.length ? i : Math.floor(rnd() * ages.length)], range = AGE_RANGES[kind];
    const years = typeof kind === 'number' ? readAge(kind) : (readAge(kind), lerp(range[0], range[1], rnd()));
    const B = makeBody(years, growth(years)[0] * (0.955 + 0.09 * rnd()), 0.9 + 0.26 * rnd());
    const shade = 0.82 + 0.3 * rnd(), garment = palette[Math.floor(rnd() * palette.length)], skinHex = skinPalette[Math.floor(rnd() * skinPalette.length)];
    garmentColor.set(garment).multiplyScalar(shade);
    putColor(0, i, garmentColor);
    tint.set(trouserPalette[Math.floor(rnd() * trouserPalette.length)]);
    for (let k = 0; k < 8; k++) putColor(1, i * 8 + k, k < 4 ? garmentColor : tint);
    tones[i * 4] = packTone(garmentColor); tones[i * 4 + 1] = packTone(tint);
    tint.set(skinHex).multiplyScalar(0.94 + 0.12 * rnd());
    const light = tint.r * 0.4 + tint.g * 0.6, pick = rnd();
    const hairCode = years > 60 ? (pick < 0.55 ? 5 : 6) : light > 0.45 ? Math.floor(1 + pick * 3.99) : light > 0.25 ? Math.floor(pick * 2.99) : 0;
    tones[i * 4 + 2] = packTone(tint); tones[i * 4 + 3] = hairCode;
    tint.r = encodeHair(tint.r, hairCode);
    putColor(2, i, tint); putColor(3, i * 2, tint); putColor(3, i * 2 + 1, tint);
    shoeTone.setScalar(0.6 + 0.8 * rnd()); putColor(4, i * 2, shoeTone); putColor(4, i * 2 + 1, shoeTone);
    agents.push(new CrowdAgent(i, { age: years, height: B.H, color: garment, skin: skinHex, phase: rnd() * TAU }, apply));
    state.push({
      B, home: new Vector3(), facing: 0, base: 0, control: makeControl(), line: null, move: null, moving: 0, error: 0,
      turn: (rnd() > 0.5 ? 1 : -1) * lerp(2, 4.5, rnd()), gait: 0.9 + 0.2 * rnd(),
      at: 0, rule: current, prev: current, fadeAt: -Infinity, speed: 1, look: null, visible: true, shade
    });
  }

  const now = new Float64Array(CHANNELS), before = new Float64Array(CHANNELS), pose = makePose(), inverse = new Matrix4(), lookPoint = new Vector3();
  let time = 0, started = false, looking = false, lookSource = null, lookAt0 = -Infinity, lookFrom = 0, lookNow = 0, disposed = false, zone = area;
  const ground = (x, z, base) => { const y = heightAt ? heightAt(x, z) : 0; return (Number.isFinite(y) ? y : 0) + base; };
  const since = (at, span) => { const d = time - at; return d < 0 || d >= span ? 1 : smooth(0, span, d); };
  const toGroup = (target, out, name) => { readPoint(target, out, name); return out.applyMatrix4(inverse); };

  function scatter(size = zone) {
    const [w, d] = Array.isArray(size) ? size : [size, size];
    if (!(w > 0) || !(d > 0)) throw RangeError('scatter area expects [width, depth] in metres');
    zone = [w, d];
    for (let i = 0; i < count; i++) {
      let bx = 0, bz = 0, best = -1;
      for (let k = 0; k < 8; k++) { // best-candidate sampling keeps personal space without a visible grid
        const x = (rnd() - 0.5) * w, z = (rnd() - 0.5) * d; let near = Infinity;
        for (let j = 0; j < i; j++) { const h = state[j].home, e = (h.x - x) ** 2 + (h.z - z) ** 2; if (e < near) near = e; }
        if (near > best) { best = near; bx = x; bz = z; }
      }
      const s = state[i]; s.home.set(bx, 0, bz); s.base = 0; s.facing = (rnd() + rnd() - 1) * 1.5; s.line = null; s.move = null;
    }
  }
  const readHome = (p, s, name) => {
    const flat = Array.isArray(p) && p.length === 2;
    readPoint(flat ? [p[0], 0, p[1]] : p, s.home, name); s.base = heightAt ? 0 : s.home.y; s.home.y = 0;
  };
  if (positions) for (let i = 0; i < count; i++) { readHome(positions[i], state[i], 'positions'); state[i].facing = (rnd() + rnd() - 1) * 1.5; }
  else scatter(area);

  /** Closed-form placement at the current time. Walkers follow a circle through home, so nobody pops or drifts. */
  function place(i) {
    const s = state[i], a = agents[i], rule = s.rule; a.position.copy(s.home); a.heading = s.facing; s.moving = 0;
    if (rule.action === 'walk') {
      const w = (walkSpeedOf(s.B) * s.gait * rule.speed * s.speed * (time - s.at)) / s.turn;
      a.position.x += s.turn * (Math.cos(s.facing) - Math.cos(s.facing + w)); a.position.z += s.turn * (Math.sin(s.facing + w) - Math.sin(s.facing));
      a.heading = wrapAngle(s.facing + w);
    } else if (s.move) {
      const m = s.move, u = started ? clamp((time - m.at) / m.span, 0, 1) : 1, e = time < m.at ? 1 : u;
      a.position.lerpVectors(m.from, s.home, e); s.moving = e < 1 ? Math.min(1, Math.min(e, 1 - e) * 8) : 0;
      const arrive = smooth(0.85, 1, e), leave = smooth(0, 0.12, e);
      a.heading = m.facing + wrapAngle(m.travel - m.facing) * leave; a.heading += wrapAngle(s.facing - a.heading) * arrive;
    }
    a.position.y = ground(a.position.x, a.position.z, s.base);
  }
  function settleOne(i) { // the current placement becomes home before the rule that produced it changes
    place(i); const s = state[i], a = agents[i]; s.home.set(a.position.x, 0, a.position.z); s.facing = a.heading; s.move = null; s.at = time;
  }
  function settle() { for (let i = 0; i < count; i++) settleOne(i); }
  function follow(rule, fade) {
    current = rule;
    for (let i = 0; i < count; i++) { const s = state[i]; s.prev = fade ? s.rule : rule; s.rule = rule; s.fadeAt = fade ? time : -Infinity; agents[i].action = null; }
  }

  function writeChannels(S, rule, s, a) {
    const pace = rule.action === 'walk' ? s.gait : 1, offset = a.phase * (1 - rule.sync), speed = rule.speed * s.speed;
    if (s.line && rule.action === 'stand') { // waiting on the rope: braced and breathing, at the slack end of the pull
      writePosture(S, 'pull', -Math.PI / 5.4, s.B, s.line.lean, 0);
      const breath = Math.sin(time * 1.75 * speed + offset); S[BREATH] = 0.013 * breath; S[SHRUG] = 0.002 * breath;
      S[H_YAW] = 0.18 * Math.sin(time * 0.4 * speed + a.phase); return;
    }
    // Holding crews swing around their planted feet, so only unsynchronized groups get an individual phase.
    writePosture(S, ACTIONS[rule.action], time * speed * pace + offset, s.B, s.line ? s.line.lean : 1, rule.sync >= 1 && rule.action !== 'pull' ? 0 : offset);
  }

  /** Motion program, cycle rate and offset of the far figure, matched to the CPU cycle so a tier change does not jump. */
  function farMotion(i, s, a) {
    const rule = s.rule, B = s.B, o = i * 4, period = walkPeriod(B), speed = rule.speed * s.speed;
    let code = s.line && rule.action === 'stand' ? FAR_MOTION.pull : FAR_MOTION[ACTIONS[rule.action]] ?? FAR_MOTION.stand, k = s.line ? s.line.lean : 1, rate = speed, offset = a.phase * (1 - rule.sync);
    if (s.moving > 0.5) { const f = Math.max(0.4, s.move.pace / walkSpeedOf(B)); code = FAR_MOTION.walk; rate = f / period; offset = 0; k = Math.max(0.5, Math.min(1, s.move.pace / walkSpeedOf(B))); }
    else if (code === FAR_MOTION.walk) { rate = (speed * s.gait) / period; offset /= period; }
    motion[o] = offset - Math.floor(offset); motion[o + 1] = rate; motion[o + 2] = code; motion[o + 3] = k;
    if (code !== FAR_MOTION.walk) motion[o] = offset;
  }

  // Every agent's 14 rows in its own frame: torso, 8 limb segments, head, 2 hands, 2 shoes. update() places them on
  // every call; it poses again only agents that the last frame drew with CPU detail, or every agent without tiers.
  const ROWS = 14, ROW_MESH = [0, 1, 1, 1, 1, 1, 1, 1, 1, 2, 3, 3, 4, 4], ROW_SUB = [0, 0, 1, 2, 3, 4, 5, 6, 7, 0, 0, 1, 0, 1];
  const local = new Float32Array(count * ROWS * 16), fresh = new Uint8Array(count), need = new Uint8Array(count).fill(1);
  const torsoQ = new Quaternion(), unitTorso = unit.neckY - unit.hipY, ORIGIN = new Vector3(), _written = new Matrix4(), _edit = new Matrix4();
  let gazeTarget = lookPoint, updates = 0, passOf = -1;

  /** Places agent i at the current time and turns it towards its gaze target. Returns the gaze weight. */
  function turnAgent(i) {
    const s = state[i], a = agents[i], rule = s.rule;
    place(i);
    // An agent's own target wins over the crowd's, both fade in and out over 0.4 s.
    let weight = lookNow; gazeTarget = lookPoint;
    if (s.look) {
      const own = s.look, w = lerp(own.from, own.on ? 1 : 0, started ? since(own.at, 0.4) : 1);
      if (!own.on && w <= 0) s.look = null;
      else { weight = w; gazeTarget = own.point; if (own.source?.isObject3D) toGroup(own.source, own.point, 'lookAt'); }
    }
    if (weight > 0 && !s.line && rule.action !== 'walk' && rule.action !== 'sit') {
      const off = wrapAngle(Math.atan2(gazeTarget.x - a.position.x, gazeTarget.z - a.position.z) - a.heading);
      a.heading = wrapAngle(a.heading + (off - clamp(off, -0.7, 0.7)) * weight);
    }
    return weight;
  }
  const toAgent = (v, w, c, sn, at) => { const x = w.x - at.x, z = w.z - at.z; return v.set(c * x - sn * z, w.y - at.y, c * z + sn * x); };

  /** Solves the pose of agent i into its local rows. */
  function poseAgent(i, weight) {
    const s = state[i], a = agents[i], B = s.B, control = s.control, rule = s.rule, base = i * ROWS * 16;
    writeChannels(now, rule, s, a);
    if (s.line) { now[FOOT + 3] += s.line.tiptoe; now[FOOT + 8] += s.line.tiptoe; }
    const mix = started ? since(s.fadeAt, 0.5) : 1;
    if (mix < 1 && s.prev !== rule) { writeChannels(before, s.prev, s, a); for (let k = 0; k < CHANNELS; k++) now[k] = lerp(before[k], now[k], mix); }
    if (s.moving > 0) {
      const step = Math.min(1, s.move.pace / walkSpeedOf(B));
      writePosture(before, 'walk', time * Math.max(0.4, s.move.pace / walkSpeedOf(B)), B, Math.max(0.5, step), 0);
      for (let k = 0; k < CHANNELS; k++) now[k] = lerp(now[k], before[k], s.moving);
    }
    const c = Math.cos(a.heading), sn = Math.sin(a.heading), at = a.position;
    control.lookWeight = weight * (rule.action === 'pull' || s.moving ? 0.6 : 0.95);
    if (weight > 0) toAgent(control.look, gazeTarget, c, sn, at);
    for (let k = 0; k < 2; k++) {
      const h = control.hold[k]; h.weight = s.line ? 1 : 0;
      if (s.line) { toAgent(h.point, s.line.point[k], c, sn, at); const d = s.line.axis; h.axis.set(c * d.x - sn * d.z, d.y, c * d.z + sn * d.x); h.hasAxis = true; }
    }
    solvePose(B, now, pose, control, false);
    const { pos, quat } = pose, r = B.limb, g = B.girth;
    _y.subVectors(pos[NECK], pos[HIPS]); const len = _y.length(); _y.multiplyScalar(1 / len);
    _x.set(1, 0, 0).applyQuaternion(quat[SPINE]); _z.crossVectors(_x, _y).normalize(); _x.crossVectors(_y, _z);
    torsoQ.setFromRotationMatrix(_m.makeBasis(_x, _y, _z));
    const sx = B.shoulderX / unit.shoulderX * 0.5 + g * 0.5, sy = len / unitTorso, sz = g * (1 + pose.breath);
    putMatrix(local, base, 1, 0, ORIGIN, pos[HIPS], torsoQ, sx, sy, sz);
    for (let k = 0; k < 2; k++) {
      const arm = ARM + 6 * k, leg = LEG + 3 * k, o = base + 16 + k * 32, o2 = base + 80 + k * 32, w = 1 / 0.16;
      putMatrix(local, o, 1, 0, ORIGIN, pos[arm], quat[arm], 0.0315 * r * w, B.upper, 0.0325 * r * w);
      putMatrix(local, o + 16, 1, 0, ORIGIN, pos[arm + 1], quat[arm + 1], 0.0255 * r * w, B.fore * 0.97, 0.026 * r * w);
      putMatrix(local, o2, 1, 0, ORIGIN, pos[leg], quat[leg], 0.046 * r * w, B.thigh, 0.049 * r * w);
      putMatrix(local, o2 + 16, 1, 0, ORIGIN, pos[leg + 1], quat[leg + 1], 0.0365 * r * w, B.shin, 0.0385 * r * w);
      const hs = B.hand / unit.hand; putMatrix(local, base + 160 + k * 16, 1, 0, ORIGIN, pos[arm + 2], quat[arm + 2], k ? -hs : hs, hs, hs);
      putMatrix(local, base + 192 + k * 16, 1, 0, ORIGIN, pos[leg + 2], quat[leg + 2], r, B.ankleY / unit.ankleY, B.H);
    }
    const hd = B.head / unit.head;
    _v.set(0, B.skullY - B.neckY, 0).applyQuaternion(quat[HEAD]).add(pos[NECK]);
    putMatrix(local, base + 144, 1, 0, ORIGIN, _v, quat[HEAD], hd, hd, hd);
    s.error = s.line ? Math.max(pose.grip[0].distanceTo(control.hold[0].point), pose.grip[1].distanceTo(control.hold[1].point)) : 0;
    // Far figure: torso row x fit = placement x unit scale, so code that moves the rows moves far agents too.
    _m.compose(pos[HIPS], torsoQ, _scale.set(sx, sy, sz)).invert();
    _m.multiply(_k.makeScale(g / unit.girth, B.H, g / unit.girth)).toArray(fit, i * 16);
    fresh[i] = 1;
  }

  /** Writes the local rows of agent i, placed at its position and heading, into the classic meshes. */
  function placeRows(i, A) {
    const a = agents[i], c = Math.cos(a.heading), s = Math.sin(a.heading), px = a.position.x, py = a.position.y, pz = a.position.z;
    for (let r = 0, o = i * ROWS * 16; r < ROWS; r++, o += 16) {
      const k = ROW_MESH[r], dst = A[k], d = (i * PER[k] + ROW_SUB[r]) * 16;
      for (let e = 0; e < 12; e += 4) { const x = local[o + e], z = local[o + e + 2]; dst[d + e] = c * x + s * z; dst[d + e + 1] = local[o + e + 1]; dst[d + e + 2] = c * z - s * x; dst[d + e + 3] = 0; }
      const x = local[o + 12], z = local[o + 14];
      dst[d + 12] = px + c * x + s * z; dst[d + 13] = py + local[o + 13]; dst[d + 14] = pz + c * z - s * x; dst[d + 15] = 1;
    }
  }

  function solveAgent(i, A, full) {
    const s = state[i], weight = turnAgent(i);
    if (!s.visible) { for (let k = 0; k < 5; k++) A[k].fill(0, i * PER[k] * 16, (i + 1) * PER[k] * 16); s.error = 0; return; }
    if (full) poseAgent(i, weight); else fresh[i] = 0;
    placeRows(i, A);
    farMotion(i, s, agents[i]);
  }

  /**
   * An agent that leaves the far tier is posed right before it is drawn. Code may have moved its rows since update(),
   * so the change from the rows that update() wrote to the rows found now is applied to the new pose as well.
   */
  function refresh(i, A) {
    const a = agents[i], c = Math.cos(a.heading), s = Math.sin(a.heading), p = a.position;
    _written.fromArray(local, i * ROWS * 16).premultiply(_edit.set(c, 0, s, p.x, 0, 1, 0, p.y, -s, 0, c, p.z, 0, 0, 0, 1));
    _edit.fromArray(A[0], i * 16).multiply(_written.invert());
    poseAgent(i, turnAgent(i)); placeRows(i, A);
    const e = _edit.elements;
    let moved = false;
    for (let k = 0; k < 16 && !moved; k++) moved = Math.abs(e[k] - (k % 5 === 0 ? 1 : 0)) > 1e-4;
    if (moved) for (let r = 0; r < ROWS; r++) {
      const k = ROW_MESH[r], d = (i * PER[k] + ROW_SUB[r]) * 16;
      _written.fromArray(A[k], d).premultiply(_edit).toArray(A[k], d);
    }
  }

  // Index of the first replaced classic part: 2k for a geometry, 2k + 1 for a material, -1 when all are the originals.
  const replacedPart = () => { for (let k = 0; k < 5; k++) { const m = classic[k]; if (m.geometry !== parts.geometries[k]) return 2 * k; if (m.material !== materialOf(k)) return 2 * k + 1; } return -1; };
  const replacedNow = () => replacedPart() >= 0;
  function solve(only = -1) {
    group.updateWorldMatrix(true, false); inverse.copy(group.matrixWorld).invert();
    lookNow = lerp(lookFrom, looking ? 1 : 0, started ? since(lookAt0, 0.4) : 1);
    if (lookSource) toGroup(lookSource, lookPoint, 'lookAt');
    const A = classic.map(m => m.instanceMatrix.array), all = !tiered || direct || replacedNow();
    if (only >= 0) solveAgent(only, A, true);
    else { for (let i = 0; i < count; i++) solveAgent(i, A, all || need[i] === 1); updates++; }
    classic.forEach(m => { m.instanceMatrix.needsUpdate = true; m.boundingBox = null; m.boundingSphere = null; });
  }

  // Drawing: per camera, before the tier meshes are collected.
  const X = new Float32Array(count), Y = new Float32Array(count), Z = new Float32Array(count), height = new Float32Array(count), on = new Uint8Array(count), tierOf = new Int8Array(count);
  const listed = [new Int32Array(count + 1), new Int32Array(count + 1), new Int32Array(count + 1)];
  let colorVersion = 0, warned = false;
  const swapName = [-1, null]; // last replaced part index and its name, so direct frames do not build strings
  const stats = { mode: tiers ? 'tiers' : 'direct', reason: tiers ? 'tiers' : 'tiers-off', replaced: null, near: 0, mid: 0, low: 0, far: 0, visible: 0, hidden: 0, triangles: 0, direct: !tiers };
  function setStats(reason, replaced, near, mid, low, distant, visible, hidden, triangles) {
    const isDirect = reason !== 'tiers';
    stats.mode = isDirect ? 'direct' : 'tiers'; stats.reason = reason; stats.replaced = replaced; stats.direct = isDirect;
    stats.near = near; stats.mid = mid; stats.low = low; stats.far = distant; stats.visible = visible; stats.hidden = hidden; stats.triangles = triangles;
  }
  function setDirect(value) {
    direct = value;
    classic.forEach((m, k) => { if (value) m.layers.mask = masks[k]; else { if (m.layers.mask !== 0) masks[k] = m.layers.mask; m.layers.mask = 0; } });
    tierGroup.visible = !value;
  }
  function drawFor(camera) {
    if (disposed) return;
    const swapped = replacedPart(), replaced = swapped >= 0;
    if ((!tiered || replaced) !== direct) setDirect(!tiered || replaced);
    if (direct) {
      if (swapped !== swapName[0]) { swapName[0] = swapped; swapName[1] = replaced ? `${PART_NAMES[swapped >> 1]}.${swapped & 1 ? 'material' : 'geometry'}` : null; }
      const part = swapName[1];
      if (tiered && !warned) {
        warned = true;
        console.warn(`makeCrowd: tiers fall back to direct drawing because ${part} was replaced. Every agent now draws at one detail level, without the near, mid, low and GPU-animated far tiers. Restore the original geometry and material, or set crowd.tiers = false to choose direct drawing on purpose.`);
      }
      let shown = 0; for (let i = 0; i < count; i++) if (state[i].visible) shown++;
      setStats(tiered ? 'replaced' : 'tiers-off', tiered ? part : null, 0, 0, 0, 0, shown, 0, count * cost[directLevel]);
      return;
    }
    if (passOf !== updates) { need.fill(0); passOf = updates; } // the first pass after an update collects anew
    group.updateWorldMatrix(true, false);
    const rows = renderer ? renderer.getCurrentViewport(_viewport).w : 1080, src = classic.map(m => m.instanceMatrix.array), T = src[0];
    for (let i = 0; i < count; i++) {
      const o = i * 16, s = state[i];
      X[i] = T[o + 12]; Y[i] = T[o + 13] - s.B.hipY; Z[i] = T[o + 14]; height[i] = s.B.H;
      on[i] = s.visible && Math.abs(T[o + 4]) + Math.abs(T[o + 5]) + Math.abs(T[o + 6]) > 1e-9 ? 1 : 0;
    }
    levels.assign(camera, rows, group.matrixWorld, count, X, Y, Z, height, on, costs, tierOf);
    const used = [0, 0, 0];
    far.begin();
    for (let i = 0; i < count; i++) {
      let t = tierOf[i];
      if (t < 0) continue;
      if (t === TIER.NEAR && used[0] >= Math.min(capacity[0], levels.nearCap)) t = TIER.MID;
      if (t === TIER.FAR) {
        const o = i * 4;
        far.place(_row.fromArray(T, i * 16).multiply(_k.fromArray(fit, i * 16)))
          .write(1, motion[o], motion[o + 1], motion[o + 2], motion[o + 3]).write(2, tones[o], tones[o + 1], tones[o + 2], tones[o + 3]);
        continue;
      }
      need[i] = 1;
      if (!fresh[i]) refresh(i, src);
      const n = used[t]++, set = tierMeshes[t];
      listed[t][n] = i;
      for (let k = 0; k < 5; k++) { const per = PER[k], m = set[k]; m.instanceMatrix.array.set(src[k].subarray(i * per * 16, (i + 1) * per * 16), n * per * 16); }
    }
    far.commit();
    for (let t = 0; t < 3; t++) {
      // Colours only travel when the members of a tier or a tint changed.
      const list = listed[t], n = used[t], key = colorVersion * 7919 + n;
      let same = list[count] === key;
      if (same) for (let j = 0; j < n; j++) if (list[j] !== tierMeshes[t].lastMembers?.[j]) { same = false; break; }
      for (let k = 0; k < 5; k++) {
        const mesh = tierMeshes[t][k], source = classic[k], per = PER[k];
        mesh.count = n * per; mesh.visible = n > 0 && source.visible;
        mesh.castShadow = source.castShadow && (k < 3 || count <= SMALL_CROWD); mesh.receiveShadow = source.receiveShadow; mesh.layers.mask = masks[k];
        if (!n) continue;
        uploadInstances(mesh.instanceMatrix, mesh.count);
        if (!same) {
          const dst = mesh.instanceColor.array, from = colors[k];
          for (let j = 0; j < n; j++) { const i = list[j]; dst.set(from.subarray(i * per * 3, (i + 1) * per * 3), j * per * 3); }
          uploadInstances(mesh.instanceColor, mesh.count);
        }
      }
      if (!same) { tierMeshes[t].lastMembers = list.slice(0, n); list[count] = key; }
    }
    farMesh.castShadow = classic[0].castShadow; farMesh.receiveShadow = classic[0].receiveShadow; farMesh.layers.mask = masks[0];
    const [near, mid, low, distant] = levels.counts;
    setStats('tiers', null, near, mid, low, distant, near + mid + low + distant, levels.hidden, levels.triangles);
  }

  function apply(agent, o) {
    const i = agent.index, s = state[i];
    group.updateWorldMatrix(true, false); inverse.copy(group.matrixWorld).invert();
    if (o.action !== undefined && o.action !== null) readAction(o.action);
    if (o.position !== undefined || o.yaw !== undefined || o.speed !== undefined || o.action !== undefined) settleOne(i);
    if (o.position !== undefined) { readHome(o.position, s, 'position'); s.line = null; }
    if (o.yaw !== undefined) s.facing = wrapAngle(o.yaw);
    if (o.speed !== undefined) s.speed = agent.speed = o.speed;
    if (o.action !== undefined) {
      s.prev = s.rule; s.fadeAt = time;
      s.rule = o.action === null ? current : { action: o.action, speed: current.speed, sync: 0 };
      agent.action = o.action;
      if (o.action !== null && o.action !== 'pull' && o.action !== 'stand') s.line = null;
    }
    if (o.lookAt !== undefined) {
      const w = s.look ? lerp(s.look.from, s.look.on ? 1 : 0, since(s.look.at, 0.4)) : 0;
      if (o.lookAt === null) { if (s.look) Object.assign(s.look, { on: false, from: w, at: time }); }
      else s.look = { point: toGroup(o.lookAt, new Vector3(), 'lookAt'), source: o.lookAt?.isObject3D ? o.lookAt : null, on: true, from: w, at: time };
    }
    if (o.tint !== undefined) {
      if (o.tint === null || !(o.tint.isColor || typeof o.tint === 'string' || typeof o.tint === 'number')) throw TypeError('tint expects a Color, a CSS colour string or a hex number');
      garmentColor.set(o.tint); agent.color = `#${garmentColor.getHexString()}`; garmentColor.multiplyScalar(s.shade);
      putColor(0, i, garmentColor); for (let k = 0; k < 4; k++) putColor(1, i * 8 + k, garmentColor);
      tones[i * 4] = packTone(garmentColor); colorVersion++;
      classic[0].instanceColor.needsUpdate = classic[1].instanceColor.needsUpdate = true;
    }
    if (o.visible !== undefined) s.visible = agent.visible = o.visible;
    solve(i);
  }

  const crowd = {
    group, object: group, count, agents,
    /** Draw calls of the last camera pass. */
    get drawCalls() { return direct ? classic.filter(m => m.visible).length : tierGroup.children.filter(m => m.visible && m.count > 0).length; },
    /**
     * Drawing of the last camera pass: mode 'tiers' or 'direct' and why (reason 'tiers', 'tiers-off' or 'replaced',
     * replaced names the part such as 'CrowdHeads.material'), agents per tier, visible agents drawn, hidden (culled)
     * agents and triangles. A replaced classic geometry or material forces direct drawing and warns once.
     */
    get stats() { return { ...stats }; },
    /** Detail thresholds in pixels (near, mid, low), nearCap and the triangle budget. */
    detail: levels,
    /** false draws the classic meshes directly, with every agent at one detail level. */
    get tiers() { return tiered; },
    set tiers(value) { if (typeof value !== 'boolean') throw TypeError('tiers expects true or false'); tiered = value; },
    get action() { return current.action; },
    setAction(name, { speed = 1, sync } = {}) {
      readAction(name); positive(speed, 1, 'speed', 0, 10);
      settle();
      if (name !== 'pull' && name !== 'stand') for (const s of state) s.line = null;
      follow({ action: name, speed, sync: sync === undefined ? (name === 'pull' ? 1 : 0) : clamp(Number(sync) || 0, 0, 1) }, true);
      if (name === 'gather') {
        let cx = 0, cz = 0; for (const s of state) { cx += s.home.x / count; cz += s.home.z / count; }
        const order = state.map((s, i) => [i, Math.hypot(s.home.x - cx, s.home.z - cz), Math.atan2(s.home.x - cx, s.home.z - cz)]).sort((a, b) => a[1] - b[1]);
        let ring = 0, taken = 0;
        while (taken < count) {
          const radius = 1.5 + ring * 0.95, room = Math.min(count - taken, Math.floor((TAU * radius) / 0.85)), members = order.slice(taken, taken + room).sort((a, b) => a[2] - b[2]);
          members.forEach(([i], k) => {
            const s = state[i], a = members[0][2] + (TAU * k) / room, r = radius + (agents[i].phase / TAU - 0.5) * 0.25, from = s.home.clone();
            s.home.set(cx + Math.sin(a) * r, 0, cz + Math.cos(a) * r);
            const far = from.distanceTo(s.home), pace = Math.max(0.5, walkSpeedOf(s.B) * speed), travel = Math.atan2(s.home.x - from.x, s.home.z - from.z);
            s.move = { from, at: time, span: Math.max(0.3, far / pace), pace, facing: s.facing, travel }; s.facing = wrapAngle(a + Math.PI);
          });
          taken += room; ring++;
        }
      }
      solve(); return crowd;
    },
    /** Everybody looks at a world point or Object3D (followed while it moves); null looks away. */
    lookAt(target) {
      lookFrom = lookNow; lookAt0 = time;
      group.updateWorldMatrix(true, false); inverse.copy(group.matrixWorld).invert();
      if (target === null || target === undefined) { looking = false; lookSource = null; }
      else {
        toGroup(target, lookPoint, 'lookAt'); lookSource = target.isObject3D ? target : null;
        if (looking) lookFrom = 1;
        looking = true;
      }
      solve(); return crowd;
    },
    /**
     * Line everybody up along a rope. The crew faces `end` and leans back towards `start`. Hands sit `height` above the
     * ground; pass `height: null` to follow the exact 3D segment between both points instead.
     */
    holdLine(startPoint, endPoint, { height = 1.05, spacing = null, side = 'both' } = {}) {
      if (!['both', 'left', 'right'].includes(side)) throw RangeError(`Unknown side "${side}". Allowed: both, left, right`);
      group.updateWorldMatrix(true, false); inverse.copy(group.matrixWorld).invert();
      const start = toGroup(startPoint, new Vector3(), 'holdLine start'), end = toGroup(endPoint, new Vector3(), 'holdLine end');
      const dx = end.x - start.x, dz = end.z - start.z, length = Math.hypot(dx, dz);
      if (length < 0.01) throw RangeError('holdLine needs two points that are apart on the ground plane');
      positive(height, 1.05, 'height', 0.1, 10); positive(spacing, 1, 'spacing', 0.05, 100);
      const ux = dx / length, uz = dz / length, yaw = Math.atan2(ux, uz), lanes = side === 'both' ? 2 : 1, slots = Math.ceil(count / lanes), gap = spacing ?? length / slots;
      const rope = (d, out) => { // point on the rope, d metres from start
        const x = start.x + ux * d, z = start.z + uz * d;
        return out.set(x, height === null ? lerp(start.y, end.y, d / length) : ground(x, z, 0) + height, z);
      };
      const S = new Float64Array(CHANNELS), probe = makePose(), free = makeControl(), tmp = new Vector3();
      for (let i = 0; i < count; i++) {
        const s = state[i], { B } = s, lane = side === 'left' ? 1 : side === 'right' ? -1 : i % 2 ? -1 : 1, slot = Math.floor(i / lanes);
        // lane = 1 stands on the rope's left (+X when facing +Z). Both lanes interleave by half a step.
        let along = length / 2 + (slot - (slots - 1) / 2) * gap + (lanes === 2 ? (lane * gap) / 4 : 0);
        along = spacing === null ? clamp(along, 0, length) : along;
        // A rope above the shoulders makes short people turn towards it, step in, straighten up and rise on their toes.
        const high = smooth(0, 0.7, ((height ?? 1.05) - B.shoulderY) / (B.upper + B.fore)), off = lerp(0.15, 0.1, high) * B.H, lean = 1 - 0.9 * high;
        s.facing = yaw - lane * lerp(0.42, 1.25, high); s.base = height === null && !heightAt ? lerp(start.y, end.y, clamp(along / length, 0, 1)) - 1.05 : 0; s.move = null; s.at = time;
        s.home.set(start.x + ux * along + uz * lane * off, 0, start.z + uz * along - ux * lane * off);
        const gy = ground(s.home.x, s.home.z, s.base), c = Math.cos(s.facing), n = Math.sin(s.facing);
        writePosture(S, 'pull', (Math.PI / 2) / 2.7, B, lean, 0); // strongest lean: the farthest the shoulders get from the rope
        solvePose(B, S, probe, free, false);
        const reach = (B.upper + B.fore + 0.5 * B.hand) * 0.93, ahead = [0, 0];
        for (let k = 0; k < 2; k++) {
          const p = probe.shoulder[k], wx = s.home.x + c * p.x + n * p.z - start.x, wz = s.home.z + c * p.z - n * p.x - start.z;
          const d = wx * ux + wz * uz, across = wx * uz - wz * ux, drop = rope(d, tmp).y - (gy + p.y);
          ahead[k] = d + Math.sqrt(Math.max(0, reach * reach - across * across - drop * drop));
        }
        // The hand on the far side of the body leads, the other follows one fist-width or more behind it.
        const lead = lane > 0 ? 0 : 1, rear = 1 - lead, front = ahead[lead];
        s.line = { lean, tiptoe: 0.55 * high, point: [new Vector3(), new Vector3()], axis: new Vector3(ux, height === null ? (end.y - start.y) / length : 0, uz).normalize() };
        rope(front, s.line.point[lead]); rope(Math.min(ahead[rear], front - 0.16 * B.H), s.line.point[rear]);
      }
      follow({ action: 'pull', speed: 1, sync: 1 }, false);
      solve(); return crowd;
    },
    /** Largest distance between any gripping hand and its point on the rope (metres). Zero without a line. */
    get gripError() { return state.reduce((e, s) => Math.max(e, s.error ?? 0), 0); },
    scatter(size) {
      scatter(size);
      const rule = current.action === 'pull' || current.action === 'gather' ? { action: 'stand', speed: current.speed, sync: 0 } : current;
      for (const s of state) s.at = time;
      follow(rule, false); solve(); return crowd;
    },
    update(value = 0, isAbsolute = false) {
      if (disposed) return crowd;
      if (!Number.isFinite(value)) throw TypeError('update expects a finite time in seconds');
      time = isAbsolute ? value : time + value; started = true; farUniforms.saltTime.value = time; solve(); return crowd;
    },
    dispose() {
      if (disposed) return;
      disposed = true; group.removeFromParent();
      for (const m of classic) m.dispose();
      for (const set of tierMeshes) for (const m of set) { m.geometry.dispose(); m.dispose(); }
      for (const g of parts.geometries) g.dispose();
      far.dispose();
      for (const m of [...materials, ...farMaterialSet]) m.dispose();
      releaseWeave();
    }
  };
  setDirect(!tiered);
  if (action === 'gather') crowd.setAction('gather'); else solve();
  return crowd;
}
