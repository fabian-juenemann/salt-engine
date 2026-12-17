import type {BufferGeometry,Camera,Color,Frustum,Group,InstancedMesh,Material,Matrix4,Sphere,Vector3} from 'three';

export interface PixelLevel {
  minPixels?: number;
}
export function tiers<T extends PixelLevel>(levels: readonly T[]): T[];
export class View {
  readonly frustum: Frustum;
  readonly vp: Matrix4;
  readonly view: Matrix4;
  readonly eye: Vector3;
  readonly height: number;
  readonly near: number;
  readonly factor: number;
  readonly scale: number;
  readonly ortho: boolean;
  readonly version: number;
  update(camera: Camera, height: number, model?: Matrix4): this;
  distance(x: number, y: number, z: number): number;
  coverage(x: number, y: number, z: number, early?: number): number;
  diameter(x: number, y: number, z: number, radius: number): number;
  pixels(x: number, y: number, z: number, radius: number, pad?: number): number;
  level(pixels: number, levels: readonly PixelLevel[], previous?: number, hysteresis?: number): number;
}
export interface FadeClock {value: {x: number; y: number}}
export function fadeMaterial<T extends Material>(original: T, clock: FadeClock | null, instanced?: boolean, uniform?: {value: number} | null): T;
export function fadeMaterial<T extends Material>(original: readonly T[], clock: FadeClock | null, instanced?: boolean, uniform?: {value: number} | null): T[];

export interface InstanceLevel extends PixelLevel {
  geometry: BufferGeometry;
  material: Material | Material[];
  name?: string;
  renderOrder?: number;
  castShadow?: boolean;
  receiveShadow?: boolean;
  customDepthMaterial?: Material;
  customDistanceMaterial?: Material;
}
export interface InstanceFieldOptions {
  minPixels?: number;
  hysteresis?: number;
  /** Blend duration in seconds. Zero disables the extra attribute and material wrapper. */
  fade?: number;
  margin?: number;
  /** Defaults to 32 with spatial ordering, 64 in insertion order. */
  blockSize?: number;
  /** Initial number of draw slots per level. */
  reserve?: number;
  /** Build one spatial index on the first update. */
  spatial?: boolean;
}
export interface FieldUpdateOptions {
  /** Bypass culling and draw the highest level for a reference frame. */
  reference?: boolean;
  time?: number;
  cut?: boolean;
  /** Additional views that may still need offscreen shadow casters. */
  shadowCameras?: readonly (Camera | {camera: Camera; height?: number})[];
}
export interface InstanceFieldReport {
  visible: number;
  submitted: number;
  total: number;
  transitions: number;
  tested: number;
  rejectedBlocks: number;
  stableBlocks: number;
  spatialBytes: number;
  writes: number;
  allocated: number;
  counts: number[];
}
export class InstanceField {
  constructor(levels: readonly InstanceLevel[], capacity: number, options?: InstanceFieldOptions);
  readonly group: Group;
  readonly meshes: readonly InstancedMesh[];
  readonly levels: readonly InstanceLevel[];
  readonly view: View;
  readonly capacity: number;
  readonly size: number;
  readonly lod: Int16Array;
  readonly previous: Int16Array;
  readonly visible: number;
  readonly tested: number;
  readonly writes: number;
  readonly version: number;
  /** Supply IDs in order when adding instances. The optional sphere is in geometry space. */
  set(id: number, matrix: Matrix4, sphere?: Sphere): this;
  setColorAt(id: number, color: Color): this;
  reorder(): this;
  clear(): this;
  update(camera: Camera, height: number, options?: FieldUpdateOptions): boolean;
  report(): InstanceFieldReport;
  dispose(): void;
}
