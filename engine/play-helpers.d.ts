import type { Camera, Object3D } from 'three';

export interface SaveSlotHandle<T = any> {
  readonly key: string;
  readonly version: number;
  hasSave(): boolean;
  save(data: T): boolean;
  load(fallback?: T | null): T | null;
  clear(): boolean;
}

export function createSaveSlot<T = any>(
  gameId: string,
  options?: { version?: number; storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null }
): SaveSlotHandle<T>;

export function hitstop(
  rigOrClock: { clock?: { scale: number } } | { scale: number },
  seconds?: number,
  options?: { slowScale?: number }
): () => void;

export interface DialogueShotHandle {
  readonly mode: 'a' | 'b' | 'two-shot';
  cut(speaker?: 'a' | 'b' | 'two-shot', instant?: boolean): any;
  update(dt: number): void;
}

export function dialogueShot(
  actorA: Object3D,
  actorB: Object3D,
  options: { camera: Camera; side?: 'left' | 'right'; freq?: number; damping?: number }
): DialogueShotHandle;

export function showCaption(
  text: string,
  options?: { speaker?: string; duration?: number; container?: HTMLElement | null }
): () => void;

export function showChoices(
  options: ReadonlyArray<string | { text: string }>,
  config?: { title?: string; container?: HTMLElement | null }
): Promise<number>;
