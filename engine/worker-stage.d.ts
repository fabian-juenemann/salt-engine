import type { BrowserLinkOptions } from './browser-link.js';

export interface WorkerStageOptions<T, U> extends Pick<BrowserLinkOptions, 'controls' | 'hover' | 'suspendOnBlur'> {
  /** Initial structured-cloneable state sent before the first frame. */
  initial?: T;
  /** Read the latest input state after DOM dispatch. */
  sample?: (canvas: HTMLCanvasElement) => T;
  onMessage?: (value: U) => void;
  onError?: (error: Error) => void;
  signal?: AbortSignal;
  timeoutMs?: number;
  offscreen?: boolean;
}
export interface WorkerStageHandle<T> {
  readonly canvas: HTMLCanvasElement;
  readonly suspended: boolean;
  readonly disposed: boolean;
  /** Schedule a coalesced snapshot. */
  request(): void;
  /** Send a distinct update immediately, optionally transferring ownership. */
  send(value: T, transfer?: Transferable[]): void;
  /** Suspend independently of the worker's own pause. Returns an idempotent release. */
  hold(): () => void;
  dispose(): Promise<void>;
}
export function openWorkerStage<T = unknown, U = unknown>(
  parent: HTMLElement, url: string | URL, options?: WorkerStageOptions<T, U>
): Promise<WorkerStageHandle<T> | null>;

export interface WorkerStageSetup<T, U> {
  canvas: OffscreenCanvas;
  width: number;
  height: number;
  initial: T | undefined;
  emit(value: U, transfer?: Transferable[]): void;
}
export interface WorkerStageScene<T> {
  stage: {
    readonly canvas: HTMLCanvasElement | OffscreenCanvas;
    readonly width: number;
    readonly height: number;
    hold(): () => void;
    use(task: () => void): () => boolean;
    resize(width: number, height: number): void;
    start(): void;
    request(): void;
    dispose(): void;
  };
  update?: (value: T) => void;
}
export function installWorkerStage<T = unknown, U = unknown>(
  create: (setup: WorkerStageSetup<T, U>) => WorkerStageScene<T> | Promise<WorkerStageScene<T>>
): void;
