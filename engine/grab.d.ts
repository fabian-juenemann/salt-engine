import type { Camera, Curve, Object3D, Vector3 } from 'three';

export type GrabMode = 'rail' | 'path' | 'plane' | 'screen' | 'dial' | 'button';

export interface GrabCarveOptions {
  /** GroundCanvas instance to carve automatically as the handle slides along mode:'rail' OR mode:'path'. */
  ground: {
    rake(x0: number, z0: number, x1: number, z1: number, opts?: Record<string, unknown>): unknown;
    clear?(): unknown;
    commit(): unknown;
  };
  width?: number;
  teeth?: number;
  depth?: number;
  color?: string;
  opacity?: number;
}

export interface GrabRigOptions {
  camera: Camera;
  domElement?: HTMLElement | null;
  enabled?: boolean;
  /** Idle seconds before calling onHint once. Default 6. */
  hintAfter?: number;
  onHint?: ((item: GrabHandle, rig: GrabRig) => void) | null;
  /**
   * Optional WorldWarp instance so grabbing & rail projection stay aligned with bent space.
   * Handles marked `userData.noWarp = true` (or inside a `noWarp` ancestor) automatically stay unwarped during raycasting & drag projection.
   */
  warp?: { strength: number; point(p: readonly [number, number, number] | Vector3): Vector3 } | null;
}

export interface GrabBounds {
  minX?: number;
  maxX?: number;
  minY?: number;
  maxY?: number;
  minZ?: number;
  maxZ?: number;
}

export interface GrabHandleOptions {
  mode?: GrabMode;
  /** Required for mode:'path' -- Three.js Curve, array of [x,y,z]/[x,z]/Vector3 waypoints, or 2D SVG path string (mapped to XZ ground). */
  curve?: Curve<Vector3> | readonly (readonly [number, number] | readonly [number, number, number] | Vector3)[] | string;
  /** Orient object along curve tangent in mode:'path'. Default true. */
  alignToTangent?: boolean;
  /** Up vector when alignToTangent is enabled. Default [0,1,0]. */
  up?: readonly [number, number, number] | Vector3;
  /** Close loop for array/SVG curve in mode:'path'. Default false. */
  closed?: boolean;
  /** Scale & elevation for SVG string paths in mode:'path'. */
  svgScale?: number;
  pathY?: number;
  pathOffset?: readonly [number, number];
  /** Optional GroundCanvas carving config: automatically rakes incremental grooves as the handle slides along mode:'rail' OR mode:'path'. */
  carve?: GrabCarveOptions | null;
  /** Rail slide axis or dial rotation axis (default [0,0,-1]). */
  axis?: readonly [number, number, number] | Vector3;
  /** Plane drag normal (default [0,1,0]). */
  normal?: readonly [number, number, number] | Vector3;
  /** Minimum offset in meters (rail) or radians (dial). Default 0. */
  min?: number;
  /** Maximum offset in meters (rail) or radians (dial). */
  max?: number;
  /** Optional initial value. */
  initial?: number | readonly [number, number, number];
  /** World offset clamp for mode:'plane'. */
  bounds?: GrabBounds | null;
  /** Physical weight/inertia in [0..0.95] (0=instant, 0.7=heavy concrete feel). Default 0.35. */
  weight?: number;
  /** Normalized 0..1 detent stops triggering onDetent (and optional snap on drop). */
  detents?: readonly number[] | null;
  snap?: boolean;
  /** Forgiving AABB hit-box fallback for hollow frames & slender handles. Default true. */
  hitBox?: boolean;
  /** Extra world-meter padding around hitBox. Default 0.15. */
  hitPadding?: number;
  /** Optional screen-pixel distance corresponding to full min..max rail travel (overrides 1:1 perspective scaling). */
  pixelsPerRange?: number | null;
  /** Optional explicit screen drag direction for rail or path mode ('up' | 'down' | 'left' | 'right' | [sx, sy]), eliminating perspective flip on tall handles. */
  screenAxis?: 'up' | 'down' | 'left' | 'right' | readonly [number, number] | null;
  hoverEmissive?: number | null;
  hoverScale?: number;
  cursor?: string;
  /** Keyboard fallback: true (ArrowRight/ArrowLeft) or [incKeyCode, decKeyCode]. */
  keys?: boolean | readonly [string, string] | null;
  keySpeed?: number;
  onStart?: ((progress: number, value: number | [number, number, number], handle: GrabHandle) => void) | null;
  onMove?: ((progress: number, value: number | [number, number, number], handle: GrabHandle) => void) | null;
  onDrop?: ((progress: number, value: number | [number, number, number], handle: GrabHandle) => void) | null;
  onDetent?: ((index: number, detent: number, handle: GrabHandle) => void) | null;
  onPress?: ((state: number, handle: GrabHandle) => void) | null;
}

