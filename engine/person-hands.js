// First-person hands. Each side is a sculpted forearm, hand and optional sleeve on 16 bones. They draw with their own
// field of view and inside a thin slice at the front of the depth range, so they never cut into walls, doors or props
// and keep their size while the camera zooms.
import { Bone, Color, Group, Matrix4, Object3D, Quaternion, Skeleton, SkinnedMesh, Vector3 } from 'three';
import { cameraHook } from './crowd-agents.js';
import { hookMaterial } from './material-hooks.js';
import { PART, mixTone, tone } from './person-face.js';
import { LodSculpt, bell, smooth } from './person-lod.js';
import { bodyMaterial, clothMaterial, makeBody, readPoint, releaseWeave, sculptHand } from './people.js';

const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
const lerp = (a, b, t) => a + (b - a) * t;
const ease = (dt, time) => (time > 0 ? 1 - Math.exp(-dt / time) : 1);
const TAU = Math.PI * 2;

export const HAND_SIDES = /* @__PURE__ */ Object.freeze(['left', 'right']);
const FOREARM = 0, HAND = 1, FINGER = 2, THUMB = 14, BONES = 16;
const BEND = [1.45, 1.75, 1.2], THUMB_BEND = [0.85, 1.05], SPREAD = [0.1, 0.03, -0.05, -0.12];

const curled = [0.95, 1, 0.85], straight = [0, 0.02, 0];
const freeze = o => { for (const v of Object.values(o)) if (v && typeof v === 'object') freeze(v); return Object.freeze(o); };
/** Curl of every finger joint (index, middle, ring, little: knuckle, middle, end), thumb (base, tip) and spread, 0..1. */
export const GESTURES = /* @__PURE__ */ freeze({
  relaxed: { fingers: [[0.18, 0.3, 0.2], [0.24, 0.36, 0.24], [0.3, 0.42, 0.28], [0.36, 0.48, 0.3]], thumb: [0.15, 0.2], spread: 0.25 },
  open: { fingers: [straight, straight, straight, straight], thumb: [0, 0], spread: 1 },
  fist: { fingers: [curled, curled, curled, curled], thumb: [0.75, 0.8], spread: 0 },
  point: { fingers: [straight, curled, curled, curled], thumb: [0.7, 0.6], spread: 0 },
  thumbsUp: { fingers: [curled, curled, curled, curled], thumb: [-0.1, 0], spread: 0 },
  grip: { fingers: [[0.55, 0.62, 0.45], [0.58, 0.65, 0.48], [0.6, 0.68, 0.5], [0.62, 0.7, 0.52]], thumb: [0.55, 0.45], spread: 0.1 },
  pinch: { fingers: [[0.42, 0.5, 0.38], [0.3, 0.4, 0.3], [0.35, 0.45, 0.32], [0.4, 0.5, 0.35]], thumb: [0.55, 0.5], spread: 0.2 }
});

// Field of view and depth slice

const DEPTH_VERTEX_PARS = /* glsl */`
uniform float saltHandZoom;
uniform float saltHandDepth;`;
const DEPTH_VERTEX = /* glsl */`
// Own field of view, then a thin slice at the front of the depth range.
mvPosition.xy *= saltHandZoom;
gl_Position = projectionMatrix * mvPosition;
#ifdef USE_REVERSED_DEPTH_BUFFER
  gl_Position.z = gl_Position.w - ( gl_Position.w - gl_Position.z ) * saltHandDepth;
#else
  gl_Position.z = ( gl_Position.z + gl_Position.w ) * saltHandDepth - gl_Position.w;
#endif`;
const DEPTH_FRAGMENT_PARS = /* glsl */`
uniform float saltHandDepth;`;
const DEPTH_FRAGMENT = /* glsl */`
#ifdef USE_LOGARITHMIC_DEPTH_BUFFER
  gl_FragDepth *= saltHandDepth;
#endif`;

/**
 * Draw a material with the field of view and depth slice of a hands rig: `uniforms` is `hands.uniforms`.
 * Returns the hook (remove() undoes it), or null for a ShaderMaterial, which keeps its own shader.
 */
