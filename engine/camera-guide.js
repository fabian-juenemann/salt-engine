import { Box3, MathUtils, PerspectiveCamera, Raycaster, Vector3 } from 'three';
import { CameraTrack } from './director.js';
import { clamp, lerp } from './math.js';

const UP = new Vector3(0, 1, 0);
const ALT_UP = new Vector3(0, 0, -1);

// Standard cinema shot scales: vertical frame fill ratio and classic 35mm-equivalent focal length.
export const SHOT_SCALES = Object.freeze({
  ews: { name: 'Extreme Wide Shot', fill: 0.18, focalLength: 24, maxWidthFill: 0.65, use: 'Vast scale, establishing environment and horizon' },
  ws:  { name: 'Wide Shot',         fill: 0.35, focalLength: 28, maxWidthFill: 0.72, use: 'Full subject in context with generous negative space' },
  mws: { name: 'Medium Wide Shot',  fill: 0.52, focalLength: 35, maxWidthFill: 0.76, use: 'Action, posture and immediate surroundings' },
  ms:  { name: 'Medium Shot',       fill: 0.65, focalLength: 50, maxWidthFill: 0.80, use: 'Natural human perspective, dialogue and gesture' },
  mcu: { name: 'Medium Close-Up',   fill: 0.78, focalLength: 65, maxWidthFill: 0.82, use: 'Intimate focus on expression or key mechanism' },
  cu:  { name: 'Close-Up',          fill: 0.88, focalLength: 85, maxWidthFill: 0.86, use: 'Strong emotional emphasis, compressed background' },
  ecu: { name: 'Extreme Close-Up',  fill: 1.15, focalLength: 100, maxWidthFill: 0.92, use: 'Tight macro detail filling the frame' }
});

// Normalized screen-space anchor targets [screenX, screenY], (0,0)=top-left, (1,1)=bottom-right.
export const COMPOSITIONS = Object.freeze({
  center:         [0.500, 0.500],
  'left-third':   [0.333, 0.480],
  'right-third':  [0.667, 0.480],
  'low-center':   [0.500, 0.620],
  'high-center':  [0.500, 0.380],
  'golden-left':  [0.382, 0.480],
  'golden-right': [0.618, 0.480],
  'lead-left':    [0.667, 0.480], // subject on right looking/moving left
  'lead-right':   [0.333, 0.480]  // subject on left looking/moving right
});

// Camera elevation/attitude presets (pitch > 0 looks down from above; pitch < 0 looks up from below).
export const ANGLES = Object.freeze({
  'eye-level':  { pitch: 0,   roll: 0, use: 'Neutral, grounded human eye height' },
  'low-angle':  { pitch: -14, roll: 0, use: 'Monumental, heroic, imposing scale' },
  hero:         { pitch: -16, roll: 0, use: 'Heroic upward perspective' },
  worm:         { pitch: -28, roll: 0, use: 'Towering architectural awe' },
  'high-angle': { pitch: 18,  roll: 0, use: 'Overview, vulnerability or spatial layout' },
  'birds-eye':  { pitch: 58,  roll: 0, use: 'Near top-down map clarity' },
  dutch:        { pitch: -4,  roll: 9, use: 'Unease, tension or disorientation' }
});

export const MOVES = Object.freeze([
  'static', 'push-in', 'pull-out', 'orbit', 'truck',
  'crane-up', 'crane-down', 'dolly-zoom', 'reveal', 'pan'
]);

const THIRD_POINTS = [
  [1 / 3, 1 / 3], [2 / 3, 1 / 3],
  [1 / 3, 2 / 3], [2 / 3, 2 / 3]
];

const r3 = n => Math.round(n * 1000) / 1000;
const r2 = n => Math.round(n * 100) / 100;
const vec3 = v => {
  if (v?.isVector3) return v.clone();
  if (Array.isArray(v) && v.length === 3) return new Vector3(v[0], v[1], v[2]);
  if (v && typeof v === 'object' && Number.isFinite(v.x)) return new Vector3(v.x, v.y, v.z);
  throw TypeError('Expected a 3D point [x, y, z] or Vector3');
};
const toTriple = v => [r3(v.x), r3(v.y), r3(v.z)];

// Matches Three.js PerspectiveCamera.getFilmHeight() and Salt CameraTrack focalLength math identically.
export function fovFromFocalLength(focalLength, aspect = 16 / 9, filmGauge = 35) {
  if (!(focalLength > 0 && aspect > 0 && filmGauge > 0)) throw RangeError('Expected positive focalLength, aspect and filmGauge');
  const filmHeight = filmGauge / Math.max(aspect, 1);
  return MathUtils.radToDeg(2 * Math.atan((0.5 * filmHeight) / focalLength));
}

export function focalLengthFromFov(fovDeg, aspect = 16 / 9, filmGauge = 35) {
  if (!(fovDeg > 0 && fovDeg < 180 && aspect > 0 && filmGauge > 0)) throw RangeError('Expected fov in (0, 180) and positive aspect');
  const filmHeight = filmGauge / Math.max(aspect, 1);
  return (0.5 * filmHeight) / Math.tan(MathUtils.degToRad(fovDeg) * 0.5);
}

// Normalize Three.js Object3D, Box3, catalog bounds, {center, size} or raw [x,y,z] into a canonical subject box.
export function resolveSubject(subject, anchor = 'center') {
  let min, max;
  if (subject?.isObject3D) {
    subject.updateWorldMatrix(true, true);
    const box = new Box3().setFromObject(subject);
    if (box.isEmpty()) {
      const p = subject.getWorldPosition(new Vector3());
      min = p.clone().addScalar(-0.5);
      max = p.clone().addScalar(0.5);
    } else {
      min = box.min.clone();
      max = box.max.clone();
    }
  } else if (subject?.isBox3) {
    min = subject.min.clone();
    max = subject.max.clone();
  } else if (Array.isArray(subject?.bounds) && subject.bounds.length === 2) {
    min = vec3(subject.bounds[0]);
    max = vec3(subject.bounds[1]);
    if (subject.at || subject.position) {
      const offset = vec3(subject.at ?? subject.position);
      const scale = typeof subject.scale === 'number' ? subject.scale : 1;
      min.multiplyScalar(scale).add(offset);
      max.multiplyScalar(scale).add(offset);
    }
  } else if (subject && typeof subject === 'object' && (subject.center || subject.position)) {
    const c = vec3(subject.center ?? subject.position);
    const diam = Number.isFinite(subject.radius) ? subject.radius * 2 : null;
    const sz = subject.size ? vec3(subject.size)
      : new Vector3(subject.width ?? diam ?? 1, subject.height ?? diam ?? 1.7, subject.depth ?? diam ?? 1);
    min = c.clone().addScaledVector(sz, -0.5);
    max = c.clone().addScaledVector(sz, 0.5);
  } else if (Array.isArray(subject) || subject?.isVector3) {
    const c = vec3(subject);
    min = c.clone().add(new Vector3(-0.5, -0.85, -0.5));
    max = c.clone().add(new Vector3(0.5, 0.85, 0.5));
  } else {
    throw TypeError('Expected a Three.js Object3D, Box3, {center, size}, {bounds} or [x,y,z] subject');
  }

  const center = min.clone().add(max).multiplyScalar(0.5);
  const size = max.clone().sub(min);
  size.set(Math.max(size.x, 0.05), Math.max(size.y, 0.05), Math.max(size.z, 0.05));
  const anchorFrac = anchor === 'eyes' || anchor === 'upper' ? 0.78
    : anchor === 'base' ? 0.08
    : typeof anchor === 'number' ? clamp(anchor, 0, 1)
    : 0.5;
  const anchorPoint = new Vector3(center.x, lerp(min.y, max.y, anchorFrac), center.z);
  const radius = size.length() * 0.5;
  return { min, max, center, size, radius, anchor: anchorPoint };
}

function cameraBasis(azimuthDeg, pitchDeg) {
  const az = MathUtils.degToRad(azimuthDeg);
  const el = MathUtils.degToRad(clamp(pitchDeg, -85, 85));
  const dir = new Vector3(Math.sin(az) * Math.cos(el), Math.sin(el), Math.cos(az) * Math.cos(el)).normalize();
  const fwd = dir.clone().negate();
  const upRef = Math.abs(fwd.y) > 0.995 ? ALT_UP : UP;
  const right = new Vector3().crossVectors(fwd, upRef).normalize();
  const camUp = new Vector3().crossVectors(right, fwd).normalize();
  return { dir, fwd, right, camUp };
}

function rayHitsAabb(origin, dir, maxDist, box) {
  let tmin = 0, tmax = maxDist;
  for (const ax of ['x', 'y', 'z']) {
    const o = origin[ax], d = dir[ax], bmin = box.min[ax], bmax = box.max[ax];
    if (Math.abs(d) < 1e-8) {
      if (o < bmin || o > bmax) return null;
    } else {
      let t1 = (bmin - o) / d, t2 = (bmax - o) / d;
      if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp; }
      tmin = Math.max(tmin, t1);
      tmax = Math.min(tmax, t2);
      if (tmin > tmax) return null;
    }
  }
  return tmin > 0.01 ? tmin : null;
}

function checkObstacleClearance(origin, eye, avoid) {
  if (!avoid?.length) return null;
  const delta = eye.clone().sub(origin);
  const maxDist = delta.length();
  if (maxDist < 1e-4) return null;
  const dir = delta.multiplyScalar(1 / maxDist);
  let nearest = Infinity;
  const meshes = [];
  for (const item of avoid) {
    if (!item) continue;
    if (item.isObject3D) meshes.push(item);
    else if (item.min && item.max) {
      const box = { min: vec3(item.min), max: vec3(item.max) };
      const t = rayHitsAabb(origin, dir, maxDist, box);
      if (t !== null && t < nearest) nearest = t;
    }
  }
  if (meshes.length) {
    const rc = new Raycaster(origin, dir, 0.01, maxDist);
    const hits = rc.intersectObjects(meshes, true);
    if (hits.length && hits[0].distance < nearest) nearest = hits[0].distance;
  }
  return nearest < maxDist ? nearest : null;
}

