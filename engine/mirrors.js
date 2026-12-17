import { Matrix4, Quaternion, Vector3, Vector4 } from 'three';
import { ReflectionClock } from './reflection-clock.js';

// One scheduler per Stage for everything that renders the scene a second time:
// mirror floors, ponds, puddles, door portals and camera screens.
//
// Surfaces off screen cost nothing. Visible ones refresh at their own rate, at
// most one per frame, oldest first. A capture goes ahead at once when showing
// the old image would be visible: first use, a camera cut, a surface that comes
// back into view, or a camera turn beyond the overscan border.

const SCHEDULERS = new WeakMap();
const MOVING = Object.freeze({ worldSpeed: 100 });
const STILL = Object.freeze({ worldSpeed: 0 });
// Refresh slightly early, otherwise a 30 Hz surface on a 60 Hz display slips to 20 Hz.
const SLACK = 0.006;
const FIXED_POSE = Object.freeze({
  position: Object.freeze({ x: 0, y: 0, z: 0 }),
  quaternion: Object.freeze({ x: 0, y: 0, z: 0, w: 1 })
});

const viewProjection = new Matrix4();
const corner = new Vector4();

/** True while any part of a mesh's bounding box can be on the camera's screen. */
export function onScreen(mesh, camera) {
  if (!camera.layers.test(mesh.layers)) return false;
  for (let o = mesh; o; o = o.parent) if (!o.visible) return false;
  const geometry = mesh.geometry;
  // Shader-displaced meshes turn culling off because their box is not exact.
  if (!mesh.frustumCulled || !geometry?.attributes?.position) return true;
  if (!geometry.boundingBox) geometry.computeBoundingBox();
  const { min, max } = geometry.boundingBox;
  mesh.updateWorldMatrix(true, false);
  viewProjection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse).multiply(mesh.matrixWorld);
  // A box is hidden only when all corners are outside the same clip plane.
  let outside = 31;
  for (let i = 0; i < 8 && outside; i++) {
    corner.set(i & 1 ? max.x : min.x, i & 2 ? max.y : min.y, i & 4 ? max.z : min.z, 1).applyMatrix4(viewProjection);
    const { x, y, w } = corner;
    outside &= (x < -w ? 1 : 0) | (x > w ? 2 : 0) | (y < -w ? 4 : 0) | (y > w ? 8 : 0) | (w <= 0 ? 16 : 0);
  }
  return outside === 0;
}

const rateOf = hz => {
  if (!(hz > 0 && hz <= 240)) throw RangeError('Mirror refreshHz must be above 0 and at most 240');
  return hz;
};

class MirrorEntry {
  constructor(owner, {
    capture, surface = null, name = surface?.name ?? 'mirror', refreshHz = 30, overscan = 1,
    still = false, always = false, independent = false, stride = 0, only = null, scene = null,
    distance = null, resize = null, fresh = null
  }) {
    if (typeof capture !== 'function') throw TypeError('A mirror needs a capture(stage, epoch) function');
    this.owner = owner;
    this.name = name;
    this.surface = surface;
    this.overscan = overscan;
    this.still = still;
    this.always = always;
    this.independent = independent;
    this.stride = stride;
    this.only = only ? new Set(only) : null;
    this.scene = scene;
    this.distance = distance;
    this.enabled = true;
    this.count = 0;
    this.skipped = 0;
    this._capture = capture;
    this._resize = resize;
    this._fresh = fresh;
    this._hz = rateOf(refreshHz);
    this._cold = true;
    this._seen = false;
    this._epoch = 0;
    this._last = -Infinity;
    this._lastFrame = -Infinity;
    this._tanX = this._tanY = 0;
    this._world = new Matrix4();
    this.clock = new ReflectionClock({ mode: 'planar' });
    this._pace();
  }

  get refreshHz() { return this._hz; }
  set refreshHz(hz) { this._hz = rateOf(hz); this._pace(); }

  _pace() {
    const interval = Math.max(0, 1 / (this._hz * this.owner.rate) - SLACK);
    const clock = this.clock;
    clock.minInterval = clock.baseInterval = interval;
    clock.maxInterval = Math.max(0.5, interval * 3);
  }

  /** Ask for a fresh image on the next frame. */
  invalidate() { this._cold = true; return this; }

  remove() { this.owner.entries.delete(this); }

