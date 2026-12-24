import type {Camera,Object3D,Scene,Texture,WebGLRenderer,WebGLRenderTarget} from 'three';

export interface TreeMemory {
  geometry: number;
  images: number;
  total: number;
  textures: number;
  materials: number;
}
export interface DisposeTreeOptions {
  maps?: boolean;
  material?: boolean;
  geometry?: boolean;
  detach?: boolean;
  /** Only close images owned exclusively by the tree. Defaults to false. */
  closeImages?: boolean;
}
/** Estimated payload including declared or generated mip levels. */
export function textureBytes(texture: Texture): number;
/** Attribute byte ranges and unique texture sources in this tree. */
export function memoryOf(root: Object3D): TreeMemory;
export function disposeTree(root: Object3D, options?: DisposeTreeOptions): void;

export class BudgetError extends RangeError {}
export interface AssetLease<T> {
  readonly value: T | undefined;
  readonly loaded: boolean;
  readonly ready: Promise<T>;
  /** Safe to call more than once. Stop using the value after releasing it. */
  release(): void;
}
export interface AssetPoolOptions<T> {
  /** Default 48 MiB. */
  bytes?: number;
  /** Reserve before loading and check the measured size before preparation. */
  strict?: boolean;
  /** Zero discards every unpinned value immediately. */
  maxIdleBytes?: number;
  dispose?: (value: T) => void;
}
export interface AssetPoolReport {
  limit: number;
  used: number;
  reserved: number;
  /** Peak charged loaded bytes. */
  peak: number;
  /** Peak sum of charged loaded bytes and pending reservations. */
  peakCommitted: number;
  protectedBytes: number;
  idleBytes: number;
  count: number;
  pending: number;
  idle: number;
  hits: number;
  misses: number;
  evictions: number;
}
export class AssetPool<T = unknown, K = unknown> {
  constructor(options?: AssetPoolOptions<T>);
  readonly limit: number;
  readonly strict: boolean;
  readonly maxIdleBytes: number;
  readonly used: number;
  readonly reserved: number;
  readonly pending: number;
  readonly available: number;
  /** Free bytes plus idle entries that can be evicted. */
  readonly reclaimable: number;
  readonly idleBytes: number;
  readonly closed: boolean;
  readonly hits: number;
  readonly misses: number;
  readonly evictions: number;
  readonly peak: number;
  readonly peakCommitted: number;
  has(key: K): boolean;
  peek(key: K): T | undefined;
  makeRoom(bytes: number): boolean;
  /** Lower the charge of a loaded value that now takes less. False if it is not loaded or not smaller. */
  shrink(key: K, bytes: number): boolean;
  /** Share one load per key. A strict unknown charge holds all reclaimable bytes until measured. */
  acquire<V extends T = T>(key: K, load: (signal: AbortSignal) => V | PromiseLike<V>,
    bytes?: number | ((value: V) => number), estimate?: number,
    prepare?: (value: V, signal: AbortSignal) => unknown | PromiseLike<unknown>): AssetLease<V>;
  trim(target?: number): void;
  report(): AssetPoolReport;
  dispose(): void;
}

/** Distinct ordinary and compiled uniform textures, excluding renderer attachments. */
export function resourceTextures(renderer: WebGLRenderer, root: Object3D): Set<Texture>;
export interface WarmResourcesOptions {
  /** Setting a camera enables compileAsync before the texture pass. */
  camera?: Camera;
  scene?: Scene;
  /** Compile for this target. Defaults to the current binding. Pass null for the screen. */
  target?: WebGLRenderTarget|null;
  signal?: AbortSignal;
  /** Number of distinct uploads allowed in one slice. Default 2. */
  maxUploads?: number;
  /** Yield after an upload crosses this slice duration. Default 2 ms. */
  budgetMs?: number;
  yieldFrame?: () => PromiseLike<unknown>;
}
export interface WarmResourcesReport {
  textures: number;
  yields: number;
  maxMs: number;
  totalMs: number;
}
export function warmResources(renderer: WebGLRenderer, root: Object3D, options?: WarmResourcesOptions): Promise<WarmResourcesReport>;
