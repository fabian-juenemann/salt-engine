// Face of a procedural person: skull, sculpted features, eyes with lids, a mouth that opens, hair, and the acting
// that moves them (expressions, blinking, speech, gaze). No model files and no textures.
import { Color, Vector3, Vector4 } from 'three';
import { ExpressionMixer, blinkPulse } from './face-motion.js';
import { lockField } from './locks.js';
import { bell, smooth, track } from './person-lod.js';

const TAU = Math.PI * 2;
const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
const lerp = (a, b, t) => a + (b - a) * t;
const wrapAngle = a => a - TAU * Math.round(a / TAU);

// Vertex alpha codes of the body mesh, read by the body shader.
export const PART = /* @__PURE__ */ Object.freeze({ SKIN: 1, LID: 0.95, MATTE: 0.75, HAIR: 0.65, CODED_HAIR: 0.5, TOOTH: 0.36, MOUTH: 0.3, EYE: 0 });

export const HEAD = 4;
/** Facial bones, children of the head bone. They follow the 23 body bones and never change their order. */
export const FACE_BONES = /* @__PURE__ */ Object.freeze(['jaw', 'eyeL', 'eyeR', 'lidTopL', 'lidTopR', 'lidBotL', 'lidBotR']);
export const JAW = 23, EYE_L = 24, LID_TOP_L = 26, LID_BOT_L = 28, FACE_END = 30;

// Face landmarks in head heights, measured from the middle of the head. +X is the person's own left.
const LIP = -0.262, CORNER = 0.105, EYE_X = 0.134, EYE_Y = 0.004, EYE_R = 0.064, SLIT = 0.0007;
const lipLine = x => LIP + 0.75 * x * x;

/** Seeded individual features. Every entry is a factor around 1. */
export function readFeatures(rnd, given = {}) {
  const vary = (name, span) => { const r = 1 + (rnd() - 0.5) * 2 * span, v = given?.[name]; if (v === undefined) return r; if (!Number.isFinite(v) || v < 0.3 || v > 2) throw RangeError(`features.${name} expects a number 0.3..2`); return v; };
  return { brow: vary('brow', 0.35), jaw: vary('jaw', 0.06), nose: vary('nose', 0.16), noseWidth: vary('noseWidth', 0.14), lips: vary('lips', 0.2), cheeks: vary('cheeks', 0.3), eyes: vary('eyes', 0.05), chin: vary('chin', 0.3) };
}

// Skull profile: half width, front and back extent as factors of the egg ring, and the forward shift of the section.
const profile = /* @__PURE__ */ track([
  [-0.5, 0.27, 0.4, 0.1, 0.12], [-0.46, 0.278, 0.415, 0.16, 0.095], [-0.42, 0.296, 0.44, 0.2, 0.06], [-0.36, 0.315, 0.44, 0.25, 0.016],
  [-0.28, 0.322, 0.414, 0.3, 0], [-0.15, 0.319, 0.38, 0.37, 0], [-0.04, 0.326, 0.372, 0.42, 0], [0.07, 0.326, 0.376, 0.452, 0],
  [0.18, 0.333, 0.386, 0.468, 0], [0.32, 0.342, 0.39, 0.462, 0], [0.5, 0.342, 0.385, 0.45, 0]
]);
const STEPS = 256, SKULL = /* @__PURE__ */ (() => {
  const table = new Float64Array((STEPS + 1) * 4);
  for (let k = 0; k <= STEPS; k++) {
    const Y = k / STEPS - 0.5, ring = Math.max(0, 1 - 4 * Y * Y) ** 0.43, r = profile(Y);
    table.set([r[0] * ring, r[1] * ring, r[2] * ring, r[3]], k * 4);
  }
  return table;
})();
const row = { W: 0, F: 0, K: 0, shift: 0 };
/** Section of the skull at height Y. The poles use the exact ring, because it has a vertical tangent there. */
function section(Y, jaw = 1) {
  const at = clamp((Y + 0.5) * STEPS, 0, STEPS - 1e-9), i = Math.floor(at), t = at - i, o = i * 4;
  if (i < 3 || i > STEPS - 4) { const ring = Math.max(0, 1 - 4 * Y * Y) ** 0.43, r = profile(Y); row.W = r[0] * ring; row.F = r[1] * ring; row.K = r[2] * ring; row.shift = r[3]; } else {
    row.W = lerp(SKULL[o], SKULL[o + 4], t); row.F = lerp(SKULL[o + 1], SKULL[o + 5], t); row.K = lerp(SKULL[o + 2], SKULL[o + 6], t); row.shift = lerp(SKULL[o + 3], SKULL[o + 7], t);
  }
  row.W *= lerp(1, jaw, smooth(-0.12, -0.3, Y));
  return row;
}
/** Plain skull point without facial features, the base for hair and headwear. */
function skull(angle, Y, out) {
  const r = section(Y), s = Math.sin(angle), c = Math.cos(angle);
  return out.set(r.W * s, Y, r.shift + (c > 0 ? r.F * c ** 0.92 : r.K * c));
}

const noseAlong = /* @__PURE__ */ track([[-0.2, 0], [-0.188, 0.28], [-0.172, 0.8], [-0.15, 1], [-0.128, 0.98], [-0.06, 0.62], [0, 0.3], [0.035, 0.14], [0.09, 0]]);
const noseWide = /* @__PURE__ */ track([[-0.2, 0.05], [-0.15, 0.043], [-0.1, 0.034], [-0.03, 0.027], [0.03, 0.027], [0.09, 0.045]]);

/** Head surface in head heights. Rows are prepared once, so the per-vertex part stays cheap. */
function faceSurface(m, f, plain) {
  const child = 1 - m, full = lerp(1.9, 1, m) * f.cheeks, brow = lerp(0.35, 1, m) * f.brow, nose = lerp(0.66, 1, m) * f.nose * (plain ? 0.8 : 1);
  const state = { Y: 0, W: 0, F: 0, K: 0, shift: 0, along: 0, wide: 1 };
  return {
    row(Y) {
      const r = section(Y, f.jaw * lerp(0.93, 1, m));
      state.Y = Y; state.W = r.W; state.F = r.F; state.K = r.K; state.shift = r.shift;
      state.along = Y > -0.2 && Y < 0.09 ? noseAlong(Y)[0] : 0; state.wide = state.along ? noseWide(Y)[0] * f.noseWidth * lerp(1.12, 1, m) : 1;
    },
    /** `slit` moves the two rows at the lip line a hair's breadth apart. */
    at(angle, out, slit = 0) {
      const s = Math.sin(angle), c = Math.cos(angle), { W, F, K } = state, X = W * s, x = Math.abs(X);
      let Y = state.Y, z = state.shift + (c > 0 ? F * c ** 0.9 : K * c);
      const front = smooth(0.03, 0.42, c), low = smooth(-0.2, -0.45, Y) * smooth(-0.5, -0.478, Y);
      let y = Y + 0.1 * low * smooth(0.9, 0.1, c); // the jaw line rises from the chin to the ear
      if (front > 0) {
        if (Y < -0.12 && Y > -0.4) { const warp = (lipLine(Math.min(x, 0.16)) - LIP) * bell(Y - LIP, 0.05) * front; y += warp + slit * front * smooth(CORNER + 0.004, CORNER - 0.004, x); }
        const d = y - lipLine(x), near = x < 0.3;
        let e = 0;
        if (Y > -0.02) {
          e += 0.017 * brow * (bell(x - 0.115, 0.085) + 0.25 * bell(x, 0.05)) * bell(Y - 0.088, 0.032); // brow ridge
          e -= 0.006 * bell(x, 0.2) * bell(Y - 0.15, 0.04);
        }
        if (Y > -0.2 && Y < 0.2) {
          e -= 0.044 * bell(x - EYE_X, 0.074) * bell(Y - EYE_Y, 0.05); // eye socket
          e -= 0.02 * bell(x - 0.058, 0.026) * bell(Y - 0.004, 0.034); // inner corner beside the bridge
          e -= 0.012 * bell(x - 0.125, 0.06) * bell(Y + 0.075, 0.02) * m; // tear trough
          e += 0.016 * lerp(0.4, 1, m) * f.cheeks * bell(x - 0.205, 0.06) * bell(Y + 0.055, 0.042); // cheekbone
        }
        if (Y < 0.02) {
          e += 0.013 * full * bell(x - 0.175, 0.075) * bell(Y + 0.125, 0.06); // cheek
          e -= 0.012 * m / f.cheeks * bell(x - 0.215, 0.05) * bell(Y + 0.215, 0.06); // hollow under it
          if (near) {
            const open = Math.sqrt(Math.max(0, 1 - (x / CORNER) ** 2));
            e += 0.016 * bell(X, 0.115) * bell(d, 0.07); // teeth behind the lips
            e += f.lips * open * (0.0165 * bell(d - 0.0135, 0.0125) * (1 - 0.25 * bell(X, 0.014)) + 0.021 * bell(d + 0.018, 0.0145));
            e -= 0.011 * open * bell(d, 0.0055) + 0.008 * bell(x - CORNER - 0.004, 0.016) * bell(d, 0.014);
            e -= 0.006 * bell(X, 0.012) * bell(Y + 0.212, 0.022); // philtrum
            e -= 0.012 * bell(X, 0.07) * bell(Y + 0.327, 0.02); // fold above the chin
            e += 0.019 * f.chin * bell(X, 0.07) * bell(Y + 0.405, 0.045);
            e -= 0.007 * m * bell(x - 0.098 - 0.3 * Math.max(0, -0.2 - Y), 0.012) * bell(Y + 0.205, 0.045); // nasolabial fold
          }
        }
        if (state.along) {
          const w = state.wide, t = x / w;
          e += nose * 0.09 * state.along * Math.exp(-(t ** 2.5));
          e += nose * 0.034 * bell(x - 0.044 * f.noseWidth, 0.019) * bell(Y + 0.16, 0.021); // wings
          e += nose * 0.008 * bell(X, 0.03) * bell(Y + 0.142, 0.02); // tip
          e -= nose * 0.03 * bell(x - 0.021 * f.noseWidth, 0.0105) * bell(Y + 0.187, 0.0085); // nostrils
        }
        z += e * front; y += 0.004 * child * front;
      }
      return out.set(X, y, z);
    }
  };
}

