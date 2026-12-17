import type * as THREE from 'three';

export type FloraLodTier = 'low' | 'mobile' | 'game' | 'balanced' | 'high' | 'full' | number;

export interface FloraTreeOptions {
  species?: string;
  tag?: string;
  seed?: number;
  height?: number;
  lod?: FloraLodTier;
  detail?: 'balanced' | 'closeup' | FloraLodTier;
  wind?: boolean;
  windStrength?: number;
  windOptions?: { direction?: number; speed?: number; flutter?: number; flutterHz?: number; loopSeconds?: number };
  colliders?: boolean;
  colliderMode?: 'none' | 'trunk' | 'branches';
  castShadow?: boolean;
  receiveShadow?: boolean;
  [key: string]: unknown;
}

export interface FloraTreeHandle {
  group: THREE.Group;
  tree: THREE.Group & { updateWind(seconds: number, strength?: number, options?: object): void; dispose(): void };
  colliders: { version: number; mode: string; capsules: Array<{ part: string; start: number[]; end: number[]; radius: number }> } | null;
  stats: { leaves?: number; triangles: number };
  update(dt: number, strength?: number, options?: object): void;
  updateWind(seconds: number, strength?: number, options?: object): void;
  dispose(): void;
}

export interface FloraRockOptions {
  species?: string;
  seed?: number;
  height?: number;
  width?: number;
  depth?: number;
  castShadow?: boolean;
  receiveShadow?: boolean;
  [key: string]: unknown;
}

export interface FloraRockHandle {
  group: THREE.Group;
  rock: THREE.Group;
  stats: { triangles: number };
  dispose(): void;
}

export interface FloraGrassOptions {
  size?: number;
  density?: number;
  quality?: 'mobile' | 'balanced' | 'high';
  resolution?: number;
  seed?: number;
  height?: number;
  dryness?: number;
  wind?: number;
  [key: string]: unknown;
}

export interface FloraPlacement {
  position?: { x: number; y: number; z: number } | [number, number, number];
  x?: number;
  y?: number;
  z?: number;
  yaw?: number;
  rotY?: number;
  scale?: number;
}

export interface FloraGrassHandle extends THREE.Group {
  updateWind(seconds: number, strength?: number): void;
  /** Bend grass blades outward around a world XZ point (slot 0..7, e.g. feet or falling cloth). */
  trample(slot: number, x: number, z: number, radius?: number, strength?: number): void;
  clearTramples(): void;
  /** Expand a visible travelling wave ring across the grass (e.g. bell ring or thunder impact). */
  shockwave(x: number, z: number, radius?: number, width?: number, strength?: number, speed?: number): void;
  dispose(): void;
}

export function makeFloraTree(speciesOrOptions?: string | FloraTreeOptions, opts?: FloraTreeOptions): FloraTreeHandle;
export function makeFloraRock(presetOrOptions?: string | FloraRockOptions, opts?: FloraRockOptions): FloraRockHandle;
export function makeFloraGrass(options?: FloraGrassOptions): FloraGrassHandle;
export function makeFloraImpostorGrove(
  renderer: THREE.WebGLRenderer,
  treeHandle: FloraTreeHandle | THREE.Group,
  placements?: FloraPlacement[],
  options?: { atlasSize?: number; grid?: number; fast?: boolean; castShadow?: boolean; adaptive?: boolean; atlasOptions?: Record<string, unknown> }
): { mesh: THREE.InstancedMesh; atlas: unknown; count: number; createTreeLOD: typeof createTreeLOD };

export function createTree(input?: Record<string, unknown>): THREE.Group & { updateWind(seconds: number, strength?: number, options?: object): void; dispose(): void };
export function createTreeByTag(tag: string, options?: Record<string, unknown>): THREE.Group;
export function createRock(input?: Record<string, unknown>): THREE.Group;
export function createGrassTile(input?: Record<string, unknown>, resolution?: number): FloraGrassHandle;
export function bakeImpostor(renderer: THREE.WebGLRenderer, tree: THREE.Object3D, options?: ImpostorBakeOptions): unknown;
export function bakeImpostorAsync(renderer: THREE.WebGLRenderer, tree: THREE.Object3D, options?: ImpostorBakeOptions): Promise<unknown>;
/** An InstancedMesh with options.matrices, else a Mesh. userData.saltImpostor is true on the mesh and its material. */
export function createImpostor(atlas: unknown, options?: ImpostorOptions): THREE.Mesh | THREE.InstancedMesh;

/** Salt 2.0 options of createImpostor (all optional; the rest of the record passes through). */
export interface ImpostorOptions {
  matrices?: THREE.Matrix4[] | Float32Array;
  fast?: boolean;
  castShadow?: boolean;
  adaptive?: boolean;
  debug?: string;
  /** Draw the atlas's cutout polygon instead of the full quad when it has one. Default true. */
  cutout?: boolean;
  /** Photoreal lighting inside the Salt 2.0 pipeline (bindPhotorealImpostor). Default null. */
  photoreal?: boolean | PhotorealImpostorOptions | null;
  /** Dithered LOD crossfade in [-1, 1], 0 opaque. Default 0. */
  fade?: number;
  [key: string]: unknown;
}

