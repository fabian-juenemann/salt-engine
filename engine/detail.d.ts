import type {BufferGeometry, ColorRepresentation, DataTexture, ShaderMaterial, Texture} from 'three';
import type {Lighting, SurfaceOptions} from './lighting.js';

export interface DetailMapOptions {
  repeat?: boolean;
  mips?: boolean;
  anisotropy?: number;
}
export interface ReliefMapOptions {
  strength?: number;
  luma?: number;
  rough?: number;
  anisotropy?: number;
}
export interface DetailMaterialOptions extends SurfaceOptions {
  paintMap: Texture;
  micro: Texture;
  repeat?: number | [number,number];
  ink?: ColorRepresentation;
  marks?: 'sdf' | 'mask' | 'none';
  slope?: number;
  radius?: number;
}
/** Signed distances from a linear coverage mask, encoded in one byte per texel. */
export function distanceMask(mask: Uint8Array, width: number, height?: number, radius?: number): Uint8Array;
/** Downsample an oversampled authoring mask to a bounded distance field. */
export function stampMask(mask: Uint8Array, width: number, height?: number, factor?: number, radius?: number): Uint8Array;
export function dataMap(data: Uint8Array, width: number, height?: number, options?: DetailMapOptions): DataTexture;
export function reliefMap(height: ArrayLike<number>, size: number, options?: ReliefMapOptions): DataTexture;
/** Compute missing tangent vectors on the supplied indexed geometry. */
export function withTangents<T extends BufferGeometry>(geometry: T): T;
/** Hand-authored two-map material. Dispose maps separately after their last use. */
export function detailMaterial(light: Lighting, options: DetailMaterialOptions): ShaderMaterial;