// Compute camera side relative to a horizontal 180-degree continuity axis (from -> to).
export function continuitySide(eye, from, to) {
  const a = vec3(from), b = vec3(to), e = vec3(eye);
  const ax = b.x - a.x, az = b.z - a.z;
  const len = Math.hypot(ax, az);
  if (len < 1e-5) return 'on-axis';
  // Dot product of (eye - from) with rightNormal = cross(axis, UP) = (-az, 0, ax): > 0 means right side (Y-up right-handed).
  const rightDot = -(e.x - a.x) * az + (e.z - a.z) * ax;
  if (Math.abs(rightDot) < 1e-4 * len) return 'on-axis';
  return rightDot > 0 ? 'right' : 'left';
}

function resolveComposition(composition, screen, facing, azimuthDeg) {
  if (Array.isArray(screen) && screen.length === 2) {
    return [clamp(screen[0], 0.12, 0.88), clamp(screen[1], 0.12, 0.88)];
  }
  if (composition === 'lead' && facing) {
    const f = vec3(facing).normalize();
    const { right } = cameraBasis(azimuthDeg, 0);
    const dot = f.dot(right);
    // If subject faces screen-right (dot > 0), place subject on left-third to open looking room on the right.
    return dot >= 0 ? [...COMPOSITIONS['left-third']] : [...COMPOSITIONS['right-third']];
  }
  if (typeof composition === 'string' && Object.hasOwn(COMPOSITIONS, composition)) {
    return [...COMPOSITIONS[composition]];
  }
  return [...COMPOSITIONS.center];
}

/**
 * Compute the exact world-meter XZ rectangle on horizontal plane y = groundY visible inside a camera pose.
 * Eliminates blind coordinate guessing when placing floor stencils, tracks, triggers or geoglyphs!
 */
export function computeGroundBounds(cameraOrPose, { aspect = 16 / 9, groundY = 0, maxRange = 250 } = {}) {
  let cam;
  if (cameraOrPose?.isCamera) {
    cam = cameraOrPose;
    cam.updateMatrixWorld(true);
    cam.updateProjectionMatrix();
  } else {
    cam = new PerspectiveCamera(cameraOrPose.fov ?? 45, aspect, 0.08, 4000);
    if (cameraOrPose.up) cam.up.fromArray(cameraOrPose.up);
    cam.position.fromArray(cameraOrPose.eye);
    cam.lookAt(vec3(cameraOrPose.look));
    if (cameraOrPose.roll) cam.rotateZ(MathUtils.degToRad(cameraOrPose.roll));
    cam.updateMatrixWorld(true);
    cam.updateProjectionMatrix();
  }
  const eye = new Vector3().setFromMatrixPosition(cam.matrixWorld);
  const p = new Vector3();
  const dir = new Vector3();
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  let found = false;
  const xs = [-1, -0.5, 0, 0.5, 1];
  const ys = [-1, -0.75, -0.5, -0.25, 0, 0.25, 0.5, 0.75, 1];
  for (const nx of xs) {
    for (const ny of ys) {
      p.set(nx, ny, 0.5).unproject(cam);
      dir.copy(p).sub(eye).normalize();
      if (Math.abs(dir.y) < 1e-5) continue;
      const t = (groundY - eye.y) / dir.y;
      if (t <= 0.05) continue;
      const d = Math.min(t, maxRange);
      const hx = eye.x + dir.x * d;
      const hz = eye.z + dir.z * d;
      if (hx < minX) minX = hx;
      if (hx > maxX) maxX = hx;
      if (hz < minZ) minZ = hz;
      if (hz > maxZ) maxZ = hz;
      found = true;
    }
  }
  return found
    ? { minX: r2(minX), maxX: r2(maxX), minZ: r2(minZ), maxZ: r2(maxZ), visible: true }
    : { minX: 0, maxX: 0, minZ: 0, maxZ: 0, visible: false };
}

/**
 * Analytically solve exact camera pose [eye, look, fov, focalLength, roll] to frame a subject
 * at the requested shot scale, camera angle, and screen-space composition point.
 */
export function frameShot(subject, options = {}) {
  const {
    scale = 'ms',
    fill: fillOverride,
    angle = 'eye-level',
    composition = 'center',
    screen,
    facing,
    azimuth = 0,
    pitch: pitchOverride,
    roll: rollOverride,
    fov: fovOverride,
    focalLength: focalOverride,
    aspect = 16 / 9,
    filmGauge = 35,
    anchor = 'center',
    minY = 0.25,
    minDistance = 0.4,
    avoid = null,
    clearance = 0.45,
    continuity = null
  } = options;

  const scaleSpec = typeof scale === 'string' && Object.hasOwn(SHOT_SCALES, scale) ? SHOT_SCALES[scale] : SHOT_SCALES.ms;
  const angleSpec = typeof angle === 'string' && Object.hasOwn(ANGLES, angle) ? ANGLES[angle] : ANGLES['eye-level'];
  const fillHeight = fillOverride ?? scaleSpec.fill;
  const maxWidthFill = scaleSpec.maxWidthFill ?? 0.78;
  const pitch = pitchOverride ?? angleSpec.pitch;
  const roll = rollOverride ?? angleSpec.roll;

  const focalLength = focalOverride ?? (fovOverride ? focalLengthFromFov(fovOverride, aspect, filmGauge) : scaleSpec.focalLength);
  const fov = fovOverride ?? fovFromFocalLength(focalLength, aspect, filmGauge);

  const sub = resolveSubject(subject, anchor);
  const tanV = Math.tan(MathUtils.degToRad(fov) * 0.5);
  const tanH = tanV * aspect;

  function solvePose(azDeg, pitchDeg) {
    const [sx, sy] = resolveComposition(composition, screen, facing, azDeg);
    const ndcX = sx * 2 - 1;
    const ndcY = 1 - sy * 2;
    const { dir, fwd, right, camUp } = cameraBasis(azDeg, pitchDeg);

    const extR = Math.abs(right.x) * sub.size.x + Math.abs(right.y) * sub.size.y + Math.abs(right.z) * sub.size.z;
    const extU = Math.abs(camUp.x) * sub.size.x + Math.abs(camUp.y) * sub.size.y + Math.abs(camUp.z) * sub.size.z;
    const extF = Math.abs(fwd.x) * sub.size.x + Math.abs(fwd.y) * sub.size.y + Math.abs(fwd.z) * sub.size.z;

    const dV = (extU / (2 * Math.max(0.05, fillHeight))) / tanV + extF * 0.5;
    const availW = Math.max(0.28, 2 * Math.min(sx - 0.04, 0.96 - sx));
    const dH = (extR / (2 * Math.min(maxWidthFill, availW))) / tanH + extF * 0.5;
    const distance = Math.max(dV, dH, minDistance);

    // Parallel shift of both eye and look preserves exact camera basis and projects sub.anchor to (ndcX, ndcY).
    const offR = ndcX * distance * tanH;
    const offU = ndcY * distance * tanV;
    const look = sub.anchor.clone().addScaledVector(right, -offR).addScaledVector(camUp, -offU);
    const eye = look.clone().addScaledVector(dir, distance);
    return { eye, look, distance, screen: [sx, sy], azimuth: azDeg, pitch: pitchDeg };
  }

  let chosenAz = azimuth;
  let pose = solvePose(chosenAz, pitch);
  const adjustments = [];

  // Enforce 180-degree continuity side if requested
  if (continuity?.from && continuity?.to && continuity?.side) {
    const side = continuitySide(pose.eye, continuity.from, continuity.to);
    if (side !== 'on-axis' && side !== continuity.side) {
      // Mirror azimuth across the continuity axis
      const a = vec3(continuity.from), b = vec3(continuity.to);
      const axisAz = MathUtils.radToDeg(Math.atan2(b.x - a.x, b.z - a.z));
      chosenAz = 2 * axisAz - chosenAz;
      pose = solvePose(chosenAz, pitch);
      adjustments.push('mirrored-for-180-continuity');
    }
  }

  // Enforce floor clearance (minY) so low-angle hero shots never dip underground
  if (Number.isFinite(minY) && pose.eye.y < minY) {
    const dy = minY - pose.look.y;
    const safePitch = MathUtils.radToDeg(Math.asin(clamp(dy / Math.max(pose.distance, 0.1), -0.95, 0.95)));
    pose = solvePose(chosenAz, safePitch);
    if (pose.eye.y < minY) pose.eye.y = minY;
    adjustments.push('raised-above-minY');
  }

  // Optional obstacle / occlusion avoidance
  if (avoid?.length) {
    const blockedAt = checkObstacleClearance(sub.anchor, pose.eye, avoid);
    if (blockedAt !== null) {
      let cleared = false;
      for (const delta of [15, -15, 30, -30, 45, -45]) {
        const candidateAz = chosenAz + delta;
        const cand = solvePose(candidateAz, pose.pitch);
        if (continuity?.from && continuity?.to && continuity?.side) {
          if (continuitySide(cand.eye, continuity.from, continuity.to) !== continuity.side) continue;
        }
        if (Number.isFinite(minY) && cand.eye.y < minY) continue;
        if (checkObstacleClearance(sub.anchor, cand.eye, avoid) === null) {
          pose = cand;
          chosenAz = candidateAz;
          adjustments.push(`azimuth-nudged-${delta}deg-for-obstacle`);
          cleared = true;
          break;
        }
      }
      if (!cleared) {
        const safeDist = Math.max(minDistance, blockedAt - clearance);
        const pullDir = pose.eye.clone().sub(sub.anchor).normalize();
        pose.eye.copy(sub.anchor).addScaledVector(pullDir, safeDist);
        pose.distance = safeDist;
        adjustments.push('pulled-in-for-wall-clearance');
      }
    }
  }

  const outPose = {
    eye: toTriple(pose.eye),
    look: toTriple(pose.look),
    fov: r2(fov),
    focalLength: r2(focalLength),
    roll: r2(roll),
    distance: r3(pose.distance),
    azimuth: r2(pose.azimuth),
    pitch: r2(pose.pitch),
    screen: pose.screen.map(r3),
    scale: typeof scale === 'string' ? scale : 'custom',
    angle: typeof angle === 'string' ? angle : 'custom',
    ...(adjustments.length ? { adjustments } : {})
  };
  outPose.groundBounds = computeGroundBounds(outPose, { aspect });
  return outPose;
}