export function handDepth(material, uniforms) {
  if (!material?.isMaterial) throw TypeError('handDepth expects a Three.js material');
  if (material.isShaderMaterial) return null;
  return hookMaterial(material, 'salt-hand-depth', patch => {
    if (!patch.has('vertex', 'project_vertex')) return;
    patch.uniforms(uniforms).vertex('common', DEPTH_VERTEX_PARS).vertex('project_vertex', DEPTH_VERTEX);
    if (patch.has('fragment', 'logdepthbuf_fragment')) patch.fragment('common', DEPTH_FRAGMENT_PARS).fragment('logdepthbuf_fragment', DEPTH_FRAGMENT);
  });
}

// Geometry and bones

const bone = (k, j) => (k < 0 ? (j ? HAND : FOREARM) : k === 4 ? THUMB + j : FINGER + k * 3 + j);

function buildSide(B, i, skin, sleeve, sleeveLength, materials) {
  const m = i ? -1 : 1, x = m * B.shoulderX, y0 = B.shoulderY - B.upper - B.fore, wrist = new Vector3(x, y0, 0), h = B.hand, r = B.limb;
  const warm = new Color(skin.r * 1.02, skin.g * 0.78, skin.b * 0.72), pivots = [], sc = new LodSculpt(1);
  sculptHand(sc, B, { skin }, i, { curl: 0.12, fine: true, bones: bone, pivots });
  // Forearm: an oval tube from inside the palm to just past the elbow. Its wrist end follows the hand a little.
  const arm = [-0.02, 0.25, 0.55, 0.85, 1.04].map(t => new Vector3(x, y0 + t * B.fore, -0.002 * (1 - t)));
  sc.tube(arm, [0.0155, 0.0185, 0.0205, 0.0215, 0.022].map(k => k * r), 20, {
    flat: 0.8, side: new Vector3(0, 0, 1),
    paint: (c, p) => mixTone(c, skin, warm, 0.25 * bell((p.y - y0) / B.fore - 0.08, 0.1), 1, PART.LID),
    weigh: (w, p) => { const s = smooth(0.05, -0.01, p.y - y0); w.add(FOREARM, 1 - s).add(HAND, s); }
  });
  const geometries = [sc.build({ origin: wrist, skinned: true })];
  if (sleeve) {
    const cloth = new LodSculpt(1), from = y0 + (1 - sleeveLength) * B.fore, tone0 = sleeve;
    const rows = [0, 0.2, 0.5, 1].map(t => new Vector3(x, lerp(from, y0 + B.fore * 1.06, t), 0));
    cloth.tube(rows, [0.0205, 0.0225, 0.0238, 0.0246].map(k => k * r * (1.06 + 0.06 * (1 - sleeveLength))), 20, {
      flat: 0.84, side: new Vector3(0, 0, 1), twoSided: true,
      paint: (c, p) => tone(c, tone0, 1 - 0.18 * bell(p.y - from, 0.012), 1),
      weigh: w => w.add(FOREARM, 1)
    });
    geometries.push(cloth.build({ origin: wrist, skinned: true }));
  }
  // Bones in the bind pose: the arm hangs, fingers point down, the palm faces the body.
  const bones = Array.from({ length: BONES }, () => new Bone()), at = Array.from({ length: BONES }, () => new Vector3());
  at[FOREARM].set(0, B.fore, 0);
  for (let k = 0; k < 5; k++) pivots[k].forEach((p, j) => at[bone(k, j)].subVectors(p, wrist));
  const parent = k => (k === FOREARM ? null : k === HAND ? FOREARM : k === THUMB || (k - FINGER) % 3 === 0 && k < THUMB ? HAND : k - 1);
  const side = new Group();
  side.name = `Hand${i ? 'Right' : 'Left'}`;
  bones.forEach((b, k) => {
    b.name = k === FOREARM ? 'forearm' : k === HAND ? 'hand' : k >= THUMB ? `thumb${k - THUMB}` : `finger${Math.floor((k - FINGER) / 3)}_${(k - FINGER) % 3}`;
    const up = parent(k);
    b.position.copy(at[k]).sub(up === null ? new Vector3() : at[up]);
    (up === null ? side : bones[up]).add(b);
  });
  side.updateMatrixWorld(true);
  const skeleton = new Skeleton(bones), meshes = geometries.map((g, k) => {
    const mesh = new SkinnedMesh(g, materials[k]);
    mesh.name = k ? 'HandSleeve' : 'HandSkin'; mesh.castShadow = false; mesh.receiveShadow = true; mesh.frustumCulled = false;
    side.add(mesh); mesh.bind(skeleton, new Matrix4());
    return mesh;
  });
  // Grip socket in the palm. A held object sits here.
  const socket = new Object3D();
  socket.name = 'HandSocket'; socket.position.set(-m * 0.12 * h, -0.3 * h, 0.03 * h);
  bones[HAND].add(socket);
  // Thumb flexion turns the thumb towards the palm.
  const thumbDir = new Vector3().subVectors(pivots[4][1], pivots[4][0]).normalize();
  const thumbAxis = new Vector3().crossVectors(thumbDir, new Vector3(-m, 0, 0)).normalize();
  // Inverse of the bind frame: forearm axis (down), palm normal and their cross product.
  const unbind = new Matrix4().makeBasis(new Vector3(0, -1, 0), new Vector3(-m, 0, 0), new Vector3(0, 0, -m)).transpose();
  return { m, side, bones, skeleton, meshes, socket, thumbAxis, geometries, unbind };
}

