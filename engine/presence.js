import { Object3D, Raycaster, Vector2, Vector3 } from 'three';

const tmpWorld = new Vector3();
const tmpLocal = new Vector3();
const tmpNdc = new Vector2();

function clamp(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; }

function toVec3(p, out = new Vector3()) {
  if (p?.isVector3) return out.copy(p);
  if (Array.isArray(p) && p.length >= 3) return out.set(p[0], p[1], p[2]);
  return out.set(p?.x ?? 0, p?.y ?? 0, p?.z ?? 0);
}

/** An ActorRig handle (actor-rig.js): has root, gaze(), speak(), offset(). */
function isActorRig(obj) {
  return Boolean(obj && typeof obj.gaze === 'function' && typeof obj.speak === 'function' && typeof obj.offset === 'function' && obj.root?.isObject3D);
}

function actorOf(options) {
  const cand = options?.actor ?? options?.person ?? options;
  return isActorRig(cand) ? cand : null;
}

/** A makePerson handle, given directly or as { person }. */
function personOf(options) {
  const cand = options?.person ?? options;
  if (!cand || isActorRig(cand)) return null;
  return typeof cand.gaze === 'function' && typeof cand.speak === 'function' && typeof cand.headOffset === 'function' && cand.group?.isObject3D ? cand : null;
}

function adaptActor(cand) {
  return {
    group: cand.root,
    head: cand.bones?.head ?? null,
    gaze: (target, opts) => cand.gaze(target, opts),
    speak: src => cand.speak(src),
    headOffset: ({ pitch = 0, yaw = 0 } = {}) => cand.offset({ pitch, yaw })
  };
}

/**
 * Living creature / sculptural presence controller for custom 3D geometry.
 * Adds smooth gaze tracking (lookAt / trackPointer), natural breathing, blinking,
 * audio-energy-driven jaw speech, and comic interruption gestures (flinch, nod, shakeHead).
 * Given a makePerson handle (new PresenceRig(person) or { person }), it drives the person's own acting instead:
 * acted gaze, speech and blinking stay the person's, the gestures ride on top of them, nothing is done twice.
 */
export class PresenceRig {
  constructor(options = {}) {
    const person = personOf(options);
    const actor = person ? null : actorOf(options);
    const driver = person ?? (actor ? adaptActor(actor) : null);
    this.person = person;
    this.actor = actor;
    this._driver = driver;
    const wrapped = Boolean(options?.person || options?.actor);
    this._init(driver ? (wrapped ? { ...options, root: driver.group, head: driver.head } : { root: driver.group, head: driver.head }) : options);
    if (driver) {
      // The person/actor breathes, blinks and moves its jaw itself; only the head and the gaze are shared.
      this.jaw = null; this.eyes = []; this.eyelids = []; this.body = null;
      this._focus = new Object3D(); this._following = false; this._spoken = 0; // a voice set on the person directly stays untouched
    }
  }

  _init({
    root = null,
    head = null,
    jaw = null,
    jawAxis = 'x',
    jawMaxAngle = 0.42,
    eyes = [],
    eyelids = [],
    body = null,
    maxYaw = 0.85,
    maxPitch = 0.45,
    damping = 7.5,
    breathRate = 0.35,
    breathAmp = 0.032,
    blinkInterval = 3.6,
    blinkDuration = 0.14
  } = {}) {
    this.root = root ?? head ?? body;
    this.head = head;
    this.jaw = jaw;
    this.jawAxis = jawAxis;
    this.jawMaxAngle = jawMaxAngle;
    this.eyes = Array.isArray(eyes) ? eyes.filter(Boolean) : eyes ? [eyes] : [];
    this.eyelids = Array.isArray(eyelids) ? eyelids.filter(Boolean) : eyelids ? [eyelids] : [];
    this.body = body;
    this.maxYaw = maxYaw;
    this.maxPitch = maxPitch;
    this.damping = damping;
    this.breathRate = breathRate;
    this.breathAmp = breathAmp;
    this.blinkInterval = blinkInterval;
    this.blinkDuration = blinkDuration;

    this._baseHeadRot = head ? [head.rotation.x, head.rotation.y, head.rotation.z] : [0, 0, 0];
    this._baseJawRot = jaw ? [jaw.rotation.x, jaw.rotation.y, jaw.rotation.z] : [0, 0, 0];
    this._baseBodyPos = body ? body.position.clone() : null;
    this._baseBodyScale = body ? body.scale.clone() : null;
    this._baseLidScales = this.eyelids.map(l => l.scale.clone());
    this._baseEyeRots = this.eyes.map(e => [e.rotation.x, e.rotation.y, e.rotation.z]);

    this._lookTarget = null;
    this._yaw = 0;
    this._pitch = 0;
    this._jawOpen = 0;
    this._targetSpeech = 0;
    this._time = 0;
    this._flinch = 0;
    this._nod = 0;
    this._shake = 0;

    this._pointerCleanup = null;
    this._raycaster = new Raycaster();
  }

