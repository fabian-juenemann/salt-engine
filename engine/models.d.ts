import type {AnimationAction,AnimationClip,AnimationMixer,Box3,CompressedTexture,Group,Object3D,Quaternion,Texture,Vector3,WebGLRenderer} from 'three';
import type {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import type {UploadQueue} from './upload-queue.js';

export interface ModelOptions {
  /** Directory for external resources, including a trailing slash. */
  basePath?: string;
  signal?: AbortSignal;
  /** Caller-owned decoder instances, or 'auto' for lazy decoding when renderer is supplied. */
  draco?: NonNullable<GLTFLoader['dracoLoader']>;
  ktx2?: NonNullable<GLTFLoader['ktx2Loader']> | 'auto';
  /** Base path for basis_transcoder.js/.wasm when ktx2 is 'auto'. Default 'basis/'. */
  decoderURL?: string;
  /** Meshopt decoder instance, 'auto'/true (default lazy), or false to disable. */
  meshopt?: NonNullable<GLTFLoader['meshoptDecoder']> | 'auto' | boolean;
  configure?: (loader: GLTFLoader) => void;
  /** Defaults to true unless Three.Cache is enabled. */
  closeImages?: boolean;
  /** Optional minimum anisotropy applied to model textures (clamped to device max). */
  anisotropy?: number | null;
  /** Optional renderer used to query max anisotropy and KTX2 capabilities. */
  renderer?: WebGLRenderer | null;
  /** Optional UploadQueue for hitch-free GPU texture preparation before reveal (B8). */
  uploadQueue?: UploadQueue | null;
}
export interface ModelLoadOptions extends ModelOptions {
  /** Decoded bytes of the primary file. External dependencies are excluded. */
  onProgress?: (event: {loaded: number; total: number | null}) => void;
}
export interface ActorOptions {
  scene?: number;
  cloneMaterials?: boolean;
  castShadow?: boolean;
  receiveShadow?: boolean;
}
export interface PlayOptions {
  /** Transition time in seconds. Defaults to 0.2. */
  fade?: number;
  loop?: boolean;
  speed?: number;
  start?: number;
}
export interface ModelMemory {
  geometry: number;
  images: number;
  animations: number;
  total: number;
  textures: number;
  materials: number;
}
export function loadModel(url: string | URL, options?: ModelLoadOptions): Promise<ModelAsset>;
export function parseModel(input: ArrayBuffer | ArrayBufferView | string, options?: ModelOptions): Promise<ModelAsset>;

export class ModelAsset {
  private constructor();
  readonly scenes: readonly string[];
  readonly defaultScene: number;
  readonly clips: readonly AnimationClip[];
  readonly memory: ModelMemory;
  readonly instances: number;
  readonly closed: boolean;
  instantiate(options?: ActorOptions): Actor;
  /** Prevent new instances. Shared data is freed after the last actor is disposed. */
  dispose(): void;
}

export class Actor {
  private constructor();
  readonly root: Group;
  readonly mixer: AnimationMixer;
  readonly action: AnimationAction | null;
  readonly clips: readonly AnimationClip[];
  readonly morphNames: readonly string[];
  readonly disposed: boolean;
  play(clip: string | number, options?: PlayOptions): this;
  update(dt: number): this;
  /** Hold an absolute pose without stepping through intermediate times. */
  sample(clip: string | number, time: number, options?: {loop?: boolean}): this;
  /** Persistent named weight across matching primitives. Pass null to release the override. */
  pose(name: string, weight: number | null): this;
  /** Index the morph targets again after their arrays or indices changed; held pose() weights stay. */
  refreshMorphs(): this;
  stop(): this;
  /** World bounds of the current pose. Iterates vertices on demand. */
  bounds(target?: Box3): Box3;
  dispose(): void;
}

/** World position and bend direction. Returns whether the target lies within reach. */
export function solveTwoBone(upper: Object3D, lower: Object3D, tip: Object3D,
  target: Vector3, pole: Vector3, weight?: number): boolean;

export interface LookAtOptions {
  /** Maximum absolute angles in radians. */
  yaw?: number;
  pitch?: number;
  /** Local forward (+Z) and up (+Y). */
  forward?: Vector3;
  up?: Vector3;
}
export class LookAt {
  constructor(joint: Object3D, options?: LookAtOptions);
  readonly joint: Object3D;
  readonly rest: Quaternion;
  readonly yaw: number;
  readonly pitch: number;
  update(target: Vector3, weight?: number): this;
  reset(): this;
}

/** True when the WebGL2 renderer supports native BC5_UNORM (EXT_texture_compression_rgtc). */
export function hasRgtcSupport(renderer: WebGLRenderer | null | undefined): boolean;

export type Ktx2NormalEncoding = 'bc5' | 'uastc-ra';

export interface Ktx2MaterialSetOptions {
  renderer?: WebGLRenderer | null;
  ktx2?: NonNullable<GLTFLoader['ktx2Loader']> | null;
  decoderURL?: string;
  workers?: number;
  anisotropy?: number;
  uploadQueue?: UploadQueue | null;
  /** Load the dielectric ARH (AO/Roughness/Height) twin instead of ARM when cooked. Default false. */
  useArh?: boolean;
  signal?: AbortSignal;
}

export interface Ktx2MaterialSet {
  readonly id: string;
  readonly maps: {
    readonly color: CompressedTexture | Texture;
    readonly arm: CompressedTexture | Texture;
    readonly normal: CompressedTexture | Texture;
  };
  readonly normalEncoding: Ktx2NormalEncoding;
  readonly heightInB: boolean;
  readonly compressed: true;
  dispose(): void;
}

export function getKtx2Loader(renderer: unknown, decoderURL?: string, workers?: number): Promise<unknown>;
export function loadKtx2MaterialSet(baseUrl: string, id: string, options?: Ktx2MaterialSetOptions): Promise<Ktx2MaterialSet>;

export interface CutPrefetcherOptions {
  renderer?: WebGLRenderer | null;
  uploadQueue?: UploadQueue | null;
  ktx2?: NonNullable<GLTFLoader['ktx2Loader']> | null;
  decoderURL?: string;
  meshopt?: NonNullable<GLTFLoader['meshoptDecoder']> | 'auto' | boolean;
  anisotropy?: number;
}

export interface CutPrefetcher {
  readonly pending: number;
  readonly size: number;
  prefetchMaterial(baseUrl: string, id: string, options?: Ktx2MaterialSetOptions): Promise<Ktx2MaterialSet>;
  prefetchModel(url: string | URL, options?: ModelLoadOptions): Promise<ModelAsset>;
  prefetchUrl(url: string | URL, options?: { signal?: AbortSignal }): Promise<ArrayBuffer>;
  get(key: string): unknown;
  warmAll(): Promise<void>;
  clear(): void;
  dispose(): void;
}

export function createCutPrefetcher(options?: CutPrefetcherOptions): CutPrefetcher;
