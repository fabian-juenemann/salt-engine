export type ReactorRushPolicy = 'skip-to-latest' | 'finish-fast' | 'queue';

export interface ReactorIdleHook<C = Record<string, unknown>> {
  after?: number;
  fire?: (ctx: C) => void;
  reset?: (ctx: C) => void;
}

export interface ReactorOptions<C = Record<string, unknown>> {
  /** How to respond when a visitor rushes ahead while a reaction is mid-flight. Default 'skip-to-latest'. */
  ifRushed?: ReactorRushPolicy;
  onIdle?: ReactorIdleHook<C> | null;
}

export interface ReactorRuleOptions<C = Record<string, unknown>> {
  /** Predicate returning true once the reaction should trigger. */
  trigger: (ctx: C) => boolean;
  /** Comic pause / anticipation seconds before acting. Default 0. */
  think?: number;
  /** Smooth reaction action duration in seconds. Default 0.8. */
  duration?: number;
  onThink?: ((u: number, ctx: C) => void) | null;
  onStart?: ((ctx: C) => void) | null;
  /** Called with smoothstep progress u in [0..1] during action (and 0 on reset, 1 on snap). */
  onUpdate?: ((u: number, ctx: C) => void) | null;
  /** Called once when the reaction lands/completes (trigger CameraShake, ParticleCloud burst, IndustrialFoley.hit). */
  onLand?: ((ctx: C) => void) | null;
  /** Optional deterministic end-state snap used by syncTo() and skip-to-latest. */
  onSnap?: ((ctx: C) => void) | null;
  /** Optional deterministic reset used when scrubbing backward or restarting. */
  onReset?: ((ctx: C) => void) | null;
}

export class Reactor<C = Record<string, unknown>> {
  constructor(options?: ReactorOptions<C>);
  ifRushed: ReactorRushPolicy;
  onIdle: ReactorIdleHook<C> | null;
  readonly active: { id: string; state: string; elapsed: number } | null;
  when(id: string, rule: ReactorRuleOptions<C>): this;
  update(dt?: number, ctx?: C): this;
  /** Deterministically snap all triggered rules to done and unreached rules to idle (use in __saltScrub / Director.seek). */
  syncTo(ctx?: C): this;
  reset(ctx?: C): this;
  dispose(): void;
}
export {};
