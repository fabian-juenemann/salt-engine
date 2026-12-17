import { Mesh } from 'three';
import type { Box3, InstancedBufferGeometry, ShaderMaterial, Vector3, Vector3Like } from 'three';
import type { PortraitLight } from './dermis.js';

export interface FibreOptions {
  /** Positive curve capacity, allocated once. */
  count: number;
  /** Segments per guide, 2 to 2048. */
  segments?: number;
  clumps?: boolean;
  msaa?: boolean;
  /** Nonnegative multiplier for the directional highlights. Defaults to 1. */
  gloss?: number;
  /** Minimum projected ribbon width in drawing buffer pixels. Default 1.05. */
  minPixels?: number;
  dark?: readonly [number, number, number];
  lightest?: readonly [number, number, number];
}
/** Instanced ribbons. Set geometry.instanceCount when drawing fewer curves than allocated. */
export class Fibres extends Mesh<InstancedBufferGeometry, ShaderMaterial> {
  constructor(light: Pick<PortraitLight, 'uniforms'>, options: FibreOptions);
  readonly capacity: number;
  readonly bounds: Box3;
  readonly reach: number;
  /** Write one quadratic guide in object space. Call commit after a batch. */
  set(index: number, root: Vector3Like, guide: Vector3, bow: Vector3, normal: Vector3Like,
    width: number, curl?: number, turn?: number, tone?: number): this;
  /** Refresh instance buffers and conservative bounds, including any extra wind padding. */
  commit(options?: { padding?: number }): this;
  /** Releases geometry and material. Remove the mesh from its parent separately. */
  dispose(): void;
}