/** Salt 2.0 bake options on top of the impostor settings. */
export interface ImpostorBakeOptions {
  /** Straight-alpha atlas with per-tile edge padding. Default true. */
  edgePadding?: boolean;
  /** One-texel growth passes of the edge padding, 0..64. Default 4; 0 is the same as edgePadding false. */
  paddingPasses?: number;
  /** false skips the cutout polygon; an object passes options to computeImpostorCutout. Default true. */
  cutout?: boolean | ImpostorCutoutOptions;
  [key: string]: unknown;
}

export interface ImpostorCutoutOptions {
  center?: THREE.Vector3 | null;
  radius?: number;
  tile?: number;
  padding?: number;
  /** Nearest eye distance the polygon must hold in perspective (object units). Default 6 * radius, at least 1.05 * radius. */
  distance?: number;
  /** View elevations in degrees. Default [-45, 90]. */
  elevation?: [number, number];
  /** Default 8 (6 triangles). */
  maxVertices?: number;
  /** Extra outward margin in quad units. Default 0.01. */
  margin?: number;
  segments?: number;
}

export interface ImpostorCutout {
  /** CCW polygon in quad units [-1, 1]^2. */
  polygon: Array<[number, number]>;
  /** Polygon area / 4 (the full quad). */
  areaRatio: number;
  vertices: number;
  distance: number;
  elevation: [number, number];
}

export interface PhotorealImpostorOptions {
  /** SunShadows of the pipeline (2 units). */
  shadows?: unknown;
  /** IndirectLight of the pipeline (SH9 uniforms, 0 units). */
  indirect?: unknown;
  /** A VisBuffer: its shadows are used when shadows is not given. */
  vis?: unknown;
}

export interface PhotorealImpostorHandle {
  material: THREE.ShaderMaterial;
  id: string;
  units: number;
  remove(): boolean;
}

export function captureFrame(tree: THREE.Object3D, options?: Record<string, unknown>): { center: THREE.Vector3; radius: number; content: number };
export function computeImpostorCutout(tree: THREE.Object3D, options?: ImpostorCutoutOptions): ImpostorCutout;
export function cutoutGeometry(polygon: Array<[number, number]>, radius: number): THREE.BufferGeometry;
export function dilateAtlasTileCPU(input: {
  pigment: Float32Array | Uint8Array; details: Float32Array | Uint8Array; size: number; tile: number; passes?: number; straighten?: boolean;
}): { pigment: Float32Array; details: Float32Array };
export function bindPhotorealImpostor(meshOrMaterial: THREE.Mesh | THREE.ShaderMaterial, options?: PhotorealImpostorOptions): PhotorealImpostorHandle;
export function setImpostorFade(mesh: THREE.Mesh, fade: number): boolean;
export function impostorZoom(radius: number, distance: number): number;
export function polygonArea(polygon: Array<[number, number]>): number;
/** True for 3..64 finite points in [-1, 1]^2 with a non-zero area (loadAtlas uses it on metadata.cutout). */
export function validCutout(polygon: unknown): boolean;
/** CPU twins of the shaders' octahedral normal code (0..1). */
export function octEncodeCPU(normal: ArrayLike<number>): [number, number];
export function octDecodeCPU(u: number, v: number): [number, number, number];
/** peakBytes includes paddingBytes, the ping-pong target of the edge padding (0 without it). */
export function atlasInfo(options?: Record<string, unknown>): { grid: number; tile: number; size: number; system: string; views: number; bytes: number; scratchBytes: number; paddingBytes: number; peakBytes: number };
export function loadAtlas(metadata: Record<string, unknown>, colour: Uint8Array, surface: Uint8Array): unknown;
export function createTreeLOD(tree: THREE.Object3D, atlas: unknown, options?: Record<string, unknown>): THREE.Group;
export function createTreeLODChain(tree: THREE.Object3D, atlas?: unknown, options?: Record<string, unknown>): THREE.Group;
export function createMeshLOD(tree: THREE.Object3D, factor: number): THREE.Group;
export function planTreeLODs(tree: THREE.Object3D, options?: Record<string, unknown>): unknown;
export function selectTreeLOD(plan: unknown, percent: number, previous?: number): number;
export function createForest(options?: Record<string, unknown>): unknown;
export function assembleForest(options?: Record<string, unknown>): unknown;
export function attachTreeWind(root: THREE.Object3D, options?: { height?: number }): { update(seconds: number, strength?: number, options?: object): void; dispose(): void };
export function createTreeColliders(tree: THREE.Object3D, mode?: 'none' | 'trunk' | 'branches'): unknown;
export function findSpecies(query?: string | Record<string, unknown>): Array<Record<string, unknown>>;
export function findRocks(query?: string | Record<string, unknown>): Array<Record<string, unknown>>;
export function findAssets(query?: string | Record<string, unknown>): Array<Record<string, unknown>>;
export const floraPresets: Record<string, unknown>;
export const floraRules: (input?: Record<string, unknown>) => Record<string, unknown>;
export const floraOptions: Record<string, unknown>;
export const rockPresets: Record<string, unknown>;
export const rockVariants: Record<string, unknown>;
export const grassPresets: Record<string, unknown>;
export const speciesCatalog: unknown[];
export const rockCatalog: unknown[];
export const sceneryCatalog: unknown[];
export function createSpeciesPicker(query: string | Record<string, unknown>, seed?: number): () => { species: string; habit?: string; variant?: string };