/** Row heights of the head, packed where a face needs detail. The doubled lip row is the mouth slit. */
const HEAD_ROWS = /* @__PURE__ */ (() => {
  const list = [], span = (a, b, n) => { for (let k = 0; k < n; k++) list.push(lerp(a, b, k / n)); };
  for (let k = 0; k < 8; k++) list.push(0.5 * Math.cos((k / 8) * 1.1));
  span(0.5 * Math.cos(1.1), 0.13, 4); span(0.13, -0.09, 14); span(-0.09, -0.13, 3); span(-0.13, -0.2, 12); span(-0.2, LIP, 11);
  const slit = list.length; list.push(LIP, LIP);
  for (let k = 1; k < 10; k++) list.push(lerp(LIP, -0.32, k / 9));
  span(-0.327, -0.45, 8);
  for (let k = 0; k <= 5; k++) list.push(-0.5 * Math.cos(0.45 * (1 - k / 5)));
  return { list, slit };
})();

const JAW_PIVOT = { y: -0.1, z: 0.0 }; // the joint in front of the ear, in head heights
/** Share of the jaw bone at a point of the face. `side` is 1 just above the lip slit and -1 just below it. */
function jawShare(x, y, z, side = 0) {
  const ax = Math.abs(x), d = y - lipLine(Math.min(ax, 0.16)), front = smooth(-0.06, 0.1, z);
  const corner = smooth(0.02, CORNER + 0.005, ax), rest = 0.46 * (1 - smooth(0.1, 0.25, ax));
  if (side > 0 || (side === 0 && d > 0)) return front * rest * corner * smooth(0.1, 0, d);
  return front * lerp(lerp(1, rest, corner), 1, smooth(0, -0.07, d));
}

// Paint helpers: linear colour into c[0..2], part code into c[3].
export const tone = (c, color, k = 1, part = 1) => { c[0] = color.r * k; c[1] = color.g * k; c[2] = color.b * k; c[3] = part; };
export const mixTone = (c, a, b, t, k = 1, part = 1) => { c[0] = lerp(a.r, b.r, t) * k; c[1] = lerp(a.g, b.g, t) * k; c[2] = lerp(a.b, b.b, t) * k; c[3] = part; };

export const HAIR_STYLES = /* @__PURE__ */ Object.freeze(['short', 'bob', 'bun', 'ponytail', 'beanie', 'hat', 'bald']);

/** Frame shared by the geometry, the bones and the shader: head centre and height, eye centre and radius (metres). */
export function headFrame(B, features, plain = false) {
  const h = B.head, f = features ?? NEUTRAL, centre = new Vector3(0, B.chin + 0.5 * h, 0.012 * B.H), p = new Vector3();
  const surface = faceSurface(B.m, f, plain), radius = EYE_R * f.eyes * lerp(1.14, 1, B.m);
  section(EYE_Y); // the eye sits a little behind the undented cheek line
  const depth = row.F * (1 - (EYE_X / row.W) ** 2) ** 0.45 - radius * 1.1;
  const eye = new Vector3(EYE_X * h, EYE_Y * h, depth * h).add(centre);
  surface.row(LIP); surface.at(0, p, -SLIT);
  return { h, centre, surface, eye, radius: radius * h, lips: p.z, jaw: new Vector3(0, JAW_PIVOT.y * h, JAW_PIVOT.z * h).add(centre), features: f };
}
const NEUTRAL = /* @__PURE__ */ Object.freeze({ brow: 1, jaw: 1, nose: 1, noseWidth: 1, lips: 1, cheeks: 1, eyes: 1, chin: 1 });

const dense = /* @__PURE__ */ (() => { const n = 76, out = new Float64Array(n + 1); for (let i = 0; i <= n; i++) { const u = i / n; out[i] = TAU * u - 0.6 * Math.sin(TAU * u); } return out; })();
const _f = /* @__PURE__ */ new Vector3(), _g = /* @__PURE__ */ new Vector3(), _n = /* @__PURE__ */ new Vector3(), _t = /* @__PURE__ */ new Vector3(), _s = /* @__PURE__ */ new Vector3();

/** Head, neck, eyes, lids, mouth, ears and hair into the body builder. */
export function sculptHead(sc, B, look, frame) {
  const { skin, rnd, coded = false } = look, { h, centre: C, surface, eye, radius: R } = frame, { list, slit } = HEAD_ROWS, n = dense.length - 1;
  const warm = new Color(skin.r * 1.02, skin.g * 0.74, skin.b * 0.68), lip = new Color(skin.r * 0.8, skin.g * 0.48, skin.b * 0.46), rigid = { bone: HEAD };
  let last = -1;
  const sideOf = j => (j === slit ? 1 : j === slit + 1 ? -1 : 0);
  sc.grid(n, list.length, (u, j, p) => {
    if (j !== last) { surface.row(list[j]); last = j; }
    surface.at(dense[Math.round(u * n)], p, sideOf(j) * SLIT); p.multiplyScalar(h).add(C);
  }, {
    cut: [slit], hold: [slit, slit + 1, 22], step: [2, 2, 4, 5],
    paint: (c, p) => { // broad occlusion only: pigment, lips and brows are drawn per pixel
      const X = (p.x - C.x) / h, Y = (p.y - C.y) / h, Z = (p.z - C.z) / h, x = Math.abs(X), front = smooth(0.05, 0.2, Z);
      const k = 1 - front * (0.2 * bell(x - EYE_X + 0.02, 0.055) * bell(Y - 0.022, 0.04) + 0.45 * bell(x - 0.021, 0.013) * bell(Y + 0.187, 0.009) + 0.12 * bell(X, 0.06) * bell(Y + 0.2, 0.014) + 0.1 * bell(X, 0.07) * bell(Y + 0.322, 0.018)) - 0.22 * smooth(-0.36, -0.47, Y);
      tone(c, skin, k, PART.SKIN);
    },
    weigh: (w, p, u, j) => { const s = jawShare((p.x - C.x) / h, (p.y - C.y) / h, (p.z - C.z) / h, sideOf(j)); w.add(HEAD, 1 - s).add(JAW, s); }
  });
  sculptNeck(sc, B, look);
  for (let i = 0; i < 2; i++) { sculptEye(sc, frame, look, i, warm); sculptEar(sc, frame, look, i, warm); }
  if (!coded) sculptMouth(sc, frame, lip);
  sculptHair(sc, B, look, frame, rnd, rigid);
}

function sculptNeck(sc, B, { skin, coded }) {
  const { H, head: h } = B, slim = lerp(0.88, 1, B.m) * H;
  const rows = [[B.neckY - 0.045 * H, coded ? 0.026 : 0.038, coded ? 0.026 : 0.035, -0.008], [B.neckY - 0.012 * H, coded ? 0.028 : 0.033, coded ? 0.029 : 0.0325, -0.007], [lerp(B.neckY, B.chin, 0.5), 0.0288, 0.0305, -0.005], [B.chin + 0.02 * h, 0.0286, 0.0315, -0.004], [B.chin + 0.14 * h, 0.0305, 0.033, -0.004], [B.chin + 0.3 * h, 0.028, 0.03, -0.004]];
  const cord = y => smooth(B.neckY - 0.03 * H, B.neckY, y) * smooth(B.chin + 0.12 * h, B.chin, y) * B.m * 0.0016 * H;
  sc.loft(rows.map(([y, a, b, c]) => [y, a * slim, b * slim, 0, c * H]), 24, {
    step: [2, 1, 4, 2],
    relief: (a, y) => cord(y) * (bell(Math.abs(wrapAngle(a)) - 0.62, 0.2) + 1.1 * bell(wrapAngle(a), 0.2) - 0.6 * bell(Math.abs(wrapAngle(a)) - 0.3, 0.12)),
    paint: (c, p) => tone(c, skin, 1 - 0.3 * bell(p.y - B.chin - 0.02 * h, 0.02 * H) * smooth(-0.02 * H, 0.02 * H, p.z) - 0.18 * bell(p.y - B.neckY, 0.012 * H), PART.LID),
    weigh: (w, p) => { const a = smooth(B.neckY - 0.03 * H, B.neckY + 0.01 * H, p.y), b = smooth(B.neckY + 0.01 * H, B.chin + 0.1 * h, p.y); w.add(2, 1 - a).add(3, a * (1 - b)).add(HEAD, a * b); }
  });
}

