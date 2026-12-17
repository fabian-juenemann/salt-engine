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
  run(items: PrewarmItem[], options?: {
    camera?: Camera;
    scene?: Scene;
    shouldYield?: () => boolean;
    target?: WebGLRenderTarget | null;
  }): Promise<boolean>;
  schedule(fn: () => void, options?: { delayMs?: number; idleTimeoutMs?: number }): () => void;
  reset(): void;
  readonly state: PrewarmState;
}

export function createStagePrewarmer(
  stage: Stage,
  options?: { pauseMs?: number }
): StagePrewarmer;
