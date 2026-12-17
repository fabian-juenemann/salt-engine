// One call from a rigged glTF human to an acting actor: clips with fuzzy names and crossfades, clips from a
// separate animation file bound onto the skeleton, speech, expressions, staggered gaze and blinking. 1.5.2 adds a look
// (styles, tints, skin light), foot-locked locomotion (move, walkTo), deterministic scrubbing and additive arm IK.
// Built on models.js (loading, Actor, LookAt, solveTwoBone) and the acting model of person-face.js, so a glTF actor
// and a procedural person answer the same calls in the same way. Retargeting between different skeleton layouts
// stays the job of PoseRetargeter (retarget.js); this binds clips whose bones share names.
import { AnimationClip, AnimationMixer, BufferAttribute, Color, Matrix3, Matrix4, PropertyBinding, Quaternion, Vector3, Vector4 } from 'three';
import { clone as cloneScene } from 'three/addons/utils/SkeletonUtils.js';
import { ExpressionMixer, blinkPulse } from './face-motion.js';
import { LimbPlant } from './ik.js';
import { hookMaterial, materialHooks } from './material-hooks.js';
import { Actor, LookAt, ModelAsset, loadModel, parseModel, solveTwoBone } from './models.js';
import { CHANNELS, EXPRESSIONS, Gaze, SpeechLevel, autoBlinkAt, expressionGoals, expressionPace, microSaccade, speechMouth } from './person-face.js';
import { hookSkin } from './skin.js';

const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
const CHANNEL = Object.keys(CHANNELS), JAW_CH = 12, TOP_CH = 13, BOTTOM_CH = 14;
const LID_TOP = 0.62, LID_WIDE = 0.14, LID_BOTTOM = 0.15, JAW_FULL = 0.35;

// ---------------------------------------------------------------- decoders, loaded on first use

let meshopt = null;
const meshoptModule = () => meshopt ??= import('three/addons/libs/meshopt_decoder.module.js').then(async ({ MeshoptDecoder }) => { await MeshoptDecoder.ready; return MeshoptDecoder; });
/** A stand-in decoder: GLTFLoader only asks for it when a buffer is really meshopt compressed. */
const lazyMeshopt = Object.freeze({
  supported: true,
  get ready() { return meshoptModule(); },
  decodeGltfBufferAsync: (...args) => meshoptModule().then(d => d.decodeGltfBufferAsync(...args))
});
import { getKtx2Loader } from './models.js';
// Reuse the engine-wide KTX2Loader singleton from models.js so actors, models and KTX2 PBR sets share one worker pool.
function sharedKtx2(renderer, path) {
  return getKtx2Loader(renderer, path);
}
const clipAssetCache = new Map();
function cachedClipAsset(url, options) {
  let key = url;
  try { if (typeof location !== 'undefined' && location.href) key = new URL(url, location.href).href; } catch {}
  let pending = clipAssetCache.get(key);
  if (!pending) {
    const clean = { ...options };
    delete clean.signal;
    const dummy = [];
    pending = asset(url, clean, dummy);
    pending.catch(() => { if (clipAssetCache.get(key) === pending) clipAssetCache.delete(key); });
    clipAssetCache.set(key, pending);
  }
  return pending;
}
/** @internal test hook: the shared loader promise for one renderer and transcoder path. */
export const _sharedKtx2 = sharedKtx2;
function lazyKtx2(renderer, path) {
  let loader = null;
  const get = () => loader ??= sharedKtx2(renderer, path);
  return {
    isKTX2Loader: true,
    parse(buffer, done, fail) { get().then(l => l.parse(buffer, done, fail), fail); },
    load(url, done, progress, fail) { get().then(l => l.load(url, done, progress, fail), fail); }
  };
}

// ---------------------------------------------------------------- names

/** Bone names without rig prefixes: 'mixamorigLeftEye', 'Bip01_LEye' and 'eye_L' become comparable keys. */
export function boneKey(name) {
  return String(name).toLowerCase().replace(/^(mixamorig\d*[_:]?|bip0*1[_\s]?|(def|armature|cc_base|rig|character)[_:.\s-])/, '').replace(/[^a-z0-9]/g, '');
}
const BONES = {
  hips: ['hips', 'pelvis', 'hip'],
  chest: ['chest', 'spine2', 'upperchest', 'spine1'],
  neck: ['neck', 'neck1', 'neck01'],
  head: ['head'],
  eyeL: ['lefteye', 'eyel', 'leye', 'eyeleft'],
  eyeR: ['righteye', 'eyer', 'reye', 'eyeright'],
  jaw: ['jaw', 'mjaw', 'jawroot', 'lowerjaw'],
  upperArmL: ['lupperarm', 'leftupperarm', 'leftarm', 'larm', 'upperarml'],
  foreArmL: ['lforearm', 'leftforearm', 'leftlowerarm', 'lowerarml', 'forearml'],
  handL: ['lhand', 'lefthand', 'handl'],
  upperArmR: ['rupperarm', 'rightupperarm', 'rightarm', 'rarm', 'upperarmr'],
  foreArmR: ['rforearm', 'rightforearm', 'rightlowerarm', 'lowerarmr', 'forearmr'],
  handR: ['rhand', 'righthand', 'handr'],
  thighL: ['lthigh', 'leftupleg', 'leftthigh', 'thighl', 'uplegl'],
  calfL: ['lcalf', 'leftleg', 'leftcalf', 'calfl', 'shinl', 'leftshin', 'lowerlegl'],
  footL: ['lfoot', 'leftfoot', 'footl', 'lankle', 'leftankle'],
  thighR: ['rthigh', 'rightupleg', 'rightthigh', 'thighr', 'uplegr'],
  calfR: ['rcalf', 'rightleg', 'rightcalf', 'calfr', 'shinr', 'rightshin', 'lowerlegr'],
  footR: ['rfoot', 'rightfoot', 'footr', 'rankle', 'rightankle']
};
const HIP_KEYS = new Set(['', 'hips', 'pelvis', 'hip', 'root']);

/** Morph names without exporter prefixes: Rocketbox 'AK_44_MouthSmileLeft', ARKit 'mouthSmileLeft' and 'mouthSmile_L' agree. */
export function morphKey(name) {
  let s = String(name).split('.').pop(), viseme = false;
  if (/^AA_VI_\d+_/i.test(s)) { s = s.replace(/^AA_VI_\d+_/i, ''); viseme = true; } else if (/^viseme_/i.test(s)) { s = s.slice(7); viseme = true; }
  s = s.replace(/^AK_\d+_/i, '');
  const side = /[_\s-]L$/i.test(s) ? 'left' : /[_\s-]R$/i.test(s) ? 'right' : '';
  if (side) s = s.slice(0, -2);
  return (viseme ? 'viseme:' : '') + s.toLowerCase().replace(/[^a-z0-9]/g, '') + side;
}

/** Viseme morph channel for each shape of SpeechLevel.shapes (Oculus and Rocketbox sets). */
const VISEME_MORPHS = [['aa', 'aa'], ['ee', 'E'], ['ih', 'I'], ['oh', 'O'], ['ou', 'U'], ['pp', 'PP'], ['ff', 'FF'], ['ss', 'SS']];

/** Each face channel: ARKit names first, then the short names of simple rigs. Gains turn channel units into morph weights. */
const FACE_MORPHS = {
  smile: [[['mouthsmileleft', 1], ['mouthsmileright', 1]], [['smile', 1]]],
  frown: [[['mouthfrownleft', 1], ['mouthfrownright', 1]], [['frown', 1]]],
  pucker: [[['mouthpucker', 1]], [['pucker', 1]]],
  stretch: [[['mouthstretchleft', 1], ['mouthstretchright', 1]], [['stretch', 1]]],
  browIn: [[['browinnerup', 1]], [['browraise', 0.5]]],
  browDown: [[['browdownleft', 1], ['browdownright', 1]], [['browdown', 1], ['frown', 0.25]]],
  browUp: [[['browouterupleft', 1], ['browouterupright', 1], ['browinnerup', 0.4]], [['browraise', 1]]],
  cheek: [[['cheeksquintleft', 1], ['cheeksquintright', 1]], [['squint', 0.5]]],
  press: [[['mouthpressleft', 1], ['mouthpressright', 1]], [['press', 1]]],
  upperLip: [[['mouthupperupleft', 1], ['mouthupperupright', 1]], [['upperlip', 1]]],
  lowerLip: [[['mouthlowerdownleft', 1], ['mouthlowerdownright', 1]], [['lowerlip', 1]]],
  noseWrinkle: [[['nosesneerleft', 1], ['nosesneerright', 1]], [['sneer', 1]]],
  jaw: [[['jawopen', 1 / JAW_FULL]]],
  blink: [[['eyeblinkleft', 1], ['eyeblinkright', 1]], [['blink', 1]], [['eyesclosed', 1]]],
  wide: [[['eyewideleft', 1], ['eyewideright', 1]], [['wide', 1]]],
  squint: [[['eyesquintleft', 1], ['eyesquintright', 1]], [['squint', 1]]],
  lookDown: [[['eyelookdownleft', 1], ['eyelookdownright', 1]]],
  lookUp: [[['eyelookupleft', 1], ['eyelookupright', 1]]],
  aa: [[['viseme:aa', 1]]],
  oh: [[['viseme:o', 1]]],
  ee: [[['viseme:e', 1]]],
  ih: [[['viseme:i', 1]], [['viseme:ih', 1]]],
  ou: [[['viseme:u', 1]], [['viseme:ou', 1]]],
  pp: [[['viseme:pp', 1]]],
  ff: [[['viseme:ff', 1]]],
  ss: [[['viseme:ss', 1]]],
  round: [[['mouthfunnel', 1]], [['round', 1]]]
};

// ---------------------------------------------------------------- clips

const clipKey = name => String(name).split('|').pop().toLowerCase().replace(/[^a-z0-9]/g, '');
const ALIASES = { greet: ['wave', 'hello'], hello: ['wave', 'greet'], wave: ['greet'], talk: ['speak', 'talking'], speak: ['talk'], idle: ['breathe', 'stand'], look: ['lookaround', 'idlelookaround'], run: ['jog'], sit: ['sitchairidle', 'sitidle'] };

/** Exact name, then case and punctuation blind, then the shortest name starting with or containing the request, then aliases. */
export function findClip(clips, id) {
  if (Number.isInteger(id)) return clips[id] ?? null;
  if (typeof id !== 'string') throw TypeError('play expects a clip name or index');
  const exact = clips.find(c => c.name === id);
  if (exact) return exact;
  const pick = q => {
    if (!q) return null;
    let best = null, rank = Infinity;
    for (const c of clips) {
      const k = clipKey(c.name), r = k === q ? 0 : k.startsWith(q) ? 1 : k.includes(q) ? 2 : -1;
      if (r < 0) continue;
      const score = r * 1000 + k.length;
      if (score < rank) { rank = score; best = c; }
    }
    return best;
  };
  const q = clipKey(id);
  return pick(q) ?? (ALIASES[q] ?? []).reduce((found, a) => found ?? pick(a), null);
}

const _a = new Vector3(), _b = new Vector3(), _c = new Vector3(), _q = new Quaternion(), _q2 = new Quaternion();

function rootFrame(root, node, out) {
  root.updateWorldMatrix(true, true);
  _q.copy(root.quaternion);
  return out.setFromMatrixPosition(node.matrixWorld).sub(_a.setFromMatrixPosition(root.matrixWorld)).applyQuaternion(_q.invert());
}
function hipHeight(root) {
  let hip = null, top = null;
  root.traverse(o => { if (hip) return; const k = boneKey(o.name); if (o.isBone && !top) top = o; if (k === 'hips' || k === 'pelvis' || k === 'hip') hip = o; });
  hip ??= top;
  return hip ? rootFrame(root, hip, _c).y / Math.max(1e-6, root.scale.y) : 0;
}