/** Lid margins in radians above the eye axis, across the eye from the nose (-1) to the temple (1). They meet at both corners. */
const LID_WIDTH = 1.5, OPENING = 1.16;
const margin = (a, top) => {
  const t = clamp(a / OPENING, -1, 1), q = top ? t + 0.12 * (1 - t * t) : t - 0.14 * (1 - t * t);
  return 0.01 + 0.075 * t + (top ? 0.4 : -0.36) * Math.max(0, 1 - Math.abs(q) ** 2.3) ** 0.85;
};
/** Closing angles of both lids for a full blink, in radians. */
const LID_SHUT_TOP = 0.62, LID_SHUT_BOTTOM = 0.15; // plain numbers, so EXPRESSIONS stays free of property reads
export const LID_CLOSE = /* @__PURE__ */ Object.freeze({ top: LID_SHUT_TOP, bottom: LID_SHUT_BOTTOM });
const LID_ROWS = [[[0, 0, 1], [0.035, 0, 1], [0.15, 0, 1], [0.27, 0, 0.9], [0.36, 0, 0.72], [0.48, 0.25, 0.45], [0.7, 0.8, 0.12], [0.95, 1, 0]], [[0, 0, 1], [0.035, 0, 1], [0.14, 0, 1], [0.27, 0.12, 0.7], [0.42, 0.5, 0.35], [0.62, 0.88, 0.1], [0.85, 1, 0]]];

function sculptEye(sc, { eye: E, radius: R, h, centre: C, surface }, { skin, coded }, i, warm) {
  const m = i ? -1 : 1, ex = m * E.x;
  // Front cap of the eyeball with a slight corneal bulge. The iris is drawn per pixel from bind coordinates.
  const rings = [0, 0.1, 0.22, 0.34, 0.46, 0.62, 0.9, 1.25, 1.6];
  sc.grid(20, rings.length, (u, j, p) => {
    const a = rings[j], r = R * (1 + 0.035 * smooth(0.5, 0.1, a)), s = Math.sin(a) * r;
    p.set(ex + s * Math.cos(TAU * u), E.y + s * Math.sin(TAU * u), E.z + Math.cos(a) * r);
  }, { tiers: 3, step: [2, 2, 4, 4], bone: coded ? HEAD : EYE_L + i, paint: c => { c[0] = 0.8; c[1] = 0.77; c[2] = 0.73; c[3] = PART.EYE; } });
  for (const top of [true, false]) {
    const dir = top ? 1 : -1, bone = coded ? HEAD : (top ? LID_TOP_L : LID_BOT_L) + i, rows = LID_ROWS[top ? 0 : 1];
    const place = (a, b, r, p) => p.set(ex + m * Math.sin(a) * r, E.y + Math.cos(a) * Math.sin(b) * r, E.z + Math.cos(a) * Math.cos(b) * r);
    sc.grid(14, rows.length, (u, j, p) => {
      const a = (u * 2 - 1) * LID_WIDTH, [v, blend] = rows[j], crease = top ? 0.07 * bell(v - 0.36, 0.06) * smooth(1.3, 0.4, Math.abs(a)) : 0.02 * bell(v - 0.27, 0.08);
      place(a, margin(a, top) + dir * v, R * (j === 0 ? 1.01 : 1.12 + 0.03 * bell(v - 0.17, 0.13) - crease), p);
      if (blend) { // the outer rows run into the face, a hair's breadth above it and then just under it
        const X = (p.x - C.x) / h, Y = (p.y - C.y) / h; surface.row(Y);
        surface.at(Math.asin(clamp(X / row.W, -1, 1)), _f);
        p.z = lerp(p.z, C.z + (_f.z + (j === rows.length - 1 ? -0.004 : 0.001)) * h, blend);
      }
    }, {
      wrap: false, tiers: 3, step: [2, 2, 14, 4], facing: dir * m, hold: [1],
      weigh: (w, p, u, j) => { const k = rows[j][2]; w.add(bone, k).add(HEAD, 1 - k); },
      paint: (c, p, u, j) => { const [v, blend] = rows[j]; mixTone(c, skin, warm, j < 2 ? 0.8 : 0.35 * bell(v, 0.25), j === 0 ? 0.6 : 1 - (top ? 0.2 * bell(v - 0.36, 0.07) : 0.06 * bell(v - 0.3, 0.15)) - 0.1 * blend * (top ? 1 : 0.3), PART.LID); }
    });
    // Lashes: one dark curved ribbon on the lid margin. From a distance it reads as the lash line.
    const length = top ? 0.26 : 0.1, thick = top ? 0.045 : 0.016;
    sc.grid(14, 4, (u, j, p) => {
      const s = u * 2 - 1, a = s * OPENING * 1.02, out = [0, 1, 0.9, 0][j], flick = out * length * (0.4 + 0.8 * smooth(-0.9, 0.7, s)) * smooth(1.04, 0.7, Math.abs(s));
      place(a * (1 + 0.1 * flick), margin(a, top) + dir * (flick * 0.5 * out + (j === 3 ? thick * 1.6 : j === 2 ? thick * 0.4 : -thick * 0.4)), R * (1.125 + flick * 0.95), p);
    }, { wrap: false, twoSided: true, tiers: top ? 3 : 1, step: [2, 1, 4, 1], bone, paint: c => { c[0] = 0.014; c[1] = 0.01; c[2] = 0.008; c[3] = PART.MATTE; } });
  }
}

function sculptEar(sc, { h, centre: C }, { skin }, i, warm) {
  const m = i ? -1 : 1;
  sc.grid(18, 11, (u, j, p) => {
    const f = (Math.PI * j) / 10, s = Math.sin(f), a = TAU * u, y = Math.cos(a) * s, z = Math.sin(a) * s, outer = Math.cos(f) > 0 ? 1 : 0;
    const rim = 0.016 * bell(s - 0.84, 0.15) * smooth(-0.75, 0.1, y + 0.5 * z * -1), bowl = 0.034 * bell(s - 0.3, 0.36) * smooth(0.9, 0.3, y);
    p.set(C.x + m * (0.315 + Math.cos(f) * 0.022 + outer * (rim - bowl) + 0.045 * smooth(0.35, -1, z)) * h, C.y + (-0.05 + 0.104 * y * (1 - 0.2 * smooth(0.2, -1, y))) * h, C.z + (-0.055 - 0.056 * z * (1 - 0.25 * smooth(0.1, -1, y)) - 0.016 * y) * h);
  }, { tiers: 3, step: [2, 2, 4, 5], bone: HEAD, paint: (c, p, u, j) => mixTone(c, skin, warm, 0.5, 1 - 0.28 * bell(j - 2.2, 1.6), PART.LID) });
}

