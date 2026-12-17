import type {DataTexture,IUniform,Mesh,Vector3} from 'three';
import type {SurfaceOptions} from './lighting.js';

export type LightmapVector = Vector3 | readonly number[];
export type LightmapFormat = 'rgba8' | 'r8' | 'rgba4' | 'split';
export interface LightmapChart {
  id: string;
  /** World-space corner. Each of u and v spans one full side, normal = normalize(cross(u,v)). */
  origin: LightmapVector;
  u: LightmapVector;
  v: LightmapVector;
  /** Inner texel dimensions, excluding the automatic gutter. */
  width: number;
  height: number;
}
export interface PackedLightmapChart extends LightmapChart {
  x: number;
  y: number;
  origin: number[];
  u: number[];
  v: number[];
}
export interface LightmapLimits {
  /** Payload including all levels, default 64 MiB. */
  maxBytes?: number;
  /** Max atlas side, default 4096, absolute limit 8192. */
  maxSize?: number;
}
export interface LightmapOptions extends LightmapLimits {
  /** R8 stores local accessibility. Color formats store indirect irradiance divided by pi and sky accessibility.
   * Split uses a full-resolution intensity and a half-resolution color texture. It requires maxMip >= 1. */
  format?: LightmapFormat;
  /** Last included level, 0 to 6, default 2. Level zero is the full resolution image. */
  maxMip?: number;
  /** Maximum linear RGB component, default 2. */
  range?: number;
}
export interface LightmapPlan {
  width: number;
  height: number;
  charts: PackedLightmapChart[];
  format: LightmapFormat;
  range: number;
  maxMip: number;
  gutter: number;
  bytes: number;
}
export interface LightmapAtlas extends LightmapPlan {
  levels: {width: number; height: number; data: Uint8Array}[];
}
export interface LightmapAssignOptions {
  /** Explicitly project and clamp off-plane positions, e.g. edges of a thick slab. */
  project?: boolean;
  /** Allow replacing an existing geometry.uv1 attribute. */
  replace?: boolean;
  /** Clone the receiver geometry before assigning uv1. The caller owns the clone. */
  clone?: boolean;
  /** Plane and boundary tolerance in world units. */
  tolerance?: number;
}
export interface LightmapHooks {
  vertexHeader: string;
  world: string;
  fragmentHeader: string;
  shade: string;
  uniforms: Record<string,IUniform> & {
    saltLightAtlas: IUniform<DataTexture>;
    saltLightRange: IUniform<number>;
    saltLightWeight: IUniform<number>;
  };
}
export interface Lightmap extends LightmapHooks {
  readonly width: number;
  readonly height: number;
  readonly charts: PackedLightmapChart[];
  readonly format: LightmapFormat;
  readonly maxMip: number;
  readonly bytes: number;
  readonly texture: DataTexture;
  readonly chroma: DataTexture | null;
  /** Writes normalized Uint16 uv1 coordinates onto the receiver geometry. */
  assign<T extends Mesh>(mesh: T, id: string, options?: LightmapAssignOptions): T;
  /** Compose hooks with Lighting.surface options. Color formats replace the static probe contribution. */
  surface<T extends SurfaceOptions = SurfaceOptions>(options?: T): Omit<T,'probes'> & LightmapHooks & {probes?: boolean};
  dispose(): void;
}
export function planLightmap(charts: readonly LightmapChart[], options?: LightmapOptions): LightmapPlan;
export function encodeLightmap(atlas: LightmapAtlas, limits?: LightmapLimits): Uint8Array;
/** Returned level views borrow the supplied buffer. */
export function decodeLightmap(source: ArrayBuffer | ArrayBufferView, limits?: LightmapLimits): LightmapAtlas;
export function createLightmap(source: ArrayBuffer | ArrayBufferView | LightmapAtlas, limits?: LightmapLimits): Lightmap;
