export type SceneAssetCategory =
  | 'actor'
  | 'creature'
  | 'portrait'
  | 'space'
  | 'architecture'
  | 'panorama'
  | 'terrain'
  | 'texture'
  | 'lightmap'
  | 'hdri'
  | 'scan';

export interface SceneAssetEntry {
  readonly id: string;
  readonly path: string;
  readonly source?: 'salt-media' | 'salt-actors';
  readonly thumb?: string;
  readonly ktx?: boolean;
  readonly triangles?: number;
  readonly gender?: 'female' | 'male';
  readonly age?: 'adult' | 'child';
  readonly profession?: string;
  readonly category: SceneAssetCategory;
  readonly format: 'glb' | 'webp' | 'jpg' | 'png' | 'bin' | 'json' | 'hdr';
  readonly summary: string;
  readonly license: string;
  readonly attributionRequired: boolean;
  readonly credit: string;
  readonly tags: readonly string[];
}

export interface SceneAssetFilter {
  category?: SceneAssetCategory | string;
  format?: string;
  query?: string;
  gender?: 'female' | 'male' | string;
  age?: 'adult' | 'child' | string;
  profession?: string;
  hasThumb?: boolean;
  cc0Only?: boolean;
}

export const SCENE_ASSETS: readonly SceneAssetEntry[];
export function listSceneAssets(filter?: string | SceneAssetFilter): SceneAssetEntry[];
export function getSceneAsset(idOrPath: string): SceneAssetEntry | null;
export function sceneAssetUrl(idOrPath: string, base?: string): string;
export function sceneAssetCredit(idOrPath: string): string | null;
export function formatSceneAssetCredits(idsOrPaths?: readonly string[]): string;