function sculptMouth(sc, { h, centre: C, surface, lips }, lip) {
  const n = 14, deep = new Color(0.085, 0.016, 0.014), edge = new Float64Array((n + 1) * 2), across = u => (u * 2 - 1) * CORNER;
  // Follow the lip line of the head exactly: solve the section angle for each column.
  for (const [k, side] of [[0, 1], [1, -1]]) { surface.row(LIP); for (let i = 0; i <= n; i++) {
    let lo = 0, hi = Math.PI / 2; const X = Math.abs(across(i / n));
    for (let t = 0; t < 14; t++) { const a = (lo + hi) / 2; surface.at(a, _f, side * SLIT); if (_f.x < X) lo = a; else hi = a; }
    edge[i * 2 + k] = _f.z;
  } }
  const rows = [[0, 0, 0], [0.004, -0.012, 0.1], [0.004, -0.034, 0.5], [0.04, -0.1, 0.9], [0, -0.19, 1], [-0.05, -0.1, 0.9], [-0.005, -0.034, 0.5], [-0.004, -0.012, 0.1], [0, 0, 0]];
  sc.grid(n, rows.length, (u, j, p) => {
    const i = Math.round(u * n), x = across(u), open = Math.sqrt(Math.max(0, 1 - (x / CORNER) ** 2)), [dy, dz] = rows[j], k = j < 5 ? 0 : 1;
    p.set(x, lipLine(x) + (k ? -SLIT : SLIT) + dy * open, edge[i * 2 + k] + dz * open).multiplyScalar(h).add(C);
  }, {
    wrap: false, tiers: 3, step: [2, 2, 14, 8], facing: -1, hold: [4],
    paint: (c, p, u, j) => mixTone(c, lip, deep, rows[j][2], 0.75, PART.MOUTH),
    weigh: (w, p, u, j) => { const x = across(u), s = j === 4 ? 0.5 : jawShare(x, lipLine(x), 0.3, j < 4 ? 1 : -1); w.add(HEAD, 1 - s).add(JAW, s); }
  });
  for (const top of [true, false]) sc.grid(12, 4, (u, j, p) => {
    const x = (u * 2 - 1) * (top ? 0.074 : 0.064), y = (top ? [0.024, 0.01, -0.0105, -0.011] : [-0.0135, -0.013, -0.032, -0.044])[j];
    p.set(x, LIP + y, lips - (top ? 0.03 : 0.036) - 5.2 * x * x - ((top ? j === 3 : j === 0) ? 0.008 : 0)).multiplyScalar(h).add(C);
  }, { wrap: false, tiers: 1, facing: -1, bone: top ? HEAD : JAW, paint: (c, p, u) => { const k = 1 - 0.45 * (u * 2 - 1) ** 2; c[0] = 0.78 * k; c[1] = 0.74 * k; c[2] = 0.65 * k; c[3] = PART.TOOTH; } });
  sc.ball(_g.set(0, LIP - 0.05, lips - 0.105).multiplyScalar(h).add(C), 0.052 * h, 0.018 * h, 0.07 * h, 10, 6, { tiers: 1, bone: JAW, paint: c => { c[0] = 0.36; c[1] = 0.09; c[2] = 0.08; c[3] = PART.MOUTH; } });
}

// Hair

const BORDER = /* @__PURE__ */ Object.freeze({
  short: /* @__PURE__ */ track([[0, 0.318], [0.45, 0.305], [0.75, 0.24], [0.95, 0.17], [1.12, 0.06], [1.3, -0.06], [1.45, -0.1], [1.62, 0.02], [1.85, -0.1], [2.3, -0.28], [Math.PI, -0.33]]),
  long: /* @__PURE__ */ track([[0, 0.325], [0.45, 0.31], [0.8, 0.235], [1.02, 0.12], [1.2, -0.02], [1.4, -0.12], [1.7, -0.2], [2.3, -0.3], [Math.PI, -0.33]])
});

/**
 * Hair is a shell that follows the skull from the crown to a hairline, plus tapered locks that break its outline.
 * The second uv coordinate runs along the strands, so the shader can draw fibres and a lengthwise highlight.
 */
function sculptHair(sc, B, look, frame, rnd, rigid) {
  const { hair, hairStyle: style, accent, coded = false, skin } = look, { h, centre: C } = frame, a1 = rnd() * TAU, side = rnd() > 0.5 ? 1 : -1, part = coded ? PART.CODED_HAIR : PART.HAIR;
  if (style === 'bald') return;
  const bob = style === 'bob', tied = style === 'bun' || style === 'ponytail', covered = style === 'hat' || style === 'beanie';
  const border = BORDER[style === 'short' || covered ? 'short' : 'long'], child = lerp(0.9, 1, B.m), thick = (covered ? 0.018 : tied ? 0.03 : bob ? 0.052 : 0.046) * child;
  const paint = (c, k) => { if (coded) { c[0] = c[1] = c[2] = 1; c[3] = clamp(0.5 + (k - 0.9) * 0.2, 0.44, 0.56); } else tone(c, hair, k, part); };
  const edge = a => border(Math.abs(wrapAngle(a)))[0] + (coded ? 0 : 0.008 * Math.sin(a * 7 + a1) + (style === 'short' ? 0.018 * Math.sin((a - side * 0.6) * 2) * bell(wrapAngle(a), 0.8) : 0));
  /** Scalp point at angle a, from the crown (v 0) to the hairline (v 1), lifted by `off` head heights. */
  const scalp = (a, v, off, p) => {
    const bottom = edge(a), Y = lerp(0.5, bottom, Math.min(1, v) ** 1.35) - Math.max(0, v - 1) * 0.5;
    skull(a, clamp(Y, -0.499, 0.499), p);
    const len = Math.hypot(p.x, (Y - 0.02) * 0.8, p.z + 0.02) || 1;
    p.x += (p.x / len) * off; p.y = Y + (((Y - 0.02) * 0.8) / len) * off; p.z += ((p.z + 0.02) / len) * off;
    return p;
  };
  /** Combed clumps: ridges that follow the strands and wander sideways, so the shell already reads as hair. */
  const clump = (a, v) => {
    const x = a * 3.5 + a1 + 0.9 * Math.sin(a * 2 + v * 2.4 + a1) + side * v * 1.3, y = a * 8 + 0.7 * Math.sin(a * 3 - v * 3) + side * v * 2.2;
    return (1 - Math.abs(Math.sin(x)) ** 1.6) * 0.7 + (1 - Math.abs(Math.sin(y)) ** 1.4) * 0.45 - 0.45;
  };
  const volume = (a, v) => {
    const aa = Math.abs(wrapAngle(a));
    let k = lerp(-0.14, 1, smooth(1, 0.8, v)) + (style === 'short' ? 0.5 * bell(aa, 0.8) * bell(v - 0.68, 0.24) - 0.42 * bell(aa - 1.7, 0.8) * smooth(0.45, 0.8, v) : 0);
    if (!covered && !tied) k += 0.34 * clump(a, v) * smooth(0.04, 0.4, v) * smooth(1.0, 0.85, v);
    else if (tied) k += 0.1 * Math.sin(a * 16 + a1) * smooth(0.3, 0.6, v) * smooth(1, 0.9, v);
    if (bob) k += 0.35 * smooth(0.4, 0.9, v) * smooth(0.7, 1.2, aa);
    return k;
  };
  const columns = coded ? 48 : 96, rows = 20, fall = bob ? 12 : 0, hem = -0.5 - 0.05 * rnd();
  sc.grid(columns, rows + fall, (u, j, p) => {
    const a = TAU * u;
    if (j < rows) { const v = j / (rows - 1); scalp(a, v, thick * volume(a, bob && Math.abs(wrapAngle(a)) > 1.0 ? v * 0.8 : v), p); } else {
      // The curtain of a bob hangs from the widest ring and turns in at the hem.
      const aa = Math.abs(wrapAngle(a)), open = smooth(0.92, 1.22, aa), t = (j - rows + 1) / fall;
      scalp(a, 1, thick * lerp(volume(a, 1), volume(a, 0.8), open), p);
      const swell = 1 + 0.2 * Math.sin(Math.PI * Math.min(1, t * 1.05)) - 0.1 * t * t;
      p.x *= lerp(1, swell, open); p.z = (p.z + 0.02) * lerp(1, swell, open) - 0.02; p.y = lerp(p.y, hem + 0.03 * Math.sin(a * 5 + a1), t * open);
    }
    p.multiplyScalar(h).add(C);
  }, {
    ...rigid, step: [2, 2, 4, 5], hold: [rows - 1], twoSided: bob,
    uv: (out, p, u, j) => { out[0] = u * 34; out[1] = j / rows; },
    paint: (c, p, u, j) => { const v = Math.min(1, j / (rows - 1)); paint(c, (0.94 + 0.12 * Math.sin(TAU * u * 5 + a1)) * lerp(0.78, 1, smooth(1, 0.75, v))); if (!coded && j < rows && v > 0.93) mixTone(c, hair, skin, 0.3, 0.8, part); }
  });
  if (!coded && !covered) sculptLocks(sc, look, frame, rnd, { scalp, volume, thick, bob, tied, side, paint, rigid });
  if (tied) sculptKnot(sc, B, frame, rnd, style, paint);
  if (covered) sculptHeadwear(sc, frame, accent, style, rigid);
}

