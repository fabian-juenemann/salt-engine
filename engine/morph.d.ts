import type { BufferAttribute, BufferGeometry } from 'three';

export interface MorphEncodingOptions {
  positionEpsilon?: number;
  normalEpsilon?: number;
}
/** One tightly packed xyz delta array per shape. Each shape has 1 to 65536 vertices. */
export function encodeMorphs(
  positions: readonly Float32Array[], normals?: readonly Float32Array[] | null, options?: MorphEncodingOptions
): ArrayBuffer;

type VertexStream = Uint8Array | Uint8ClampedArray | Int8Array | Uint16Array | Int16Array | Uint32Array | Int32Array | Float32Array | Float64Array;
/** Offline stable partition. Supply every vertex stream, including skin weights and joint indices. */
export function clusterMorphs<T extends Uint16Array | Uint32Array, A extends readonly VertexStream[]>(
  buffer: ArrayBuffer, channels: Iterable<number>, index: T, attributes: A
): { buffer: ArrayBuffer; index: T; attributes: A; remap: Uint16Array; count: number };
/** Installs dynamic position and optional normal attributes on the supplied geometry. */
export class SparseMorphs {
  constructor(geometry: BufferGeometry, buffer: ArrayBuffer, options?: {
    /** One renderer and exclusive attribute ownership. Limit uploads to the affected span. */
    partial?: boolean;
  });
  readonly base: Float32Array;
  readonly baseNormal?: Float32Array;
  readonly position: BufferAttribute & { array: Float32Array };
  readonly normal?: BufferAttribute & { array: Float32Array };
  /** Edit in place then call apply(), or supply a separate array to apply. */
  readonly weights: Float32Array;
  readonly last: Float32Array;
  readonly stride: 4 | 7;
  readonly bytes: number;
  /** Returns false when all weights equal the previous float32 pose. */
  apply(values?: ArrayLike<number>): boolean;
}
export {};
