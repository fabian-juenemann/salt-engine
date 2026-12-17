import type { BufferGeometry, ColorRepresentation, Group, Material, Mesh, Vector3 } from 'three';

/** Write the transformed point into out. Both vectors are temporary and reused. */
export type SurfaceDeformation = (position: Readonly<Vector3>, out: Vector3) => void;
/** Edit a mesh geometry in place, transporting its normal and tangent frames and invalidating bounds. */
export function deformSurface<G extends BufferGeometry>(
  geometry: G, map: SurfaceDeformation, options?: { step?: number }
): G;

export type Vec3Like = readonly [number, number, number] | Vector3;
export type Point2Like = readonly [number, number] | { x: number; y: number };

export interface SilhouetteZoneSpec {
  name?: string;
  /** SVG path data (supports M/m, L/l, H/h, V/v, Q/q, C/c, Z/z). */
  path?: string;
  /** 2D polygon vertices [x, y][]. */
  points?: readonly Point2Like[];
  /** Optional cutout hole SVG paths or polygon arrays. */
  holes?: readonly (string | readonly Point2Like[])[];
  color?: ColorRepresentation;
  sideColor?: ColorRepresentation | null;
  depth?: number;
  bevel?: number;
  x?: number;
  y?: number;
  z?: number;
  roughness?: number;
  metalness?: number;
  flipY?: boolean;
  smooth?: boolean;
  curveSegments?: number;
  material?: Material;
}

export interface ExtrudeSilhouetteOptions {
  depth?: number;
  bevel?: number;
  color?: ColorRepresentation;
  sideColor?: ColorRepresentation | null;
  roughness?: number;
  metalness?: number;
  /** Optional target world height in meters (auto-scales the whole multi-zone silhouette uniformly!). */
  height?: number | null;
  scale?: number;
  /** Align bottom of silhouette to local y = 0. Default true. */
  ground?: boolean;
  /** Center silhouette in local X/Z. Default true. */
  center?: boolean;
  flipY?: boolean;
  smooth?: boolean;
  curveSegments?: number;
  castShadow?: boolean;
  receiveShadow?: boolean;
}

export interface SculptSilhouetteGroup extends Group {
  zones: Record<string, Mesh>;
  /** Convert an original SVG/2D (x, y, z?) coordinate into local 3D coordinates after centering, scaling & grounding. */
  svgToLocal(x: number, y: number, z?: number): Vector3;
  /** Alias for svgToLocal(x, y, z). */
  anchor(x: number, y: number, z?: number): Vector3;
  dispose(): void;
}

/**
 * Extrude any 2D SVG path string, [x, y][] polygon, or multi-color zone array into a beveled 3D sculpture Group.
 * Feed directly into scene.add(), new Assembler({ target }), PresenceRig, WorldWarp or RealitySwap!
 */
export function extrudeSilhouette(
  spec: string | readonly Point2Like[] | SilhouetteZoneSpec | readonly SilhouetteZoneSpec[],
  options?: ExtrudeSilhouetteOptions
): SculptSilhouetteGroup;

export interface CatenaryOptions {
  sag?: number;
  radius?: number;
  segments?: number;
  radialSegments?: number;
  color?: ColorRepresentation;
  roughness?: number;
  metalness?: number;
  material?: Material | null;
  castShadow?: boolean;
  receiveShadow?: boolean;
}

export type CatenaryTarget = Vec3Like | import('three').Object3D | (() => Vec3Like | import('three').Object3D);

export interface CatenaryFollowOptions {
  /** Natural rope/cable length in meters; slack sags when endpoints are closer than restLength. */
  restLength?: number | null;
  maxSag?: number;
  minSag?: number;
  damping?: number;
  fromOffset?: Vec3Like | null;
  toOffset?: Vec3Like | null;
}

export interface CatenaryHandle {
  readonly mesh: Mesh;
  readonly material: Material;
  readonly sag: number;
  /** Normalized 0..1 tension (0 = slack, 1 = taut). */
  readonly tension: number;
  /** Current world distance between endpoints in meters. */
  readonly length: number;
  setEndpoints(from: Vec3Like, to: Vec3Like, sag?: number): this;
  /** Live-track two moving Object3D/Vector3/callback anchors with physical slack & tension. */
  follow(fromTarget: CatenaryTarget | null, toTarget: CatenaryTarget | null, options?: CatenaryFollowOptions): this;
  /** Trigger a decaying transverse pluck/twang vibration on the rope. */
  pluck(amount?: number): this;
  update(dt?: number): this;
  dispose(): void;
}

/** Sagged physical tension cable / suspension wire between two live 3D points. */
export function makeCatenary(from: Vec3Like, to: Vec3Like, options?: CatenaryOptions): CatenaryHandle;

export interface RibbedBeamOptions {
  width?: number;
  height?: number;
  flange?: number;
  web?: number;
  ribs?: number;
  color?: ColorRepresentation;
  roughness?: number;
  metalness?: number;
  material?: Material | null;
  /** Lengthwise subdivision step in meters for smooth WorldWarp bending. Default 1.5. */
  warpStep?: number;
  castShadow?: boolean;
  receiveShadow?: boolean;
}

export interface SculptBeamGroup extends Group {
  dispose(): void;
}

/** Structural steel I-beam / industrial gantry girder along local X with flanges, web & stiffener ribs (WorldWarp-ready). */
export function makeRibbedBeam(length?: number, options?: RibbedBeamOptions): SculptBeamGroup;

export interface PistonOptions {
  radius?: number;
  rodRadius?: number;
  color?: ColorRepresentation;
  rodColor?: ColorRepresentation;
  collarColor?: ColorRepresentation;
  castShadow?: boolean;
  receiveShadow?: boolean;
}

export interface PistonHandle {
  readonly group: Group;
  readonly cylinder: Mesh;
  readonly rod: Mesh;
  setEndpoints(from: Vec3Like, to: Vec3Like): this;
  dispose(): void;
}

/** Articulated hydraulic cylinder + chrome piston rod tracking two live 3D points without distortion. */
export function makePiston(from: Vec3Like, to: Vec3Like, options?: PistonOptions): PistonHandle;
export {};