/** Tapered locks that break the outline. Neighbours share lift, sweep and pigment through lockField. */
function sculptLocks(sc, look, { h, centre: C }, rnd, { scalp, volume, thick, bob, tied, side, paint, rigid }) {
  const field = lockField(1.4, 1 + Math.floor(rnd() * 1e6)), rings = tied ? [[0.95, 18]] : bob ? [[0.5, 16], [0.8, 26]] : [[0.48, 16], [0.72, 32], [0.88, 44]];
  const path = Array.from({ length: 6 }, () => new Vector3()), wide = new Float64Array(6);
  for (const [v0, count] of rings) for (let k = 0; k < count; k++) {
    const a0 = (TAU * (k + 0.7 * rnd())) / count, aa = Math.abs(wrapAngle(a0)), vary = rnd();
    if (bob && aa < 0.55 && v0 > 0.7) continue;
    const rho = v0 * 1.9, lock = field(scalp(a0, v0, 0, _f), Math.sin(a0) * rho, Math.cos(a0) * rho), fringe = bell(aa, 0.8) * smooth(0.4, 0.9, v0), sides = bell(aa - 1.7, 0.7);
    const length = (tied ? 0.1 : bob ? 0.36 : lerp(0.42, 0.2, v0) + 0.06 * fringe) * (0.85 + 0.4 * vary), sweep = tied ? 0.25 * (lock.turn - 0.5) : side * (0.42 * fringe + 0.14) + 0.28 * lock.x * (1 - fringe * 0.5), lift = tied ? 0.01 : (0.004 + 0.012 * lock.phase + 0.014 * fringe) * (1 - 0.6 * sides);
    const width = (tied ? 0.016 : 0.034 + 0.014 * lock.z) * (0.8 + 0.4 * vary);
    for (let t = 0; t < 6; t++) {
      const s = t / 5, v = v0 + length * s, a = a0 + sweep * s * (0.6 + 0.4 * s);
      scalp(a, v, thick * Math.max(0.12, volume(a, Math.min(0.86, v))) + lift * Math.sin(Math.PI * (0.15 + 0.6 * s)) - 0.012 * (1 - s) ** 3 - 0.004, path[t]);
      wide[t] = width * Math.sin(Math.PI * (0.2 + 0.79 * s)) ** 0.7;
    }
    const tint = 0.86 + 0.3 * lock.tone;
    sc.grid(5, 6, (u, j, p) => {
      const b = path[Math.min(5, j + 1)], q = path[Math.max(0, j - 1)];
      _t.subVectors(b, q).normalize(); _n.copy(path[j]).setY(path[j].y * 0.9).normalize(); _s.crossVectors(_t, _n).normalize(); _n.crossVectors(_s, _t);
      const ang = TAU * u + 0.3, w = wide[j];
      p.copy(path[j]).addScaledVector(_s, Math.cos(ang) * w).addScaledVector(_n, Math.sin(ang) * w * 0.3).multiplyScalar(h).add(C);
    }, { ...rigid, tiers: fringe > 0.5 ? 3 : 1, step: [1, 2, 5, 5], uv: (out, p, u, j) => { out[0] = 40 + k * 3.7 + Math.abs(u - 0.5) * 4; out[1] = v0 + 0.06 * j; }, paint: (c, p, u, j) => paint(c, tint * (0.84 + 0.04 * j)) });
  }
}

function sculptKnot(sc, B, { h, centre: C }, rnd, style, paint) {
  const bun = style === 'bun', c = _g.set(0, C.y + (bun ? 0.31 : 0.2) * h, C.z - (bun ? 0.43 : 0.49) * h).clone(), a1 = rnd() * TAU;
  if (bun) sc.grid(24, 14, (u, j, p) => {
    const f = (Math.PI * j) / 13, s = Math.sin(f), a = TAU * u, r = 0.15 * h * (1 + 0.07 * Math.sin(a * 3 + f * 4 + a1));
    p.set(c.x + r * s * Math.sin(a), c.y + r * 0.9 * s * Math.cos(a), c.z - r * 0.82 * Math.cos(f));
  }, { bone: HEAD, uv: (out, p, u, j) => { out[0] = u * 8 + j * 1.1; out[1] = u * 3; }, paint: (k, p, u, j) => paint(k, 0.9 + 0.16 * Math.sin(TAU * u * 3 + j * 0.9)) });
  else {
    const pts = [[0.05, 0.0], [-0.07, 0.06], [-0.15, -0.06], [-0.17, -0.24], [-0.13, -0.44], [-0.07, -0.62], [-0.05, -0.72]].map(([z, y]) => new Vector3(0, c.y + y * h, c.z + z * h));
    sc.tube(pts, [0.045, 0.075, 0.1, 0.098, 0.076, 0.045, 0.012].map(r => r * h), 16, {
      step: [2, 2, 4, 3], relief: (a, j) => 1 + 0.1 * Math.sin(a * 4 + j * 0.6 + a1), uv: (out, p, u, j) => { out[0] = u * 9; out[1] = j * 0.16; },
      paint: (k, p, u) => paint(k, 0.92 + 0.14 * Math.sin(TAU * u * 4)), weigh: (w, p) => { const s = 0.5 * smooth(c.y - 0.2 * h, c.y - 0.6 * h, p.y); w.add(HEAD, 1 - s).add(2, s); }
    });
  }
}

function sculptHeadwear(sc, { h, centre: C }, accent, style, rigid) {
  if (style === 'beanie') {
    const n = 18, fold = [0.05, 0.078, 0.084, 0.076, 0.02], drop = [0.1, 0.094, 0.05, 0.004, 0.004];
    sc.grid(72, n, (u, j, p) => {
      const a = TAU * u, rim = 0.2 - 0.24 * (0.5 - 0.5 * Math.cos(a)), band = j >= n - 5, k = j - n + 5;
      const Y = band ? rim + drop[k] : lerp(0.5, rim + 0.1, (j / (n - 5)) ** 1.25);
      skull(a, clamp(Y, -0.5, 0.5), p);
      const off = (band ? fold[k] : 0.05) + 0.006 * Math.sin(a * 24) * smooth(0.5, 0.42, Y), len = Math.hypot(p.x, p.y, p.z) || 1;
      p.multiplyScalar(1 + off / len); p.y += 0.035 * smooth(0.3, 0.5, Y); p.multiplyScalar(h).add(C);
    }, { ...rigid, hold: [n - 5, n - 2], step: [2, 2, 4, 4], paint: (c, p, u, j) => tone(c, accent, (j >= n - 5 ? 0.82 : 1) * (1 + 0.1 * Math.sin(TAU * u * 24)), PART.MATTE) });
  } else {
    const rows = [[0.64, 0], [0.645, 0.14], [0.635, 0.27], [0.6, 0.335], [0.46, 0.365], [0.3, 0.392], [0.235, 0.4], [0.222, 0.46], [0.215, 0.58], [0.228, 0.645], [0.216, 0.65], [0.2, 0.58], [0.2, 0.36]];
    sc.grid(40, rows.length, (u, j, p) => {
      const a = TAU * u, [y, r] = rows[j], s = Math.sin(a), c = Math.cos(a), brim = smooth(0.42, 0.65, r);
      p.set(s * r * h * 0.96, C.y + (y + 0.06 * c * (r > 0.3 ? 1 : 0.6) * 0.6 + brim * 0.035 * s * s - 0.07 * brim * c) * h, C.z + (c * r * 1.14 - 0.02) * h);
    }, { ...rigid, hold: [5, 6, 9], step: [2, 2, 4, 4], paint: (c, p, u, j) => tone(c, accent, j === 5 || j === 6 ? 0.35 : j > 9 ? 0.6 : 1, PART.MATTE) });
  }
}

// Shader text. Every helper is scalar, so the same text also runs on the CPU for measurements.

/** Displacement of the face by expressions, in head heights. `side` is 1 above the lips and -1 below. */
export const FACE_FIELD = /* glsl */`
uniform vec4 saltHead;
uniform vec4 saltFaceA; // smile, frown, pucker, stretch
uniform vec4 saltFaceB; // inner brow up, brow down, outer brow up, cheek raise
uniform vec4 saltFaceC; // press, upper lip up, lower lip down, nose wrinkle
float saltBell( float x, float s ) { return exp( - x * x / ( s * s ) ); }
float saltLipY( float x ) { return - 0.262 + 0.75 * x * x; }
float saltFold( float x, float y ) { return saltBell( x - 0.15, 0.065 ) * saltBell( y + 0.14, 0.06 ); }
float saltDX( float x, float y, float side ) {
  float corner = saltBell( x - 0.105, 0.062 ) * saltBell( y - saltLipY( 0.105 ), 0.075 );
  float brow = saltBell( y - 0.085, 0.05 ) * smoothstep( 0.0, 0.03, x );
  return corner * ( 0.026 * saltFaceA.x + 0.004 * saltFaceA.y - 0.044 * saltFaceA.z + 0.022 * saltFaceA.w )
    + 0.008 * saltFaceA.x * saltFold( x, y )
    - brow * saltBell( x - 0.06, 0.06 ) * ( 0.012 * saltFaceB.y + 0.005 * saltFaceB.x )
    + 0.006 * saltFaceC.w * saltBell( x - 0.045, 0.03 ) * saltBell( y + 0.15, 0.03 );
}
float saltDY( float x, float y, float side ) {
  float lip = saltBell( y - saltLipY( x ), 0.055 );
  float corner = saltBell( x - 0.11, 0.045 ) * saltBell( y - saltLipY( 0.105 ), 0.07 );
  float middle = saltBell( x, 0.06 ) * lip;
  float brow = saltBell( y - 0.095, 0.065 );
  return corner * ( 0.032 * saltFaceA.x - 0.026 * saltFaceA.y + 0.004 * saltFaceA.z )
    + saltFold( x, y ) * ( 0.014 * saltFaceA.x + 0.012 * saltFaceB.w )
    + middle * ( side > 0.0 ? 0.016 * saltFaceC.y - 0.006 * saltFaceC.x + 0.004 * saltFaceA.x : - 0.018 * saltFaceC.z + 0.007 * saltFaceC.x - 0.002 * saltFaceA.x )
    + brow * ( 0.030 * saltFaceB.x * saltBell( x - 0.045, 0.06 ) - 0.022 * saltFaceB.y * saltBell( x - 0.085, 0.085 ) + 0.026 * saltFaceB.z * saltBell( x - 0.16, 0.10 ) )
    + 0.012 * saltFaceC.w * saltBell( x - 0.05, 0.05 ) * saltBell( y + 0.12, 0.05 )
    + 0.008 * saltFaceA.y * saltBell( x, 0.09 ) * saltBell( y + 0.38, 0.07 );
}
float saltDZ( float x, float y, float side ) {
  float d = y - saltLipY( x );
  float lips = saltBell( d, 0.045 );
  return 0.034 * saltFaceA.z * saltBell( x, 0.07 ) * lips
    - lips * smoothstep( 0.04, 0.12, x ) * saltBell( x - 0.11, 0.06 ) * ( 0.016 * saltFaceA.x + 0.010 * saltFaceA.w )
    + saltFold( x, y ) * ( 0.015 * saltFaceA.x + 0.010 * saltFaceB.w )
    - 0.012 * saltFaceC.x * saltBell( x, 0.09 ) * saltBell( d, 0.022 )
    + 0.008 * saltFaceB.y * saltBell( x - 0.045, 0.035 ) * saltBell( y - 0.075, 0.03 )
    + 0.006 * ( saltFaceA.y + saltFaceC.x ) * saltBell( x, 0.07 ) * saltBell( y + 0.39, 0.05 );
}
`;