/**
 * Toric-inspired analytical two-subject framing obeying the 180-degree Line of Action.
 * Modes: 'two-shot' (both subjects framed), 'ots' (over-the-shoulder from A toward B),
 * or 'shot-reverse' (returns both matching OTS angles on the same side of the 180-degree axis).
 */
export function framePair(subjectA, subjectB, options = {}) {
  const {
    mode = 'two-shot',
    side = 'right',
    focalLength = mode === 'two-shot' ? 40 : 75,
    aspect = 16 / 9,
    filmGauge = 35,
    angle = 'eye-level',
    minY = 0.3,
    margin = 0.14,
    avoid = null
  } = options;

  const a = resolveSubject(subjectA, 'eyes');
  const b = resolveSubject(subjectB, 'eyes');
  const axisVec = b.center.clone().sub(a.center);
  const flatDist = Math.hypot(axisVec.x, axisVec.z);
  const forward = flatDist > 1e-4 ? new Vector3(axisVec.x / flatDist, 0, axisVec.z / flatDist) : new Vector3(0, 0, -1);
  // Standing at A looking at B: rightNormal = cross(forward, UP)
  const rightNormal = new Vector3().crossVectors(forward, UP).normalize();
  const sideSign = side === 'left' ? -1 : 1;
  const sideNormal = rightNormal.clone().multiplyScalar(sideSign);

  const axis = { from: toTriple(a.anchor), to: toTriple(b.anchor), side };

  if (mode === 'shot-reverse') {
    const shotA = framePair(subjectA, subjectB, { ...options, mode: 'ots', side });
    // Reverse angle swaps foreground/background while keeping the camera on the SAME world hemisphere!
    const shotB = framePair(subjectB, subjectA, { ...options, mode: 'ots', side: side === 'right' ? 'left' : 'right' });
    return { mode: 'shot-reverse', continuity: axis, shotA, shotB };
  }

  const fov = fovFromFocalLength(focalLength, aspect, filmGauge);
  const tanV = Math.tan(MathUtils.degToRad(fov) * 0.5);
  const tanH = tanV * aspect;

  if (mode === 'ots') {
    // Camera sits behind A, offset onto `sideNormal`, aiming past A's shoulder toward B on the opposite third.
    const shoulderOffset = Math.max(0.55, a.radius * 0.95);
    const backOffset = Math.max(1.05, a.radius * 1.45);
    const eye = a.anchor.clone()
      .addScaledVector(forward, -backOffset)
      .addScaledVector(sideNormal, shoulderOffset);
    eye.y = Math.max(minY, lerp(a.anchor.y, b.anchor.y, 0.35) + (ANGLES[angle]?.pitch ?? 0) * 0.015);
    // Aim slightly between B and midpoint so A sits comfortably in the foreground third while B occupies the focal third.
    const look = b.anchor.clone().lerp(a.anchor, 0.12);
    if (avoid?.length) {
      const hit = checkObstacleClearance(b.anchor, eye, avoid);
      if (hit !== null) {
        const pull = eye.clone().sub(b.anchor).normalize();
        eye.copy(b.anchor).addScaledVector(pull, Math.max(0.8, hit - 0.35));
      }
    }
    return {
      mode: 'ots',
      continuity: axis,
      eye: toTriple(eye),
      look: toTriple(look),
      fov: r2(fov),
      focalLength: r2(focalLength),
      roll: 0,
      distance: r3(eye.distanceTo(b.anchor))
    };
  }

  // Default: balanced 'two-shot' placing A and B symmetrically within [margin, 1 - margin].
  const mid = a.center.clone().add(b.center).multiplyScalar(0.5);
  const combinedBox = new Box3(
    new Vector3(Math.min(a.min.x, b.min.x), Math.min(a.min.y, b.min.y), Math.min(a.min.z, b.min.z)),
    new Vector3(Math.max(a.max.x, b.max.x), Math.max(a.max.y, b.max.y), Math.max(a.max.z, b.max.z))
  );
  const azDeg = MathUtils.radToDeg(Math.atan2(sideNormal.x, sideNormal.z));
  const pose = frameShot(combinedBox, {
    scale: 'mws',
    fill: clamp(1 - margin * 2.2, 0.35, 0.72),
    angle,
    composition: 'center',
    azimuth: azDeg,
    focalLength,
    aspect,
    filmGauge,
    minY,
    avoid
  });
  return { mode: 'two-shot', continuity: axis, midpoint: toTriple(mid), ...pose };
}

/**
 * Depth-staged framing for interactive 3D scenes: keeps a tactile foreground control
 * (dial, lever, rail handle) comfortably grabbable in the lower/side foreground while framing
 * a monumental midground/background landmark prominently behind it.
 */
export function frameForegroundHero(foreground, background, options = {}) {
  const {
    side = 'right',
    foregroundFill = 0.18,
    focalLength = 35,
    aspect = 16 / 9,
    filmGauge = 35,
    minY = 0.35,
    eyeElevation = 0.65,
    maxOverlap = 0.15
  } = options;

  const fg = resolveSubject(foreground, 'center');
  const bg = resolveSubject(background, 'center');
  const toBg = bg.center.clone().sub(fg.center);
  const flat = Math.hypot(toBg.x, toBg.z);
  const fwd = flat > 1e-4 ? new Vector3(toBg.x / flat, 0, toBg.z / flat) : new Vector3(0, 0, -1);
  const right = new Vector3().crossVectors(fwd, UP).normalize();
  const sideSign = side === 'left' ? -1 : 1;

  const baseFov = fovFromFocalLength(focalLength, aspect, filmGauge);
  const tanV = Math.tan(MathUtils.degToRad(baseFov) * 0.5);
  const tanH = tanV * Math.max(0.5, aspect);
  const targetFill = clamp(foregroundFill, 0.10, 0.48);
  // Fit foreground height to targetFill AND width to <= 72% of viewport width (prevents wide horizontal beams from retreating 90m!)
  const distV = Math.max(0.35, fg.size.y) / (2 * targetFill * tanV);
  const distH = Math.max(0.5, fg.size.x) / (2 * 0.72 * tanH);
  const baseFgDist = Math.max(1.8, Math.max(distV, distH) + Math.min(fg.size.z, Math.max(fg.size.y, 1.5)) * 0.55);

  const calcOverlap = (a, b) => {
    if (!a?.visible || !b?.visible || !a.bbox || !b.bbox) return 1;
    const ix = Math.max(0, Math.min(a.bbox.maxX, b.bbox.maxX) - Math.max(a.bbox.minX, b.bbox.minX));
    const iy = Math.max(0, Math.min(a.bbox.maxY, b.bbox.maxY) - Math.max(a.bbox.minY, b.bbox.minY));
    const minArea = Math.min(a.fillWidth * a.fillHeight, b.fillWidth * b.fillHeight);
    return minArea > 1e-5 ? (ix * iy) / minArea : 0;
  };
  const clipCount = s => (!s?.clipped ? 4 : (s.clipped.top ? 1 : 0) + (s.clipped.bottom ? 1 : 0) + (s.clipped.left ? 1 : 0) + (s.clipped.right ? 1 : 0));

  let best = null;
  const azCandidates = [8, 16, 26, 36, 46];
  const distMuls = [1.0, 1.15, 1.32];

  for (const distMul of distMuls) {
    const dist = baseFgDist * distMul;
    for (const azDeg of azCandidates) {
      const az = MathUtils.degToRad(azDeg) * sideSign;
      const offsetDir = fwd.clone().multiplyScalar(-Math.cos(az)).addScaledVector(right, Math.sin(az));
      const eye = fg.center.clone().addScaledVector(offsetDir, dist);
      eye.y = Math.max(minY, fg.center.y + eyeElevation);
      const look = bg.center.clone().lerp(fg.center, 0.42);
      look.y = Math.max(fg.center.y, lerp(fg.center.y, bg.center.y, 0.48));

      const candPose = {
        eye: toTriple(eye),
        look: toTriple(look),
        fov: r2(baseFov),
        focalLength: r2(focalLength),
        roll: 0,
        distanceToForeground: r3(eye.distanceTo(fg.center)),
        distanceToBackground: r3(eye.distanceTo(bg.center))
      };
      const check = analyzeFraming(candPose, { foreground, background }, { aspect, minY });
      const fS = check.subjects.foreground, bS = check.subjects.background;
      const overlap = calcOverlap(fS, bS);
      const fgClips = clipCount(fS);
      const bgTopClip = bS?.clipped?.top ? 1 : 0;
      const bgSideClip = (bS?.clipped?.left ? 1 : 0) + (bS?.clipped?.right ? 1 : 0);
      const bothVis = fS.visible && bS.visible;
      const tinyPenalty = Math.max(0, targetFill * 0.55 - (fS.fillHeight || 0)) * 320;
      const score = (bothVis ? 0 : 1000) + fgClips * 140 + bgTopClip * 130 + bgSideClip * 45 + tinyPenalty + Math.max(0, overlap - maxOverlap) * 260 + overlap * 16 + (distMul - 1) * 24 + azDeg * 0.2;
      if (!best || score < best.score) {
        best = { score, pose: candPose, check, overlap };
      }
      if (bothVis && fgClips === 0 && bgTopClip === 0 && bgSideClip === 0 && overlap <= maxOverlap && fS.fillHeight >= targetFill * 0.55) break;
    }
    if (best && best.check.subjects.foreground.visible && best.check.subjects.background.visible &&
        clipCount(best.check.subjects.foreground) === 0 && !best.check.subjects.background.clipped?.top &&
        best.overlap <= maxOverlap && best.check.subjects.foreground.fillHeight >= targetFill * 0.55) {
      break;
    }
  }

  return {
    ...best.pose,
    overlapRatio: r3(best.overlap),
    groundBounds: computeGroundBounds(best.pose, { aspect }),
    foregroundFraming: best.check.subjects.foreground,
    backgroundFraming: best.check.subjects.background,
    ok: best.check.subjects.foreground.visible && best.check.subjects.background.visible && best.overlap <= maxOverlap
  };
}

