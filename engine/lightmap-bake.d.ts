import type {Mesh,Object3D} from 'three';
import type {ProbeField} from './probes.js';
import type {LightmapAtlas,LightmapChart,LightmapOptions} from './lightmap.js';

export interface LightmapBakeOptions extends LightmapOptions {
  /** Additional color encodings of the same radiance. All payloads together must fit maxBytes. */
  extraFormats?: readonly ('rgba8' | 'rgba4' | 'split')[];
  /** Optional decoded SLT1 field for color formats. Local accessibility modulates the field. */
  field?: ProbeField;
  /** Cosine-weighted initial paths per texel, 1 to 8192, default 32. */
  samples?: number;
  seed?: number;
  /** Diffuse bounces from 0 to 8. Defaults to 2 for plain color formats, 0 for R8 or a field. */
  bounces?: number;
  /** Visibility-aware smoothing passes, 0 to 4. Defaults to 2 with diffuse bounces, 0 for local contact. */
  denoise?: number;
  /** First-hit distance and color guided smoothing for diffuse bounces. Defaults to four passes when enabled. */
  guided?: boolean;
  /** Ordered quantization noise for RGBA4, 0 to 1, default 0. */
  dither?: number;
  /** Local contact distance for zero bounces, default 1.5. */
  radius?: number;
  /** Skip empty 4x4 blocks in local contact mode. The unculled estimator remains available with false. */
  contactCull?: boolean;
  /** Ray origin offset along the normal, default 0.002. */
  epsilon?: number;
  /** Field sampling offset along the normal, default 0.04. */
  offset?: number;
  sun?: readonly number[];
  energy?: readonly number[];
  sky?: readonly number[];
  include?: (mesh: Mesh) => boolean;
  /** Reuse a flattened SAH tree and hit records by default. 'library' calls MeshBVH.raycastFirst directly. */
  traversal?: 'flat' | 'library';
  /** Max static proxy triangles, default 250000. */
  maxTriangles?: number;
  /** Max texels times samples, default 134217728. */
  maxPaths?: number;
  /** Working tile buffers, excluding packed output and BVH, default 128 MiB. */
  maxWorkBytes?: number;
  signal?: AbortSignal;
  onProgress?: (progress: {id: string; done: number; texels: number}) => void;
}
export interface LightmapBakeStats {
  mode: 'diffuse' | 'field' | 'contact';
  traversal: 'flat' | 'library';
  flatBytes: number;
  maskBytes: number;
  skippedTexels: number;
  triangles: number;
  texels: number;
  paths: number;
  samples: number;
  seed: number;
  bounces: number;
  denoise: number;
  guided: boolean;
  workBytes: number;
  outputBytes: number;
  rays: number;
  shadowRays: number;
  transmissions: number;
  capped: number;
  clippedTexels: number;
}
/** Offline CPU operation. Install the optional three-mesh-bvh peer to import this module. */
export function bakeLightmap(root: Object3D, charts: readonly LightmapChart[], options?: LightmapBakeOptions):
  Promise<LightmapAtlas & {stats: LightmapBakeStats; variants: Partial<Record<'rgba8' | 'rgba4' | 'split', LightmapAtlas>>}>;