/** Pigment and relief of the face per pixel, in face coordinates of the bind pose. */
export const FACE_PIXEL = /* glsl */`
uniform vec4 saltLook; // brow weight, lip fullness, age lines, adult 0..1
float saltLipMask( float x, float y ) {
  float d = y - saltLipY( x );
  float open = 1.0 - ( x / 0.104 ) * ( x / 0.104 );
  if ( open <= 0.0 ) return 0.0;
  float up = 0.031 * saltLook.y * sqrt( open ) * ( 1.0 - 0.24 * saltBell( x, 0.014 ) + 0.06 * saltBell( x - 0.026, 0.014 ) );
  float down = 0.037 * saltLook.y * sqrt( open );
  return smoothstep( - down - 0.004, - down + 0.004, d ) * ( 1.0 - smoothstep( up - 0.003, up + 0.004, d ) );
}
float saltBrowMask( float x, float y ) {
  float t = clamp( ( x - 0.045 ) / 0.19, 0.0, 1.0 );
  float line = 0.076 + 0.034 * sin( 2.2 * t * ( 1.0 - 0.25 * t ) + 0.12 ) - 0.016 * t * t;
  float wide = saltLook.x * mix( 0.0155, 0.0055, smoothstep( 0.25, 1.0, t ) );
  float ends = smoothstep( 0.040, 0.062, x ) * ( 1.0 - smoothstep( 0.212, 0.242, x ) );
  return ends * ( 1.0 - smoothstep( 0.55, 1.15, abs( y - line ) / wide ) );
}
float saltFlush( float x, float y, float z ) {
  return 0.75 * saltBell( x - 0.185, 0.075 ) * saltBell( y + 0.075, 0.060 ) + 0.65 * saltBell( x, 0.045 ) * saltBell( y + 0.145, 0.035 )
    + 0.30 * saltBell( x, 0.07 ) * saltBell( y + 0.40, 0.05 ) + 0.25 * saltBell( x - 0.125, 0.07 ) * saltBell( y, 0.05 );
}
float saltShade( float x, float y ) {
  return 0.45 * saltBell( x - 0.022, 0.009 ) * saltBell( y + 0.188, 0.0065 ) + 0.10 * saltBell( x - 0.058, 0.016 ) * saltBell( y + 0.165, 0.03 )
    + 0.16 * saltBell( x - 0.110, 0.010 ) * saltBell( y - saltLipY( 0.107 ), 0.010 ) + 0.10 * saltBell( x - 0.115, 0.05 ) * saltBell( y + 0.066, 0.014 );
}
float saltLine( float d, float w ) { return exp( - d * d / ( w * w ) ); }
/** Depth of creases, 0..1: forehead, between the brows, laugh lines, nose to mouth. */
float saltCrease( float x, float y ) {
  float old = saltLook.z;
  float raise = max( saltFaceB.x, saltFaceB.z );
  float wave = 0.006 * cos( x * 17.0 );
  float brow = ( saltLine( y - 0.172 - wave, 0.0045 ) + 0.8 * saltLine( y - 0.212 - wave, 0.0045 ) + 0.5 * saltLine( y - 0.250 - wave, 0.004 ) ) * saltBell( x, 0.15 ) * clamp( 0.9 * raise + 0.55 * old, 0.0, 1.0 );
  float frown = ( saltLine( x - 0.020 - 0.12 * ( y - 0.08 ), 0.0042 ) ) * saltBell( y - 0.085, 0.032 ) * clamp( saltFaceB.y + 0.35 * old, 0.0, 1.0 );
  float fan = ( saltLine( y - 0.006 - 0.10 * ( x - 0.21 ), 0.0035 ) + saltLine( y + 0.010 + 0.16 * ( x - 0.21 ), 0.0035 ) + 0.7 * saltLine( y - 0.022 - 0.34 * ( x - 0.21 ), 0.0035 ) ) * saltBell( x - 0.232, 0.018 ) * clamp( 0.6 * saltFaceA.x + 0.6 * saltFaceB.w + 0.6 * old, 0.0, 1.0 );
  float fold = saltLine( x - 0.068 - 0.42 * ( - 0.155 - y ) , 0.0075 ) * smoothstep( - 0.295, - 0.25, y ) * ( 1.0 - smoothstep( - 0.17, - 0.145, y ) ) * clamp( 0.75 * saltFaceA.x + 0.5 * saltFaceC.w + 0.25 * saltLook.w + 0.5 * old, 0.0, 1.0 );
  return min( 1.0, brow + frown + fan + fold );
}
`;

// Acting

/** Face channels: twelve drive the shader displacement, three drive bones (radians). */
export const CHANNELS = /* @__PURE__ */ Object.freeze({
  smile: ['saltFaceA', 'x'], frown: ['saltFaceA', 'y'], pucker: ['saltFaceA', 'z'], stretch: ['saltFaceA', 'w'],
  browIn: ['saltFaceB', 'x'], browDown: ['saltFaceB', 'y'], browUp: ['saltFaceB', 'z'], cheek: ['saltFaceB', 'w'],
  press: ['saltFaceC', 'x'], upperLip: ['saltFaceC', 'y'], lowerLip: ['saltFaceC', 'z'], noseWrinkle: ['saltFaceC', 'w'],
  jaw: null, lidTop: null, lidBottom: null
});
const CHANNEL = /* @__PURE__ */ Object.keys(CHANNELS), JAW_CH = 12, TOP_CH = 13, BOTTOM_CH = 14;

export const EXPRESSIONS = /* @__PURE__ */ Object.freeze({
  neutral: {},
  smile: { smile: 0.8, cheek: 0.4, lidTop: 0.05, lidBottom: 0.07, browUp: 0.08 },
  joy: { smile: 1.15, cheek: 1, upperLip: 0.75, lowerLip: 0.3, jaw: 0.1, lidTop: 0.12, lidBottom: 0.13, browUp: 0.25 },
  relief: { smile: 0.4, cheek: 0.15, browIn: 0.35, browUp: 0.1, lidTop: 0.2, lidBottom: 0.02, jaw: 0.035, lowerLip: 0.15 },
  worry: { browIn: 1, browDown: 0.4, frown: 0.4, press: 0.3, stretch: 0.2, lidTop: -0.03, lidBottom: 0.05 },
  sad: { browIn: 1, browDown: 0.12, frown: 0.95, lidTop: 0.19, press: 0.2, cheek: 0.1 },
  effort: { browDown: 1, noseWrinkle: 0.8, cheek: 0.7, stretch: 0.8, upperLip: 0.6, lowerLip: 0.7, jaw: 0.025, lidTop: 0.2, lidBottom: 0.13 },
  surprise: { browIn: 0.95, browUp: 1.1, jaw: 0.27, pucker: 0.22, lidTop: -0.13, lidBottom: -0.04 },
  focused: { browDown: 0.65, press: 0.35, lidTop: 0.11, lidBottom: 0.08 },
  angry: { browDown: 1.2, noseWrinkle: 0.45, frown: 0.5, press: 0.6, lidTop: 0.04, lidBottom: 0.09 },
  afraid: { browIn: 1.1, browUp: 0.6, browDown: 0.35, stretch: 0.9, lowerLip: 0.35, jaw: 0.09, lidTop: -0.14 },
  blink: { lidTop: LID_SHUT_TOP, lidBottom: LID_SHUT_BOTTOM }
});

/**
 * Channel goals of an expression request, written into `goals` (one value per CHANNELS key, in key order).
 * Shared by PersonFace and the glTF actor rig, so both act the same names the same way. Returns the requested weights.
 */
