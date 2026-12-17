import type { Camera, Object3D, Vector3 } from 'three';
import type { ActorRig } from './actor-rig.js';
import type { Person } from './people.js';

export interface PresenceRigOptions {
  /** A person from makePerson or ActorRig from loadActor: the rig drives its acted gaze, speech and head. */
  person?: Person | ActorRig | null;
  /** Alias for `person` when passing an ActorRig from loadActor. */
  actor?: ActorRig | null;
  root?: Object3D | null;
  head?: Object3D | null;
  jaw?: Object3D | null;
  jawAxis?: 'x' | 'y' | 'z';
  jawMaxAngle?: number;
  eyes?: Object3D | readonly Object3D[];
  eyelids?: Object3D | readonly Object3D[];
  body?: Object3D | null;
  maxYaw?: number;
  maxPitch?: number;
  damping?: number;
  breathRate?: number;
  breathAmp?: number;
  blinkInterval?: number;
  blinkDuration?: number;
}

export class PresenceRig {
  /** Joint options, or a person from makePerson / ActorRig from loadActor (also as `{ person }` or `{ actor }`). */
  constructor(options?: PresenceRigOptions | Person | ActorRig);
  /** The driven person, or null for a joint rig or ActorRig. */
  readonly person: Person | null;
  /** The driven ActorRig, or null for a joint rig or makePerson handle. */
  readonly actor: ActorRig | null;
  root: Object3D | null;
  head: Object3D | null;
  jaw: Object3D | null;
  body: Object3D | null;
  eyes: Object3D[];
  eyelids: Object3D[];
  lookAt(target: readonly [number, number, number] | Vector3 | null): this;
  trackPointer(camera: Camera, domElement?: HTMLElement | null, depth?: number): this;
  speak(energy: number): this;
  flinch(intensity?: number): this;
  nod(intensity?: number): this;
  shakeHead(intensity?: number): this;
  update(dt?: number): this;
  sample(timeSec: number, options?: { lookAt?: readonly [number, number, number] | Vector3 | null; speechEnergy?: number }): this;
  /** On a person: releases the gaze and the head offset, and stops speech that this rig started. */
  dispose(): void;
}
export {};