/**
 * Evaluate exact screen-space framing of named subjects from a camera (or pose object).
 * Works both in live WebGL scenes and headlessly in Node.
 */
export function analyzeFraming(cameraOrPose, subjects, options = {}) {
  const { aspect = 16 / 9, near = 0.08, far = 2000, minY = 0.1, scene = null } = options;
  let cam;
  if (cameraOrPose?.isCamera) {
    cam = cameraOrPose;
    cam.updateMatrixWorld(true);
    cam.updateProjectionMatrix();
  } else {
    cam = new PerspectiveCamera(cameraOrPose.fov ?? 45, aspect, near, far);
    cam.position.fromArray(cameraOrPose.eye);
    cam.lookAt(vec3(cameraOrPose.look));
    if (cameraOrPose.roll) cam.rotateZ(MathUtils.degToRad(cameraOrPose.roll));
    cam.updateMatrixWorld(true);
    cam.updateProjectionMatrix();
  }

  const invWorld = cam.matrixWorldInverse;
  const entries = subjects instanceof Map ? [...subjects.entries()]
    : Array.isArray(subjects) ? subjects.map((s, i) => [s?.name || `subject_${i}`, s])
    : Object.entries(subjects || {});

  const results = {};
  const allIssues = [];
  const corner = new Vector3();
  const eyePos = new Vector3().setFromMatrixPosition(cam.matrixWorld);
  if (eyePos.y < minY) {
    allIssues.push({ subject: null, code: 'underground', message: `Camera eye.y (${r2(eyePos.y)}m) is below minY (${minY}m).` });
  }

  for (const [name, raw] of entries) {
    if (!raw) continue;
    const sub = resolveSubject(raw);
    const { min, max, center, anchor } = sub;

    // Project all 8 bounding box corners + center
    let minX = Infinity, maxX = -Infinity, minY2 = Infinity, maxY2 = -Infinity;
    let inFront = 0;
    for (let ix = 0; ix < 2; ix++) {
      for (let iy = 0; iy < 2; iy++) {
        for (let iz = 0; iz < 2; iz++) {
          corner.set(ix ? max.x : min.x, iy ? max.y : min.y, iz ? max.z : min.z);
          const viewZ = corner.clone().applyMatrix4(invWorld).z;
          if (viewZ < -cam.near) inFront++;
          corner.project(cam);
          const sx = corner.x * 0.5 + 0.5;
          const sy = 0.5 - corner.y * 0.5;
          if (viewZ < 0) {
            if (sx < minX) minX = sx;
            if (sx > maxX) maxX = sx;
            if (sy < minY2) minY2 = sy;
            if (sy > maxY2) maxY2 = sy;
          }
        }
      }
    }

    const centerViewZ = anchor.clone().applyMatrix4(invWorld).z;
    const projC = anchor.clone().project(cam);
    const screenX = projC.x * 0.5 + 0.5;
    const screenY = 0.5 - projC.y * 0.5;
    const behind = inFront === 0 || centerViewZ >= -cam.near;

    const clipped = {
      left: !behind && minX < 0,
      right: !behind && maxX > 1,
      top: !behind && minY2 < 0,
      bottom: !behind && maxY2 > 1
    };
    const visible = !behind && maxX > 0 && minX < 1 && maxY2 > 0 && minY2 < 1;
    const fillWidth = behind ? 0 : Math.max(0, Math.min(1, maxX) - Math.max(0, minX));
    const fillHeight = behind ? 0 : Math.max(0, Math.min(1, maxY2) - Math.max(0, minY2));
    const headroom = behind ? 0 : minY2;
    const dist = eyePos.distanceTo(center);

    let ruleOfThirdsDist = Infinity;
    for (const [tx, ty] of THIRD_POINTS) {
      const d = Math.hypot(screenX - tx, screenY - ty);
      if (d < ruleOfThirdsDist) ruleOfThirdsDist = d;
    }

    // Optional scene occlusion raycast when a Three.js Scene and Object3D subject are supplied
    let occluded = null;
    if (scene?.isScene && raw?.isObject3D && visible) {
      const rayDir = anchor.clone().sub(eyePos);
      const targetDist = rayDir.length();
      if (targetDist > 0.05) {
        const rc = new Raycaster(eyePos, rayDir.multiplyScalar(1 / targetDist), cam.near, targetDist - 0.05);
        const hits = rc.intersectObjects(scene.children, true);
        const blocker = hits.find(h => {
          let o = h.object;
          while (o) { if (o === raw) return false; o = o.parent; }
          return h.object.visible && h.object.material?.transparent !== true;
        });
        occluded = blocker ? (blocker.object.name || blocker.object.type) : false;
      }
    }

    const issues = [];
    if (behind) issues.push('behind-camera');
    else if (!visible) issues.push('offscreen');
    else {
      if (clipped.top) issues.push('clipped-top');
      if (clipped.bottom) issues.push('clipped-bottom');
      if (clipped.left) issues.push('clipped-left');
      if (clipped.right) issues.push('clipped-right');
      if (fillHeight < 0.08 && fillWidth < 0.08) issues.push('too-small');
      if (fillHeight > 0.94 && !clipped.top && !clipped.bottom) issues.push('too-tight');
      if (headroom >= 0 && headroom < 0.04 && fillHeight > 0.25) issues.push('no-headroom');
      if (occluded) issues.push('occluded');
    }

    for (const code of issues) {
      allIssues.push({ subject: name, code, message: `${name}: ${code}` });
    }

    results[name] = {
      visible,
      behind,
      distance: r3(dist),
      screen: { x: r3(screenX), y: r3(screenY) },
      bbox: behind ? null : { minX: r3(minX), maxX: r3(maxX), minY: r3(minY2), maxY: r3(maxY2) },
      fillWidth: r3(fillWidth),
      fillHeight: r3(fillHeight),
      areaPct: r2(fillWidth * fillHeight * 100),
      headroom: r3(headroom),
      ruleOfThirdsDist: r3(ruleOfThirdsDist),
      clipped,
      ...(occluded !== null ? { occluded } : {}),
      issues
    };
  }

  return {
    eye: toTriple(eyePos),
    subjects: results,
    issues: allIssues,
    ok: allIssues.length === 0
  };
}

/**
 * Audit a CameraKey[] timeline for timing, linear/angular speed, 30-degree cut rule,
 * 180-degree continuity axis, floor clearance, and optional subject framing across keyframes.
 */
export function auditTrack(keys, options = {}) {
  const {
    aspect = 16 / 9,
    minY = 0.15,
    maxAngularSpeed = 48, // deg/s comfort ceiling before dizzy/TAA smearing
    maxLinearSpeed = 35,  // m/s
    minCutAngle = 25,     // 30-degree rule threshold (degrees)
    minShotSeconds = 1.2,
    continuity = null,
    subjects = null
  } = options;

  if (!Array.isArray(keys) || !keys.length) throw TypeError('Expected a non-empty array of CameraKey objects');
  const sorted = [...keys].sort((a, b) => a.at - b.at);
  const track = new CameraTrack(sorted);
  const cam = new PerspectiveCamera(45, aspect, 0.08, 4000);
  const duration = sorted[sorted.length - 1].at - sorted[0].at;

  const warnings = [];
  let peakLinearSpeed = 0, peakAngularSpeed = 0;
  let lastSide = continuity?.side ?? null;

  // Check ground clearance, 30-degree rule & 180-degree continuity at each key/cut
  let shotStartAt = sorted[0].at;
  for (let i = 0; i < sorted.length; i++) {
    const k = sorted[i];
    if (k.eye[1] < minY) {
      warnings.push({ code: 'underground-key', at: r2(k.at), message: `Key at ${r2(k.at)}s has eye.y=${r2(k.eye[1])}m below minY (${minY}m).` });
    }
    if (continuity?.from && continuity?.to) {
      const side = continuitySide(k.eye, continuity.from, continuity.to);
      if (side !== 'on-axis') {
        if (lastSide && side !== lastSide) {
          warnings.push({
            code: '180-degree-violation',
            at: r2(k.at),
            message: `Camera crossed the 180-degree line of action at ${r2(k.at)}s (${lastSide} -> ${side}). Keep camera on one side of the axis across cuts.`
          });
        }
        lastSide = side;
      }
    }
    if (i > 0 && k.cut) {
      const prev = sorted[i - 1];
      const shotLen = k.at - shotStartAt;
      if (shotLen > 0 && shotLen < minShotSeconds) {
        warnings.push({ code: 'flash-cut', at: r2(k.at), message: `Shot ending at ${r2(k.at)}s lasts only ${r2(shotLen)}s (< ${minShotSeconds}s).` });
      }
      shotStartAt = k.at;
      // 30-degree rule: compare angle around look target before and after the cut
      const v1 = vec3(prev.eye).sub(vec3(prev.look));
      const v2 = vec3(k.eye).sub(vec3(k.look));
      if (v1.lengthSq() > 1e-4 && v2.lengthSq() > 1e-4) {
        const angleDiff = MathUtils.radToDeg(v1.angleTo(v2));
        const fovDiff = Math.abs((k.fov ?? 45) - (prev.fov ?? 45));
        const distRatio = Math.max(v1.length(), v2.length()) / Math.max(0.01, Math.min(v1.length(), v2.length()));
        if (angleDiff < minCutAngle && fovDiff < 12 && distRatio < 1.35) {
          warnings.push({
            code: '30-degree-jump-cut',
            at: r2(k.at),
            message: `Hard cut at ${r2(k.at)}s shifts angle by only ${r2(angleDiff)} deg with similar scale (jump cut). Shift angle >= 30 deg or change shot scale.`
          });
        }
      }
    }
  }

  // Sample continuous segments for peak linear & angular velocities
  const samples = Math.min(180, Math.max(12, Math.ceil(duration * 6)));
  const prevPos = new Vector3(), curPos = new Vector3();
  const prevFwd = new Vector3(), curFwd = new Vector3();
  for (let i = 0; i <= samples; i++) {
    const t = sorted[0].at + (duration * i) / samples;
    track.sample(cam, t);
    curPos.copy(cam.position);
    cam.getWorldDirection(curFwd);
    if (i > 0) {
      const tPrev = sorted[0].at + (duration * (i - 1)) / samples;
      const dt = t - tPrev;
      if (dt > 1e-4 && !track.cutBetween(tPrev, t)) {
        const lin = curPos.distanceTo(prevPos) / dt;
        const ang = MathUtils.radToDeg(prevFwd.angleTo(curFwd)) / dt;
        if (lin > peakLinearSpeed) peakLinearSpeed = lin;
        if (ang > peakAngularSpeed) peakAngularSpeed = ang;
      }
    }
    prevPos.copy(curPos);
    prevFwd.copy(curFwd);
  }
  if (peakAngularSpeed > maxAngularSpeed) {
    warnings.push({
      code: 'fast-pan',
      message: `Peak camera rotation speed is ${r2(peakAngularSpeed)} deg/s (> ${maxAngularSpeed} deg/s). Lengthen duration or reduce arc to prevent motion sickness / TAA smearing.`
    });
  }
  if (peakLinearSpeed > maxLinearSpeed) {
    warnings.push({
      code: 'fast-travel',
      message: `Peak camera translation speed is ${r2(peakLinearSpeed)} m/s (> ${maxLinearSpeed} m/s). Consider TravelLens or a longer move duration.`
    });
  }

  // Optional subject framing audit at key timestamps
  let framingSamples;
  if (subjects) {
    framingSamples = [];
    const uniqueTimes = [...new Set(sorted.map(k => k.at))];
    for (const t of uniqueTimes) {
      track.sample(cam, t);
      const fr = analyzeFraming(cam, subjects, { aspect, minY });
      framingSamples.push({ at: r2(t), ok: fr.ok, issues: fr.issues, subjects: fr.subjects });
      for (const iss of fr.issues) {
        warnings.push({ code: 'framing-' + iss.code, at: r2(t), message: `At ${r2(t)}s: ${iss.message}` });
      }
    }
  }

  return {
    duration: r3(duration),
    keyCount: sorted.length,
    cuts: sorted.filter(k => k.cut).length,
    peakLinearSpeed: r2(peakLinearSpeed),
    peakAngularSpeed: r2(peakAngularSpeed),
    ...(framingSamples ? { framingSamples } : {}),
    warnings,
    ok: warnings.length === 0
  };
}