export function expressionGoals(name, weight, goals) {
  const mix = typeof name === 'string' ? { [name]: weight } : name;
  if (!mix || typeof mix !== 'object') throw TypeError('express expects a name or { name: weight }');
  for (const [key, w] of Object.entries(mix)) { if (!Object.hasOwn(EXPRESSIONS, key)) throw RangeError(`Unknown expression: ${key}. Use ${Object.keys(EXPRESSIONS).join(', ')}`); if (!Number.isFinite(w)) throw TypeError('express expects finite weights'); }
  goals.fill(0); const weights = {};
  for (const [key, w] of Object.entries(mix)) { const k = clamp(w, 0, 1.5); if (key !== 'neutral') weights[key] = k; for (const channel in EXPRESSIONS[key]) goals[CHANNEL.indexOf(channel)] += EXPRESSIONS[key][channel] * k; }
  return weights;
}
/** Rate multiplier of the expression mixer for a fade in seconds; 0 snaps. */
export function expressionPace(fade) {
  if (!(fade >= 0 && Number.isFinite(fade))) throw RangeError('express expects fade >= 0');
  return fade > 0 ? 0.35 / fade : Infinity;
}

const hash = (k, salt) => { let h = Math.imul(k | 0, 0x9e3779b1) ^ Math.imul(salt | 0, 0x85ebca6b); h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d); h = Math.imul(h ^ (h >>> 12), 0x297a2d39); return ((h ^ (h >>> 15)) >>> 0) / 4294967296; };

/** Automatic blinking as a pure function of time, so a scrubbed clock always shows the same frame. About 14 per minute. */
export function autoBlinkAt(t, salt = 0, period = 4.3) {
  const bucket = Math.floor(t / period); let closed = 0;
  for (let k = bucket - 1; k <= bucket; k++) {
    const at = (k + 0.08 + 0.8 * hash(k, salt)) * period;
    closed = Math.max(closed, blinkPulse(t, at), hash(k, salt + 7) < 0.16 ? blinkPulse(t, at + 0.27) : 0);
  }
  return closed;
}

/** Small fixation jumps of the eyes: [yaw, pitch] in radians, steady between jumps of 25 ms. */
export function microSaccade(t, salt, out) {
  const step = 0.62, k = Math.floor(t / step), start = (k + 0.7 * hash(k, salt + 1)) * step, a = t >= start ? k : k - 1, at = t >= start ? start : (a + 0.7 * hash(a, salt + 1)) * step;
  const s = smooth(0, 0.025, t - at), side = (n, c) => (hash(n, salt + c) - 0.5) * 2;
  out[0] = 0.02 * lerp(side(a - 1, 2), side(a, 2), s); out[1] = 0.012 * lerp(side(a - 1, 3), side(a, 3), s);
  return out;
}

/** Mouth shapes a voice can report through visemes() (audio.js Voice): weights 0..1 that already include loudness. */
export const VISEMES = /* @__PURE__ */ Object.freeze(['aa', 'E', 'I', 'O', 'U', 'PP', 'FF', 'SS']);

