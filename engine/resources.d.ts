import type {Camera,Object3D,Vector3} from 'three';
import type {View,PixelLevel} from './visibility.js';
import type {AssetPool,AssetPoolReport} from './lifetime.js';
export {View,InstanceField} from './visibility.js';
export {AssetPool,BudgetError,disposeTree,memoryOf,textureBytes,warmResources} from './lifetime.js';

export interface CellPreparation {
  signal: AbortSignal;
  id: number;
  level: number;
  camera: Camera;
}
export type PrepareCell = (root: Object3D, context: CellPreparation) => unknown | PromiseLike<unknown>;
export interface StreamLevel extends PixelLevel {
  /** Return a private root, detached and ready for material preparation. */
  load(signal: AbortSignal): Object3D | PromiseLike<Object3D>;
  /** Fixed charge or measured payload. The default uses memoryOf. */
  bytes?: number | ((root: Object3D) => number);
  /** Reservation while the root is loading. */
  estimate?: number;
  /** Previously measured charge used for admission when bytes is a function. */
  cost?: number;
  /** Overrides the world hook for this tier. */
  prepare?: PrepareCell;
}
export interface StreamWorldOptions {
  parent?: Object3D;
  /** Default 64 MiB with strict accounting. */
  bytes?: number;
  strict?: boolean;
  maxIdleBytes?: number;
  /** Concurrent distinct loads across updates and prefetch tickets. */
  parallel?: number;
  /** Cold view-driven starts per update. */
  perFrame?: number;
  minPixels?: number;
  hysteresis?: number;
  margin?: number;
  /** Blend duration in seconds. */
  fade?: number;
  upgradeReserve?: number;
  retryFrames?: number;
  dispose?: (root: Object3D) => void;
  prepare?: PrepareCell;
  onError?: (error: unknown, cellId: number) => void;
}
export interface StreamCell {
  readonly id: number;
  readonly center: Vector3;
  readonly radius: number;
  readonly levels: readonly StreamLevel[];
  readonly proxy?: Object3D;
  readonly active: number;
  readonly desired: number;
  readonly inView: boolean;
  readonly object: Object3D | null;
  readonly transition: boolean;
}
export interface StreamTicket {
  readonly loaded: number;
  readonly skipped: number;
  /** Keep until the target camera's cut update has returned. Idempotent. */
  release(): void;
}
export interface StreamReport extends AssetPoolReport {
  visible: number;
  loaded: number;
  uncovered: number;
  proxies: number;
  loading: number;
  blocked: number;
  failed: number;
  fading: number;
  tickets: number;
  prefetched: number;
  peakLoading: number;
  canceled: number;
  scans: number;
  plans: number;
  prefetchPlans: number;
}
export class StreamWorld {
  constructor(options?: StreamWorldOptions);
  readonly group: Object3D;
  readonly view: View;
  readonly pool: AssetPool<Object3D,string>;
  readonly cells: readonly StreamCell[];
  readonly closed: boolean;
  readonly loading: number;
  readonly visible: number;
  readonly ready: number;
  readonly uncovered: number;
  readonly blocked: number;
  readonly failed: number;
  readonly generation: number;
  add(center: Pick<Vector3,'x'|'y'|'z'>, radius: number, levels: readonly StreamLevel[], proxy?: Object3D): number;
  /** Call after editing an existing cell center. */
  invalidate(): void;
  prefetch(camera: Camera, height: number, options?: {signal?: AbortSignal; maxCells?: number}): Promise<StreamTicket>;
  update(camera: Camera, height: number, options?: {time?: number; cut?: boolean}): void;
  report(): StreamReport;
  dispose(): void;
}