/**
 * Compile a semantic shot list (path + timing + framing + continuity) into CameraKey[] + CameraTrack + audit.
 */
export function choreograph(plan) {
  if (!plan || !Array.isArray(plan.shots) || !plan.shots.length) {
    throw TypeError('choreograph() expects { shots: [...] }');
  }
  const aspect = plan.aspect ?? 16 / 9;
  const filmGauge = plan.filmGauge ?? 35;
  const minY = plan.minY ?? 0.25;
  const continuity = plan.continuity ?? null;
  const avoid = plan.avoid ?? null;

  const keys = [];
  const resolvedShots = [];
  let cursor = 0;

  for (let i = 0; i < plan.shots.length; i++) {
    const s = plan.shots[i];
    const at = s.at ?? cursor;
    const duration = s.duration ?? 4;
    if (!(Number.isFinite(at) && Number.isFinite(duration) && duration >= 0)) {
      throw RangeError(`Invalid shot timing on shot[${i}]`);
    }
    const end = at + duration;
    cursor = end;

    const cut = s.cut ?? (i > 0);
    const move = typeof s.move === 'string' ? { type: s.move } : (s.move ?? { type: 'static' });
    const moveType = move.type ?? 'static';
    const ease = move.ease ?? (moveType === 'orbit' ? 'linear' : 'smooth');
    const curve = move.curve ?? (moveType === 'orbit' ? 'paced' : 'linear');

    const baseOpts = {
      scale: s.scale ?? 'ms',
      fill: s.fill,
      angle: s.angle ?? 'eye-level',
      composition: s.composition ?? 'center',
      screen: s.screen,
      facing: s.facing,
      azimuth: s.azimuth ?? 0,
      pitch: s.pitch,
      roll: s.roll,
      fov: s.fov,
      focalLength: s.focalLength,
      aspect,
      filmGauge,
      anchor: s.anchor ?? 'center',
      minY: s.minY ?? minY,
      avoid: s.avoid ?? avoid,
      continuity: s.continuity ?? continuity
    };

    const isDualFgBg = !!(s.foreground && s.background);
    const primarySubject = s.subject ?? s.foreground ?? s.background;
    const startPose = isDualFgBg
      ? frameForegroundHero(s.foreground, s.background, {
          side: s.side ?? 'right',
          foregroundFill: s.foregroundFill ?? 0.18,
          focalLength: s.focalLength ?? 35,
          aspect, filmGauge, minY: s.minY ?? minY,
          eyeElevation: s.eyeElevation ?? 0.35
        })
      : frameShot(primarySubject, baseOpts);
    const shotKeys = [];
    const pushKey = (t, pose, extra = {}) => {
      shotKeys.push({
        at: r3(t),
        eye: pose.eye,
        look: pose.look,
        fov: pose.fov,
        ...(pose.roll ? { roll: pose.roll } : {}),
        ...extra
      });
    };

    if (duration === 0 || moveType === 'static') {
      pushKey(at, startPose, { ...(cut ? { cut: true } : {}), ease });
      if (duration > 0) pushKey(end, startPose, { ease });
    } else if (isDualFgBg && (moveType === 'push-in' || moveType === 'dolly-in' || moveType === 'pull-out' || moveType === 'dolly-out')) {
      const factor = move.factor ?? ((moveType === 'push-in' || moveType === 'dolly-in') ? 1.28 : 0.78);
      const endPose = frameForegroundHero(s.foreground, s.background, {
        side: s.side ?? 'right',
        foregroundFill: clamp((s.foregroundFill ?? 0.18) * factor, 0.08, 0.45),
        focalLength: s.focalLength ?? 35,
        aspect, filmGauge, minY: s.minY ?? minY,
        eyeElevation: s.eyeElevation ?? 0.35
      });
      pushKey(at, startPose, { ...(cut ? { cut: true } : {}), ease, curve });
      pushKey(end, endPose, { ease });
    } else if (moveType === 'push-in' || moveType === 'dolly-in' || moveType === 'pull-out' || moveType === 'dolly-out') {
      const defaultFactor = (moveType === 'push-in' || moveType === 'dolly-in') ? 1.35 : 0.72;
      const endOpts = {
        ...baseOpts,
        ...(move.toScale ? { scale: move.toScale, fill: undefined } : { fill: (baseOpts.fill ?? SHOT_SCALES[baseOpts.scale]?.fill ?? 0.65) * (move.factor ?? defaultFactor) }),
        ...(move.toComposition ? { composition: move.toComposition } : {}),
        ...(move.toAngle ? { angle: move.toAngle } : {})
      };
      const endPose = frameShot(move.toSubject ?? primarySubject, endOpts);
      pushKey(at, startPose, { ...(cut ? { cut: true } : {}), ease, curve });
      pushKey(end, endPose, { ease });
    } else if (moveType === 'orbit' || moveType === 'arc') {
      const deg = move.degrees ?? 45;
      const steps = Math.max(2, Math.ceil(Math.abs(deg) / 22));
      const endPitch = move.toPitch ?? startPose.pitch ?? 0;
      for (let k = 0; k <= steps; k++) {
        const u = k / steps;
        const p = frameShot(primarySubject, {
          ...baseOpts,
          azimuth: (startPose.azimuth ?? 0) + deg * u,
          pitch: lerp(startPose.pitch ?? 0, endPitch, u)
        });
        pushKey(at + duration * u, p, {
          ...(k === 0 && cut ? { cut: true } : {}),
          curve: 'paced',
          ease: k === 0 ? ease : 'linear'
        });
      }
    } else if (moveType === 'truck' || moveType === 'track') {
      const dist = move.distance ?? 2.5;
      const { right } = cameraBasis(startPose.azimuth ?? 0, startPose.pitch ?? 0);
      const shift = right.multiplyScalar(dist);
      const endEye = vec3(startPose.eye).add(shift);
      const endLook = move.lockSubject ? vec3(startPose.look) : vec3(startPose.look).add(shift);
      pushKey(at, startPose, { ...(cut ? { cut: true } : {}), ease, curve });
      pushKey(end, { ...startPose, eye: toTriple(endEye), look: toTriple(endLook) }, { ease });
    } else if (moveType === 'crane-up' || moveType === 'crane-down') {
      const dirSign = moveType === 'crane-up' ? 1 : -1;
      const deltaPitch = (move.degrees ?? 20) * dirSign;
      const endPose = frameShot(primarySubject, {
        ...baseOpts,
        pitch: clamp((startPose.pitch ?? 0) + deltaPitch, -65, 72),
        ...(move.toScale ? { scale: move.toScale } : {})
      });
      pushKey(at, startPose, { ...(cut ? { cut: true } : {}), ease, curve });
      pushKey(end, endPose, { ease });
    } else if (moveType === 'dolly-zoom' || moveType === 'vertigo') {
      const f0 = move.fromFocalLength ?? startPose.focalLength;
      const f1 = move.toFocalLength ?? (f0 < 50 ? 85 : 28);
      const steps = 6;
      for (let k = 0; k <= steps; k++) {
        const u = k / steps;
        const fl = lerp(f0, f1, u);
        // Keeping fillHeight constant while sweeping focalLength automatically solves exact vertigo distance!
        const p = frameShot(primarySubject, { ...baseOpts, focalLength: fl, fov: undefined });
        pushKey(at + duration * u, p, {
          ...(k === 0 && cut ? { cut: true } : {}),
          curve: 'linear',
          ease: 'linear'
        });
      }
    } else if (moveType === 'reveal') {
      const offsetDist = move.offset ?? 3.5;
      const { right } = cameraBasis(startPose.azimuth ?? 0, startPose.pitch ?? 0);
      const preEye = vec3(startPose.eye).addScaledVector(right, -offsetDist);
      if (preEye.y < minY) preEye.y = minY;
      pushKey(at, { ...startPose, eye: toTriple(preEye) }, { ...(cut ? { cut: true } : {}), ease, curve });
      pushKey(end, startPose, { ease });
    } else if (moveType === 'pan') {
      const targetEnd = resolveSubject(move.to ?? primarySubject, baseOpts.anchor);
      pushKey(at, startPose, { ...(cut ? { cut: true } : {}), ease });
      pushKey(end, { ...startPose, look: toTriple(targetEnd.anchor) }, { ease });
    } else {
      throw RangeError(`Unknown move type "${moveType}". Allowed: ${MOVES.join(', ')}`);
    }

    const continuousFromPrev = i > 0 && !cut && keys.length > 0 && Math.abs(keys[keys.length - 1].at - at) < 1e-4;
    if (continuousFromPrev && shotKeys.length > 1) {
      // Smoothly continue from previous shot's ending pose instead of jumping at the exact same timestamp.
      shotKeys.shift();
    } else if (continuousFromPrev && shotKeys.length === 1 && duration > 0) {
      shotKeys[0].at = r3(end);
    }

    keys.push(...shotKeys);
    const firstKey = continuousFromPrev ? keys[keys.length - shotKeys.length - 1] : shotKeys[0];
    const lastKey = shotKeys[shotKeys.length - 1];
    const startFraming = analyzeFraming(firstKey, { subject: primarySubject }, { aspect, minY: s.minY ?? minY });
    const endSubject = (moveType === 'push-in' || moveType === 'dolly-in' || moveType === 'pull-out' || moveType === 'dolly-out')
      ? (move.toSubject ?? primarySubject)
      : moveType === 'pan' ? (move.to ?? primarySubject) : primarySubject;
    const finishFraming = analyzeFraming(lastKey, { subject: endSubject }, { aspect, minY: s.minY ?? minY });

    resolvedShots.push({
      id: s.id ?? `shot_${i + 1}`,
      at: r3(at),
      end: r3(end),
      duration: r3(duration),
      move: moveType,
      cut,
      start: firstKey,
      finish: lastKey,
      groundBounds: {
        start: computeGroundBounds(firstKey, { aspect }),
        finish: computeGroundBounds(lastKey, { aspect })
      },
      framing: {
        start: startFraming.subjects.subject,
        finish: finishFraming.subjects.subject
      }
    });
  }

  const track = new CameraTrack(keys);
  const audit = auditTrack(keys, { aspect, minY, continuity, subjects: plan.subjects ?? null });
  if (!plan.subjects) {
    // Check each shot's own target framing at start and finish (avoids false offscreen flags across multi-subject cuts)
    for (const sh of resolvedShots) {
      for (const [phase, fr] of [['start', sh.framing.start], ['finish', sh.framing.finish]]) {
        if (!fr?.issues?.length) continue;
        // A reveal intentionally starts offset before landing on the subject at finish
        if (sh.move === 'reveal' && phase === 'start') continue;
        for (const code of fr.issues) {
          audit.warnings.push({
            code: 'framing-' + code,
            at: phase === 'start' ? sh.at : sh.end,
            message: `${sh.id} (${phase} at ${phase === 'start' ? sh.at : sh.end}s): ${code}`
          });
        }
      }
    }
    audit.ok = audit.warnings.length === 0;
  }

  return { keys, track, shots: resolvedShots, audit };
}