// Pose

const PALMS = /* @__PURE__ */ Object.freeze({ down: [0.25, -1, 0], in: [1, -0.25, 0], up: [0.25, 1, 0], forward: [0, 0, -1] });
const _a = /* @__PURE__ */ new Vector3(), _b = /* @__PURE__ */ new Vector3(), _c = /* @__PURE__ */ new Vector3(), _t = /* @__PURE__ */ new Vector3(), _p = /* @__PURE__ */ new Vector3(), _w = /* @__PURE__ */ new Vector3(), _goal = /* @__PURE__ */ new Matrix4(), _q = /* @__PURE__ */ new Quaternion();
const _inverse = /* @__PURE__ */ new Matrix4(), _AXIS_X = /* @__PURE__ */ new Vector3(1, 0, 0), _AXIS_Z = /* @__PURE__ */ new Vector3(0, 0, 1);

function readSides(side) {
  if (side === 'both') return [0, 1];
  const k = HAND_SIDES.indexOf(side);
  if (k < 0) throw RangeError(`Unknown hand side "${side}". Allowed: left, right, both`);
  return [k];
}
const readFov = (fov, name) => { if (!(typeof fov === 'number' && fov > 5 && fov < 150)) throw RangeError(`${name} expects degrees between 5 and 150, or null to follow the camera`); return fov; };
/** An object-local point: [x, y, z] or a Vector3 (not an Object3D, whose place would be a world point). */
function readLocal(v, out, name) {
  if (Array.isArray(v) && v.length === 3 && v.every(Number.isFinite)) return out.fromArray(v);
  if (v?.isVector3 && Number.isFinite(v.x + v.y + v.z)) return out.copy(v);
  throw TypeError(`${name} expects [x, y, z] or a Vector3 in the held object's own space`);
}
function readGesture(name) {
  if (!Object.hasOwn(GESTURES, name)) throw RangeError(`Unknown gesture "${name}". Allowed: ${Object.keys(GESTURES).join(', ')}`);
  return GESTURES[name];
}
function readPalm(palm, m, out) {
  if (palm?.isVector3) return out.copy(palm).normalize();
  if (!Object.hasOwn(PALMS, palm)) throw RangeError(`Unknown palm direction "${palm}". Allowed: ${Object.keys(PALMS).join(', ')} or a Vector3`);
  const [x, y, z] = PALMS[palm];
  return out.set(m * x, y, z).normalize();
}

