import type { Camera, Mesh, Object3D, Scene } from 'three';
import type { PlanarReflection } from './planar.js';
import type { ReflectionClock } from './reflection-clock.js';
import type { Stage } from './runtime.js';

export interface MirrorOptions {
  /** Render one image. Return false when the surface cannot be captured now. */
  capture(stage: Stage, epoch: number): boolean | void;
  /** Mesh that shows the image. Off screen it is not refreshed. */
  surface?: Mesh | null;
  name?: string;
  /** Refreshes per second while visible. Default 30. */
  refreshHz?: number;
  /** Overscan of the capture. Decides how far the camera may turn before an early refresh. */
  overscan?: number;
  /** The mirrored scene does not move by itself. Refresh only for camera and light changes. */
  still?: boolean;
  /** Refresh although the surface is off screen. */
  always?: boolean;
  /** The image has its own camera and does not depend on the main view. */
  independent?: boolean;
  /** Refresh every N frames instead of refreshHz. */
  stride?: number;
  /** Render only these objects and their children. Lights stay active, and so does every object with userData.saltSky = true. */
  only?: readonly Object3D[] | null;
  /** Scene rendered by the capture. Defaults to stage.scene. */
  scene?: Scene | null;
  /** False while the image does not fit the current view. It is then refreshed at once. */
  fresh?(): boolean;
  /** Distance from the camera. Near mirrors go first. */
  distance?(camera: Camera): number;
  resize?(scale: number): void;
}

export interface MirrorEntry {
  readonly name: string;
  readonly surface: Mesh | null;
  readonly clock: ReflectionClock;
  readonly count: number;
  readonly skipped: number;
  refreshHz: number;
  enabled: boolean;
  still: boolean;
  always: boolean;
  /** Objects to reflect, or null for the whole scene. Add to it to show one more object. */
  readonly only: Set<Object3D> | null;
  invalidate(): this;
  remove(): void;
}

export interface MirrorReport {
  captures: number;
  lastFrame: number;
  rate: number;
  resolution: number;
  mirrors: { name: string; refreshHz: number; captures: number; unseen: number; visible: boolean; reason: string }[];
}

export class MirrorScheduler {
  constructor(stage: Stage, options?: { perFrame?: number });
  readonly entries: ReadonlySet<MirrorEntry>;
  readonly captures: number;
  readonly lastCaptures: number;
  readonly rate: number;
  readonly resolution: number;
  /** Regular refreshes per frame. Cuts and fast turns may go above it. Default 1. */
  perFrame: number;
  add(options: MirrorOptions): MirrorEntry;
  invalidate(): this;
  /** Treat still mirrors as moving for this many seconds. */
  wake(seconds?: number): this;
  setRate(rate: number): this;
  setResolution(scale: number): this;
  update(stage: Stage, dt?: number): void;
  report(): MirrorReport;
}

/** The shared scheduler of a Stage. Created on first use. */
export function mirrorsFor(stage: Stage): MirrorScheduler;

export interface ScheduleReflectionOptions {
  refreshHz?: number;
  still?: boolean;
  always?: boolean;
  /**
   * Reflect only these objects and their children. The sky of a rig and of makeLivingSky() always stays.
   * Set userData.saltSky = true on your own sky mesh to keep it too. An empty list reflects the sky alone.
   */
  only?: Object3D | readonly Object3D[] | null;
  name?: string;
}
/** Refresh a PlanarReflection through the scheduler of its stage. */
export function scheduleReflection(stage: Stage | { readonly stage: Stage }, planar: PlanarReflection, surface: Mesh, options?: ScheduleReflectionOptions): MirrorEntry;

/** True while any part of a mesh's bounding box can be on the camera's screen. */
export function onScreen(mesh: Mesh, camera: Camera): boolean;
export function objectList(value: Object3D | readonly Object3D[] | null | undefined): Object3D[] | null;