/**
 * Cinemachine-inspired live framing controller with Rule-of-Thirds Screen X/Y,
 * Dead Zone (no camera jitter), Soft Zone (damped tracking), Hard Limits, and Look-Ahead lead room.
 */
export class FramingRig {
  constructor({
    distance = 8,
    azimuth = 0,
    pitch = 14,
    composition = 'center',
    screen,
    deadZone = [0.10, 0.10],
    softZone = [0.32, 0.28],
    damping = [5.0, 4.0],
    lookAhead = 0.35,
    minY = 0.35
  } = {}) {
    this.distance = distance;
    this.azimuth = azimuth;
    this.pitch = pitch;
    const [sx, sy] = screen ?? (COMPOSITIONS[composition] ?? COMPOSITIONS.center);
    this.screenX = sx;
    this.screenY = sy;
    this.deadZone = [...deadZone];
    this.softZone = [...softZone];
    this.damping = [...damping];
    this.lookAhead = lookAhead;
    this.minY = minY;
    this.look = new Vector3();
    this.eye = new Vector3();
    this._initialized = false;
    this._tmpTarget = new Vector3();
    this._tmpDesired = new Vector3();
  }

  sync(camera, targetPos) {
    const t = vec3(targetPos);
    this.look.copy(t);
    if (camera) this.eye.copy(camera.position);
    this._initialized = true;
    return this;
  }

  update(camera, targetPos, dt = 1 / 60, velocity = null) {
    const target = this._tmpTarget.copy(vec3(targetPos));
    if (velocity) target.addScaledVector(vec3(velocity), this.lookAhead);

    const aspect = camera?.aspect || 16 / 9;
    const fov = camera?.fov || 45;
    const tanV = Math.tan(MathUtils.degToRad(fov) * 0.5);
    const tanH = tanV * aspect;
    const { dir, right, camUp } = cameraBasis(this.azimuth, this.pitch);

    const ndcX = this.screenX * 2 - 1;
    const ndcY = 1 - this.screenY * 2;
    const desiredLook = this._tmpDesired.copy(target)
      .addScaledVector(right, -ndcX * this.distance * tanH)
      .addScaledVector(camUp, -ndcY * this.distance * tanV);

    if (!this._initialized || dt <= 0) {
      this.look.copy(desiredLook);
      this._initialized = true;
    } else {
      // Measure screen-space error in right/up axes against Dead Zone & Soft Zone
      const delta = desiredLook.clone().sub(this.look);
      const errX = delta.dot(right) / (2 * this.distance * tanH);
      const errY = delta.dot(camUp) / (2 * this.distance * tanV);
      const errZ = delta.dot(dir);

      const moveAxis = (err, dead, soft, damp) => {
        const abs = Math.abs(err);
        if (abs <= dead * 0.5) return 0; // inside Dead Zone: zero movement
        const sign = Math.sign(err);
        const excess = abs - dead * 0.5;
        if (abs >= soft * 0.5) {
          // Hard outer edge: pull immediately back inside Soft Zone
          return sign * (abs - soft * 0.5 + (soft - dead) * 0.5 * (1 - Math.exp(-damp * dt)));
        }
        return sign * excess * (1 - Math.exp(-damp * dt));
      };

      const stepX = moveAxis(errX, this.deadZone[0], this.softZone[0], this.damping[0]) * 2 * this.distance * tanH;
      const stepY = moveAxis(errY, this.deadZone[1], this.softZone[1], this.damping[1]) * 2 * this.distance * tanV;
      const stepZ = errZ * (1 - Math.exp(-this.damping[0] * dt));

      this.look
        .addScaledVector(right, stepX)
        .addScaledVector(camUp, stepY)
        .addScaledVector(dir, stepZ);
    }

    this.eye.copy(this.look).addScaledVector(dir, this.distance);
    if (this.eye.y < this.minY) this.eye.y = this.minY;

    if (camera) {
      camera.position.copy(this.eye);
      camera.lookAt(this.look);
    }
    return camera;
  }
}

/**
 * Solve a gimbal-lock-free curved-space camera pose following a WorldWarp surface
 * (supports 'follow', 'over-the-top' tilting past the zenith upside-down, and 'stay-level').
 * Apply the returned { eye, look, up, fov } via applyCameraPose(camera, pose).
 */
export function solveWarpCamera({
  warp,
  anchor = [0, 0, -10],
  back = 10,
  height = 2.8,
  lookAhead = 12,
  lookHeight = 1.6,
  fov = 45,
  mode = 'over-the-top'
} = {}) {
  const a = vec3(anchor);
  const sample = pt => (warp && typeof warp.point === 'function' ? warp.point(pt) : vec3(pt));

  if (mode === 'stay-level') {
    const target = sample([a.x, a.y + lookHeight, a.z]);
    const eye = new Vector3(a.x, Math.max(0.4, height), a.z + back);
    return { eye: toTriple(eye), look: toTriple(target), up: [0, 1, 0], fov: r2(fov) };
  }

  // Compute exact surface tangent & bent normal at the anchor via finite differences
  const eps = 0.25;
  const pCenter = sample(a);
  const pFwd = sample([a.x, a.y, a.z - eps]);
  const pUp = sample([a.x, a.y + eps, a.z]);
  const tangent = pFwd.clone().sub(pCenter);
  if (tangent.lengthSq() < 1e-6) tangent.set(0, 0, -1); else tangent.normalize();
  const surfUp = pUp.clone().sub(pCenter);
  if (surfUp.lengthSq() < 1e-6) surfUp.set(0, 1, 0); else surfUp.normalize();

  if (mode === 'over-the-top') {
    // Camera stays on flat ground or slight vantage and tilts smoothly through the zenith to follow overhead targets without flipping!
    const eye = sample([a.x, height, a.z + back]);
    const target = sample([a.x, a.y + lookHeight, a.z - Math.max(0, lookAhead * 0.25)]);
    const dir = target.clone().sub(eye).normalize();
    // Construct a continuous roll-free right/up basis (X stays horizontal right!) so pitching past +90 deg smoothly goes upside down!
    const right = new Vector3(1, 0, 0);
    const up = new Vector3().crossVectors(right, dir);
    if (up.lengthSq() < 1e-6) up.set(0, 1, 0); else up.normalize();
    return { eye: toTriple(eye), look: toTriple(target), up: toTriple(up), fov: r2(fov) };
  }

  // 'follow' / 'walk-the-curl': camera rides along the curved surface keeping local surfUp aligned
  const eye = sample([a.x, a.y + height, a.z + back]);
  const target = sample([a.x, a.y + lookHeight, a.z - lookAhead]);
  const eyeBase = sample([a.x, a.y, a.z + back]);
  const eyeUp = sample([a.x, a.y + eps, a.z + back]).sub(eyeBase);
  if (eyeUp.lengthSq() < 1e-6) eyeUp.copy(surfUp); else eyeUp.normalize();
  return { eye: toTriple(eye), look: toTriple(target), up: toTriple(eyeUp), fov: r2(fov) };
}