const HAND_AGES = /* @__PURE__ */ Object.freeze({ child: 4.6, teen: 13, adult: 30, elder: 70 });
function readHandAge(age) {
  if (typeof age === 'string') {
    if (!Object.hasOwn(HAND_AGES, age)) throw RangeError(`Unknown age "${age}". Allowed: ${Object.keys(HAND_AGES).join(', ')} or a number 4..85`);
    return HAND_AGES[age];
  }
  if (!Number.isFinite(age)) throw TypeError("age expects 'child', 'teen', 'adult', 'elder' or a number 4..85");
  return clamp(age, 4, 85);
}

/**
 * First-person hands for the camera. Add `hands.group` to the scene once and call attachTo(camera); the hands then
 * follow that camera (it does not need to be part of the scene). Call sway(dt, speed) every frame.
 * Without `fov` the hands use the attached camera's own fov, read every frame, so the drawn palms sit on their sockets.
 */
export function makeHands({
  skin = '#d8a582', sleeve = '#3b4a5c', sleeveLength = 0.8, age = 30, height = 1.74, build = 1,
  sides = 'both', fov = null, depth = 0.04, gesture = 'relaxed'
} = {}) {
  let ownFov = fov === null || fov === undefined ? null : readFov(fov, 'makeHands fov');
  if (!(depth > 0 && depth <= 0.5)) throw RangeError('makeHands depth expects a slice of the depth range, 0 < depth <= 0.5');
  if (!(sleeveLength >= 0 && sleeveLength <= 1)) throw RangeError('sleeveLength expects 0..1 of the forearm');
  if (height !== undefined && height !== null && (!Number.isFinite(height) || height < 0.7 || height > 2.4)) throw RangeError('makeHands height expects a number 0.7..2.4');
  if (!Number.isFinite(build) || build < 0.6 || build > 1.7) throw RangeError('makeHands build expects a number 0.6..1.7');
  const shown = readSides(sides), rest = readGesture(gesture), B = makeBody(readHandAge(age), height, build), S = B.H / 1.74;
  const skinColor = new Color(skin), sleeveColor = sleeve === null ? null : new Color(sleeve);
  const uniforms = { saltHandZoom: { value: 1 }, saltHandDepth: { value: depth } };
  const materials = [bodyMaterial({ seed: 3 })];
  if (sleeveColor) materials.push(clothMaterial(sleeveColor.clone().lerp(new Color(1, 1, 1), 0.2).multiplyScalar(0.34), { seed: 5 }));
  for (const material of materials) handDepth(material, uniforms);
  const group = new Group();
  group.name = 'Hands'; group.matrixAutoUpdate = false;
  let camera = null, time = 0, walk = 0, phase = 0, disposed = false;
  const anchorAt = new Vector3(), placeAt = new Vector3(), eyeAt = new Vector3(), leftAt = new Vector3(), rightAt = new Vector3();
  /**
   * Put the hands in front of the camera with its current zoom. The hands' own fov is the `fov` option, else the
   * camera's fov of this frame: then only camera.zoom is compensated and a fov change draws them like the world.
   */
  const fit = view => {
    if (view.isPerspectiveCamera) {
      const base = ownFov ?? view.fov;
      uniforms.saltHandZoom.value = Math.tan((view.getEffectiveFOV() * Math.PI) / 360) / Math.tan((base * Math.PI) / 360);
    } else uniforms.saltHandZoom.value = 1;
    group.matrix.copy(view.matrixWorld);
    if (group.parent) group.matrix.premultiply(_inverse.copy(group.parent.matrixWorld).invert());
    group.updateMatrixWorld(true);
  };
  // Again while the renderer collects the scene, for a camera that moved after sway().
  const follow = cameraHook('HandsCamera', view => { if (view === camera && !disposed) fit(view); });
  group.add(follow);
  const hands = [0, 1].map(i => {
    const built = buildSide(B, i, skinColor, sleeveColor, sleeveLength, materials), m = built.m;
    built.side.visible = shown.includes(i);
    group.add(built.side);
    return {
      ...built, curl: new Float32Array(15), target: new Float32Array(15), fade: 0.18,
      reach: { source: null, point: new Vector3(), weight: 0, goal: 0, time: 0.3, palm: readPalm('in', m, new Vector3()) },
      held: null, wrist: new Vector3(), elbow: new Vector3(),
      rest: new Vector3(-m * 0.2 * S, -0.25 * S, -0.42 * S), shoulder: new Vector3(-m * 0.19 * S, -0.3 * S, 0.1 * S),
      palmRest: readPalm('down', m, new Vector3()), palm: new Vector3()
    };
  });
  const setTarget = (hand, g) => {
    g.fingers.forEach((f, k) => { for (let j = 0; j < 3; j++) hand.target[k * 3 + j] = f[j]; });
    hand.target[12] = g.thumb[0]; hand.target[13] = g.thumb[1]; hand.target[14] = g.spread;
  };
  for (const hand of hands) { setTarget(hand, rest); hand.curl.set(hand.target); }

  /**
   * Forearm frame for a wrist position: the elbow lies on the line from the shoulder, the bind axis (down) turns onto
   * that line and the palm normal onto hand.palm. Leaves the rotation in _goal and sets hand.elbow.
   */
  function aim(hand, wrist) {
    const m = hand.m;
    _a.subVectors(wrist, hand.shoulder).normalize();
    hand.elbow.copy(wrist).addScaledVector(_a, -B.fore);
    _b.copy(hand.palm).addScaledVector(_a, -hand.palm.dot(_a));
    if (_b.lengthSq() < 1e-8) _b.set(m, 0, 0).addScaledVector(_a, -m * _a.x);
    _b.normalize(); _c.crossVectors(_a, _b);
    return _goal.makeBasis(_a, _b, _c).multiply(hand.unbind);
  }

  function pose(hand, dt) {
    const { m, bones, curl, target, reach } = hand;
    const k = ease(dt, hand.fade);
    for (let n = 0; n < 15; n++) curl[n] = lerp(curl[n], target[n], k);
    // Wrist: rest place with walking sway, blended towards the reach target.
    const side = m > 0 ? 0 : Math.PI, swing = Math.sin(TAU * phase + side);
    hand.wrist.copy(hand.rest).add(_t.set(0.006 * walk * swing * m * S, (0.007 * walk * Math.cos(2 * TAU * phase) + 0.0025 * Math.sin(time * 1.4 + side)) * S, 0.012 * walk * swing * S));
    reach.weight = lerp(reach.weight, reach.goal, ease(dt, reach.time));
    hand.palm.copy(hand.palmRest).lerp(reach.palm, reach.weight).normalize();
    const roll = m * (0.12 * reach.weight + 0.03 * Math.sin(time * 0.9 + side));
    if (reach.weight > 1e-4) {
      // The palm socket, not the wrist, goes to the target: step back by the socket offset, turned by the forearm and
      // the wrist roll. A second pass aims along the corrected forearm.
      if (reach.source?.isObject3D) readPoint(reach.source, reach.point, 'reach');
      const view = camera ? camera.matrixWorld : group.matrixWorld;
      _p.copy(reach.point).applyMatrix4(_inverse.copy(view).invert());
      _w.copy(_p);
      for (let pass = 0; pass < 2; pass++) { aim(hand, _w); _w.copy(_p).sub(_t.copy(hand.socket.position).applyAxisAngle(_AXIS_Z, roll).applyMatrix4(_goal)); }
      const most = (B.upper + B.fore) * 0.95; _a.subVectors(_w, hand.shoulder);
      if (_a.length() > most) _w.copy(hand.shoulder).addScaledVector(_a.normalize(), most);
      hand.wrist.lerp(_w, reach.weight);
    }
    aim(hand, hand.wrist);
    bones[FOREARM].position.copy(hand.elbow);
    bones[FOREARM].quaternion.setFromRotationMatrix(_goal);
    bones[HAND].quaternion.setFromAxisAngle(_AXIS_Z, roll);
    // Fingers bend towards the palm; knuckles also fan out within the palm plane.
    for (let f = 0; f < 4; f++) for (let j = 0; j < 3; j++) {
      const b = bones[FINGER + f * 3 + j];
      b.quaternion.setFromAxisAngle(_AXIS_Z, -m * curl[f * 3 + j] * BEND[j]);
      if (j === 0) b.quaternion.premultiply(_q.setFromAxisAngle(_AXIS_X, -SPREAD[f] * curl[14]));
    }
    bones[THUMB].quaternion.setFromAxisAngle(hand.thumbAxis, curl[12] * THUMB_BEND[0]);
    bones[THUMB + 1].quaternion.setFromAxisAngle(hand.thumbAxis, curl[13] * THUMB_BEND[1]);
  }

  function release(hand) {
    const held = hand.held;
    if (!held) return null;
    hand.held = null;
    for (const [mesh, original, copies] of held.materials) {
      mesh.material = original;
      for (const copy of copies) copy.dispose();
    }
    if (held.parent) held.parent.attach(held.object); else held.object.removeFromParent();
    return held.object;
  }

  // Palm sockets: [left, right], also as sockets.left and sockets.right; the same array on every read.
  const sockets = Object.freeze(Object.defineProperties(hands.map(h => h.socket), {
    left: { value: hands[0].socket, enumerable: false }, right: { value: hands[1].socket, enumerable: false }
  }));

  const handle = {
    group, uniforms,
    /** The 16 bones of each side: forearm, hand, finger0_0 .. finger3_2, thumb0, thumb1. */
    get bones() { return hands.map(h => h.bones); },
    get sockets() { return sockets; },
    /** The hands' field of view in degrees: the `fov` option, else the attached camera's fov (55 without a camera). */
    get fov() { return ownFov ?? (camera?.isPerspectiveCamera ? camera.fov : 55); },
    /** A number fixes the hands' fov (they keep their size while the camera fov changes); null follows the camera. */
    set fov(value) { ownFov = value === null || value === undefined ? null : readFov(value, 'hands.fov'); if (camera && !disposed) fit(camera); },
    /** Follow this camera from now on. `parent`, when given, receives hands.group. */
    attachTo(view, parent = null) {
      if (!view?.isCamera) throw TypeError('attachTo expects a Three.js camera');
      camera = view;
      if (parent) parent.add(group);
      return handle;
    },
    /** Move a wrist towards a world point or Object3D (followed while it moves); null returns to rest. */
    reach(side, target, { weight = 1, time = 0.3, palm = 'in' } = {}) {
      for (const k of readSides(side)) {
        const r = hands[k].reach;
        if (target === null || target === undefined) { r.goal = 0; r.source = null; continue; }
        readPoint(target, r.point, 'reach');
        r.source = target.isObject3D ? target : null; r.goal = clamp(+weight, 0, 1); r.time = Math.max(0, +time) || 0;
        readPalm(palm, hands[k].m, r.palm);
      }
      return handle;
    },
    /**
     * Reach with `side` ('left' or 'right') for whichever hand of `person` (person.hands.left / right, as on
     * makePerson) is closer to the camera now, and follow it while it moves. Returns the chosen Object3D; call again to
     * pick anew. Throws TypeError when `person` has no hands.left and hands.right Object3Ds.
     */
    reachNearest(side, person, options = {}) {
      if (side !== 'left' && side !== 'right') throw RangeError(`reachNearest needs one side: left or right, received "${side}"`);
      const left = person?.hands?.left, right = person?.hands?.right;
      if (!left?.isObject3D || !right?.isObject3D) throw TypeError('reachNearest expects a person with hands.left and hands.right Object3Ds (makePerson)');
      if (camera) { camera.updateWorldMatrix(true, false); eyeAt.setFromMatrixPosition(camera.matrixWorld); }
      else { group.updateWorldMatrix(true, false); eyeAt.setFromMatrixPosition(group.matrixWorld); }
      readPoint(left, leftAt, 'reachNearest'); readPoint(right, rightAt, 'reachNearest');
      const target = leftAt.distanceToSquared(eyeAt) <= rightAt.distanceToSquared(eyeAt) ? left : right;
      handle.reach(side, target, options);
      return target;
    },
    /** Blend the fingers into a gesture: relaxed, open, fist, point, thumbsUp, grip, pinch. */
    gesture(side, name, { time = 0.18 } = {}) {
      const g = readGesture(name);
      for (const k of readSides(side)) { setTarget(hands[k], g); hands[k].fade = Math.max(0, +time) || 0; }
      return handle;
    },
    /**
     * Hold an Object3D in the palm; null lets go and puts it back under its former parent at its current place.
     * The held copy draws with the hands' depth slice through copies of its materials. `anchor` is the grip point in
     * the object's own space ([x, y, z] or a Vector3): it lands on the palm socket (plus `position`), with the object's
     * scale and `quaternion` applied. Holding the same object again with the same hand re-grips it.
     */
    hold(side, object, { gesture: name = 'grip', position = null, quaternion = null, anchor = null } = {}) {
      const ks = readSides(side);
      if (object === null || object === undefined) { const out = ks.map(k => release(hands[k])); return out.length === 1 ? out[0] : out; }
      if (!object?.isObject3D) throw TypeError('hold expects an Object3D or null');
      if (ks.length !== 1) throw RangeError('hold needs one side: left or right');
      const hand = hands[ks[0]], grip = readGesture(name);
      if (hands.some(h => h !== hand && h.held?.object === object)) throw Error('This object is already held by the other hand');
      if (position) readPoint(position, placeAt, 'hold position'); else placeAt.set(0, 0, 0);
      if (anchor !== null && anchor !== undefined) readLocal(anchor, anchorAt, 'hold anchor');
      if (quaternion && !Number.isFinite(quaternion.x + quaternion.y + quaternion.z + quaternion.w)) throw TypeError('hold quaternion expects a Quaternion');
      release(hand);
      const materials = [];
      object.traverse(o => {
        if (!o.material) return;
        const list = Array.isArray(o.material) ? o.material : [o.material], copies = list.map(mat => {
          const copy = mat.clone();
          if (mat.onBeforeCompile !== copy.onBeforeCompile) {
            copy.onBeforeCompile = mat.onBeforeCompile;
            copy.customProgramCacheKey = mat.customProgramCacheKey;
          }
          handDepth(copy, uniforms);
          return copy;
        });
        materials.push([o, o.material, copies]);
        o.material = Array.isArray(o.material) ? copies : copies[0];
      });
      hand.held = { object, parent: object.parent, materials };
      hand.socket.add(object);
      if (quaternion) object.quaternion.copy(quaternion); else object.quaternion.identity();
      object.position.copy(placeAt);
      if (anchor !== null && anchor !== undefined) object.position.sub(anchorAt.multiply(object.scale).applyQuaternion(object.quaternion));
      setTarget(hand, grip);
      return handle;
    },
    /** Advance gestures, reaches and the walking sway. `speed` is the walking speed in m/s. */
    sway(dt, speed = 0) {
      if (disposed) return handle;
      if (!Number.isFinite(dt) || dt < 0) throw TypeError('sway expects a time step in seconds >= 0');
      if (!Number.isFinite(speed) || speed < 0) throw TypeError('sway expects a walking speed in m/s >= 0');
      time += dt;
      // Reach targets turn into camera space with the camera of this frame, and sockets read right after are current.
      if (camera) { camera.updateWorldMatrix(true, false); fit(camera); }
      walk = lerp(walk, clamp(speed / 1.4, 0, 2), ease(dt, 0.3));
      phase = (phase + dt * (speed / (1.5 * B.H * 0.43))) % 1;
      for (const hand of hands) pose(hand, dt);
      return handle;
    },
    update(dt, speed = 0) { return handle.sway(dt, speed); },
    dispose() {
      if (disposed) return;
      disposed = true;
      for (const hand of hands) { release(hand); hand.skeleton.dispose(); for (const g of hand.geometries) g.dispose(); }
      for (const m of materials) m.dispose();
      if (sleeveColor) releaseWeave();
      group.removeFromParent(); camera = null;
    }
  };
  handle.sway(0);
  return handle;
}