  /** Direct the character's gaze toward any world-space point [x, y, z] or Vector3 (pass null to relax). */
  lookAt(target) {
    this._lookTarget = target ? toVec3(target, new Vector3()) : null;
    return this;
  }

  /** Automatically follow the visitor's cursor/pointer in 3D space at a comfortable focal depth. */
  trackPointer(camera, domElement = null, depth = 10) {
    this._pointerCleanup?.();
    const el = domElement ?? globalThis.window;
    if (!el?.addEventListener || !camera) return this;
    const onMove = e => {
      const rect = domElement?.getBoundingClientRect?.() ?? { left: 0, top: 0, width: globalThis.innerWidth || 1920, height: globalThis.innerHeight || 1080 };
      if (rect.width <= 0 || rect.height <= 0) return;
      tmpNdc.set(((e.clientX - rect.left) / rect.width) * 2 - 1, -(((e.clientY - rect.top) / rect.height) * 2 - 1));
      this._raycaster.setFromCamera(tmpNdc, camera);
      const pt = this._raycaster.ray.origin.clone().addScaledVector(this._raycaster.ray.direction, depth);
      this.lookAt(pt);
    };
    el.addEventListener('pointermove', onMove);
    this._pointerCleanup = () => el.removeEventListener('pointermove', onMove);
    return this;
  }

  /** Feed normalized speech / voice amplitude (0..1) to drive jaw & subtle head cadence. */
  speak(energy = 0) {
    this._targetSpeech = clamp(Number(energy) || 0, 0, 1);
    return this;
  }

  /** Trigger a sharp interruption flinch / recoil when the visitor grabs or acts. */
  flinch(intensity = 1) {
    this._flinch = Math.max(this._flinch, clamp(intensity, 0.1, 1.5));
    return this;
  }

  /** Trigger a deliberate affirmative nod. */
  nod(intensity = 1) {
    this._nod = Math.max(this._nod, clamp(intensity, 0.1, 1.5));
    return this;
  }

  /** Trigger a skeptical head-shake. */
  shakeHead(intensity = 1) {
    this._shake = Math.max(this._shake, clamp(intensity, 0.1, 1.5));
    return this;
  }

  _computeTargetAngles() {
    if (!this._lookTarget || !this.head) return [0, 0];
    const parent = this.head.parent;
    this.head.updateWorldMatrix(true, false);
    this.head.getWorldPosition(tmpWorld);
    tmpLocal.copy(this._lookTarget);
    if (parent) parent.worldToLocal(tmpLocal);
    const dx = tmpLocal.x - this.head.position.x;
    const dy = tmpLocal.y - this.head.position.y;
    const dz = tmpLocal.z - this.head.position.z;
    const horiz = Math.max(1e-4, Math.hypot(dx, dz));
    const yaw = clamp(Math.atan2(dx, dz), -this.maxYaw, this.maxYaw);
    const pitch = clamp(-Math.atan2(dy, horiz), -this.maxPitch, this.maxPitch);
    return [yaw, pitch];
  }

  _applyPose(time, yaw, pitch, jawAmt, blinkAmt) {
    const breath = Math.sin(time * Math.PI * 2 * this.breathRate);
    if (this.body && this._baseBodyScale) {
      this.body.scale.set(
        this._baseBodyScale.x * (1 + breath * this.breathAmp * 0.45),
        this._baseBodyScale.y * (1 + breath * this.breathAmp),
        this._baseBodyScale.z * (1 + breath * this.breathAmp * 0.45)
      );
    }
    if (this.head) {
      const flinchPitch = -this._flinch * 0.24;
      const nodPitch = Math.sin(this._nod * Math.PI * 2) * this._nod * 0.22;
      const shakeYaw = Math.sin(this._shake * Math.PI * 4) * this._shake * 0.26;
      const speechBob = jawAmt * 0.06;
      this.head.rotation.set(
        this._baseHeadRot[0] + pitch + flinchPitch + nodPitch + speechBob + breath * 0.018,
        this._baseHeadRot[1] + yaw + shakeYaw,
        this._baseHeadRot[2] + this._flinch * 0.08
      );
    }
    for (let i = 0; i < this.eyes.length; i++) {
      const e = this.eyes[i], base = this._baseEyeRots[i];
      e.rotation.set(base[0] + pitch * 0.35, base[1] + yaw * 0.35, base[2]);
    }
    for (let i = 0; i < this.eyelids.length; i++) {
      const l = this.eyelids[i], base = this._baseLidScales[i];
      l.scale.set(base.x, Math.max(0.05, base.y * (1 - blinkAmt * 0.92)), base.z);
    }
    if (this.jaw) {
      const ang = jawAmt * this.jawMaxAngle;
      this.jaw.rotation.set(
        this._baseJawRot[0] + (this.jawAxis === 'x' ? ang : 0),
        this._baseJawRot[1] + (this.jawAxis === 'y' ? ang : 0),
        this._baseJawRot[2] + (this.jawAxis === 'z' ? ang : 0)
      );
    }
  }