/**
 * Apply any pose ({ eye, look, up?, fov? }) cleanly to a Three.js PerspectiveCamera
 * (sets camera.up BEFORE lookAt so over-the-top / upside-down WorldWarp poses never gimbal-flip).
 */
export function applyCameraPose(camera, pose) {
  if (!camera || !pose) return camera;
  if (pose.up) camera.up.fromArray(pose.up);
  else camera.up.set(0, 1, 0);
  const eye = pose.eye ?? pose.position;
  const look = pose.look ?? pose.target;
  if (eye) camera.position.fromArray(Array.isArray(eye) ? eye : [eye.x, eye.y, eye.z]);
  if (look) {
    const lx = Array.isArray(look) ? look[0] : look.x;
    const ly = Array.isArray(look) ? look[1] : look.y;
    const lz = Array.isArray(look) ? look[2] : look.z;
    camera.lookAt(lx, ly, lz);
  }
  if (Number.isFinite(pose.fov) && camera.fov !== pose.fov) {
    camera.fov = pose.fov;
    camera.updateProjectionMatrix?.();
  }
  return camera;
}

/**
 * Solve a single continuous huge scale-jump camera move (e.g. eye-level 2m -> 380m aerial top-down reveal)
 * that keeps the subject continuously framed with exponential altitude easing and zero gimbal flip.
 */
export function solveRevealShot({
  from = null,
  subject,
  height = null,
  duration = 6,
  startAt = 0,
  endPitch = 80,
  azimuth = 0,
  fov = null,
  startFov = null,
  endFov = 46,
  aspect = 16 / 9,
  steps = 10,
  orbitDegrees = 0,
  fill = 0.72,
  ease = 'smoother',
  minY = 0.35
} = {}) {
  if (!subject) throw TypeError('solveRevealShot requires a subject (Mesh, Box3, or { center, size }).');
  const sub = resolveSubject(subject, 'center');
  const clampedPitch = clamp(endPitch, 18, 84);
  const endAz = azimuth + orbitDegrees;
  const endPose = frameShot(subject, {
    fill,
    pitch: clampedPitch,
    azimuth: endAz,
    fov: fov ?? endFov,
    aspect,
    minY
  });
  const endEye = vec3(endPose.eye);
  const endLook = vec3(endPose.look);
  if (Number.isFinite(height) && height > 0) {
    const desiredY = sub.center.y + height;
    if (endEye.y < desiredY) {
      const dir = endEye.clone().sub(endLook).normalize();
      const extraDist = (desiredY - endLook.y) / Math.max(0.15, dir.y);
      endEye.copy(endLook).addScaledVector(dir, extraDist);
    }
  }

  let startEye, startLook, sFov;
  if (from?.isCamera) {
    startEye = from.position.clone();
    const fwd = new Vector3();
    from.getWorldDirection(fwd);
    startLook = startEye.clone().addScaledVector(fwd, 12);
    sFov = from.fov ?? startFov ?? fov ?? 42;
  } else if (from?.eye && from?.look) {
    startEye = vec3(from.eye);
    startLook = vec3(from.look);
    sFov = from.fov ?? startFov ?? fov ?? 42;
  } else {
    const startPose = frameShot(from ?? subject, {
      scale: 'mws',
      angle: 'eye-level',
      azimuth,
      fov: startFov ?? fov ?? 42,
      aspect,
      minY
    });
    startEye = vec3(startPose.eye);
    startLook = vec3(startPose.look);
    sFov = startPose.fov;
  }

  const n = Math.max(3, Math.round(steps));
  const keys = [];
  const startHoriz = new Vector3(startEye.x - sub.center.x, 0, startEye.z - sub.center.z);
  const endHoriz = new Vector3(endEye.x - sub.center.x, 0, endEye.z - sub.center.z);
  const startRad = startHoriz.length();
  const endRad = endHoriz.length();
  const startAng = Math.atan2(startHoriz.x, startHoriz.z);
  let endAng = Math.atan2(endHoriz.x, endHoriz.z);
  if (Math.abs(orbitDegrees) > 1e-3) {
    endAng = startAng + MathUtils.degToRad(orbitDegrees);
  } else {
    let diff = endAng - startAng;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;
    endAng = startAng + diff;
  }

  for (let k = 0; k <= n; k++) {
    const u = k / n;
    const smoothU = u * u * (3 - 2 * u);
    const altU = Math.pow(u, 1.85);
    const lookU = Math.pow(u, 1.15);
    const rad = lerp(startRad, endRad, smoothU);
    const ang = lerp(startAng, endAng, smoothU);
    const ex = Math.abs(orbitDegrees) > 1e-3
      ? sub.center.x + Math.sin(ang) * rad
      : lerp(startEye.x, endEye.x, smoothU);
    const ez = Math.abs(orbitDegrees) > 1e-3
      ? sub.center.z + Math.cos(ang) * rad
      : lerp(startEye.z, endEye.z, smoothU);
    const ey = Math.max(minY, lerp(startEye.y, endEye.y, altU));
    const lx = lerp(startLook.x, endLook.x, lookU);
    const ly = lerp(startLook.y, endLook.y, lookU);
    const lz = lerp(startLook.z, endLook.z, lookU);
    const keyFov = lerp(sFov, endPose.fov, smoothU);
    keys.push({
      at: r3(startAt + duration * u),
      eye: [r3(ex), r3(ey), r3(ez)],
      look: [r3(lx), r3(ly), r3(lz)],
      fov: r2(keyFov),
      curve: 'linear',
      ease: k === 0 ? ease : 'linear'
    });
  }

  const track = new CameraTrack(keys);
  const totalDist = startEye.distanceTo(endEye);
  const audit = auditTrack(keys, {
    aspect,
    minY,
    maxLinearSpeed: Math.max(45, (totalDist / Math.max(duration, 0.5)) * 3.2),
    maxAngularSpeed: 65
  });
  return {
    keys,
    track,
    start: keys[0],
    finish: keys[keys.length - 1],
    groundBounds: {
      start: computeGroundBounds(keys[0], { aspect, maxRange: Math.max(250, sub.radius * 3) }),
      finish: computeGroundBounds(keys[keys.length - 1], { aspect, maxRange: Math.max(400, endEye.y * 3) })
    },
    audit
  };
}

/**
 * Compute live combined world bounds for any dynamic array or Group of user-created / folded 3D objects,
 * and analytically frame (or solve a continuous aerial reveal shot for) the entire sculpture with zero cropping!
 */
export function frameLiveBounds(objects, {
  from = null,
  margin = 1.2,
  pitch = 62,
  azimuth = 24,
  fov = 44,
  aspect = 16 / 9,
  duration = 5,
  orbitDegrees = 12,
  minY = 0.5
} = {}) {
  const list = Array.isArray(objects) ? objects : objects ? [objects] : [];
  const box = new Box3();
  const tmp = new Box3();
  for (const obj of list) {
    if (!obj) continue;
    if (obj.isObject3D) {
      obj.updateWorldMatrix(true, true);
      tmp.setFromObject(obj);
      if (!tmp.isEmpty()) box.union(tmp);
    } else {
      const sub = resolveSubject(obj);
      box.expandByPoint(sub.min);
      box.expandByPoint(sub.max);
    }
  }
  if (box.isEmpty()) {
    box.set(new Vector3(-3, 0, -3), new Vector3(3, 3, 3));
  }
  const center = box.getCenter(new Vector3());
  const rawSize = box.getSize(new Vector3());
  const pad = Math.max(1.0, margin);
  const size = new Vector3(
    Math.max(1.5, rawSize.x * pad),
    Math.max(1.0, rawSize.y * pad),
    Math.max(1.5, rawSize.z * pad)
  );
  const subject = { center: toTriple(center), size: toTriple(size) };
  const pose = frameShot(subject, {
    fill: 0.72,
    pitch: clamp(pitch, -65, 84),
    azimuth,
    fov,
    aspect,
    minY
  });
  const reveal = from
    ? solveRevealShot({ from, subject, duration, endPitch: clamp(pitch, 20, 84), azimuth, endFov: fov, aspect, orbitDegrees, minY })
    : null;
  return {
    bounds: [toTriple(box.min), toTriple(box.max)],
    center: toTriple(center),
    size: toTriple(rawSize),
    pose,
    ...(reveal ? { reveal } : {})
  };
}

/**
 * Stand at a FIXED human viewpoint `eye` (e.g. [0, 1.7, 12]) and analytically solve `look`, `fov`,
 * `focalLength` and `groundBounds` to feel the towering awe of a colossal subject without retreating 300m away!
 */
