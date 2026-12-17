import type { Camera, ColorRepresentation, Group, Vector3, WebGLRenderer } from 'three';

export type SchoolFormation = 'ring' | 'ribbon' | 'vortex';
export type SchoolPoint = readonly [number, number, number] | Vector3;

export interface FishSchoolOptions {
  /** 1 to 65,536. Instances use 16 immutable bytes each. Default 512. */
  count?: number;
  /** Unsigned 32-bit integer. */
  seed?: number;
  /** Nominal orbit radius in local units. Default 4.5. */
  radius?: number;
  /** Typical fish length in local units, varied by up to 24 percent. Default .28. */
  size?: number;
  /** Nominal forward speed in local units per second. Default .65. */
  speed?: number;
  /** Base frequency of the tail beat, in Hz. */
  beatHz?: number;
  /** Relative lateral and vertical lane spread, 0 to 1.6. */
  spread?: number;
  /** Initial phase in radians. At 0, the first animal is near +Z facing +X. */
  phase?: number;
  formation?: SchoolFormation;
  /** Independently culled groups, at most 96 and no more than count. */
  sectors?: number;
  /** Decreasing body-length thresholds in render-buffer pixels. Default [226,48]. */
  lodPixels?: readonly [number, number];
  /** Seconds for complementary LOD coverage. Set to zero for an immediate swap. */
  fade?: number;
  /** Wake opacity, 0 to 1. Default 0. */
  wake?: number;
  back?: ColorRepresentation;
  stripe?: ColorRepresentation;
  fin?: ColorRepresentation;
  haze?: ColorRepresentation;
  /** Non-negative absorption coefficient per world unit. Default .066. */
  turbidity?: number;
  /** Nonzero world-space direction from the subject to the sun. */
  sun?: SchoolPoint;
  lightPower?: number;
  /** Strength of moving light patterns, 0 to 2. */
  caustics?: number;
  /** Opt into a GPU pose cache on a borrowed WebGL2 renderer with float MRT.
   * Without support the school uses the direct instancing path. */
  cacheRenderer?: WebGLRenderer | null;
}

export interface SchoolViewOptions {
  /** Snap detail to the new view after a cut. */
  cut?: boolean;
  /** Independent seconds for view transitions during slow motion. Defaults to dt. */
  viewDt?: number;
}

export interface FishPose {
  position: Vector3;
  direction: Vector3;
  size: number;
  speed: number;
}

export interface FishSchoolStats {
  readonly count: number;
  readonly sectors: number;
  readonly cached: boolean;
  readonly seedBytes: number;
  readonly shapeBytes: number;
  /** Estimated bytes of the three float targets, excluding driver alignment. */
  readonly poseBytes: number;
  /** Unique fish in sectors intersecting the view, an upper bound on visible animals. */
  readonly visible: number;
  /** Submitted body instances, including duplicates during LOD changes. */
  readonly submitted: number;
  readonly near: number;
  readonly middle: number;
  readonly far: number;
  readonly wakes: number;
  readonly culledSectors: number;
  readonly transitions: number;
  /** Extra clipped instances from the last slot of a partially filled sector. */
  readonly padding: number;
  /** Cache draw count this update, also included in draws and triangles. */
  readonly posePasses: number;
  readonly triangles: number;
  readonly draws: number;
}

export class FishSchool {
  constructor(options?: FishSchoolOptions);
  readonly root: Group;
  readonly count: number;
  readonly radius: number;
  readonly size: number;
  readonly elapsed: number;
  readonly formation: SchoolFormation;
  readonly stats: FishSchoolStats;
  wake: number;
  setFormation(name: SchoolFormation, seconds?: number): this;
  setLight(direction: SchoolPoint, power?: number, caustics?: number): this;
  /** A local impulse lasting 1.84s. Returns false if three impulses are active. */
  disturb(localPoint: SchoolPoint, radius?: number): boolean;
  /** Local pose at the current time. Reuse an earlier result to avoid allocations. */
  pose(index: number, out?: Pick<FishPose, 'position' | 'direction'>, options?: {unperturbed?: boolean}): FishPose;
  /** Advance the clock before positioning a tracking camera. Follow with update(0,...). */
  advance(dt: number): this;
  /** No camera means all sectors use the middle detail tier. */
  update(dt: number, camera?: Camera, pixelHeight?: number, options?: SchoolViewOptions): this;
  /** Evaluate absolute seconds using the current formation transition and retained impulses. */
  seek(seconds: number, camera?: Camera, pixelHeight?: number): this;
  /** Remove impulses and restore the initial formation at t = 0. */
  reset(camera?: Camera, pixelHeight?: number): this;
  dispose(): void;
}
