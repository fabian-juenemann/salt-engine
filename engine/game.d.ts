export type SceneResource = { dispose(): unknown } | (() => unknown);
export interface SceneContext<S = unknown,P = unknown> {
  readonly id: string;
  readonly params: P | undefined;
  readonly state: S;
  readonly game: Game<S,P>;
  readonly time: number;
  readonly active: boolean;
  /** Aborted on cancellation, failure, replacement or shutdown. */
  readonly signal: AbortSignal;
  /** Register once. Late registrations are released immediately. */
  own<T extends SceneResource>(resource: T): T;
}
export interface GameScene<S = unknown,P = unknown> {
  /** Optional user object for the rendering host. */
  root?: unknown;
  enter?(context: SceneContext<S,P>): void | PromiseLike<void>;
  update?(dt: number, context: SceneContext<S,P>): void;
  pause?(paused: boolean, context: SceneContext<S,P>): void;
  dispose?(): void | PromiseLike<void>;
}
export type SceneFactory<S = unknown,P = unknown> =
  (context: SceneContext<S,P>) => GameScene<S,P> | PromiseLike<GameScene<S,P>>;
export type ScenePhase = 'prepare' | 'update' | 'pause' | 'change' | 'dispose';
export interface GameOptions<S,P> {
  state?: S;
  paused?: boolean;
  onChange?: (scene: GameScene<S,P> | null, context: SceneContext<S,P> | null) => void;
  onError?: (error: unknown, id: string, phase: ScenePhase) => void;
}
export class Game<S = undefined,P = unknown> {
  constructor(scenes?: Record<string,SceneFactory<S,P>>, options?: GameOptions<S,P>);
  readonly state: S;
  readonly id: string | null;
  readonly pending: string | null;
  readonly scene: GameScene<S,P> | null;
  readonly time: number;
  readonly paused: boolean;
  readonly disposed: boolean;
  readonly error: unknown;
  add(id: string, create: SceneFactory<S,P>): this;
  /** True on activation, false on cancellation. Rejects a failed preparation. */
  go(id: string, params?: P, options?: { signal?: AbortSignal }): Promise<boolean>;
  cancel(): boolean;
  update(dt: number): boolean;
  pause(flag?: boolean): this;
  stop(): this;
  dispose(): void;
}

export type Snapshot<T> = T extends object ? { readonly [K in keyof T]: Snapshot<T[K]> } : T;
export interface SaveStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}
export interface WorldOptions<T extends object> {
  key: string;
  schema?: string;
  version?: number;
  initial: T;
  /** A missing adapter uses localStorage lazily. Null disables persistence. */
  storage?: SaveStorage | null;
  validate?: (data: Readonly<Record<string,unknown>>) => boolean;
  migrate?: (data: Readonly<Record<string,unknown>>, from: number, to: number) => T;
}
export type LoadResult = 'missing' | 'loaded' | 'migrated' | 'corrupt' | 'invalid' | 'schema' | 'version' | 'unavailable';
export type SaveResult = 'saved' | 'quota' | 'conflict' | 'unavailable';
export class WorldState<T extends object> {
  constructor(options: WorldOptions<T>);
  readonly key: string;
  readonly schema: string;
  readonly version: number;
  readonly revision: number;
  readonly dirty: boolean;
  readonly error: unknown;
  readonly value: Snapshot<T>;
  change(edit: (draft: T) => void): boolean;
  reset(): boolean;
  subscribe(listener: (value: Snapshot<T>, previous: Snapshot<T>, revision: number) => void): () => boolean;
  load(): LoadResult;
  save(options?: { overwrite?: boolean }): SaveResult;
}