/**
 * Clips from another file of the same rig family, bound by bone name. Rotations transfer as they are; position
 * tracks survive only on the hips and the rig root, scaled by the ratio of hip heights so strides fit the body;
 * other position, scale and morph tracks are dropped so the target keeps its own proportions and face.
 */
export function bindClips(clips, target, source = null) {
  const names = new Map();
  target.traverse(o => { if (!o.name) return; names.set(o.name, o.name); const k = '~' + boneKey(o.name); if (!names.has(k)) names.set(k, o.name); });
  const from = source ? hipHeight(source) : 0, to = hipHeight(target), ratio = from > 1e-3 && to > 1e-3 ? to / from : 1;
  let kept = 0, dropped = 0;
  const out = clips.map(clip => {
    const tracks = [];
    for (const track of clip.tracks) {
      const parsed = PropertyBinding.parseTrackName(track.name), node = names.get(parsed.nodeName) ?? names.get('~' + boneKey(parsed.nodeName));
      const property = parsed.propertyName, hip = HIP_KEYS.has(boneKey(parsed.nodeName));
      if (!node || property === 'scale' || property === 'morphTargetInfluences' || (property === 'position' && !hip) || !track.name.startsWith(parsed.nodeName)) { dropped++; continue; }
      let copy = track;
      if (node !== parsed.nodeName || (property === 'position' && ratio !== 1)) {
        copy = track.clone(); copy.name = node + track.name.slice(parsed.nodeName.length);
        if (property === 'position' && ratio !== 1) for (let i = 0; i < copy.values.length; i++) copy.values[i] *= ratio;
      }
      tracks.push(copy); kept++;
    }
    return new AnimationClip(clip.name, clip.duration, tracks, clip.blendMode);
  });
  return { clips: out, ratio, kept, dropped };
}

// ---------------------------------------------------------------- strides

const _m = new Matrix4(), _m3 = new Matrix3();
const FOOT_KEYS = [BONES.footL, BONES.footR];

/** Position track of the hips or rig root of a clip, as [node name, travel from the first to the last key]. */
function hipTravel(clip) {
  for (const track of clip.tracks) {
    const parsed = PropertyBinding.parseTrackName(track.name), v = track.values, n = v.length;
    if (parsed.propertyName !== 'position' || !HIP_KEYS.has(boneKey(parsed.nodeName)) || n < 6) continue;
    return [parsed.nodeName, new Vector3(v[n - 3] - v[0], v[n - 2] - v[1], v[n - 1] - v[2])];
  }
  return null;
}

/**
 * Ground distance of one full cycle of a locomotion clip (two steps), in root space. Clips whose hips travel are
 * measured from that travel. In-place clips are posed on a private mixer: twice the mean forward swing of the feet,
 * which lands within about 7 % of the true stride on the Rocketbox walks. Without feet: hip height * 1.45.
 * The pose of `root` is restored afterwards.
 */
export function measureStride(root, clip, { samples = 48, forward = null } = {}) {
  if (!root?.isObject3D) throw TypeError('measureStride expects the root Object3D of a rig');
  if (!(clip instanceof AnimationClip)) throw TypeError('measureStride expects an AnimationClip');
  const duration = clip.duration, height = hipHeight(root) || 0.9, n = Math.round(Math.min(256, Math.max(8, samples)));
  const done = (length, travel) => ({ length, duration, speed: duration > 0 ? length / duration : 0, travel });
  root.updateWorldMatrix(true, true);
  const inverse = _m.copy(root.matrixWorld).invert(), moved = hipTravel(clip);
  if (moved) {
    const node = root.getObjectByName(moved[0]) ?? (root.name === moved[0] ? root : null), d = moved[1];
    if (node && node !== root && node.parent) d.applyMatrix3(_m3.setFromMatrix4(new Matrix4().multiplyMatrices(inverse, node.parent.matrixWorld)));
    const flat = Math.hypot(d.x, d.z);
    if (flat > 0.05 * height) return done(flat, true);
  }
  const feet = FOOT_KEYS.map(keys => { let found = null; root.traverse(o => { if (!found && keys.includes(boneKey(o.name))) found = o; }); return found; });
  if (!feet[0] || !feet[1] || !(duration > 0)) return done(height * 1.45, false);
  const ahead = (forward ?? new Vector3(0, 0, 1)).clone().setY(0).normalize(), saved = [];
  root.traverse(o => saved.push(o, o.position.clone(), o.quaternion.clone(), o.scale.clone()));
  const mixer = new AnimationMixer(root), action = mixer.clipAction(clip), lo = [Infinity, Infinity], hi = [-Infinity, -Infinity];
  action.play();
  try {
    for (let i = 0; i < n; i++) {
      mixer.setTime((duration * i) / n);
      root.updateMatrixWorld(true);
      for (let s = 0; s < 2; s++) {
        const z = _a.setFromMatrixPosition(feet[s].matrixWorld).applyMatrix4(inverse).dot(ahead);
        lo[s] = Math.min(lo[s], z); hi[s] = Math.max(hi[s], z);
      }
    }
  } finally {
    action.stop(); mixer.uncacheRoot(root);
    for (let i = 0; i < saved.length; i += 4) { saved[i].position.copy(saved[i + 1]); saved[i].quaternion.copy(saved[i + 2]); saved[i].scale.copy(saved[i + 3]); }
    root.updateMatrixWorld(true);
  }
  const swing = hi[0] - lo[0] + (hi[1] - lo[1]);
  return swing > 0.2 * height ? done(swing, false) : done(height * 1.45, false);
}

// ---------------------------------------------------------------- the look: styles, tints and skin light

export const ACTOR_STYLES = /* @__PURE__ */ Object.freeze(['realistic', 'painterly', 'clay', 'matte']);
// rough floor, desaturation (< 0 boosts), warmth, diffuse wrap | metal scale, specular scale, normal-map strength, clay
const STYLE_VALUES = /* @__PURE__ */ Object.freeze({
  realistic: [0, 0, 0, 0, 1, 1, 1, 0],
  painterly: [0.72, -0.1, 0.6, 0.5, 0.35, 0.55, 0.55, 0],
  clay: [0.9, 1, 0.15, 0.25, 0, 0.35, 0.35, 1],
  matte: [0.84, 0, 0, 0.1, 0, 0.45, 0.85, 0]
});
const CLAY = '#c9b6a4';
// Hair cards, lashes, eyes, teeth and glass never get skin light or a wardrobe tint.
const DETAIL = /(opacity|hair|(?:^|[^a-z])lash|eyelash|brow|eye|teeth|tooth|tongue|glass|lens|cornea|beard)/i;
const HEAD = /(_head$|skin|face|head)/i, NOT_HEAD = /(helmet|hat|cap$|headwear|headphone|headset|mask)/i;

/** 'head' (skin light), 'detail' (hair, eyes, transparent cards) or 'wardrobe' (body, clothes, props). */
export function actorPart(material) {
  const name = String(material?.name ?? '');
  if (material?.transparent || material?.alphaTest > 0 || material?.alphaMap || DETAIL.test(name)) return 'detail';
  return HEAD.test(name) && !NOT_HEAD.test(name) ? 'head' : 'wardrobe';
}

const EYE_BONE_KEYS = new Set(['lefteye', 'righteye', 'eyel', 'eyer', 'leye', 'reye', 'eyeleft', 'eyeright']);
const HEAD_SKIN_KEYS = new Set(['head', 'neck', 'neck1', 'neck01', 'jaw', 'mjaw', 'jawroot', 'lowerjaw']);

/**
 * Strip all-zero morph targets from meshes (e.g. female Rocketbox *_opacity meshes carry 53/67 zero targets, ~1.34 MB each; A-L7).
 * Remaps mesh.morphTargetDictionary and morphTargetInfluences. Idempotent per mesh and per geometry: a mesh
 * is remapped once (userData._saltMorphStripped, carried by clones), and every mesh that shares an already
 * stripped geometry is remapped too, also when no target was kept. Returns the number of targets dropped.
 */
export function stripZeroMorphTargets(root) {
  return stripMorphs(root).dropped;
}
function stripMorphs(root) {
  let dropped = 0, remapped = 0;
  root.traverse(node => {
    if (!node.isMesh || !node.geometry || node.userData?._saltMorphStripped) return;
    const geo = node.geometry;
    let kept = geo.userData._saltMorphKept;
    if (kept === undefined) {
      const posTargets = geo.morphAttributes?.position;
      if (!Array.isArray(posTargets) || !posTargets.length) return;
      const normTargets = geo.morphAttributes.normal;
      const tanTargets = geo.morphAttributes.tangent;
      kept = [];
      for (let t = 0; t < posTargets.length; t++) {
        let nonZero = false;
        for (const list of [posTargets, normTargets, tanTargets]) {
          const attr = list?.[t];
          if (!attr) continue;
          const arr = attr.array;
          for (let i = 0; i < arr.length; i++) {
            if (Math.abs(arr[i]) > 1e-6) { nonZero = true; break; }
          }
          if (nonZero) break;
        }
        if (nonZero) kept.push(t);
      }
      if (kept.length === posTargets.length) { geo.userData._saltMorphKept = null; return; }
      // Recorded before the attributes go: a second mesh on this geometry finds the map even when
      // morphAttributes.position no longer exists (nothing kept).
      geo.userData._saltMorphKept = kept;
      geo.userData._saltMorphCount = posTargets.length;
      dropped += posTargets.length - kept.length;
      for (const key of Object.keys(geo.morphAttributes)) {
        const list = geo.morphAttributes[key];
        if (!Array.isArray(list)) continue;
        geo.morphAttributes[key] = kept.map(idx => list[idx]).filter(Boolean);
        if (!geo.morphAttributes[key].length) delete geo.morphAttributes[key];
      }
    }
    if (!kept) return;
    node.userData._saltMorphStripped = true;
    // A mesh whose influences already have the kept length was remapped before (a copy made without userData).
    const influences = node.morphTargetInfluences;
    if (Array.isArray(influences) && influences.length !== geo.userData._saltMorphCount) return;
    remapped++;
    const oldToNew = new Map();
    for (let ni = 0; ni < kept.length; ni++) oldToNew.set(kept[ni], ni);
    if (node.morphTargetDictionary) {
      const nextDict = {};
      for (const [k, oldIdx] of Object.entries(node.morphTargetDictionary)) {
        const ni = oldToNew.get(oldIdx);
        if (ni !== undefined) nextDict[k] = ni;
      }
      node.morphTargetDictionary = Object.keys(nextDict).length ? nextDict : undefined;
    }
    if (Array.isArray(influences)) node.morphTargetInfluences = kept.length ? kept.map(oldIdx => influences[oldIdx] ?? 0) : undefined;
  });
  return { dropped, remapped };
}

const HAIR_NAME = /(?:opacity|hair|(?:^|[^a-z])lash|eyelash|brow|beard|mustache)/i;
const GLASS_NAME = /glass|visor|goggle|lens|shield|cornea/i;
// Eye parts by whole word (photoreal-audit.js), camelCase split first: Eye_Outer, EyeMoisture, L_eye, Sclera.
// Eyelashes and brows stay hair. A transparent eye shell is never hair and never alpha-hashed.
const EYE_NAME = /(?:^|[^a-z])(?:eyes?|cornea|iris|sclera)(?:$|[^a-z])/i;
const isEyeName = name => { const s = String(name || '').replace(/([a-z0-9])([A-Z])/g, '$1 $2'); return EYE_NAME.test(s) && !/lash|brow/i.test(s); };
const ACCESSORY_NAME = /glass|visor|goggle|lens|shield|helmet|equip|equpi|pistol|mask|flashlight|tools|hat\b|_hat|stetoskop|stethoscope|protection|keffiyeh|shotgun|machinegun|knife|gun|weapon|baton|radio|bag|cap\b|_cap|watch|ring|earring|necklace/i;