export interface GrabHandle {
  readonly object: Object3D;
  readonly mode: GrabMode;
  readonly curve: Curve<Vector3> | null;
  readonly min: number;
  readonly max: number;
  value: number | [number, number, number];
  target: number | [number, number, number];
  /** Normalized 0..1 progress. ALWAYS read `handle.progress` (or `handle.value` / `onMove`) instead of `object.rotation.y / max` on `mode:'dial'` -- Three.js wraps Euler angles at /2 and ! */
  readonly progress: number;
  /** Signed travel velocity in units/sec (meters/sec or rad/sec). */
  readonly velocity: number;
  /** Normalized instantaneous motion speed in 0..1 (plug directly into IndustrialFoley.scrape()). */
  readonly speed: number;
  readonly dragging: boolean;
  readonly hovered: boolean;
  pointAt(u: number): Vector3;
  tangentAt(u: number): Vector3;
  /** Clear & carve the attached GroundCanvas deterministically from 0..u in one GPU upload (ideal for __saltScrub & Restart). */
  carveTo(u: number, options?: { clear?: boolean; steps?: number }): this;
  setProgress(progress: number, immediate?: boolean): this;
  setValue(value: number | readonly [number, number, number], immediate?: boolean): this;
}

export interface GrabSurfaceOptions {
  /** Screen-space drag direction ('up' | 'down' | 'left' | 'right' | [sx, sy]). Default 'up'. */
  axis?: 'up' | 'down' | 'left' | 'right' | readonly [number, number];
  min?: number;
  max?: number;
  initial?: number;
  weight?: number;
  detents?: readonly number[] | null;
  snap?: boolean;
  pixelsPerRange?: number;
  keys?: boolean | readonly [string, string] | null;
  keySpeed?: number;
  cursor?: string;
  onStart?: ((progress: number, value: number | [number, number, number], handle: GrabHandle) => void) | null;
  onMove?: ((progress: number, value: number | [number, number, number], handle: GrabHandle) => void) | null;
  onDrop?: ((progress: number, value: number | [number, number, number], handle: GrabHandle) => void) | null;
  onDetent?: ((index: number, detent: number, handle: GrabHandle) => void) | null;
}

export class GrabRig {
  constructor(options: GrabRigOptions);
  camera: Camera;
  domElement: HTMLElement | null;
  enabled: boolean;
  hintAfter: number;
  onHint: ((item: GrabHandle, rig: GrabRig) => void) | null;
  readonly items: GrabHandle[];
  readonly active: GrabHandle | null;
  readonly hovered: GrabHandle | null;
  add(object: Object3D, options?: GrabHandleOptions): GrabHandle;
  /** Add a drag-anywhere fallback canvas controller (never steals hits from 3D handles; keeps dragging smooth even if the pushed object goes over a planet horizon!). */
  addSurface(options?: GrabSurfaceOptions): GrabHandle;
  remove(item: GrabHandle): this;
  update(dt?: number): void;
  dispose(): void;
}
export {};