  // Angle the camera may turn before the border of the old image is on screen.
  _margin(camera) {
    if (!camera.isPerspectiveCamera || !this._tanX) return 0;
    const e = camera.projectionMatrix.elements;
    return Math.min(Math.atan(this._tanX) - Math.atan(1 / e[0]), Math.atan(this._tanY) - Math.atan(1 / e[5]));
  }
}

export class MirrorScheduler {
  constructor(stage, { perFrame = 1 } = {}) {
    if (typeof stage?.use !== 'function') throw TypeError('MirrorScheduler expects a Stage');
    this.stage = stage;
    this.entries = new Set();
    this.perFrame = perFrame;
    /** Multiplier for every refresh rate. Render modes lower it under load. */
    this.rate = 1;
    this.resolution = 1;
    this.captures = 0;
    this.lastCaptures = 0;
    this._pose = { position: new Vector3(), quaternion: new Quaternion() };
    this._scale = new Vector3();
    this._frame = -1;
    this._awake = -Infinity;
    this._answered = -1;
    this._hidden = [];
    this._task = null;
  }

  get perFrame() { return this._perFrame; }
  set perFrame(n) {
    if (!(Number.isInteger(n) && n > 0)) throw RangeError('Mirrors per frame must be a positive integer');
    this._perFrame = n;
  }

  add(options) {
    const entry = new MirrorEntry(this, options);
    if (this.resolution !== 1) entry._resize?.(this.resolution);
    this.entries.add(entry);
    // Registered with the first mirror, so it runs after the light tasks of the rig.
    this._task ??= this.stage.use((stage, dt) => this.update(stage, dt));
    return entry;
  }

  invalidate() {
    for (const entry of this.entries) entry.invalidate();
    return this;
  }

  /** Treat still mirrors as moving for a while, for example during a light change. */
  wake(seconds = 0.5) {
    this._awake = Math.max(this._awake, (this.stage.time ?? 0) + seconds);
    return this;
  }

  setRate(rate) {
    if (!(rate > 0 && rate <= 2)) throw RangeError('Mirror rate must be above 0 and at most 2');
    if (rate !== this.rate) {
      this.rate = rate;
      for (const entry of this.entries) entry._pace();
    }
    return this;
  }

  setResolution(scale) {
    if (!(scale >= 0.25 && scale <= 2)) throw RangeError('Mirror resolution must be 0.25..2');
    if (scale !== this.resolution) {
      this.resolution = scale;
      for (const entry of this.entries) entry._resize?.(scale);
    }
    return this;
  }

  _urgent(entry, camera, resting, report) {
    if (entry._cold || entry.count < 2) return true; // The second image has the first frame's shadow maps.
    if (entry._fresh && !entry._fresh()) return true; // Resized, moved or opened since the last image.
    if (resting) return true;
    const reason = report.reason;
    if (reason === 'cold' || reason === 'invalidated' || reason === 'teleport' || reason === 'starvation') return true;
    if (!entry._seen && report.elapsed > entry.clock.minInterval) return true;
    if (entry.independent) return false;
    if (entry._world.equals(camera.matrixWorld)) return entry._margin(camera) < 0;
    const distance = Math.max(0.5, entry.distance?.(camera) ?? 4);
    return report.rotDelta + report.posDelta / distance > entry._margin(camera);
  }

  update(stage, dt = 0) {
    const { camera } = stage;
    const time = Number.isFinite(stage.time) ? stage.time : 0;
    const frame = stage.frame ?? this._frame + 1;
    // A restored graphics context starts again at frame one with empty targets.
    if (frame < this._frame) this.invalidate();
    this._frame = frame;
    this.lastCaptures = 0;
    if (!this.entries.size) return;
    camera.updateWorldMatrix(true, false);
    camera.matrixWorld.decompose(this._pose.position, this._pose.quaternion, this._scale);
    const awake = time < this._awake;
    // Demand rendering draws single frames without elapsed time and then rests.
    // No later frame would correct an old image, so the last one gets a new one.
    const resting = !(dt > 0) || stage.continuous === false && !stage.remaining;

    for (const entry of this.entries) {
      entry._due = false;
      if (!entry.enabled) continue;
      if (!entry.always && entry.surface && !onScreen(entry.surface, camera)) {
        entry._seen = false;
        entry.skipped++;
        continue;
      }
      if (entry.stride) {
        if (entry._cold || frame - entry._lastFrame >= entry.stride) this._refresh(entry, stage, time, frame);
        entry._seen = true;
        continue;
      }
      const state = entry.still && !awake ? STILL : MOVING;
      entry._due = entry.clock.due(time, entry.independent ? FIXED_POSE : this._pose, null, state);
      const urgent = this._urgent(entry, camera, resting, entry.clock.report());
      entry._seen = true;
      if (urgent) {
        entry._due = false;
        this._refresh(entry, stage, time, frame);
      }
    }
    while (this.lastCaptures < this._perFrame) {
      let oldest = null;
      for (const entry of this.entries) if (entry._due && !(oldest && oldest._last <= entry._last)) oldest = entry;
      if (!oldest) break;
      oldest._due = false;
      this._refresh(oldest, stage, time, frame);
    }
    // Shadow maps and other mirrors of this frame are drawn after the capture.
    // Before a demand driven stage rests, one more frame brings them into the image.
    if (stage.continuous === false && !stage.remaining && this._answered !== stage.requests &&
      (this.lastCaptures > 1 || this.lastCaptures && stage.renderer.shadowMap.enabled)) {
      stage.request();
      this._answered = stage.requests;
    }
  }