/**
 * Bake per-vertex actor class attribute `aSaltActorClass` (0 = skin, 1 = eye, 2 = tongue, 3 = cloth, 4 = hair; 0 texture units; A-H5).
 * Isolates eyeballs via eye-bone weights > 0.5 (114+/115 Rocketbox heads) and tongue via tongue-bone weights > 0.5,
 * classifies hair cards as class 4, skips non-standard and hard-surface/glass accessory meshes, and handles single-material actors.
 */
export function bakeActorClassAttribute(root) {
  let hasNamedHead = false;
  root.traverse(o => {
    if (!o.isMesh || !o.material) return;
    const mats = Array.isArray(o.material) ? o.material : [o.material];
    for (const m of mats) if (m?.isMeshStandardMaterial && actorPart(m) === 'head') hasNamedHead = true;
  });
  const totals = { meshes: 0, skin: 0, eye: 0, tongue: 0, cloth: 0, hair: 0 };
  root.traverse(o => {
    if (!o.isMesh || !o.geometry || !o.material) return;
    const mats = Array.isArray(o.material) ? o.material : [o.material];
    if (!mats.some(m => m?.isMeshStandardMaterial)) return;
    const geo = o.geometry;
    const pos = geo.getAttribute('position');
    if (!pos) return;
    if (geo.getAttribute('aSaltActorClass') && geo.userData.saltActorClasses) {
      const c = geo.userData.saltActorClasses;
      totals.meshes++;
      totals.skin += c.skin || 0;
      totals.eye += c.eye || 0;
      totals.tongue += c.tongue || 0;
      totals.cloth += c.cloth || 0;
      totals.hair += c.hair || 0;
      return;
    }
    if (mats.every(m => m && ACCESSORY_NAME.test(m.name || '') && !HAIR_NAME.test(m.name || ''))) return;
    const isHeadMesh = mats.some(m => m && actorPart(m) === 'head');
    const isDetailMesh = mats.every(m => m && actorPart(m) === 'detail');
    const isHairMesh = isDetailMesh && mats.every(m => m && !GLASS_NAME.test(m.name || '') && !isEyeName(m.name) && (HAIR_NAME.test(m.name || '') || m.transparent || m.alphaHash));
    const singleMatActor = !hasNamedHead && !isDetailMesh && Boolean(o.isSkinnedMesh);
    const n = pos.count;
    const cls = new Float32Array(n);
    const skinIdx = geo.getAttribute('skinIndex');
    const skinW = geo.getAttribute('skinWeight');
    const bones = o.skeleton?.bones ?? null;
    const boneKind = bones ? bones.map(b => {
      const k = boneKey(b?.name ?? '');
      if (EYE_BONE_KEYS.has(k)) return 1;
      if (k.includes('tongue')) return 2;
      if (HEAD_SKIN_KEYS.has(k) || /(brow|cheek|chin|mouth|lip|nose|ear|lid|eyelid|face)/i.test(k)) return 4;
      return 0;
    }) : null;
    let cSkin = 0, cEye = 0, cTongue = 0, cCloth = 0, cHair = 0;
    for (let i = 0; i < n; i++) {
      let val = isHairMesh ? 4 : (isHeadMesh ? 0 : 3);
      if (!isHairMesh && skinIdx && skinW && boneKind) {
        let wEye = 0, wTongue = 0, wHead = 0;
        const i0 = skinIdx.getX(i), i1 = skinIdx.getY(i), i2 = skinIdx.getZ(i), i3 = skinIdx.getW(i);
        const w0 = skinW.getX(i), w1 = skinW.getY(i), w2 = skinW.getZ(i), w3 = skinW.getW(i);
        const pairs = [[i0, w0], [i1, w1], [i2, w2], [i3, w3]];
        for (let p = 0; p < 4; p++) {
          const bi = pairs[p][0], bw = pairs[p][1];
          if (bw <= 0 || bi < 0 || bi >= boneKind.length) continue;
          const bk = boneKind[bi];
          if (bk === 1) wEye += bw;
          else if (bk === 2) wTongue += bw;
          else if (bk === 4) wHead += bw;
        }
        if (wEye > 0.5) val = 1;
        else if (wTongue > 0.5) val = 2;
        else if (singleMatActor && wHead > 0.5) val = 0;
      }
      cls[i] = val;
      if (val === 0) cSkin++;
      else if (val === 1) cEye++;
      else if (val === 2) cTongue++;
      else if (val === 4) cHair++;
      else cCloth++;
    }
    geo.setAttribute('aSaltActorClass', new BufferAttribute(cls, 1));
    geo.userData.saltActorClasses = { skin: cSkin, eye: cEye, tongue: cTongue, cloth: cCloth, hair: cHair };
    totals.meshes++; totals.skin += cSkin; totals.eye += cEye; totals.tongue += cTongue; totals.cloth += cCloth; totals.hair += cHair;
  });
  return totals;
}

const STYLE_PARS = `
uniform vec4 saltLookA;
uniform vec4 saltLookB;
uniform vec4 saltLookTint;
uniform vec4 saltLookCloth;
uniform vec3 saltLookBase;
uniform float saltLookRole;
float saltLookLuma( const in vec3 c ) { return dot( c, vec3( 0.2126, 0.7152, 0.0722 ) ); }
// Chromaticity of skin tones in linear light, so a wardrobe tint leaves bare arms and hands alone.
float saltLookSkinish( const in vec3 c ) {
  vec3 n = c / max( 1e-4, c.r + c.g + c.b );
  return smoothstep( 0.38, 0.45, n.r ) * ( 1.0 - smoothstep( 0.8, 0.86, n.r ) ) * smoothstep( 0.15, 0.21, n.g )
    * ( 1.0 - smoothstep( 0.36, 0.4, n.g ) ) * step( n.b, n.g ) * smoothstep( 0.08, 0.14, n.r - n.g );
}
void saltLookDirect( const in IncidentLight directLight, const in vec3 geometryPosition, const in vec3 geometryNormal, const in vec3 geometryViewDir, const in vec3 geometryClearcoatNormal, const in PhysicalMaterial material, inout ReflectedLight reflectedLight ) {
  RE_Direct( directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );
  if ( saltLookA.w > 0.0 ) {
    float saltNL = dot( geometryNormal, directLight.direction );
    float saltWrap = max( 0.0, ( saltNL + saltLookA.w ) / ( 1.0 + saltLookA.w ) ) - saturate( saltNL );
    reflectedLight.directDiffuse += max( saltWrap, 0.0 ) * directLight.color * BRDF_Lambert( material.diffuseContribution );
  }
}
#undef RE_Direct
#define RE_Direct saltLookDirect
`;
const styleAlbedo = cloth => `{
  vec3 saltC = diffuseColor.rgb;
  float saltL = saltLookLuma( saltC );
  vec4 saltCloth = ${cloth};
  if ( saltCloth.a > 0.0 ) {
    vec3 saltT = saltCloth.rgb * ( saltL / max( 1e-3, saltLookLuma( saltCloth.rgb ) ) );
    saltC = mix( saltC, min( saltT, vec3( 1.0 ) ), saltCloth.a * ( 1.0 - saltLookSkinish( saltC ) ) );
    saltL = saltLookLuma( saltC );
  }
  saltC = max( mix( vec3( saltL ), saltC, 1.0 - saltLookA.y ), 0.0 );
  saltC *= vec3( 1.0 + 0.08 * saltLookA.z, 1.0 + 0.015 * saltLookA.z, 1.0 - 0.09 * saltLookA.z );
  saltC = mix( saltC, saltLookBase * mix( 1.0, clamp( saltL / 0.18, 0.45, 1.5 ), 0.35 ), saltLookB.w );
  diffuseColor.rgb = saltC * mix( vec3( 1.0 ), saltLookTint.rgb, saltLookTint.a );
}`;
const STYLE_SURFACE = `
material.specularColor *= saltLookB.y;
material.specularColorBlended = mix( material.specularColor, diffuseColor.rgb, metalnessFactor );
material.specularF90 *= saltLookB.y;
#ifdef USE_SHEEN
  material.sheenColor *= saltLookB.y;
#endif
#ifdef USE_CLEARCOAT
  material.clearcoat *= saltLookB.y;
#endif
`;

/** A colour option: null or undefined stay null, anything Color accepts becomes a Color. */
function colorOf(value, name) {
  if (value === null || value === undefined) return null;
  if (value?.isColor) return value.clone();
  if (Array.isArray(value)) { if (!value.every(Number.isFinite)) throw TypeError(`${name} expects finite [r, g, b]`); return new Color(value[0], value[1], value[2]); }
  if (typeof value === 'string' || typeof value === 'number') return new Color(value);
  throw TypeError(`${name} expects a Color, a CSS colour, a hex number or [r, g, b]`);
}
function styleOf(style) {
  if (!ACTOR_STYLES.includes(style)) throw RangeError(`Unknown style "${style}". Allowed: ${ACTOR_STYLES.join(', ')}`);
  return style;
}
/** Skin amount of an option: undefined follows the style, true 1, false 0, a number 0..1. */
function skinOf(skin, style) {
  if (skin === undefined || skin === null) return style === 'realistic' ? 1 : 0;
  if (skin === true || skin === false) return skin ? 1 : 0;
  if (!(skin >= 0 && skin <= 1)) throw RangeError('skin expects true, false or an amount in 0..1');
  return skin;
}

/**
 * The look of a glTF human: one of four styles, a whole-figure tint, a wardrobe tint that leaves skin-coloured texels
 * alone, a clay base colour and the skin light of skin.js on head materials. Styles switch by uniforms only, so
 * setStyle never compiles a shader after the first non-realistic style. It patches the materials it finds in place:
 * the caller owns them (ActorRig and makeActorCrowd clone theirs first). 0 extra texture units.
 */
export class ActorLook {
  #style = 'realistic'; #skinOption; #skin = 0; #tint = null; #wardrobe = null; #base = new Color(CLAY); #instanced; #alphaHash = false; #disposed = false;
  #styleHooks = []; #skinHooks = []; #parts = new Map(); #hairSaved = new Map();
  #A = { value: new Vector4() }; #B = { value: new Vector4(0, 1, 1, 0) }; #T = { value: new Vector4(1, 1, 1, 0) }; #C = { value: new Vector4(1, 1, 1, 0) }; #D = { value: new Color(CLAY) };

