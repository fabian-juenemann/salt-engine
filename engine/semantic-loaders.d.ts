import type { Color, CompressedTexture, Group, MeshStandardMaterial, Texture, Vector3, WebGLRenderer } from 'three';
import type { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import type { ActorRig, LoadActorOptions } from './actor-rig.js';
import type { EnvLight, SH9 } from './env-light.js';
import type { Actor, Ktx2NormalEncoding, ModelAsset } from './models.js';
import type { SceneAssetEntry } from './scene-assets.js';
import type { UploadQueue } from './upload-queue.js';

export type PhotorealScenario = 'day' | 'golden' | 'overcast' | 'rain' | 'interior' | 'night' | 'studio';

export interface PhotorealEnvEntry {
  readonly scenario: PhotorealScenario;
  readonly id: string;
  readonly file: string;
  readonly name: string;
  readonly license: string;
  readonly credit: string;
}

export const U30_DIELECTRIC_ZERO_METAL: ReadonlySet<string>;
export const PHOTOREAL_ENVIRONMENTS: Readonly<Record<PhotorealScenario, PhotorealEnvEntry>>;
export const ANIMAL_ASSETS: Readonly<Record<string, string>>;

/** Return true when a PBR catalog id represents a relief material suited for ARH-POM (< 14 m). */
export function isParallaxCandidate(id: string): boolean;

/** Return up to `limit` closest valid ids for a mistyped query. */
export function didYouMean(query: string, candidates: Iterable<string>, limit?: number): string[];
export function clearLoaderManifestCache(): void;
export function resolveEnvEntry(nameOrScenario: string): PhotorealEnvEntry;

export interface LoadEnvOptions {
  renderer: WebGLRenderer;
  baseUrl?: string;
  worker?: boolean;
  envLightClass?: typeof EnvLight;
  signal?: AbortSignal;
}

export interface LoadedEnv {
  readonly scenario: PhotorealScenario;
  readonly id: string;
  readonly file: string;
  readonly url: string;
  readonly name: string;
  readonly license: string;
  readonly credit: string;
  readonly envLight: EnvLight;
  readonly texture: Texture | null;
  readonly sh9: SH9 | null;
  readonly horizon: Float32Array | null;
  readonly sunDirection: Vector3;
  readonly sunColor: Color;
  readonly sunIntensity: number;
  readonly sunVisible: boolean;
  dispose(): void;
}

export function loadEnv(nameOrScenario: string, options: LoadEnvOptions): Promise<LoadedEnv>;

export interface LoadPBROptions {
  baseUrl?: string;
  ktx2BaseUrl?: string;
  preferKtx2?: boolean;
  renderer?: WebGLRenderer | null;
  ktx2?: NonNullable<GLTFLoader['ktx2Loader']> | null;
  decoderURL?: string;
  uploadQueue?: UploadQueue | null;
  repeat?: number | readonly [number, number] | null;
  /** Alias for `repeat` matching SALT-PLAYBOOK loadPBR(name, {tiles, parallax, decals}). */
  tiles?: number | readonly [number, number] | null;
  normalScale?: number | readonly [number, number];
  /** Enable ARH-POM (< 14 m). 'auto' enables parallax on relief sets (cobble, brick, stone, bark). */
  parallax?: boolean | 'auto';
  parallaxScale?: number;
  /** Maximum ARH-POM fade distance in metres (clamped to <= 14). Default 14. */
  parallaxMaxDistance?: number;
  decal?: boolean;
  /** Alias for `decal` matching SALT-PLAYBOOK loadPBR(name, {tiles, parallax, decals}). */
  decals?: boolean;
  /** Enable micro-surface detail hook tag. Default true. */
  surfaceDetail?: boolean;
  /** Texture LOD bias mode ('auto' uses TAAU log2(internal/output)) or numeric bias. */
  lodBias?: 'auto' | number;
  zeroMetal?: 'auto' | boolean;
  anisotropy?: number;
  catalog?: { entries: Array<{ id: string; title?: string; provider?: string; license?: string; meters?: number[]; maps: { color: { file: string }; arm: { file: string }; normal: { file: string } } }> } | null;
  ktx2Manifest?: { entries: Record<string, unknown> } | null;
  signal?: AbortSignal;
}

export interface LoadedPBR {
  readonly id: string;
  readonly material: MeshStandardMaterial;
  readonly maps: {
    readonly color: CompressedTexture | Texture;
    readonly arm: CompressedTexture | Texture;
    readonly normal: CompressedTexture | Texture;
  };
  readonly meters: readonly number[];
  readonly compressed: boolean;
  readonly normalEncoding: Ktx2NormalEncoding | 'rgb';
  readonly zeroMetal: boolean;
  readonly parallax: boolean;
  readonly decals: boolean;
  readonly warnings: readonly string[];
  readonly credit: string;
  dispose(): void;
}

export function loadPBR(id: string, options?: LoadPBROptions): Promise<LoadedPBR>;

export function resolvePropEntry(id: string): SceneAssetEntry;

export interface LoadPropOptions {
  baseUrl?: string;
  renderer?: WebGLRenderer | null;
  ktx2?: NonNullable<GLTFLoader['ktx2Loader']> | 'auto';
  decoderURL?: string;
  uploadQueue?: UploadQueue | null;
  anisotropy?: number;
  castShadow?: boolean;
  receiveShadow?: boolean;
  scale?: number;
  signal?: AbortSignal;
}

export interface LoadedProp {
  readonly id: string;
  readonly root: Group;
  readonly actor: Actor;
  readonly asset: ModelAsset;
  readonly credit: string;
  readonly license: string;
  dispose(): void;
}

export function loadProp(id: string, options?: LoadPropOptions): Promise<LoadedProp>;

export function resolveActorEntry(id: string): SceneAssetEntry;

export interface LoadSemanticActorOptions extends LoadActorOptions {
  baseUrl?: string;
  scenesBaseUrl?: string;
  ktx2BaseUrl?: string;
  preferKtx2?: boolean;
  autoClips?: boolean;
  /** Default false here: the photoreal actor shading lights the skin. true or an amount adds the skin.js light. */
  skin?: boolean | number | null;
  skinClasses?: boolean;
  skinClassesManifest?: { actors: Record<string, unknown> } | null;
  ktx2Manifest?: { entries: Record<string, unknown> } | null;
}

export function loadSemanticActor(id: string, options?: LoadSemanticActorOptions): Promise<ActorRig>;

export function resolveAnimalFile(id: string): string;

export interface LoadAnimalOptions {
  baseUrl?: string;
  renderer?: WebGLRenderer | null;
  uploadQueue?: UploadQueue | null;
  anisotropy?: number;
  castShadow?: boolean;
  receiveShadow?: boolean;
  scale?: number;
  signal?: AbortSignal;
}

export interface LoadedAnimal {
  readonly id: string;
  readonly file: string;
  readonly root: Group;
  readonly actor: Actor;
  readonly asset: ModelAsset;
  dispose(): void;
}

export function loadAnimal(id: string, options?: LoadAnimalOptions): Promise<LoadedAnimal>;
