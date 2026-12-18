import type { Camera, Object3D, PerspectiveCamera, Scene, Texture, WebGLRenderer, WebGLRenderTarget } from 'three';
import type { Stage } from './runtime.js';

export interface UploadQueueOptions {
  /** Maximum textures started per frame across all waiting batches. Default 3. */
  maxUploads?: number;
  /** Estimated bytes per frame including mip levels. Default 16 MiB. One larger map can progress alone. */
  maxBytes?: number;
  /** Stop starting work after this much CPU time. Default 2 ms. */
  budgetMs?: number;
  /** Ramp up slowly and back off under frame pressure using Stage measurements. Default true. */
  feedback?: boolean;
}
export interface UploadBatchOptions { signal?: AbortSignal }
export interface UploadPrepareOptions extends UploadBatchOptions {
  /** Enables compileAsync before collecting textures. */
  camera?: Camera;
  scene?: Scene;
  /** Compile for the pass's main WebGLRenderTarget, or the current target. Pass null for the screen. */
  target?: WebGLRenderTarget|null;
}
/** Probe whether createImageBitmap() honours `imageOrientation: 'flipY'` (false on Safari < 17). */
export function probeBitmapFlipY(): Promise<boolean>;

export class UploadQueue<C extends Camera = PerspectiveCamera> {
  constructor(stage: Stage<WebGLRenderer, C>, options?: UploadQueueOptions);
  readonly pending: number;
  readonly disposed: boolean;
  /** Resolves on CPU submission. Resources remain owned by the caller. */
  upload(textures: Iterable<Texture>, options?: UploadBatchOptions): Promise<void>;
  prepare(root: Object3D, options?: UploadPrepareOptions): Promise<void>;
  /** Decode HTMLImageElement source(s) off-thread, upload, restore originals, and close bitmaps. */
  uploadDecoded(texture: Texture, options?: UploadBatchOptions): Promise<boolean>;
  dispose(): void;
}