  _refresh(entry, stage, time, frame) {
    const { camera } = stage;
    if (entry.only) this._isolate(entry.scene ?? stage.scene, entry.only);
    let done;
    try {
      done = entry._capture(stage, ++entry._epoch) !== false;
    } finally {
      const list = this._hidden;
      for (let i = 0; i < list.length; i += 2) list[i].layers.mask = list[i + 1];
      list.length = 0;
    }
    // A mirror seen from behind refuses. It must not show an old image later.
    entry._cold = !done;
    if (!done) return;
    entry.clock.mark(time, entry.independent ? FIXED_POSE : this._pose);
    entry._last = time;
    entry._lastFrame = frame;
    entry._world.copy(camera.matrixWorld);
    const e = camera.projectionMatrix.elements;
    entry._tanX = entry.overscan / e[0];
    entry._tanY = entry.overscan / e[5];
    entry.count++;
    this.captures++;
    this.lastCaptures++;
  }

  // Layer masks hide single objects without hiding their children or lights.
  // Without its sky the surface would mirror an empty color.
  _isolate(object, keep) {
    if (keep.has(object) || object.userData.saltSky) return;
    if (object.isMesh || object.isLine || object.isPoints || object.isSprite) {
      this._hidden.push(object, object.layers.mask);
      object.layers.mask = 0;
    }
    for (const child of object.children) this._isolate(child, keep);
  }

  report() {
    return {
      captures: this.captures,
      lastFrame: this.lastCaptures,
      rate: this.rate,
      resolution: this.resolution,
      mirrors: [...this.entries].map(e => ({
        name: e.name, refreshHz: e._hz, captures: e.count, unseen: e.skipped,
        visible: e._seen, reason: e.clock.report().reason
      }))
    };
  }
}

/** The shared scheduler of a Stage. Created on first use. */
export function mirrorsFor(stage) {
  let scheduler = SCHEDULERS.get(stage);
  if (!scheduler) SCHEDULERS.set(stage, scheduler = new MirrorScheduler(stage));
  return scheduler;
}

/**
 * Schedule a PlanarReflection. The target grows with the overscan, so the
 * visible part keeps the texel density that was asked for.
 */
export function scheduleReflection(stageOrRig, planar, surface, {
  refreshHz = 30, still = false, always = false, only = null, name
} = {}) {
  const stage = stageOrRig?.stage ?? stageOrRig;
  const { width, height } = planar.target;
  const resize = scale => {
    const k = scale * planar.overscan;
    planar.setSize(Math.min(8192, Math.max(1, Math.round(width * k))), Math.min(8192, Math.max(1, Math.round(height * k))));
  };
  resize(1);
  return mirrorsFor(stage).add({
    name, surface, refreshHz, still, always, resize,
    only: objectList(only),
    overscan: planar.overscan,
    fresh: () => planar.ready,
    distance: camera => planar.plane.distanceToPoint(planar.eye.setFromMatrixPosition(camera.matrixWorld)),
    capture: (s, epoch) => planar.capture(s.renderer, s.scene, s.camera, epoch)
  });
}

/** Accept one object, a list or nothing. */
export function objectList(value) {
  if (value == null) return null;
  const list = Array.isArray(value) ? value : [value];
  for (const o of list) if (!o?.isObject3D) throw TypeError('Mirror "only" expects Object3D items');
  return list;
}
