import type {DataTexture, ShaderMaterial, Texture} from 'three';
import type {Lighting, SurfaceOptions} from './lighting.js';
import type {CookMap, CookSummary, NormalArmSummary} from './cooker.js';

export interface PackedTextureFile {
  file: string;
  width: number;
  height: number;
  bytes: number;
}
export type PackedTable = Omit<CookMap,'data'>;
export interface TexturePackManifest extends CookSummary {
  sourceSHA256: string;
  sourceFileBytes: number;
  paint: PackedTextureFile | PackedTable;
  grain?: PackedTextureFile;
  table?: PackedTable;
  extra?: PackedTable;
  atlas?: PackedTable;
  payload?: {
    file: 'tables.bin';
    compression: 'gzip' | 'raw';
    rawBytes: number;
    bytes: number;
  };
}
export interface TexturePack {
  readonly manifest: TexturePackManifest;
  /** For color packs use surface(), since this can be just one part of the representation. */
  readonly map: Texture;
  readonly grain: Texture | null;
  readonly table: DataTexture | null;
  readonly extra: DataTexture | null;
  readonly atlas: DataTexture | null;
  /** The caller owns the material. Textures remain owned by the pack. */
  surface(light: Lighting, options?: Omit<SurfaceOptions, 'map'>): ShaderMaterial;
  /** Release textures after disposing all materials that use this pack. */
  dispose(): void;
}
/** Anisotropy applies to ordinary image maps and stamps. Atlas shaders implement their own filtering. */
export function texturePack(url: string | URL, options?: {signal?: AbortSignal; anisotropy?: number}): Promise<TexturePack>;

export interface NormalArmManifest extends NormalArmSummary {
  sourceSHA256: {normal: string; arm: string};
  sourceFileBytes: number;
  normal?: PackedTextureFile;
  arm?: PackedTextureFile;
  payload?: {file: 'xyar.bin'; compression: 'gzip' | 'raw'; rawBytes: number; bytes: number};
}
export interface NormalArmPack {
  readonly manifest: NormalArmManifest;
  /** Packed XY/AO/roughness texture or the original ARM texture. */
  readonly map: Texture;
  /** Original tangent map when the pack used the fallback. */
  readonly normal: Texture | null;
  /** Suitable for texturePack(...).surface(light, pair.options(...)). */
  options(settings?: Omit<SurfaceOptions,'normalMap'>): SurfaceOptions;
  surface(light: Lighting, settings?: Omit<SurfaceOptions,'normalMap'>): ShaderMaterial;
  dispose(): void;
}
export function normalArmPack(url: string | URL, options?: {signal?: AbortSignal; anisotropy?: number}): Promise<NormalArmPack>;
