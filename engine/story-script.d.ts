import type { PlayOptions, Voice } from './audio.js';

export type StoryHintSpec = readonly [number, string] | { after: number; text: string };

export interface StoryWaitUntilOptions {
  /** Escalating idle hints: [[6, 'Hold the door'], [14, 'Press Space']]. */
  hints?: readonly StoryHintSpec[] | null;
  /** Single hint shortcut shown after `hintAfter` idle seconds. */
  hint?: string | null;
  /** Idle seconds before showing `hint`. Default 6. */
  hintAfter?: number;
  /** Minimum wait seconds even if predicate is already true. Default 0. */
  minWait?: number;
  /** Optional timeout seconds after which the wait auto-advances and calls `onAuto`. */
  maxWait?: number;
  onAuto?: ((script: StoryScript) => void) | null;
}

export interface StoryWhileHeldOptions {
  /** Progress decay per second when released. Default 0.5. */
  decay?: number;
  onProgress?: ((progress01: number, active: boolean) => void) | null;
  hints?: readonly StoryHintSpec[] | null;
  hint?: string | null;
  hintAfter?: number;
}

export interface StorySayOptions {
  /** Explicit hold seconds; when 0, waits until voice finishes + `pad`. */
  duration?: number;
  /** Extra pause seconds after voice ends. Default 0.25. */
  pad?: number;
  playOptions?: PlayOptions | null;
}

export interface StoryAudioMixer {
  play(key: string, options?: PlayOptions): Voice | null;
}

export interface StoryContext {
  readonly dt: number;
  readonly elapsed: number;
  readonly chapterName: string | null;
  caption(text: string, duration?: number): void;
  clearCaption(): void;
  hint(text: string): void;
  clearHint(): void;
  wait(seconds: number): Generator<void, void, number>;
  waitUntil(predicate: (idleSeconds: number) => boolean, options?: StoryWaitUntilOptions): Generator<void, boolean, number>;
  whileHeld(predicate: () => boolean, duration?: number, options?: StoryWhileHeldOptions): Generator<void, boolean, number>;
  say(mixer: StoryAudioMixer | null, key: string | null, text?: string, options?: StorySayOptions): Generator<void, Voice | null, number>;
}

export type StoryChapterFn = (s: StoryContext) => Generator<void, void, number>;

export interface StoryScriptOptions {
  onCaption?: ((text: string) => void) | null;
  onHint?: ((text: string) => void) | null;
  onChapter?: ((name: string, index: number, script: StoryScript) => void) | null;
  onEnd?: ((script: StoryScript) => void) | null;
  /** Optional WorldClock; when provided, update() reads `clock.forwardDt` so pausing freezes scripts automatically. */
  clock?: { readonly forwardDt: number } | null;
}

/**
 * Clock-driven coroutine story runner for gesture-led interactive experiences.
 * Use when pacing belongs to the visitor's hand (`yield* s.waitUntil(...)`, `yield* s.whileHeld(...)`)
 * with escalating idle hints and chapter jumping for `__saltScrub`.
 */
export class StoryScript {
  constructor(options?: StoryScriptOptions);
  readonly chapterNames: string[];
  readonly chapterIndex: number;
  readonly chapterName: string | null;
  readonly running: boolean;
  readonly paused: boolean;
  readonly done: boolean;
  readonly waiting: boolean;
  readonly idleTime: number;
  readonly elapsed: number;
  readonly captionText: string;
  readonly hintText: string;
  readonly progress: number;
  chapter(name: string, fn: StoryChapterFn): this;
  start(chapterNameOrIndex?: string | number): this;
  jump(chapterNameOrIndex: string | number): this;
  scrub(progress01: number): this;
  restart(): this;
  pause(value?: boolean): this;
  update(dt: number): this;
  dispose(): void;
}