  /** Hand the intent to a person or actor: gaze through its acted Gaze, speech through its face, gestures as a head offset. */
  _drive(time) {
    const person = this._driver;
    if (this._lookTarget) {
      // One proxy object: a moving point is followed, a jump re-runs the acted eyes-head-chest sequence.
      this._focus.position.copy(this._lookTarget); this._focus.updateMatrixWorld();
      person.gaze(this._focus); this._following = true;
    } else if (this._following) { person.gaze(null); this._following = false; }
    if (this._targetSpeech !== this._spoken) { person.speak(this._targetSpeech || null); this._spoken = this._targetSpeech; }
    const nod = Math.sin(this._nod * Math.PI * 2) * this._nod * 0.22, shake = Math.sin(this._shake * Math.PI * 4) * this._shake * 0.26;
    person.headOffset({ pitch: -this._flinch * 0.24 + nod, yaw: shake, roll: this._flinch * 0.08 });
    return time;
  }

  /** Advance smooth gaze tracking, breathing, blinking, speech jaw and gesture decay. */
  update(dt = 1 / 60) {
    const safeDt = Math.max(0, Math.min(dt, 0.1));
    this._time += safeDt;
    if (this._driver) {
      this._flinch = Math.max(0, this._flinch - safeDt * 3.2);
      this._nod = Math.max(0, this._nod - safeDt * 2.1);
      this._shake = Math.max(0, this._shake - safeDt * 2.0);
      this._drive(this._time);
      return this;
    }
    const alpha = 1 - Math.exp(-this.damping * safeDt);
    const [tYaw, tPitch] = this._computeTargetAngles();
    this._yaw += (tYaw - this._yaw) * alpha;
    this._pitch += (tPitch - this._pitch) * alpha;
    this._jawOpen += (this._targetSpeech - this._jawOpen) * (1 - Math.exp(-18 * safeDt));
    this._flinch = Math.max(0, this._flinch - safeDt * 3.2);
    this._nod = Math.max(0, this._nod - safeDt * 2.1);
    this._shake = Math.max(0, this._shake - safeDt * 2.0);

    const cycle = this.blinkInterval > 0 ? (this._time % this.blinkInterval) : 99;
    const blinkAmt = cycle < this.blinkDuration ? Math.sin((cycle / this.blinkDuration) * Math.PI) : 0;
    this._applyPose(this._time, this._yaw, this._pitch, this._jawOpen, blinkAmt);
    return this;
  }

  /** Deterministic seek/scrub-safe pose evaluation at exact seconds (for Director.sample). */
  sample(timeSec = 0, { lookAt = undefined, speechEnergy = undefined } = {}) {
    if (lookAt !== undefined) this.lookAt(lookAt);
    if (this._driver) {
      if (speechEnergy !== undefined) this.speak(speechEnergy);
      this._drive(timeSec);
      return this;
    }
    const [yaw, pitch] = this._computeTargetAngles();
    const jawAmt = speechEnergy !== undefined ? clamp(speechEnergy, 0, 1) : this._targetSpeech;
    const cycle = this.blinkInterval > 0 ? (Math.abs(timeSec) % this.blinkInterval) : 99;
    const blinkAmt = cycle < this.blinkDuration ? Math.sin((cycle / this.blinkDuration) * Math.PI) : 0;
    this._applyPose(timeSec, yaw, pitch, jawAmt, blinkAmt);
    return this;
  }

  dispose() {
    this._pointerCleanup?.();
    this._pointerCleanup = null;
    if (this._driver && !this._released) {
      this._released = true;
      if (this._following) this._driver.gaze(null);
      this._driver.headOffset({});
      if (this._spoken > 0) this._driver.speak(null);
    }
  }
}
