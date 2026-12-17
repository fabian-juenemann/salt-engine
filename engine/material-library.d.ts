import type {MeshStandardMaterial,MeshStandardMaterialParameters,ShaderMaterial,Texture,WebGLRenderer} from 'three';
import type {Lighting,SurfaceOptions} from './lighting.js';
import type {AssetLease,AssetPool,AssetPoolReport} from './lifetime.js';

export type MaterialMapName = 'color' | 'normal' | 'arm';
export interface MaterialDimensions {
  readonly width: number;
  readonly height: number;
}
export interface MaterialFile extends MaterialDimensions {
  /** Plain file name relative to the catalog. */
  readonly file: string;
  readonly bytes?: number;
  readonly sha256?: string;
  readonly url?: string;
}
export interface MaterialEntry {
  readonly id: string;
  readonly title?: string;
  readonly category?: string;
  readonly preview?: string;
  readonly provider?: string;
  readonly license?: string;
  readonly authors?: readonly string[];
  readonly source?: string;
  readonly meters?: readonly number[];
  readonly maps: Readonly<Record<MaterialMapName,MaterialFile>>;
}
export interface MaterialCatalog {
  readonly version: 1;
  readonly entries: readonly MaterialEntry[];
  readonly license?: string;
  readonly source?: string;
}
export interface MaterialLibraryOptions {
  /** Estimated RGBA8 bytes with mipmaps. Default 96 MiB (~16.8 MiB per 1024px set, ~4.2 MiB per 512px set). */
  bytes?: number;
  /** Additional cap on released maps. Zero evicts on the last release. */
  idleBytes?: number;
  /** Reserve before starting each request. Default true. */
  strict?: boolean;
  /** Maximum concurrent map fetches or decodes across all materials. Default 3. */
  parallel?: number;
  anisotropy?: number;
}
export interface MaterialSize {
  readonly bytes: number;
  readonly maps: Readonly<Record<MaterialMapName,MaterialDimensions>>;
}
/** Preserves the aspect ratio of each map. Never upscales. */
export function materialSize(entry: {maps: Readonly<Record<MaterialMapName,MaterialDimensions>>}, limit?: number): MaterialSize;

export interface MaterialSurfaceOptions extends Omit<SurfaceOptions,'map'|'normalMap'> {
  /** Blend from Salt defaults to the full ARM map. Default 1. */
  arm?: number;
  /** Strength of the red occlusion channel. Default 1. */
  occlusion?: number;
  /** Multiplier of the green roughness channel. Default 1. */
  roughness?: number;
  /** Multiplier of the blue metallic channel. Default 1. */
  metalness?: number;
}
export interface MaterialSample {
  readonly entry: MaterialEntry;
  readonly maps: Readonly<Record<MaterialMapName,Texture>>;
  readonly bytes: number;
  options(settings?: MaterialSurfaceOptions): SurfaceOptions;
  /** Caller owns this material. Its maps are borrowed from the lease. */
  surface(light: Lighting, settings?: MaterialSurfaceOptions): ShaderMaterial;
}
/** Release after all meshes stop using this sample. Safe to repeat. */
export type MaterialLease = AssetLease<MaterialSample>;
export interface MaterialSlot {
  readonly active: MaterialSample | null;
  /** Stable after the first successful selection. Owned by the slot. */
  readonly material: ShaderMaterial | null;
  readonly size: number;
  readonly loading: boolean;
  /** Superseded selections resolve to null. Failure leaves the previous material intact. */
  select(id: string, size?: number, delay?: number): Promise<MaterialSample | null>;
  cancel(): void;
  dispose(): void;
}
export interface MaterialLibraryReport extends AssetPoolReport {
  pinned: number;
  idleLimit: number;
  parallel: number;
  busy: number;
  peakBusy: number;
  queued: number;
}
export class MaterialLibrary {
  static open(url: string | URL, options?: MaterialLibraryOptions & {signal?: AbortSignal}): Promise<MaterialLibrary>;
  constructor(catalog: MaterialCatalog, url: string | URL, options?: MaterialLibraryOptions);
  readonly base: URL;
  readonly entries: ReadonlyMap<string,MaterialEntry>;
  readonly pool: AssetPool<MaterialSample,string>;
  readonly anisotropy: number;
  readonly parallel: number;
  readonly idleLimit: number;
  url(file: string): string;
  acquire(id: string, size?: number): MaterialLease;
  /** Acquire maps and build a ready-to-use Three.js MeshStandardMaterial with synchronized RepeatWrapping & ARM wiring. */
  createMaterial(id: string, size?: number, options?: MeshStandardMaterialParameters & { repeat?: number | readonly [number, number] | null }): Promise<MeshStandardMaterial>;
  /** Pass a renderer to prepare all three GPU textures before rebinding. */
  slot(light: Lighting, options?: MaterialSurfaceOptions & {
    renderer?: Pick<WebGLRenderer,'initTexture'>;
    /** Delay only subsequent cache misses, in milliseconds. Default 0. */
    settleMs?: number;
  }): MaterialSlot;
  report(): MaterialLibraryReport;
  /** Dispose every owned slot and all cached maps, including pinned maps. */
  dispose(): void;
}