/** Smooth 0..1 follower of a voice level with separate attack and release times in seconds. */
export class SpeechLevel {
  #source = null; #shapes = Object.fromEntries(VISEMES.map(k => [k, 0]));
  constructor({ attack = 0.035, release = 0.09 } = {}) {
    this.attack = attack; this.release = release; this.value = 0;
    /** Viseme weights of the last step when the voice offers visemes(), else null. Reused between steps. */
    this.shapes = null;
  }
  /** A Voice (anything with visemes() or level()), a function, a number 0..1, or null. */
  set source(v) {
    if (v !== null && v !== undefined && typeof v !== 'function' && typeof v?.level !== 'function' && typeof v?.visemes !== 'function' && !(typeof v === 'number' && Number.isFinite(v))) throw TypeError('speak expects a voice with level() or visemes(), a function, a number 0..1 or null');
    this.#source = v ?? null;
  }
  get source() { return this.#source; }
  get active() { return this.#source !== null && this.#source !== 0; }
  step(dt, snap = false) {
    const s = this.#source; let goal = 0;
    this.shapes = null;
    if (s !== null) {
      if (typeof s === 'number') goal = s; else if (s.active === false) this.#source = null;
      else if (typeof s.visemes === 'function') {
        // One analyser read per frame: the viseme report carries the level too.
        const v = s.visemes(), out = this.#shapes;
        goal = +v?.level || 0;
        for (const k of VISEMES) out[k] = clamp(+v?.[k] || 0, 0, 1);
        this.shapes = out;
      } else goal = +(typeof s === 'function' ? s() : s.level()) || 0;
      goal = clamp(goal, 0, 1);
    }
    this.value = snap ? goal : goal + (this.value - goal) * Math.exp(-dt / (goal > this.value ? this.attack : this.release));
    if (this.value < 1e-4 && !goal) this.value = 0;
    return this.value;
  }
}

/**
 * Mouth of speech, shared by PersonFace and the glTF actor rig so both speak alike. With viseme `shapes` (see
 * SpeechLevel.shapes) the mouth follows the voice; with a level only, a slow deterministic wobble varies its width.
 * Writes into `out`: talk (jaw opening 0..1), wide (-1..1), round (0..1), press (lips together 0..1) and lip (lower
 * lip drop factor 0..1).
 */
export function speechMouth(t, salt, level, shapes, out) {
  if (shapes) {
    const s = shapes, open = clamp(s.aa + 0.7 * s.O + 0.5 * s.E + 0.3 * (s.U + s.I) + 0.1 * s.SS, 0, 1) * (1 - s.PP);
    out.talk = open > 0 ? open ** 0.8 : 0;
    out.wide = clamp(s.E + 1.2 * s.I + 0.7 * s.SS - 0.8 * (s.O + s.U), -1, 1);
    out.round = clamp(s.O + 1.3 * s.U, 0, 1);
    out.press = clamp(s.PP + 0.5 * s.FF, 0, 1);
    out.lip = 1 - s.FF;
    return out;
  }
  const talk = level > 0 ? level ** 0.8 : 0;
  out.talk = talk; out.wide = talk * Math.sin(t * 9.1 + salt) * Math.sin(t * 5.3 + 1.7);
  out.round = talk * smooth(0.1, 0.9, Math.sin(t * 6.7 + salt * 2.1)); out.press = 0; out.lip = 1;
  return out;
}

/**
 * Where a person looks. Eyes lead, the head follows, the upper body joins last. All three are closed-form ramps since
 * the last change, chained from wherever each layer was at that moment.
 */
export class Gaze {
  static TIMING = /* @__PURE__ */ Object.freeze([[0, 0.06], [0.12, 0.52], [0.22, 0.82]]); // eyes, head, chest: start and end in seconds
  #from = [0, 1, 2].map(() => ({ point: new Vector3(), weight: 0 })); #to = { point: new Vector3(), source: null, weights: [0, 0, 0] }; #at = -Infinity;
  constructor() { this.layers = [0, 1, 2].map(() => ({ point: new Vector3(), weight: 0 })); this.active = false; }
  get changedAt() { return this.#at; }
  /**
   * `target` was validated by the caller: a world point, an Object3D or null. `origin` is the world position of the head.
   * Calling it every frame with a moving point follows that point, only a real change of target starts the acting again.
   * Returns the angle between the old and the new target in radians.
   */
  set(t, target, { eyes = 1, head = 1, chest = 0.3 } = {}, origin = null) {
    this.sample(t);
    const goal = this.#to, next = target === null ? null : target.isObject3D ? target.getWorldPosition(_g) : _g.copy(target);
    let shift = Infinity;
    if (next && this.active) {
      shift = origin ? _f.subVectors(goal.point, origin).angleTo(_n.subVectors(next, origin)) : goal.point.distanceTo(next);
      if (goal.weights[0] === eyes && goal.weights[1] === head && goal.weights[2] === chest && shift < 0.14) { goal.source = target.isObject3D ? target : null; if (!goal.source) goal.point.copy(target); return 0; }
    } else if (!next && !this.active) return 0;
    for (let k = 0; k < 3; k++) { this.#from[k].point.copy(this.layers[k].point); this.#from[k].weight = this.layers[k].weight; }
    this.#at = t; this.active = target !== null; const to = this.#to;
    if (this.active) { to.source = target.isObject3D ? target : null; if (!to.source) to.point.copy(target); to.weights[0] = eyes; to.weights[1] = head; to.weights[2] = chest; } else { if (to.source) to.source.getWorldPosition(to.point); to.source = null; to.weights.fill(0); }
    return next ? Math.min(shift, Math.PI) : 0;
  }
  /** Finish every ramp now, for the first frame of a scene. */
  settle() { this.#at = -Infinity; }
  sample(t) {
    const to = this.#to; if (to.source) to.source.getWorldPosition(to.point);
    for (let k = 0; k < 3; k++) {
      const [a, b] = Gaze.TIMING[k], s = smooth(a, b, t - this.#at), from = this.#from[k], out = this.layers[k];
      out.weight = lerp(from.weight, to.weights[k], s);
      // Fade towards or away from "nothing" along one target; only two real targets blend their points.
      if (!this.active) out.point.copy(from.weight > 0 ? from.point : to.point); else if (from.weight <= 1e-4) out.point.copy(to.point); else out.point.lerpVectors(from.point, to.point, s);
    }
    return this.layers;
  }
}

/** Uniforms of the body shader for one face. */
export function faceUniforms(frame, { features = NEUTRAL, lines = 0, adult = 1, iris, brow }) {
  return {
    saltHead: { value: new Vector4(frame.centre.x, frame.centre.y, frame.centre.z, frame.h) }, saltEye: { value: new Vector4(frame.eye.x, frame.eye.y, frame.eye.z, frame.radius) },
    saltFaceA: { value: new Vector4(0, 0, 0, 0) }, saltFaceB: { value: new Vector4(0, 0, 0, 0) }, saltFaceC: { value: new Vector4(0, 0, 0, 0) }, saltLids: { value: new Vector4(0, 0, 0, 0) },
    saltLook: { value: new Vector4(features.brow, features.lips, lines, adult) }, saltIris: { value: iris }, saltBrow: { value: brow }
  };
}

/** The acting face of one person: expressions, blinking, speech and eye aim, on top of the body pose. */
export class PersonFace {
  #mixer = new ExpressionMixer(CHANNEL.length, { rate: 9, rates: { 4: 13, 5: 13, 6: 13, 13: 13, 14: 11 } }); #goals = new Float64Array(CHANNEL.length); #weights = {}; #pace = 1; #snap = true;
  // Rest expression and the one-shot cue on top of it: the cue returns to rest after hold seconds or on clear().
  #restGoals = new Float64Array(CHANNEL.length); #restWeights = {}; #cue = false; #holdFor = null; #until = Infinity; #back = 1;
  #bones; #uniforms; #salt; #blinkAt = -1e9; #time = 0; #jitter = [0, 0]; #speech = new SpeechLevel(); #extra = { jaw: 0, yaw: 0, pitch: 0, lid: 0 }; #mouth = {};
  constructor(bones, uniforms, salt = 1) { this.#bones = bones; this.#uniforms = uniforms; this.#salt = salt; this.autoBlink = true; /** Scale of the small idle eye movements, 0 switches them off. */ this.eyeLife = 1; }
  static expressions = /* @__PURE__ */ Object.freeze(/* @__PURE__ */ Object.keys(EXPRESSIONS));
  get expressions() { return PersonFace.expressions; }
  /** Weights the face is heading to now: the active express() cue, otherwise the rest expression. */
  get current() { return { ...this.#weights }; }
  /** Weights of the rest expression set by rest() (the person's `expression` option until then). */
  get resting() { return { ...this.#restWeights }; }
  /** True while an express() cue is active, false when the face shows its rest expression. */
  get cued() { return this.#cue; }
  get speech() { return this.#speech.value; }
  get speaking() { return this.#speech.active; }
  /** Bones in this order: jaw, eyeL, eyeR, lidTopL, lidTopR, lidBotL, lidBotR. */
  get bones() { return this.#bones; }

  /**
   * Set the persistent rest expression (a name or a mix). Without an active express() cue the face
   * crossfades to it in `fade` seconds; with a cue it waits and the cue returns to the new rest.
   */
  rest(name, weight = 1, { fade = 1 } = {}) {
    const pace = expressionPace(fade);
    this.#restWeights = expressionGoals(name, weight, this.#restGoals);
    if (!this.#cue) { this.#goals.set(this.#restGoals); this.#weights = this.#restWeights; this.#pace = pace; }
    return this;
  }
  /**
   * Crossfade to one expression, or to a mix: express('smile', 0.6) or express({ worry: 0.7, effort: 0.3 }).
   * The cue stays until clear() or the next express(); with `hold` it returns to the rest expression
   * after hold seconds of update() time, fading back in `returnFade` seconds (default `fade`).
   * express(null) is clear() (fade: options.returnFade ?? options.fade ?? the cue's returnFade).
   * Takes effect on the next update(); before the first update() it snaps.
   */
  express(name, weight = 1, options = {}) {
    if (name === null || name === undefined) return this.clear({ fade: options.returnFade ?? options.fade ?? null });
    const { fade = 0.35, hold = null, returnFade = null } = options;
    const pace = expressionPace(fade), back = expressionPace(returnFade ?? fade);
    if (hold !== null && hold !== undefined && !(hold > 0)) throw RangeError('express expects hold > 0 seconds (or Infinity, null)');
    this.#weights = expressionGoals(name, weight, this.#goals);
    this.#pace = pace; this.#back = back; this.#cue = true;
    this.#holdFor = hold === null || hold === undefined || hold === Infinity ? null : hold; this.#until = Infinity;
    return this;
  }
  /** End the express() cue and crossfade back to the rest expression (fade defaults to the cue's returnFade). */
  clear({ fade = null } = {}) {
    const pace = fade === null || fade === undefined ? this.#back : expressionPace(fade);
    if (!this.#cue) return this;
    this.#cue = false; this.#holdFor = null; this.#until = Infinity;
    this.#goals.set(this.#restGoals); this.#weights = this.#restWeights; this.#pace = pace;
    return this;
  }
  neutral(options) { return this.express({}, 1, options); }
  blink() { this.#blinkAt = this.#time; return this; }
  /** A voice handle with visemes() or level(), a function, a level 0..1 or null. */
  speak(source) { this.#speech.source = source; return this; }
  /** Offsets from an outer controller such as PresenceRig, added to the acting (radians, lid 0 open .. 1 closed). */
  offset(values) { Object.assign(this.#extra, values); return this; }

  /**
   * Advance to time t. `look` is the wanted eye direction: {yawL, yawR, pitch, weight} relative to the solved head.
   */
  update(t, dt, look = null, seek = false) {
    if (this.#cue) {
      // The hold of a cue counts from the first update() after express(), on the update clock.
      if (this.#holdFor !== null) { this.#until = t + this.#holdFor; this.#holdFor = null; } else if (t >= this.#until) this.clear();
    }
    const snap = seek || this.#snap || this.#pace === Infinity, A = this.#uniforms, w = this.#mixer.weights, X = this.#extra, jitter = this.#jitter;
    this.#time = t; this.#snap = false;
    this.#mixer.step(snap ? 60 : Math.max(0, dt) * this.#pace, this.#goals);
    if (this.#pace === Infinity) this.#pace = 1;
    const level = this.#speech.step(Math.max(0, dt), seek), M = speechMouth(t, this.#salt, level, this.#speech.shapes, this.#mouth), talk = M.talk;
    A.saltFaceA.value.set(w[0], w[1], w[2] + 0.5 * M.round, w[3] + 0.3 * Math.max(0, M.wide));
    A.saltFaceB.value.set(w[4], w[5], w[6] + 0.12 * talk * Math.max(0, Math.sin(t * 1.9)), w[7]);
    A.saltFaceC.value.set(w[8] * (1 - 0.8 * talk) + 0.8 * M.press, w[9] + 0.3 * talk, w[10] + 0.4 * talk * M.lip, w[11]);
    const [jaw, eyeL, eyeR, topL, topR, botL, botR] = this.#bones;
    jaw.rotation.x = clamp(w[JAW_CH] + 0.3 * talk + X.jaw, 0, 0.5); jaw.position.z = jaw.userData.z + 0.06 * jaw.rotation.x * A.saltHead.value.w * 0.5;
    microSaccade(t, this.#salt, jitter);
    const k = look?.weight ?? 0, yaw = jitter[0] * this.eyeLife + X.yaw, pitch = clamp(k * (look?.pitch ?? 0) + jitter[1] * this.eyeLife + X.pitch, -0.42, 0.5);
    eyeL.rotation.set(pitch, clamp(k * (look?.yawL ?? 0) + yaw, -0.62, 0.62), 0, 'YXZ'); eyeR.rotation.set(pitch, clamp(k * (look?.yawR ?? 0) + yaw, -0.62, 0.62), 0, 'YXZ');
    const closed = Math.max(this.autoBlink ? autoBlinkAt(t, this.#salt) : 0, blinkPulse(t, this.#blinkAt), clamp(X.lid, 0, 1));
    // Lids ride on the eyeball: they follow the gaze down and up before the blink closes them.
    const top = lerp(clamp(w[TOP_CH] + 0.62 * pitch, -0.2, LID_CLOSE.top), LID_CLOSE.top, closed), bottom = lerp(clamp(w[BOTTOM_CH] - 0.3 * pitch, -0.12, LID_CLOSE.bottom), LID_CLOSE.bottom, closed);
    topL.rotation.x = topR.rotation.x = top; botL.rotation.x = botR.rotation.x = -bottom;
    A.saltLids.value.set(top, bottom, pitch, closed);
  }
}