  constructor(root, { style = 'realistic', skin, tint = null, wardrobeTint = null, color = null, instanceTint = null, alphaHash = false } = {}) {
    if (!root?.isObject3D) throw TypeError('actorLook expects the root Object3D of a model');
    if (instanceTint !== null && !/^[A-Za-z_]\w*$/.test(instanceTint)) throw TypeError('instanceTint expects the name of a vec4 varying');
    this.#instanced = instanceTint;
    this.#alphaHash = Boolean(alphaHash);
    bakeActorClassAttribute(root);
    root.traverse(o => {
      if (!o.isMesh) return;
      for (const m of Array.isArray(o.material) ? o.material : [o.material]) {
        if (!m?.isMeshStandardMaterial || this.#parts.has(m)) continue;
        const part = actorPart(m);
        this.#parts.set(m, part);
        if (this.#alphaHash && part === 'detail' && !GLASS_NAME.test(m.name || '') && !isEyeName(m.name) && (m.transparent || HAIR_NAME.test(m.name || ''))) {
          this.#hairSaved.set(m, { transparent: m.transparent, depthWrite: m.depthWrite, alphaTest: m.alphaTest, alphaHash: m.alphaHash });
          m.transparent = false;
          m.depthWrite = true;
          m.alphaTest = 0;
          m.alphaHash = true;
          m.needsUpdate = true;
        }
      }
    });
    // Single-material skinned actors (e.g. Female_Adult_16 f204) carry skin vertices via aSaltActorClass.
    let hasHead = false;
    for (const part of this.#parts.values()) if (part === 'head') { hasHead = true; break; }
    if (!hasHead) {
      root.traverse(o => {
        if (!o.isSkinnedMesh || !o.geometry?.userData?.saltActorClasses?.skin) return;
        for (const m of Array.isArray(o.material) ? o.material : [o.material]) {
          if (this.#parts.get(m) === 'wardrobe') this.#parts.set(m, 'head');
        }
      });
    }
    this.#skinOption = skin;
    try {
      this.setStyle(styleOf(style), { skin, tint, wardrobeTint, color });
    } catch (err) {
      this.dispose();
      throw err;
    }
  }
  get style() { return this.#style; }
  /** Skin light amount on head materials, 0 when off. */
  get skin() { return this.#skin; }
  get tint() { return this.#tint?.clone() ?? null; }
  get wardrobeTint() { return this.#wardrobe?.clone() ?? null; }
  /** Every patched material with its part: 'head', 'detail' or 'wardrobe'. */
  get materials() { return [...this.#parts].map(([material, part]) => ({ material, part })); }
  /** Materials that carry the skin light hook right now. */
  get skinned() { return this.#skinHooks.filter(h => h.hook.active && h.hook.amount > 0).map(h => h.material); }
  get disposed() { return this.#disposed; }

  /**
   * Switch style live. Options left out keep their value; null removes a tint. `skin` left out follows the style
   * (on for realistic, off for the others) unless it was set explicitly before.
   */
  setStyle(style, { skin, tint, wardrobeTint, color } = {}) {
    if (this.#disposed) throw Error('ActorLook is disposed');
    styleOf(style);
    if (skin !== undefined) this.#skinOption = skin;
    if (tint !== undefined) this.#tint = colorOf(tint, 'tint');
    if (wardrobeTint !== undefined) this.#wardrobe = colorOf(wardrobeTint, 'wardrobeTint');
    if (color !== undefined) this.#base = colorOf(color, 'color') ?? new Color(CLAY);
    this.#style = style;
    const v = STYLE_VALUES[style], clay = style === 'clay';
    this.#A.value.set(v[0], v[1], v[2], v[3]); this.#B.value.set(v[4], v[5], v[6], v[7]);
    // Clay takes its colour from `color`, else from `tint`; the whole-figure tint then stays off so it is not applied twice.
    const base = clay && !color && this.#tint ? this.#tint : this.#base;
    this.#D.value.copy(base);
    const tinted = this.#tint && !(clay && base === this.#tint);
    this.#T.value.set(tinted ? this.#tint.r : 1, tinted ? this.#tint.g : 1, tinted ? this.#tint.b : 1, tinted ? 1 : 0);
    this.#C.value.set(this.#wardrobe?.r ?? 1, this.#wardrobe?.g ?? 1, this.#wardrobe?.b ?? 1, this.#wardrobe ? 1 : 0);
    if (!this.#styleHooks.length && (style !== 'realistic' || this.#tint || this.#wardrobe || this.#instanced)) this.#installStyle();
    this.#skin = skinOf(this.#skinOption === false ? false : this.#skinOption, style);
    if (this.#skin > 0 && !this.#skinHooks.length) this.#installSkin();
    for (const h of this.#skinHooks) h.hook.amount = this.#skin;
    return this;
  }
  #installStyle() {
    const cloth = this.#instanced ? `vec4( ${this.#instanced}.rgb, ${this.#instanced}.a * saltLookRole )` : 'vec4( saltLookCloth.rgb, saltLookCloth.a * saltLookRole )';
    const id = this.#instanced ? 'salt-actor-style-instanced' : 'salt-actor-style', albedo = styleAlbedo(cloth);
    const added = [];
    try {
      for (const [material, part] of this.#parts) {
        const role = { value: part === 'wardrobe' ? 1 : 0 }, A = this.#A, B = this.#B, T = this.#T, C = this.#C, D = this.#D, varying = this.#instanced;
        const hook = hookMaterial(material, id, patch => {
          patch.uniforms({ saltLookA: A, saltLookB: B, saltLookTint: T, saltLookCloth: C, saltLookBase: D, saltLookRole: role });
          patch.fragment('lights_physical_pars_fragment', (varying ? `varying vec4 ${varying};\n` : '') + STYLE_PARS);
          patch.fragment('map_fragment', albedo);
          patch.fragment('roughnessmap_fragment', 'roughnessFactor = max( roughnessFactor, saltLookA.x );');
          patch.fragment('metalnessmap_fragment', 'metalnessFactor *= saltLookB.x;');
          patch.fragment('normal_fragment_maps', 'normal = normalize( mix( nonPerturbedNormal, normal, saltLookB.z ) );');
          patch.fragment('lights_physical_fragment', STYLE_SURFACE);
        });
        added.push(hook);
      }
      this.#styleHooks.push(...added);
    } catch (err) {
      for (const h of added) h.remove();
      throw err;
    }
  }
  #installSkin() {
    const added = [];
    try {
      for (const [material, part] of this.#parts) {
        if (part !== 'head') continue;
        if (materialHooks(material).includes('salt-skin-actor-v1')) continue;
        const hook = hookSkin(material, { amount: this.#skin, coverage: 'vec4( 1.0, 0.38, 0.85, 0.80 )', classAttribute: true });
        if (hook) added.push({ material, hook });
      }
      this.#skinHooks.push(...added);
    } catch (err) {
      for (const h of added) h.hook.remove();
      throw err;
    }
  }
  /** Remove every hook; the materials compile back to their own shaders. */
  dispose() {
    if (this.#disposed) return;
    this.#disposed = true;
    for (const h of this.#styleHooks) h.remove();
    for (const h of this.#skinHooks) h.hook.remove();
    for (const [m, saved] of this.#hairSaved) {
      m.transparent = saved.transparent;
      m.depthWrite = saved.depthWrite;
      m.alphaTest = saved.alphaTest;
      m.alphaHash = saved.alphaHash;
      m.needsUpdate = true;
    }
    this.#hairSaved.clear();
    this.#styleHooks.length = this.#skinHooks.length = 0;
  }
}
/** The look of every standard material under root. See ActorLook. */
export function actorLook(root, options) { return new ActorLook(root, options); }

// ---------------------------------------------------------------- loading

async function asset(input, options, own) {
  if (input instanceof ModelAsset) return input;
  if (Array.isArray(input?.animations) && input.scene?.isObject3D) return input;
  own.push(true);
  if (typeof input === 'string' || input instanceof URL) {
    try { return await loadModel(input, options); } catch (error) { throw explain(error, options); }
  }
  if (input instanceof ArrayBuffer || ArrayBuffer.isView(input)) {
    try { return await parseModel(input, options); } catch (error) { throw explain(error, options); }
  }
  throw TypeError('loadActor expects a URL, GLB bytes, a ModelAsset or a loaded glTF');
}
function explain(error, options) {
  if (/KTX2/.test(error?.message ?? '') && !options.ktx2) return Error('This model has KTX2 textures: pass { renderer } to loadActor (transcoder files at transcoderPath, default ./assets/basis/)', { cause: error });
  return error;
}
function instantiate(source, options) {
  if (source instanceof ModelAsset) {
    // The asset builds the Actor from its own clone; strip that clone and index its morphs again, so the
    // Actor's morph table holds the post-strip arrays and indices.
    const actor = source.instantiate(options);
    if (stripMorphs(actor.root).remapped) actor.refreshMorphs();
    return actor;
  }
  // A loaded glTF stays owned by the caller: the actor clones it and releases only its own copies. Its
  // geometries are shared with the clone, so the source meshes are remapped first and stay consistent.
  const { castShadow, receiveShadow } = options;
  stripMorphs(source.scene);
  const root = cloneScene(source.scene);
  stripMorphs(root);
  return new Actor(root, source.animations, () => {}, false, castShadow, receiveShadow);
}

/**
 * Load a rigged glTF human and make it act.
 * `clipsUrl` adds clips from an animation file of the same rig family (Rocketbox anims-female.glb, Mixamo and RPM
 * files with matching bone names); it takes the same inputs as the model. Decoders load on first use.
 * The actor gets its own copies of the materials, so a style or tint never reaches another instance of the asset.
 */
export async function loadActor(urlOrLoaded, {
  clipsUrl = null, renderer = null, transcoderPath = './assets/basis/', scale = 1, castShadow = true, receiveShadow = true,
  autoBlink = true, seed, signal, draco, ktx2, meshopt, configure, basePath, anisotropy = null, uploadQueue = null,
  style = 'realistic', skin, tint = null, wardrobeTint = null, color = null, expression = null, groundHeight = null, alphaHash = false,
  footPlant = false
} = {}) {
  if (!(Number.isFinite(scale) && scale > 0)) throw RangeError('loadActor expects scale > 0');
  styleOf(style); skinOf(skin, style); colorOf(tint, 'tint'); colorOf(wardrobeTint, 'wardrobeTint'); colorOf(color, 'color');
  const options = { signal, draco, configure, basePath, anisotropy, renderer, uploadQueue, meshopt: meshopt ?? lazyMeshopt, ktx2: ktx2 ?? (renderer ? lazyKtx2(renderer, transcoderPath) : undefined) };
  for (const key of Object.keys(options)) if (options[key] === undefined) delete options[key];
  const owned = [], ownedClips = [];
  const isClipArray = Array.isArray(clipsUrl) && clipsUrl.every(c => c instanceof AnimationClip);
  const modelP = asset(urlOrLoaded, options, owned);
  const clipP = !clipsUrl || isClipArray ? null
    : typeof clipsUrl === 'string' && !configure ? cachedClipAsset(clipsUrl, options)
    : asset(clipsUrl, options, ownedClips);
  const [model, clipSource] = await Promise.all([modelP, clipP]).catch(async error => {
    const settledModel = await modelP.catch(() => null);
    if (owned.length && settledModel instanceof ModelAsset) settledModel.dispose();
    const settledClip = clipP ? await clipP.catch(() => null) : null;
    if (ownedClips.length && settledClip instanceof ModelAsset) settledClip.dispose();
    throw error;
  });
  let extra = null;
  if (clipsUrl) {
    if (isClipArray) extra = { clips: clipsUrl, root: null };
    else {
      const probe = instantiate(clipSource, {});
      extra = { clips: clipSource instanceof ModelAsset ? clipSource.clips : clipSource.animations, root: probe.root, probe };
    }
  }
  const actor = instantiate(model, { castShadow, receiveShadow });
  let binding = null;
  if (extra) {
    binding = bindClips(extra.clips, actor.root, extra.root);
    extra.probe?.dispose();
    if (ownedClips.length && clipSource instanceof ModelAsset) clipSource.dispose();
    if (binding.clips.length && binding.clips.every(c => !c.tracks.some(t => t.name.endsWith('.quaternion')))) {
      actor.dispose(); if (owned.length && model instanceof ModelAsset) model.dispose();
      throw Error('No clip of clipsUrl matches this skeleton by bone name. Retarget it with PoseRetargeter (retarget.js)');
    }
  }
  let rig;
  try {
    rig = new ActorRig(actor, {
      binding, seed, autoBlink, release: owned.length && model instanceof ModelAsset ? () => model.dispose() : null,
      style, skin, tint, wardrobeTint, color, expression, groundHeight, alphaHash, footPlant
    });
  } catch (error) {
    actor.dispose(); if (owned.length && model instanceof ModelAsset) model.dispose();
    throw error;
  }
  if (scale !== 1) actor.root.scale.setScalar(scale);
  return rig;
}

// ---------------------------------------------------------------- the rig

let serial = 0;
const _up = new Vector3(0, 1, 0), _left = new Vector3(), _fwd = new Vector3(), _pole = new Vector3(), _wq = new Quaternion(), _pq = new Quaternion();
const TAU = Math.PI * 2, wrap = a => a - TAU * Math.round(a / TAU);
const SIDES = { left: 0, l: 0, right: 1, r: 1 };
// Ground speeds (m/s, times the root scale) below which a mover stands, and above which it starts again.
const STAND = 0.1, START = 0.18;

/** Find a bone by any of its known names. */
function bone(index, keys) { for (const k of keys) { const b = index.get(k); if (b) return b; } return null; }

/** Face axes of a joint in its own rest frame, for LookAt. */
function axes(joint, forward) {
  joint.updateWorldMatrix(true, false);
  joint.getWorldQuaternion(_q).invert();
  return { forward: forward.clone().applyQuaternion(_q), up: _up.clone().applyQuaternion(_q) };
}
/** Turn a joint by a world-space rotation, written into its local quaternion. */
function turnWorld(joint, rotation) {
  if (joint.parent) { joint.parent.getWorldQuaternion(_pq); _wq.copy(_pq).invert().multiply(rotation).multiply(_pq); } else _wq.copy(rotation);
  joint.quaternion.premultiply(_wq);
}
function readTarget(target, name) {
  if (target?.isObject3D) return target;
  if (target?.isVector3) { if (!Number.isFinite(target.x + target.y + target.z)) throw TypeError(`${name} received a non-finite point`); return target; }
  if (Array.isArray(target) && target.length >= 2) {
    const v = target.length === 2 ? new Vector3(target[0], 0, target[1]) : new Vector3(target[0], target[1], target[2]);
    if (!Number.isFinite(v.x + v.y + v.z)) throw TypeError(`${name} received a non-finite point`);
    return v;
  }
  if (target && typeof target === 'object' && Number.isFinite(target.x) && Number.isFinite(target.z)) return new Vector3(target.x, Number(target.y) || 0, target.z);
  throw TypeError(`${name} expects a Vector3, an Object3D, [x, z], [x, y, z] or { x, z }`);
}
const rateOf = (fade, name) => { if (!(fade >= 0 && Number.isFinite(fade))) throw RangeError(`${name} expects fade >= 0`); return fade > 0 ? 1 / fade : Infinity; };

export class ActorRig {
  #actor; #release; #time = 0; #salt; #mixer = new ExpressionMixer(CHANNEL.length, { rate: 9, rates: { 4: 13, 5: 13, 6: 13, 13: 13, 14: 11 } });
  #goals = new Float64Array(CHANNEL.length); #weights = {}; #pace = 1; #speech = new SpeechLevel(); #blinkAt = -1e9; #jitter = [0, 0];
  // Rest expression and the cue on top of it, as PersonFace: the cue returns to rest after hold seconds or on clear().
  #restGoals = new Float64Array(CHANNEL.length); #restWeights = {}; #cue = false; #holdFor = null; #until = Infinity; #back = 1;
  #gaze = new Gaze(); #looks = []; #eyes = []; #jawAxis = null; #extra = { jaw: 0, yaw: 0, pitch: 0, lid: 0 }; #mouth = {};
  #slots = []; #base = null; #add = null; #drive = {}; #joints = []; #rest = []; #touched = false; #drift = new Map(); #still = new Map();
  #styler = null; #own = []; #fwd = new Vector3(0, 0, 1); #yaw0 = 0; #hands = [null, null]; #legs = [null, null]; #footPlant = false; #footLockH = 0.11; #footTarget = new Vector3(); #footNormal = new Vector3(0, 1, 0); #footLock = null; #footParentInv = new Matrix4(); #strides = new Map(); #gaits = new Map();
  #gait = null; #speed = 0; #smooth = 0; #lean = { pitch: 0, roll: 0, goalPitch: 0, goalRoll: 0 }; #route = null; #set = null; #shifted = [];

  constructor(actor, {
    binding = null, seed, autoBlink = true, release = null,
    style = 'realistic', skin, tint = null, wardrobeTint = null, color = null, expression = null, groundHeight = null, alphaHash = false,
    footPlant = false
  } = {}) {
    this.#actor = actor; this.#release = release;
    this.#salt = Number.isFinite(seed) ? seed : (++serial * 7.31) % 97;
    this.autoBlink = autoBlink !== false;
    /** Scale of the small idle eye movements, 0 switches them off. */
    this.eyeLife = 1;
    /** Ground under move() and walkTo(): a function (x, z) => y in the parent space of root, a height, or null. */
    this.groundHeight = groundHeight;
    this.binding = binding ? { ratio: binding.ratio, kept: binding.kept, dropped: binding.dropped } : null;
    if (binding) {
      // External clips win on a shared name: they were asked for explicitly.
      const names = new Set(binding.clips.map(c => c.name));
      actor.clips = [...binding.clips, ...actor.clips.filter(c => !names.has(c.name))];
    }
    const root = actor.root, index = new Map();
    root.updateWorldMatrix(true, true);
    root.traverse(o => { if (o.isBone || o.type === 'Object3D' || o.type === 'Group') { const k = boneKey(o.name); if (!index.has(k)) index.set(k, o); } });
    const B = this.bones = Object.fromEntries(Object.entries(BONES).map(([name, keys]) => [name, bone(index, keys)]));
    // Facing: the eyes tell left from right; their offset from the head tells front from back. Falls back to +Z.
    const forward = new Vector3(0, 0, 1);
    if (B.eyeL && B.eyeR && B.head) {
      const l = rootFrame(root, B.eyeL, new Vector3()), r = rootFrame(root, B.eyeR, new Vector3()), h = rootFrame(root, B.head, new Vector3());
      const side = l.clone().sub(r), front = side.clone().cross(_up).setY(0);
      const mid = l.add(r).multiplyScalar(0.5).sub(h).setY(0);
      if (front.lengthSq() > 1e-10) { front.normalize(); if (mid.dot(front) < 0) front.negate(); forward.copy(front); }
    }
    this.#fwd.copy(forward); this.#yaw0 = Math.atan2(forward.x, forward.z);
    forward.applyQuaternion(root.quaternion);
    this.forward = forward;
    const look = (joint, yaw, pitch) => { if (!joint) return null; const a = axes(joint, forward); return new LookAt(joint, { yaw, pitch, forward: a.forward, up: a.up }); };
    // Outer joints first: chest, neck, head. Each one turns only what the joints above it left over.
    this.#looks = [[look(B.chest, 0.35, 0.12), 2, 1], [look(B.neck, 0.5, 0.3), 1, 0.45], [look(B.head, 0.75, 0.45), 1, 1]].filter(l => l[0]);
    this.#eyes = [B.eyeL, B.eyeR].filter(Boolean).map(j => { const a = axes(j, forward); return { look: new LookAt(j, { yaw: 0.6, pitch: 0.42, forward: a.forward, up: a.up }), up: a.up, right: new Vector3().crossVectors(a.up, a.forward).normalize(), forward: a.forward, pitch: 0 }; });
    if (B.jaw) { B.jaw.getWorldQuaternion(_q).invert(); this.#jawAxis = new Vector3().crossVectors(_up, forward).normalize().applyQuaternion(_q); }
    // Arms that form a chain (upper arm, forearm, hand) can reach; their joints join the restored set.
    this.#hands = [[B.upperArmL, B.foreArmL, B.handL, 1], [B.upperArmR, B.foreArmR, B.handR, -1]].map(([upper, fore, hand, side]) =>
      upper && fore && hand && fore.parent === upper && hand.parent === fore
        ? { upper, fore, hand, side, target: null, weight: 0, goal: 0, rate: Infinity, pole: null, reachable: true } : null);
    // Legs that form a consecutive thigh -> calf -> foot chain get LimbPlant foot-planting on terrain/ground.
    const fpCfg = footPlant && typeof footPlant === 'object' ? footPlant : null;
    const fpFade = Number.isFinite(fpCfg?.fade) && fpCfg.fade >= 0 ? fpCfg.fade : 0.1;
    this.#footLockH = Number.isFinite(fpCfg?.lockHeight) && fpCfg.lockHeight > 0 ? fpCfg.lockHeight : 0.11;
    this.#footPlant = Boolean(footPlant);
    this.#footLock = { point: this.#footTarget, normal: this.#footNormal };
    const rootWorldScale = Math.hypot(root.matrixWorld.elements[0], root.matrixWorld.elements[1], root.matrixWorld.elements[2]) || this.#scale() || 1;
    const rootWorldY = root.getWorldPosition(_b).y;
    root.getWorldQuaternion(_q2);
    const worldFwd = this.#fwd.clone().applyQuaternion(_q2).setY(0);
    if (worldFwd.lengthSq() > 1e-10) worldFwd.normalize();
    else worldFwd.set(0, 0, 1);
    this.#legs = [[B.thighL, B.calfL, B.footL], [B.thighR, B.calfR, B.footR]].map(([thigh, calf, foot]) => {
      if (!(thigh && calf && foot && calf.parent === thigh && foot.parent === calf)) return null;
      try {
        // Compute bind-pose foot-local up (e.g. 3ds Max Biped feet have local -X = world +Y) and thigh-parent forward knee pole.
        foot.getWorldQuaternion(_q).invert();
        const footUp = _up.clone().applyQuaternion(_q).normalize();
        if (thigh.parent) thigh.parent.getWorldQuaternion(_q).invert();
        else _q.identity();
        const kneePole = worldFwd.clone().applyQuaternion(_q).normalize();
        const plant = new LimbPlant(thigh, calf, foot, { up: footUp, pole: kneePole, fade: fpFade });
        foot.getWorldPosition(_a);
        const bindOffset = clamp((_a.y - rootWorldY) / rootWorldScale, 0.04, 0.18);
        const soleOffset = Number.isFinite(fpCfg?.soleOffset) ? fpCfg.soleOffset : bindOffset;
        return { thigh, calf, foot, plant, soleOffset };
      } catch { return null; }
    });
    const joints = [...this.#looks.map(l => l[0].joint), ...this.#eyes.map(e => e.look.joint), ...(B.jaw ? [B.jaw] : [])];
    for (const arm of this.#hands) if (arm) joints.push(arm.upper, arm.fore);
    this.#joints = [...new Set(joints)];
    this.#rest = this.#joints.map(j => j.quaternion.clone());
    // Strip all-zero morph targets before indexing (saves ~1.34 MB per female *_opacity mesh; A-L7). An
    // Actor built elsewhere indexed the old arrays: index them again when a mesh was remapped here.
    if (stripMorphs(root).remapped) actor.refreshMorphs?.();
    // Morph targets by normalised name, across every primitive.
    const morphs = new Map();
    root.traverse(node => {
      if (!node.morphTargetDictionary || !node.morphTargetInfluences) return;
      for (const [name, i] of Object.entries(node.morphTargetDictionary)) {
        const k = morphKey(name); let list = morphs.get(k);
        if (!list) morphs.set(k, list = []);
        list.push({ values: node.morphTargetInfluences, index: i });
      }
    });
    this.morphs = Object.freeze([...morphs.keys()]);
    const slot = new Map();
    for (const [name, sets] of Object.entries(FACE_MORPHS)) {
      const chosen = sets.find(set => set.every(([m]) => morphs.has(m))) ?? sets.find(set => set.some(([m]) => morphs.has(m)));
      if (!chosen) continue;
      const list = [];
      for (const [m, gain] of chosen) for (const target of morphs.get(m) ?? []) {
        let s = slot.get(target.values)?.get(target.index);
        if (s === undefined) { s = this.#slots.length; this.#slots.push(target); if (!slot.has(target.values)) slot.set(target.values, new Map()); slot.get(target.values).set(target.index, s); }
        list.push(s, gain);
      }
      this.#drive[name] = list;
    }
    this.#base = new Float32Array(this.#slots.length); this.#add = new Float32Array(this.#slots.length);
    /** True when the face can act: ARKit, viseme or simple morphs, or a jaw bone for speech. */
    this.canAct = this.#slots.length > 0 || this.#jawAxis !== null;
    // Private materials: a look on one instance never reaches another instance of the same asset.
    const copies = new Map(), own = m => { if (!m?.isMaterial) return m; let c = copies.get(m); if (!c) copies.set(m, c = m.clone()); return c; };
    root.traverse(o => { if (o.isMesh && o.material) o.material = Array.isArray(o.material) ? o.material.map(own) : own(o.material); });
    this.#own = [...copies.values()];
    try {
      this.#styler = new ActorLook(root, { style, skin, tint, wardrobeTint, color, alphaHash });
      if (expression !== null && expression !== undefined) this.rest(expression, 1, { fade: 0 });
    } catch (error) {
      this.#styler?.dispose();
      for (const [m, c] of copies) root.traverse(o => { if (o.material === c) o.material = m; else if (Array.isArray(o.material)) o.material = o.material.map(x => (x === c ? m : x)); });
      for (const c of this.#own) c.dispose();
      throw error;
    }
    root.userData.saltKind = 'actor'; root.userData.saltHandle = this;
  }

  get actor() { return this.#actor; }
  get root() { return this.#actor.root; }
  get mixer() { return this.#actor.mixer; }
  get clips() { return this.#actor.clips; }
  get clipNames() { return this.#actor.clips.map(c => c.name); }
  get action() { return this.#actor.action; }
  get clip() { return this.#actor.action?.getClip().name ?? null; }
  get time() { return this.#time; }
  get expressions() { return Object.keys(EXPRESSIONS); }
  /** Weights the face is heading to now: the active express() cue, otherwise the rest expression. */
  get current() { return { ...this.#weights }; }
  /** Weights of the rest expression set by rest() or the `expression` option. */
  get resting() { return { ...this.#restWeights }; }
  /** True while an express() cue is active. */
  get cued() { return this.#cue; }
  get speech() { return this.#speech.value; }
  get speaking() { return this.#speech.active; }
  get disposed() { return this.#actor.disposed; }
  /** Style, tints and skin light of this actor's own materials. */
  get look() { return this.#styler; }
  get style() { return this.#styler.style; }
  /** Ground speed of the last move() or walkTo() step (parent units per second). */
  get speed() { return this.#speed; }
  /** 'idle', 'stroll', 'walk', 'run', 'stop' (a walkTo stop clip) or null when no locomotion owns the clips. */
  get gait() { return this.#gait; }
  /** True while a walkTo() is under way. */
  get walking() { return this.#route !== null; }
  /** Reach state per side: weight 0..1, whether the last solve reached, or null when the rig has no arm chain. */
  get arms() {
    const state = a => (a ? Object.freeze({ weight: a.weight, goal: a.goal, reachable: a.reachable, active: a.target !== null }) : null);
    return Object.freeze({ left: state(this.#hands[0]), right: state(this.#hands[1]) });
  }
  /** LimbPlant foot-planting state per side, null when the rig has no consecutive thigh-calf-foot chain. */
  get feet() {
    const state = l => (l ? Object.freeze({ active: l.plant.active, weight: l.plant.weight, reachable: l.plant.reachable, soleOffset: l.soleOffset }) : null);
    return Object.freeze({ left: state(this.#legs[0]), right: state(this.#legs[1]) });
  }
  get footPlant() { return this.#footPlant; }
  /** Enable or disable LimbPlant foot-planting live; disabling releases both plants smoothly. */
  setFootPlant(enabled) {
    this.#footPlant = Boolean(enabled);
    if (!this.#footPlant) for (const leg of this.#legs) leg?.plant.release();
    return this;
  }

  /**
   * Crossfade to a clip. Names match loosely: play('walk'), play('Idle'), play('greet') finds 'wave'.
   * Looping clips play in place: their travel per cycle is removed, so the loop never jumps back. Move the root
   * yourself, or pass inPlace: false to keep the root motion of the clip. Ends a walkTo() and hands the clips back
   * from move() until the next move().
   */
  play(name, options = {}) {
    const clip = findClip(this.#actor.clips, name);
    if (!clip) throw RangeError(`Unknown clip ${name}. Clips: ${this.clipNames.join(', ') || 'none'}`);
    this.#route = null; this.#gait = null;
    return this.#play(clip, options);
  }
  #play(clip, { fade = 0.25, loop = true, speed = 1, clamp: hold = true, start, inPlace = loop } = {}) {
    this.#restore(); this.#unsettle();
    this.#actor.play(this.#actor.clips.indexOf(clip), { fade, loop, speed, start });
    const action = this.#actor.action;
    action.clampWhenFinished = hold !== false;
    this.#still.set(action, inPlace !== false);
    this.#settle();
    this.#capture(); this.#face(0);
    return this;
  }
  stop() { this.#route = null; this.#gait = null; this.#restore(); this.#unsettle(); this.#still.clear(); this.#actor.stop(); this.#capture(); this.#face(0); return this; }

  /**
   * Hold the pose of a clip at a time, without simulating skipped time: the same call always shows the same frame.
   * Looping clips wrap and play in place by default. Acting, gaze and reaching stay on top. update() keeps the pose
   * until the next play().
   */
  sample(name, time, { loop = true, inPlace = loop } = {}) {
    if (!Number.isFinite(time)) throw TypeError('sample expects a finite time in seconds');
    const clip = findClip(this.#actor.clips, name);
    if (!clip) throw RangeError(`Unknown clip ${name}. Clips: ${this.clipNames.join(', ') || 'none'}`);
    this.#route = null; this.#gait = null;
    this.#restore(); this.#unsettle();
    this.#actor.sample(this.#actor.clips.indexOf(clip), time, { loop });
    this.#still.clear(); this.#still.set(this.#actor.action, inPlace !== false);
    this.#settle(); this.#capture(); this.#face(0);
    return this;
  }
  /** Pose a locomotion clip at the point of its cycle reached after `meters` of travel: scrubbing without foot sliding. */
  sampleDistance(name, meters, options = {}) {
    if (!Number.isFinite(meters)) throw TypeError('sampleDistance expects finite metres');
    const s = this.#stride(name);
    return this.sample(name, s.local.length > 0 ? (meters / (s.local.length * this.#scale())) * s.clip.duration : 0, { loop: true, ...options });
  }
  /** Ground distance of one cycle of a clip (two steps) at the current root scale. See measureStride. */
  strideLength(name) { return this.#stride(name).local.length * this.#scale(); }
  /** Ground speed of a clip played at speed 1: strideLength / duration. */
  strideSpeed(name) { const s = this.#stride(name); return s.clip.duration > 0 ? (s.local.length * this.#scale()) / s.clip.duration : 0; }
  #stride(name) {
    const clip = name instanceof AnimationClip ? name : findClip(this.#actor.clips, name);
    if (!clip) throw RangeError(`Unknown clip ${name}. Clips: ${this.clipNames.join(', ') || 'none'}`);
    let local = this.#strides.get(clip);
    if (!local) {
      // measureStride gives every transform back, so the pose and the additions on it survive.
      local = measureStride(this.root, clip, { forward: this.#fwd });
      this.#strides.set(clip, local);
    }
    return { clip, local };
  }
  #scale() { const s = this.root.scale; return (Math.abs(s.x) + Math.abs(s.z)) / 2 || 1; }

  // ------------------------------------------------------------ locomotion

  /**
   * Move with a velocity (parent units per second) for dt seconds: the root travels, turns smoothly toward the
   * velocity, stands on the ground, and the clips follow the speed. Idle, stroll, walk and run switch with hysteresis;
   * the playing clip's time scale is speed / natural speed (0.35..2.4), so the feet stay planted. Call it before
   * update(dt). Ends a walkTo().
   */
  move(vx, vz, dt, options = {}) {
    if (!Number.isFinite(vx + vz)) throw TypeError('move expects finite velocities');
    if (!(dt >= 0 && Number.isFinite(dt))) throw RangeError('move expects dt >= 0');
    this.#route = null;
    return this.#move(vx, vz, dt, options, true, 0);
  }
  #move(vx, vz, dt, { groundHeight, turnRate = 6, lean = 1, fade = 0.3, pace = 'auto', ...clips } = {}, turn = true, yawRate = 0) {
    if (!(turnRate >= 0)) throw RangeError('move expects turnRate >= 0');
    const root = this.root, set = this.#gaitSet(clips), speed = Math.hypot(vx, vz), scale = this.#scale();
    root.position.x += vx * dt; root.position.z += vz * dt;
    this.#ground(groundHeight);
    const before = this.#smooth;
    if (dt > 0) this.#smooth += (speed - this.#smooth) * (1 - Math.exp(-dt / 0.12));
    const accel = dt > 0 ? (this.#smooth - before) / dt : 0;
    if (turn && speed > 0.05 * scale && dt > 0) {
      const d = wrap(Math.atan2(vx, vz) - this.#yaw0 - root.rotation.y), most = turnRate * dt;
      const step = clamp(d * (1 - Math.exp(-dt * 10)), -most, most);
      root.rotation.y = wrap(root.rotation.y + step); yawRate = step / dt;
    }
    this.#speed = speed; this.#set = set;
    // A walkTo() stop clip owns the clips until it ends.
    if (this.#gait !== 'stop') this.#choose(set, this.#smooth, fade, pace, scale);
    const entry = set.moving.find(m => m.name === this.#gait), action = this.action;
    if (entry && action?.getClip() === entry.clip) action.timeScale = clamp(speed / Math.max(1e-3, entry.local.speed * scale), 0.35, 2.4);
    const k = Number(lean) || 0, L = this.#lean;
    L.goalPitch = clamp((0.025 * speed + 0.035 * accel) / scale, -0.06, 0.1) * k;
    L.goalRoll = clamp((-0.5 * speed * yawRate) / (9.81 * scale), -0.12, 0.12) * k;
    if (dt > 0) { const e = 1 - Math.exp(-dt * 6); L.pitch += (L.goalPitch - L.pitch) * e; L.roll += (L.goalRoll - L.roll) * e; }
    return this;
  }
  #ground(option) {
    const g = option !== undefined ? option : this.groundHeight;
    if (g === null || g === undefined) return;
    const p = this.root.position, y = typeof g === 'function' ? g(p.x, p.z) : g;
    if (typeof g !== 'function' && typeof g !== 'number') throw TypeError('groundHeight expects a function (x, z) => y, a number or null');
    if (Number.isFinite(y)) p.y = y;
  }
  /** Locomotion clips of one set of names, sorted by natural speed. Missing stroll or run clips are skipped. */
  #gaitSet({ idleClip = 'idle', strollClip = 'stroll', walkClip = 'walk', runClip = 'run' }) {
    const key = [idleClip, strollClip, walkClip, runClip].join('|');
    let set = this.#gaits.get(key);
    if (set) return set;
    const find = id => (id === null || id === undefined ? null : findClip(this.#actor.clips, id));
    const walk = find(walkClip);
    if (!walk) throw RangeError(`move needs a walk clip ("${walkClip}" not found). Clips: ${this.clipNames.join(', ') || 'none'}`);
    let stroll = find(strollClip), run = find(runClip);
    if (stroll === walk) stroll = null;
    if (run === walk || run === stroll) run = null;
    const moving = [['stroll', stroll], ['walk', walk], ['run', run]].filter(([, c]) => c).map(([name, clip]) => ({ name, clip, local: this.#stride(clip).local }))
      .filter(m => m.local.speed > 0.05).sort((a, b) => a.local.speed - b.local.speed);
    if (!moving.length) throw RangeError('move found no clip that travels');
    set = { idle: find(idleClip), moving };
    this.#gaits.set(key, set);
    return set;
  }
  #choose(set, s, fade, pace, scale) {
    const list = set.moving, cur = this.#gait, at = list.findIndex(m => m.name === cur);
    const edge = i => Math.sqrt(list[i].local.speed * list[i + 1].local.speed) * scale;
    let next = cur;
    if (at < 0) {
      if (s > START * scale) { next = list[list.length - 1].name; for (let i = 0; i < list.length - 1; i++) if (s < edge(i)) { next = list[i].name; break; } } else next = 'idle';
    } else if (s < STAND * scale) next = 'idle';
    else {
      let i = at;
      while (i < list.length - 1 && s > edge(i) * 1.08) i++;
      while (i > 0 && s < edge(i - 1) * 0.92) i--;
      next = list[i].name;
    }
    if (next !== 'idle' && pace !== 'auto') { if (!list.some(m => m.name === pace)) throw RangeError(`pace "${pace}" has no clip. Paces: auto, ${list.map(m => m.name).join(', ')}`); next = pace; }
    if (next === cur) return;
    if (next === 'idle') {
      if (set.idle) this.#play(set.idle, { fade, loop: true });
      else if (this.action) this.action.timeScale = 0;
    } else {
      const entry = list.find(m => m.name === next), from = at >= 0 ? this.action : null;
      // Keep the step phase across stroll, walk and run.
      const start = from && from.getClip().duration > 0 ? (from.time / from.getClip().duration) * entry.clip.duration : undefined;
      this.#play(entry.clip, { fade, loop: true, inPlace: true, start });
    }
    this.#gait = next;
  }

  /**
   * Walk to a point or follow an object, driven inside update(dt): turns on the way, slows while facing away, and
   * finishes with the clip 'walk_stop' when it travels (its own root motion lands on the target), else brakes and
   * fades to idle. onArrive runs once, inside update().
   */
  walkTo(target, { speed = 1.35, arriveRadius = 0.15, pace = 'auto', groundHeight, onArrive = null, turnRate = 4, fade = 0.3, stopClip = 'walk_stop', ...clips } = {}) {
    const point = readTarget(target, 'walkTo');
    if (!(speed > 0 && Number.isFinite(speed))) throw RangeError('walkTo expects speed > 0');
    if (!(arriveRadius > 0 && Number.isFinite(arriveRadius))) throw RangeError('walkTo expects arriveRadius > 0');
    if (onArrive !== null && typeof onArrive !== 'function') throw TypeError('onArrive expects a function');
    if (!(turnRate > 0)) throw RangeError('walkTo expects turnRate > 0');
    this.#gaitSet(clips);
    const stop = stopClip === null ? null : findClip(this.#actor.clips, stopClip);
    let ending = null;
    if (stop && stop.duration > 0) { const s = this.#stride(stop).local; if (s.travel) ending = { clip: stop, local: s }; }
    this.#route = { point, speed, radius: arriveRadius, pace, groundHeight, onArrive, turnRate, fade, clips, ending, phase: 'go' };
    return this;
  }
  /** End a walkTo() or a move() now and fade to idle. onArrive does not run. */
  stopWalk({ fade = 0.4 } = {}) {
    rateOf(fade, 'stopWalk');
    const moving = this.#gait !== null && this.#gait !== 'idle';
    this.#route = null; this.#speed = 0; this.#smooth = 0;
    if (moving) { const set = this.#set; if (set?.idle) this.#play(set.idle, { fade, loop: true }); else if (this.action) this.action.timeScale = 0; this.#gait = 'idle'; }
    return this;
  }
  #steer(dt) {
    const r = this.#route, root = this.root, scale = this.#scale();
    const goal = r.point.isObject3D ? r.point.getWorldPosition(_b) : r.point;
    const dx = goal.x - root.position.x, dz = goal.z - root.position.z, dist = Math.hypot(dx, dz);
    if (r.phase === 'go' && r.ending) {
      const moving = this.#gait !== null && this.#gait !== 'idle', reach = r.ending.local.length * scale;
      // Too close to finish with the stop clip from a standstill: brake instead.
      if (!moving && dist < reach + r.radius) r.ending = null;
      else if (moving && dist <= reach + 0.5 * r.radius) {
        this.#play(r.ending.clip, { fade: 0.25, loop: false, inPlace: true });
        r.phase = 'stop'; this.#gait = 'stop';
      }
    }
    if (r.phase === 'stop') {
      const a = this.action;
      if (a && a.getClip() === r.ending.clip && r.ending.clip.duration - a.time > 1e-3) {
        // Root at the stop clip's mean speed plus its in-place removal replays the clip's own root motion.
        const v = (r.ending.local.length * scale) / r.ending.clip.duration, yaw = root.rotation.y + this.#yaw0;
        this.#move(Math.sin(yaw) * v, Math.cos(yaw) * v, dt * a.timeScale, { groundHeight: r.groundHeight, fade: r.fade, ...r.clips }, false, 0);
        this.#gait = 'stop';
        return;
      }
      return this.#arrive(r);
    }
    if (dist <= r.radius) return this.#arrive(r);
    let v = r.ending ? r.speed : Math.min(r.speed, Math.sqrt(2 * 1.1 * scale * Math.max(0, dist - 0.5 * r.radius)) + 0.12 * scale);
    const d = wrap(Math.atan2(dx, dz) - this.#yaw0 - root.rotation.y), most = r.turnRate * dt;
    const step = dt > 0 ? clamp(d * (1 - Math.exp(-dt * 8)), -most, most) : 0;
    root.rotation.y = wrap(root.rotation.y + step);
    // Slow down while facing away, so the path never circles the target.
    v *= Math.max(0.25, Math.cos(Math.min(Math.abs(d - step), Math.PI / 2)));
    const yaw = root.rotation.y + this.#yaw0;
    this.#move(Math.sin(yaw) * v, Math.cos(yaw) * v, dt, { groundHeight: r.groundHeight, fade: r.fade, pace: r.pace, ...r.clips }, false, dt > 0 ? step / dt : 0);
  }
  #arrive(r) {
    this.#route = null; this.#speed = 0; this.#smooth = 0;
    const set = this.#gaitSet(r.clips);
    if (this.#gait !== 'idle') { if (set.idle) this.#play(set.idle, { fade: 0.45, loop: true }); else if (this.action) this.action.timeScale = 0; }
    this.#gait = 'idle';
    this.#ground(r.groundHeight);
    r.onArrive?.(this);
  }

  // ------------------------------------------------------------ acting

  /** A voice handle (visemes() drives the mouth shapes, else level()), a function, a level 0..1 or null. */
  speak(source) { this.#speech.source = source; return this; }
  /**
   * Persistent rest expression (a name or a mix) that express() cues return to. Without an active cue the face
   * crossfades to it in `fade` seconds (default 1); with a cue it waits.
   */
  rest(name, weight = 1, { fade = 1 } = {}) {
    const pace = expressionPace(fade);
    this.#restWeights = expressionGoals(name, weight, this.#restGoals);
    if (!this.#cue) { this.#goals.set(this.#restGoals); this.#weights = this.#restWeights; this.#pace = pace; }
    return this;
  }
  /**
   * Crossfade to one expression or a mix, exactly as person.express: the cue stays until clear() or the next
   * express(); with `hold` it returns to the rest expression after hold seconds of update() time, fading back in
   * `returnFade` (default `fade`). express(null) is clear(). No effect on a rig without face morphs.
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
  /** Offsets from an outer controller such as PresenceRig (radians, lid 0 open .. 1 closed). */
  offset(values) { Object.assign(this.#extra, values); return this; }
  /** Switch the look live: 'realistic', 'painterly', 'clay' or 'matte', with tint, wardrobeTint, color and skin. */
  setStyle(style, options) { this.#styler.setStyle(style, options); return this; }

  /** Look at a world point or follow an object: eyes first, the head about 120 ms later, the chest after about 220 ms. */
  gaze(target, { eyes = 1, head = 1, chest = 0.3 } = {}) {
    if (target !== null && !target?.isObject3D && !(target?.isVector3 && Number.isFinite(target.x + target.y + target.z))) throw TypeError('gaze expects a Vector3, an Object3D or null');
    for (const w of [eyes, head, chest]) if (!(w >= 0 && w <= 1)) throw RangeError('gaze weights must lie in 0..1');
    const origin = this.bones.head ? this.bones.head.getWorldPosition(_b) : null;
    this.#gaze.set(this.#time, target, { eyes, head, chest }, origin);
    return this;
  }

  // ------------------------------------------------------------ hands

  #arm(side) {
    const i = typeof side === 'string' ? SIDES[side.toLowerCase()] : side === 0 || side === 1 ? side : undefined;
    if (i === undefined) throw RangeError("side expects 'left' or 'right'");
    const arm = this.#hands[i];
    if (!arm) throw Error(`This rig has no ${i ? 'right' : 'left'} arm chain (upper arm, forearm and hand in a row)`);
    return arm;
  }
  /**
   * Bring the wrist of one hand to a world point or an object, on top of the animation: the clip keeps the arm,
   * the reach bends it, weighted and faded. null lets go. The elbow points outward and back, or along `pole`
   * (a world direction). Takes effect now and follows the target on every update().
   */
  reach(side, target, { weight = 1, fade = 0.2, pole = null } = {}) {
    const arm = this.#arm(side), rate = rateOf(fade, 'reach');
    if (target === null || target === undefined) arm.goal = 0;
    else {
      if (!target?.isObject3D && !(target?.isVector3 && Number.isFinite(target.x + target.y + target.z))) throw TypeError('reach expects a Vector3, an Object3D or null');
      if (!(weight >= 0 && weight <= 1)) throw RangeError('reach expects weight in 0..1');
      if (pole !== null && !(pole?.isVector3 && Number.isFinite(pole.x + pole.y + pole.z))) throw TypeError('reach expects pole as a world direction Vector3');
      arm.target = target; arm.goal = weight; arm.pole = pole;
    }
    arm.rate = rate;
    if (rate === Infinity) arm.weight = arm.goal;
    this.#repose();
    return this;
  }
  /** Both hands at once, for a rail, a box or a partner. */
  holdBoth(left, right, options = {}) { this.reach('left', left, options); return this.reach('right', right, options); }
  /** Let go with both hands. */
  releaseHands({ fade = 0.25 } = {}) {
    for (let i = 0; i < 2; i++) if (this.#hands[i]) this.reach(i, null, { fade });
    return this;
  }
  /** World position of a wrist, as posed now. null when the rig has no such hand. */
  handPosition(side, out = new Vector3()) {
    const i = typeof side === 'string' ? SIDES[side.toLowerCase()] : side;
    const hand = this.#hands[i]?.hand ?? (i === 0 ? this.bones.handL : i === 1 ? this.bones.handR : undefined);
    if (hand === undefined) throw RangeError("side expects 'left' or 'right'");
    if (!hand) return null;
    hand.updateWorldMatrix(true, false);
    return out.setFromMatrixPosition(hand.matrixWorld);
  }

  update(dt) {
    if (!(dt >= 0 && Number.isFinite(dt))) throw RangeError('update expects dt >= 0');
    this.#time += dt;
    if (this.#cue) {
      // The hold of a cue counts from the first update() after express(), on the update clock.
      if (this.#holdFor !== null) { this.#until = this.#time + this.#holdFor; this.#holdFor = null; } else if (this.#time >= this.#until) this.clear();
    }
    if (this.#route) this.#steer(dt);
    this.#restore(); this.#unsettle();
    this.#actor.update(dt);
    this.#settle();
    this.#capture();
    this.#face(dt);
    return this;
  }

  // The animation owns the pose; the rig adds on top and takes its additions back before the next step,
  // so a joint or morph that no clip animates never accumulates.
  #restore() {
    for (const leg of this.#legs) leg?.plant.restore();
    if (!this.#touched) return;
    const s = this.#slots, b = this.#base;
    for (let i = 0; i < s.length; i++) s[i].values[s[i].index] = b[i];
    for (let i = 0; i < this.#joints.length; i++) this.#joints[i].quaternion.copy(this.#rest[i]);
    this.#touched = false;
  }
  /** Apply the additions again on the captured pose, for calls between updates. */
  #repose() { this.#restore(); this.#face(0); }
  /** Travel of each hips or root position track from the first to the last key, per clip. */
  #travel(clip) {
    let list = this.#drift.get(clip);
    if (list) return list;
    list = [];
    for (const track of clip.tracks) {
      const parsed = PropertyBinding.parseTrackName(track.name), v = track.values, n = v.length;
      if (parsed.propertyName !== 'position' || !HIP_KEYS.has(boneKey(parsed.nodeName)) || n < 6) continue;
      const node = this.#actor.root.getObjectByName(parsed.nodeName), d = new Vector3(v[n - 3] - v[0], v[n - 2] - v[1], v[n - 1] - v[2]);
      if (node && d.lengthSq() > 1e-6) list.push(node, d);
    }
    this.#drift.set(clip, list);
    return list;
  }
  /** Remove the travel of in-place actions, weighted like the mixer blends them, so crossfades stay smooth. */
  #settle() {
    for (const [action, still] of this.#still) {
      if (!action.isRunning() && !action.getEffectiveWeight()) { this.#still.delete(action); continue; }
      const clip = action.getClip(), list = still && clip.duration > 0 ? this.#travel(clip) : null;
      if (!list?.length) continue;
      const k = action.getEffectiveWeight() * action.time / clip.duration;
      for (let i = 0; i < list.length; i += 2) { list[i].position.addScaledVector(list[i + 1], -k); this.#shifted.push(list[i], list[i + 1], k); }
    }
  }
  /**
   * Give the travel removed by #settle back before the mixer runs. The mixer only writes values that changed, so a
   * paused clip or update(0) would otherwise remove the travel twice.
   */
  #unsettle() {
    const s = this.#shifted;
    for (let i = s.length - 3; i >= 0; i -= 3) s[i].position.addScaledVector(s[i + 1], s[i + 2]);
    s.length = 0;
  }
  #capture() {
    const s = this.#slots, b = this.#base;
    for (let i = 0; i < s.length; i++) b[i] = s[i].values[s[i].index];
    for (let i = 0; i < this.#joints.length; i++) this.#rest[i].copy(this.#joints[i].quaternion);
  }
  #push(name, value) {
    const list = this.#drive[name];
    if (!list || !value) return false;
    for (let i = 0; i < list.length; i += 2) this.#add[list[i]] += value * list[i + 1];
    return true;
  }
  #face(dt) {
    const t = this.#time, snap = this.#pace === Infinity, X = this.#extra, add = this.#add;
    this.#mixer.step(snap ? 60 : dt * this.#pace, this.#goals);
    if (snap) this.#pace = 1;
    const w = this.#mixer.weights, level = this.#speech.step(dt), shapes = this.#speech.shapes;
    const M = speechMouth(t, this.#salt, level, shapes, this.#mouth), talk = M.talk, wide = M.wide, round = M.round;
    // Viseme morphs are whole mouth shapes: speech then goes through them alone, the expression channels stay as acted.
    const visemes = !!(this.#drive.aa || this.#drive.oh), mouth = visemes ? 0 : 1;
    add.fill(0);
    for (let k = 0; k < 12; k++) {
      let v = w[k];
      if (k === 2) v += 0.5 * round * mouth; else if (k === 3) v += 0.3 * Math.max(0, wide) * mouth; else if (k === 6) v += 0.12 * talk * Math.max(0, Math.sin(t * 1.9));
      else if (k === 8) v = v * (1 - 0.8 * talk) + 0.8 * M.press * mouth; else if (k === 9) v += 0.3 * talk * mouth; else if (k === 10) v += 0.4 * talk * M.lip * mouth;
      this.#push(CHANNEL[k], v);
    }
    // Speech: visemes when the rig has them (the voice's own shapes when it reports them), else jaw-open morphs, else the jaw bone.
    const jaw = Math.max(0, w[JAW_CH] + X.jaw);
    let bone = jaw;
    if (visemes) {
      if (shapes) for (const [name, key] of VISEME_MORPHS) this.#push(name, shapes[key]);
      else { this.#push('aa', talk * (0.8 - 0.45 * round)); this.#push('oh', 0.85 * talk * round); this.#push('ee', 0.35 * talk * Math.max(0, wide)); }
      if (this.#push('jaw', jaw)) bone = 0;
    } else if (this.#push('jaw', jaw + 0.2 * talk)) { this.#push('round', 0.35 * round); bone = 0; } else bone = jaw + 0.22 * talk;
    const closed = Math.max(this.autoBlink ? autoBlinkAt(t, this.#salt) : 0, blinkPulse(t, this.#blinkAt), clamp(X.lid, 0, 1));
    const top = w[TOP_CH], bottom = w[BOTTOM_CH];
    // Gaze before the lids: the lids follow the eyes down.
    this.#look(t);
    const pitch = this.#eyes.length ? this.#eyes.reduce((s, e) => s + e.pitch, 0) / this.#eyes.length : 0;
    this.#push('blink', Math.max(closed, clamp(top / LID_TOP, 0, 1)));
    this.#push('wide', clamp(-top / LID_WIDE, 0, 1) * (1 - closed));
    this.#push('squint', clamp(bottom / LID_BOTTOM, 0, 1) * 0.6);
    this.#push('lookDown', clamp(-pitch / 0.42, 0, 1) * (1 - closed));
    this.#push('lookUp', clamp(pitch / 0.42, 0, 1) * (1 - closed));
    const s = this.#slots, b = this.#base;
    for (let i = 0; i < s.length; i++) if (add[i]) s[i].values[s[i].index] = clamp(b[i] + add[i], 0, 1);
    if (this.#jawAxis && bone > 0) this.bones.jaw.quaternion.multiply(_q.setFromAxisAngle(this.#jawAxis, clamp(bone, 0, 0.45)));
    this.#body(dt);
    this.#touched = true;
  }
  #look(t) {
    const layers = this.#gaze.sample(t), X = this.#extra, jitter = microSaccade(t, this.#salt, this.#jitter);
    for (const [look, layer, share] of this.#looks) {
      const l = layers[layer];
      look.rest.copy(look.joint.quaternion);
      if (l.weight > 1e-4) look.update(l.point, l.weight * share);
    }
    const e = layers[0];
    for (const eye of this.#eyes) {
      const j = eye.look.joint;
      eye.look.rest.copy(j.quaternion);
      if (e.weight > 1e-4) eye.look.update(e.point, e.weight);
      const yaw = jitter[0] * this.eyeLife + (X.yaw || 0), pitch = jitter[1] * this.eyeLife + (X.pitch || 0);
      if (yaw || pitch) j.quaternion.multiply(_q.setFromAxisAngle(eye.up, yaw)).multiply(_q2.setFromAxisAngle(eye.right, -pitch));
      // How far the eye now points up or down, measured against its animated pose.
      _q.copy(eye.look.rest).invert().multiply(j.quaternion);
      eye.pitch = Math.asin(clamp(_a.copy(eye.forward).applyQuaternion(_q).dot(eye.up), -1, 1));
    }
  }
  /** Lean of the upper body from locomotion, then the arms: both after gaze, both restored before the next step. */
  #body(dt) {
    const root = this.root, L = this.#lean, chest = this.bones.chest;
    if (chest && (Math.abs(L.pitch) > 1e-5 || Math.abs(L.roll) > 1e-5)) {
      root.updateWorldMatrix(true, false); root.getWorldQuaternion(_q2);
      _fwd.copy(this.#fwd).applyQuaternion(_q2); _left.crossVectors(_up, this.#fwd).normalize().applyQuaternion(_q2);
      turnWorld(chest, _q.setFromAxisAngle(_left, L.pitch).multiply(_wq.setFromAxisAngle(_fwd, L.roll)));
    }
    for (const arm of this.#hands) {
      if (!arm) continue;
      if (dt > 0 && arm.weight !== arm.goal) arm.weight = arm.goal > arm.weight ? Math.min(arm.goal, arm.weight + dt * arm.rate) : Math.max(arm.goal, arm.weight - dt * arm.rate);
      if (arm.weight <= 1e-5) { arm.weight = 0; if (arm.goal === 0) { arm.target = null; arm.pole = null; } continue; }
      const point = arm.target.isObject3D ? arm.target.getWorldPosition(_c) : arm.target;
      let pole = arm.pole;
      if (!pole) {
        root.updateWorldMatrix(true, false); root.getWorldQuaternion(_q2);
        _left.crossVectors(_up, this.#fwd).normalize();
        pole = _pole.copy(_left).multiplyScalar(0.5 * arm.side).addScaledVector(_up, -0.45).addScaledVector(this.#fwd, -0.75).applyQuaternion(_q2);
      }
      arm.reachable = solveTwoBone(arm.upper, arm.fore, arm.hand, point, pole, arm.weight);
    }
    if (this.#footPlant || this.#legs[0]?.plant.active || this.#legs[1]?.plant.active) {
      root.updateWorldMatrix(true, true);
      const g = this.groundHeight;
      const gIsFn = typeof g === 'function';
      const gHasValue = gIsFn || typeof g === 'number';
      const parent = root.parent;
      if (parent && gHasValue) {
        parent.updateWorldMatrix(true, false);
        this.#footParentInv.copy(parent.matrixWorld).invert();
        parent.getWorldQuaternion(_q2);
      } else {
        _q2.identity();
      }
      const rootWorldY = _c.setFromMatrixPosition(root.matrixWorld).y;
      const ft = this.#footTarget, fn = this.#footNormal;
      const e = root.matrixWorld.elements;
      const sc = Math.hypot(e[0], e[1], e[2]) || this.#scale() || 1;
      const lockH = this.#footLockH * sc;
      for (let i = 0; i < 2; i++) {
        const leg = this.#legs[i];
        if (!leg) continue;
        try {
          if (this.#footPlant) {
            _a.setFromMatrixPosition(leg.foot.matrixWorld);
            let targetYWorld;
            let locked = false;
            if (gHasValue) {
              _b.copy(_a);
              if (parent) _b.applyMatrix4(this.#footParentInv);
              const gy = gIsFn ? g(_b.x, _b.z) : g;
              if (Number.isFinite(gy)) {
                ft.set(_b.x, gy, _b.z);
                if (parent) ft.applyMatrix4(parent.matrixWorld);
                targetYWorld = ft.y + leg.soleOffset * sc;
                if (_a.y <= targetYWorld + lockH) {
                  ft.set(_a.x, targetYWorld, _a.z);
                  if (gIsFn) {
                    const eps = 0.12;
                    const dhx = (g(_b.x + eps, _b.z) - g(_b.x - eps, _b.z)) / (2 * eps);
                    const dhz = (g(_b.x, _b.z + eps) - g(_b.x, _b.z - eps)) / (2 * eps);
                    if (Number.isFinite(dhx + dhz)) fn.set(-dhx, 1, -dhz).applyQuaternion(_q2).normalize();
                    else fn.copy(_up).applyQuaternion(_q2).normalize();
                  } else {
                    fn.copy(_up).applyQuaternion(_q2).normalize();
                  }
                  leg.plant.lock(this.#footLock);
                  locked = true;
                }
              }
            } else if (Number.isFinite(rootWorldY)) {
              targetYWorld = rootWorldY + leg.soleOffset * sc;
              if (_a.y <= targetYWorld + lockH) {
                ft.set(_a.x, targetYWorld, _a.z);
                fn.set(0, 1, 0);
                leg.plant.lock(this.#footLock);
                locked = true;
              }
            }
            if (!locked) leg.plant.release();
          } else {
            leg.plant.release();
          }
          leg.plant.update(dt);
        } catch {
          leg.plant.release();
        }
      }
    }
  }

  dispose() {
    if (this.#actor.disposed) return;
    this.#restore(); this.#unsettle();
    for (const leg of this.#legs) leg?.plant.dispose();
    this.#route = null;
    this.#speech.source = null;
    this.#styler.dispose();
    const root = this.#actor.root;
    delete root.userData.saltKind; delete root.userData.saltHandle;
    this.#actor.dispose();
    for (const m of this.#own) m.dispose();
    this.#own = [];
    this.#release?.(); this.#release = null;
  }
}
