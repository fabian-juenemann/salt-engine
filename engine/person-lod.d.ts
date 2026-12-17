import type { BufferAttribute, BufferGeometry, Camera, Matrix4, Mesh, Vector3, WebGLRenderer } from 'three';

export const HIGH: 0;
export const MID: 1;
export const LOW: 2;
export type LodLevel = 0 | 1 | 2;

/** The [HIGH, MID, LOW] index attributes of a sculpted geometry, or null. */
export function lodIndices(geometry: BufferGeometry): readonly [BufferAttribute, BufferAttribute, BufferAttribute] | null;
/** Register three index attributes on a geometry. They must address the same vertices. Attaches HIGH. */
export function setLodIndices(geometry: BufferGeometry, list: readonly [BufferAttribute, BufferAttribute, BufferAttribute]): BufferGeometry;
/** Select a detail level without allocating. Returns false for a geometry without levels. */
export function setGeometryLod(geometry: BufferGeometry, level: LodLevel): boolean;
/** Another geometry object over the same GPU buffers, fixed to its own level. */
export function lodView(geometry: BufferGeometry, level: LodLevel): BufferGeometry;

/** Collects bone weights of one vertex; the four strongest are kept. */
export interface LodWeights {
  add(bone: number, value: number): LodWeights;
}
export interface LodGridOptions {
  wrap?: boolean;
  /** Linear colour into c[0..2] and the material part code into c[3]. */
  paint?: ((c: number[], p: Vector3, u: number, j: number) => void) | null;
  weigh?: ((w: LodWeights, p: Vector3, u: number, j: number) => void) | null;
  /** Bone of a rigid part when `weigh` is null. */
  bone?: number;
  /** false removes the quad from column i, row j to column right, row low. */
  keep?: ((i: number, j: number, right: number, low: number) => boolean) | null;
  twoSided?: boolean;
  /** Bit mask of the levels that show this part: 1 HIGH, 2 MID, 4 LOW. Default 7. */
  tiers?: number;
  /** [MID columns, MID rows, LOW columns, LOW rows] strides. */
  step?: readonly [number, number, number, number] | null;
  /** Rows that every level keeps. */
  hold?: readonly number[] | null;
  /** Rows with no quads below them. */
  cut?: readonly number[] | null;
  /** 1 or -1 fixes the winding; 0 points normals away from the part's centre. */
  facing?: number;
  /** Custom texture coordinates into pair[0..1]. Default: metre-true weave coordinates. */
  uv?: ((pair: number[], p: Vector3, u: number, j: number) => void) | null;
}
export interface LodLoftOptions extends LodGridOptions {
  relief?: ((angle: number, y: number, j: number) => number) | null;
  front?: number;
  square?: number;
}
export interface LodTubeOptions extends LodGridOptions {
  flat?: number;
  side?: Vector3 | null;
  relief?: ((angle: number, j: number) => number) | null;
}
/**
 * Surface builder with three triangle densities over one vertex buffer. All builders share one scratch memory: call
 * build() before starting the next one.
 */
export class LodSculpt {
  constructor(metres?: number);
  metres: number;
  /** Vertices written so far. */
  count: number;
  /** Triangles written so far per level. */
  triangles: [number, number, number];
  grid(columns: number, rows: number, at: (u: number, j: number, p: Vector3) => void, options?: LodGridOptions): this;
  /** Rows of [y, rx, rz?, cx?, cz?]. */
  loft(rows: readonly (readonly number[])[], columns: number, options?: LodLoftOptions): this;
  tube(points: readonly Vector3[], radii: readonly number[], columns: number, options?: LodTubeOptions): this;
  ball(center: Vector3, rx: number, ry: number, rz: number, columns: number, rows: number, options?: LodGridOptions): this;
  /** Copies the figure out at its exact size and registers the three index lists (HIGH attached). */
  build(options?: { origin?: Vector3 | null; skinned?: boolean }): BufferGeometry;
  /** Descending heights with a tight pair of rows at every colour edge. */
  static heights(top: number, bottom: number, rows: number, edges: readonly number[], gap: number): number[];
}

/** Height in pixels of a vertical extent of `height` local units, seen by `camera` in a viewport of `rows` pixels. */
export function projectedHeight(matrixWorld: Matrix4, height: number, camera: Camera, rows: number): number;
/** Level for a projected height with 12 % hysteresis around both thresholds. */
export function pickLod(pixels: number, current: LodLevel, near: number, mid: number): LodLevel;

export type LodMode = 'auto' | 'high' | 'mid' | 'low' | LodLevel;
export interface PersonLodOptions {
  /** Pixel height from which HIGH is drawn. Default 190. */
  near?: number;
  /** Pixel height from which MID is drawn; below it LOW. Default 64. */
  mid?: number;
  mode?: LodMode;
}
/**
 * Detail control of one figure. It picks the level in onBeforeRender from the real pixel height for every camera; the
 * shadow pass draws `shadowBias` levels below the visible one.
 */
export class PersonLod {
  constructor(meshes: Mesh[], height: number, options?: PersonLodOptions);
  meshes: Mesh[];
  height: number;
  /** Level of the last colour pass. */
  level: LodLevel;
  /** Finest level allowed, written by PeopleLod to stay inside a triangle budget. */
  limit: LodLevel;
  /** Prefer this figure when a budget is tight. */
  priority: boolean;
  /** Levels below the visible one used for shadows, 0..2. Default 1. */
  shadowBias: number;
  /** Reads back as 'auto' or a level number. */
  get mode(): 'auto' | LodLevel;
  set mode(value: LodMode);
  /** Triangles per level over all meshes. */
  readonly triangles: [number, number, number];
  select(renderer: WebGLRenderer, camera: Camera): LodLevel;
}

export interface PeopleLodOptions {
  /** Triangles of all figures together. Default 260000. */
  budget?: number;
  near?: number;
  mid?: number;
  /** Frames a figure keeps a level before it may change again. Default 6. */
  cooldown?: number;
}
/** Keeps many figures inside one triangle budget. The largest on screen keep their detail the longest. */
export class PeopleLod {
  constructor(options?: PeopleLodOptions);
  add(...people: ({ lod: PersonLod } | { lod: PersonLod }[])[]): this;
  remove(person: { lod: PersonLod }): this;
  /** Call once per frame before rendering. Returns the triangles granted to the colour pass. */
  update(camera: Camera, viewportHeight?: number): number;
}

/** Smoothstep. Also accepts a > b for a falling edge. */
export function smooth(a: number, b: number, x: number): number;
export function bell(x: number, s: number): number;
/** Monotone cubic track through rows of [t, a, b, ...], sorted by t. */
export function track(keys: readonly (readonly number[])[]): (t: number) => number[];
