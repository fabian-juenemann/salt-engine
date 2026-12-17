import type {BufferGeometry, Sphere} from 'three';

export interface MeshLODOptions {
  /** One to six strictly decreasing fractions of the original triangle count. */
  ratios?: readonly number[];
  /** Weighted error limit relative to the longest side of the source box. Default 0.025. */
  maxError?: number;
  /** Nominal projected error for tier selection. Default 1.5 pixels. */
  pixelError?: number;
  /** Attribute weights for normal.xyz and uv.xy. Defaults 1 and 2. */
  normalWeight?: number;
  uvWeight?: number;
  /** Lock open edges. Defaults to true and always enabled across material groups. */
  lockBorder?: boolean;
  /** Lock vertices split at an identical position. Default true. */
  lockSeams?: boolean;
  /** Optional hard locks, one byte per source vertex. Values must be zero or one. */
  locks?: Uint8Array;
  /** Preflight typed-array budget. Default 128 MiB. Excludes WASM internals. */
  maxBytes?: number;
}
export interface MeshLevel {
  readonly geometry: BufferGeometry;
  readonly minPixels: number;
  readonly vertices: number;
  readonly triangles: number;
  readonly bytes: number;
  readonly ratio: number;
  /** Estimated weighted error as a fraction of source extent. */
  readonly error: number;
  /** Estimated weighted error in local model units. */
  readonly absoluteError: number;
}
export interface MeshLOD {
  /** First entry borrows the source. Remaining entries are owned generated meshes. */
  readonly levels: readonly MeshLevel[];
  readonly bounds: Sphere;
  readonly scale: number;
  readonly generatedBytes: number;
  readonly budgetBytes: number;
  /** Release generated geometries only. */
  dispose(): void;
}
export function buildMeshLOD(source: BufferGeometry, options?: MeshLODOptions): Promise<MeshLOD>;