export function standAt({
  eye = [0, 1.7, 12],
  subject,
  dominance = 0.72,
  anchor = 'center',
  minFov = 28,
  maxFov = 72,
  aspect = 16 / 9,
  filmGauge = 35
} = {}) {
  if (!subject) throw TypeError('standAt requires a subject (Object3D, Box3, or { center, size })');
  const eyeV = vec3(eye);
  const sub = resolveSubject(subject, anchor);
  const lookV = sub.anchor.clone();
  const toSub = lookV.clone().sub(eyeV);
  const dist = Math.max(0.5, toSub.length());
  const fwd = toSub.clone().multiplyScalar(1 / dist);
  const upRef = Math.abs(fwd.y) > 0.995 ? ALT_UP : UP;
  const right = new Vector3().crossVectors(fwd, upRef).normalize();
  const camUp = new Vector3().crossVectors(right, fwd).normalize();

  const extU = Math.abs(camUp.x) * sub.size.x + Math.abs(camUp.y) * sub.size.y + Math.abs(camUp.z) * sub.size.z;
  const extR = Math.abs(right.x) * sub.size.x + Math.abs(right.y) * sub.size.y + Math.abs(right.z) * sub.size.z;
  const dom = clamp(dominance, 0.25, 0.96);
  const neededFovV = MathUtils.radToDeg(2 * Math.atan((extU * 0.5) / (dist * dom)));
  const neededFovH = MathUtils.radToDeg(2 * Math.atan(((extR * 0.5) / (dist * dom)) / Math.max(0.5, aspect)));
  const fov = clamp(Math.max(neededFovV, neededFovH), minFov, maxFov);
  const focalLength = focalLengthFromFov(fov, aspect, filmGauge);

  const pose = {
    eye: toTriple(eyeV),
    look: toTriple(lookV),
    fov: r2(fov),
    focalLength: r2(focalLength),
    roll: 0,
    distance: r3(dist)
  };
  pose.groundBounds = computeGroundBounds(pose, { aspect });
  const check = analyzeFraming(pose, { subject }, { aspect, minY: 0 });
  return { ...pose, framing: check.subjects.subject };
}

function easeStory(u, mode = 'smooth') {
  const t = clamp(u, 0, 1);
  if (mode === 'hold') return 0;
  if (mode === 'linear') return t;
  if (mode === 'smoother' || mode === 'cinema') return t * t * t * (t * (t * 6 - 15) + 10);
  return t * t * (3 - 2 * t);
}

/**
 * Progress-driven (0..1), reversible, scrub-safe & WorldWarp-aware cinematic camera story choreographer.
 * Declares semantic beats (`pose`, `standAt`, `frame`, `walkPast`, `turnToFind`, `lookUpAlong`, `overShoulder`)
 * plus a 1-line `.punchIn(fovDelta)` impact push for detent hits or dramatic reveals!
 */
export function storyTrack(camera, beats = [], { warp = null, aspect = 16 / 9 } = {}) {
  if (!Array.isArray(beats) || !beats.length) {
    throw TypeError('storyTrack(camera, beats) requires a non-empty beats array');
  }
  const sorted = [...beats].sort((a, b) => (a.at ?? 0) - (b.at ?? 0));
  let punchOffset = 0;
  let punchDecay = 6;

  function resolveBeatPose(b, prevPose) {
    const baseEye = prevPose?.eye ?? [0, 1.7, 12];
    const baseLook = prevPose?.look ?? [0, 1.7, 0];
    const baseFov = prevPose?.fov ?? (camera?.fov || 42);
    const baseUp = prevPose?.up ?? [0, 1, 0];

    if (typeof b.solve === 'function') {
      const p = b.solve(prevPose);
      return { eye: [...(p.eye ?? baseEye)], look: [...(p.look ?? baseLook)], up: [...(p.up ?? baseUp)], fov: p.fov ?? baseFov };
    }
    if (b.pose) {
      return { eye: [...(b.pose.eye ?? baseEye)], look: [...(b.pose.look ?? baseLook)], up: [...(b.pose.up ?? baseUp)], fov: b.pose.fov ?? baseFov };
    }
    if (b.standAt) {
      const p = standAt({ aspect, ...b.standAt });
      return { eye: [...p.eye], look: [...p.look], up: [0, 1, 0], fov: p.fov };
    }
    if (b.frame) {
      const p = frameShot(b.frame, { scale: b.scale ?? 'mws', angle: b.angle ?? 'eye-level', composition: b.composition ?? 'center', azimuth: b.azimuth ?? 0, aspect });
      return { eye: [...p.eye], look: [...p.look], up: [0, 1, 0], fov: b.fov ?? p.fov };
    }
    if (b.overShoulder && Array.isArray(b.overShoulder) && b.overShoulder.length >= 2) {
      const p = framePair(b.overShoulder[0], b.overShoulder[1], { mode: 'ots', side: b.side ?? 'right', aspect });
      return { eye: [...p.eye], look: [...p.look], up: [0, 1, 0], fov: b.fov ?? p.fov };
    }
    if (b.walkPast) {
      const sub = resolveSubject(b.walkPast);
      const off = b.offset ?? [-3.5, 0, -8];
      const eyeY = b.eyeHeight ?? baseEye[1];
      const eye = [sub.center.x + off[0], eyeY + (off[1] ?? 0), sub.center.z + off[2]];
      const look = b.look ? [...b.look] : [sub.center.x, Math.max(eyeY, sub.center.y), sub.center.z];
      return { eye, look, up: [0, 1, 0], fov: b.fov ?? baseFov };
    }
    if (b.turnToFind) {
      const sub = resolveSubject(b.turnToFind);
      const eye = b.eye ? [...b.eye] : [...baseEye];
      const targetPt = (b.warp ?? warp)?.point ? (b.warp ?? warp).point(sub.anchor) : sub.anchor;
      return { eye, look: [targetPt.x, targetPt.y, targetPt.z], up: [0, 1, 0], fov: b.fov ?? baseFov };
    }
    if (b.lookUpAlong) {
      const w = b.lookUpAlong?.point ? b.lookUpAlong : warp;
      const eye = b.eye ? [...b.eye] : [...baseEye];
      const pitch = Number.isFinite(b.pitch) ? b.pitch : 0.42;
      const dist = b.distance ?? 24;
      const ahead = [eye[0], eye[1] + Math.sin(pitch) * dist, eye[2] - Math.cos(pitch) * dist];
      const pt = w?.point ? w.point(ahead) : new Vector3(...ahead);
      return { eye, look: [pt.x, Math.max(pt.y, eye[1] + Math.sin(pitch) * dist * 0.7), pt.z], up: [0, 1, 0], fov: b.fov ?? Math.min(68, baseFov + 8) };
    }
    return {
      eye: b.eye ? [...b.eye] : [...baseEye],
      look: b.look ? [...b.look] : [...baseLook],
      up: b.up ? [...b.up] : [...baseUp],
      fov: b.fov ?? baseFov
    };
  }

  function poseAt(progress = 0) {
    const p = clamp(Number(progress) || 0, 0, 1);
    const resolved = [];
    let prev = null;
    for (const b of sorted) {
      prev = resolveBeatPose(b, prev);
      resolved.push({ at: clamp(Number(b.at) || 0, 0, 1), ease: b.ease ?? 'smooth', pose: prev });
    }
    if (p <= resolved[0].at || resolved.length === 1) {
      const q = resolved[0].pose;
      return { eye: [...q.eye], look: [...q.look], up: [...q.up], fov: Math.max(14, q.fov - punchOffset) };
    }
    const last = resolved[resolved.length - 1];
    if (p >= last.at) {
      const q = last.pose;
      return { eye: [...q.eye], look: [...q.look], up: [...q.up], fov: Math.max(14, q.fov - punchOffset) };
    }
    let idx = 0;
    for (let i = 0; i < resolved.length - 1; i++) {
      if (p >= resolved[i].at && p <= resolved[i + 1].at) { idx = i; break; }
    }
    const A = resolved[idx], B = resolved[idx + 1];
    const span = Math.max(1e-5, B.at - A.at);
    const u = easeStory((p - A.at) / span, B.ease);
    const lerp3 = (a, b) => [a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u, a[2] + (b[2] - a[2]) * u];
    const eye = lerp3(A.pose.eye, B.pose.eye);
    // Spherical direction interpolation so 180-degree turns (turnToFind!) sweep smoothly instead of cutting through eye!
    const dA = new Vector3(...A.pose.look).sub(new Vector3(...A.pose.eye));
    const dB = new Vector3(...B.pose.look).sub(new Vector3(...B.pose.eye));
    const lenA = Math.max(0.5, dA.length()), lenB = Math.max(0.5, dB.length());
    dA.multiplyScalar(1 / lenA); dB.multiplyScalar(1 / lenB);
    const yawA = Math.atan2(dA.x, -dA.z), yawB = Math.atan2(dB.x, -dB.z);
    let dYaw = yawB - yawA;
    while (dYaw > Math.PI) dYaw -= Math.PI * 2;
    while (dYaw < -Math.PI) dYaw += Math.PI * 2;
    const yaw = yawA + dYaw * u;
    const pitchA = Math.asin(clamp(dA.y, -0.99, 0.99));
    const pitchB = Math.asin(clamp(dB.y, -0.99, 0.99));
    const pitch = pitchA + (pitchB - pitchA) * u;
    const dist = lenA + (lenB - lenA) * u;
    const look = [
      eye[0] + Math.sin(yaw) * Math.cos(pitch) * dist,
      eye[1] + Math.sin(pitch) * dist,
      eye[2] - Math.cos(yaw) * Math.cos(pitch) * dist
    ];
    const upV = new Vector3(...lerp3(A.pose.up, B.pose.up)).normalize();
    const fov = Math.max(14, A.pose.fov + (B.pose.fov - A.pose.fov) * u - punchOffset);
    return { eye, look, up: [upV.x, upV.y, upV.z], fov: r2(fov) };
  }

  return {
    beats: sorted,
    poseAt,
    /** Momentary focal-length punch-in (degrees of FOV tighten) on detent impacts or beat hits. */
    punchIn(amount = 4.5, decay = 6) {
      punchOffset = Math.min(18, Math.max(punchOffset, Number(amount) || 0));
      punchDecay = Math.max(1, Number(decay) || 6);
    },
    /** Sample at progress 0..1 (optional dt decays punchIn) and apply directly to the camera. */
    sample(progress = 0, dt = 0) {
      if (dt > 0 && punchOffset > 0.005) {
        punchOffset *= Math.exp(-punchDecay * Math.min(dt, 0.1));
        if (punchOffset < 0.01) punchOffset = 0;
      }
      const pose = poseAt(progress);
      if (camera) applyCameraPose(camera, pose);
      return pose;
    }
  };
}
