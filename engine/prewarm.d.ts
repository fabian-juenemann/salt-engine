import type { Camera, Object3D, Scene, WebGLRenderTarget } from 'three';
import type { Stage } from './runtime.js';

export interface PrewarmItem {
  key: string;
  object: Object3D | null | undefined;
  parent?: Object3D | null;
  keepVisible?: () => boolean;
  keepParentVisible?: () => boolean;
}

export interface PrewarmState {
  done: boolean;
  count: number;
  total: number;
}

export interface StagePrewarmer {
  /** False means the queue stopped early. Call run again when the Stage is ready. */
  run(items: PrewarmItem[], options?: {
    camera?: Camera;
    scene?: Scene;
    shouldYield?: () => boolean;
    target?: WebGLRenderTarget | null;
  }): Promise<boolean>;
  schedule(fn: () => void, options?: { delayMs?: number; idleTimeoutMs?: number }): () => void;
  /** Stop a pending queue and forget completed links. Context loss does this automatically. */
  reset(): void;
  readonly state: PrewarmState;
}

export function createStagePrewarmer(
  stage: Stage,
  options?: {
    /** Delay between links, with no delay after the final link. */
    pauseMs?: number;
    compileFn?: (renderer: Stage['renderer'], object: Object3D, camera: Camera, scene: Scene,
      target: WebGLRenderTarget | null | undefined) => unknown;
  }
): StagePrewarmer;
