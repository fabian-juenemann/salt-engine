// Reactive character/world state machine with comic timing, idle hesitation detection,
// rush handling ('skip-to-latest' | 'finish-fast' | 'queue') and seek/scrub-safe snapSync.

/**
 * Reactive character & world behavior controller sitting beside Director and GrabRig.
 * Keeps character reactions, comic pauses, landings and rush recovery deterministic and scrub-safe.
 */
export class Reactor {
  constructor({ ifRushed = 'skip-to-latest', onIdle = null } = {}) {
    this.ifRushed = ifRushed;
    this.onIdle = onIdle; // { after: sec, fire(ctx), reset?(ctx) }
    this.rules = [];
    this.active = null;
    this.queue = [];
    this._idleTime = 0;
    this._idleFired = false;
    this._lastSignature = null;
    this._disposed = false;
  }

  /**
   * Register an ordered reactive beat.
   * trigger(ctx) -> boolean starts the beat once when it turns true.
   */
  when(id, {
    trigger,
    think = 0,
    duration = 0.8,
    onThink = null,
    onStart = null,
    onUpdate = null,
    onLand = null,
    onSnap = null,
    onReset = null
  } = {}) {
    if (typeof trigger !== 'function') throw TypeError(`Reactor.when("${id}") requires a trigger(ctx) function`);
    const rule = {
      id: String(id),
      trigger,
      think: Math.max(0, Number(think) || 0),
      duration: Math.max(0.001, Number(duration) || 0.8),
      onThink,
      onStart,
      onUpdate,
      onLand,
      onSnap,
      onReset,
      state: 'idle', // 'idle' | 'queued' | 'thinking' | 'acting' | 'done'
      elapsed: 0
    };
    this.rules.push(rule);
    return this;
  }

  _finishRule(rule, ctx, silent = false) {
    if (rule.onSnap) {
      rule.onSnap(ctx, rule);
    } else {
      rule.onUpdate?.(1, ctx, rule);
    }
    if (!silent) rule.onLand?.(ctx, rule);
    rule.state = 'done';
    rule.elapsed = rule.think + rule.duration;
  }

  _startRule(rule, ctx) {
    this.active = rule;
    rule.elapsed = 0;
    if (rule.think > 0) {
      rule.state = 'thinking';
      rule.onThink?.(0, ctx, rule);
    } else {
      rule.state = 'acting';
      rule.onStart?.(ctx, rule);
      rule.onUpdate?.(0, ctx, rule);
    }
  }

  /**
   * Advance reactions in real time inside stage.start(dt).
   */
  update(dt = 1 / 60, ctx = {}) {
    if (this._disposed) return this;
    const safeDt = Math.max(0, Math.min(Number(dt) || 0, 0.12));

    // Track visitor idle/hesitation based on ctx.progress or ctx.activity
    const sig = ctx?.progress !== undefined ? Math.round(ctx.progress * 200) : null;
    if (sig !== null && sig !== this._lastSignature) {
      this._lastSignature = sig;
      this._idleTime = 0;
      if (this._idleFired) {
        this._idleFired = false;
        this.onIdle?.reset?.(ctx);
      }
    } else if (this.onIdle && !this.active) {
      this._idleTime += safeDt;
      if (!this._idleFired && this._idleTime >= (this.onIdle.after ?? 6)) {
        this._idleFired = true;
        this.onIdle.fire?.(ctx);
      }
    }

    // Detect newly satisfied triggers
    const newlyTriggered = [];
    for (const r of this.rules) {
      if (r.state === 'idle' && r.trigger(ctx)) {
        newlyTriggered.push(r);
      }
    }

    if (newlyTriggered.length) {
      for (const r of newlyTriggered) {
        r.state = 'queued';
        this.queue.push(r);
      }
      if (this.ifRushed === 'skip-to-latest') {
        // Snap active beat + all older queued beats cleanly to completion, start the newest beat fresh!
        const latest = this.queue.pop();
        if (this.active && this.active !== latest) {
          this._finishRule(this.active, ctx, false);
          this.active = null;
        }
        while (this.queue.length) {
          const older = this.queue.shift();
          this._finishRule(older, ctx, false);
        }
        if (latest) this._startRule(latest, ctx);
      }
    }

    if (!this.active && this.queue.length) {
      this._startRule(this.queue.shift(), ctx);
    }

    if (this.active) {
      const r = this.active;
      const speedMul = (this.ifRushed === 'finish-fast' && this.queue.length > 0) ? 3.2 : 1.0;
      r.elapsed += safeDt * speedMul;
      if (r.state === 'thinking') {
        if (r.elapsed < r.think) {
          r.onThink?.(Math.min(1, r.elapsed / r.think), ctx, r);
        } else {
          r.onThink?.(1, ctx, r);
          r.state = 'acting';
          r.onStart?.(ctx, r);
        }
      }
      if (r.state === 'acting') {
        const actT = r.elapsed - r.think;
        const u = Math.max(0, Math.min(1, actT / r.duration));
        const smooth = u * u * (3 - 2 * u);
        r.onUpdate?.(smooth, ctx, r);
        if (u >= 1) {
          r.state = 'done';
          this.active = null;
          r.onLand?.(ctx, r);
          if (this.queue.length) this._startRule(this.queue.shift(), ctx);
        }
      }
    }
    return this;
  }

  /**
   * Deterministically synchronize every rule to an arbitrary scrubbed/sought state (for __saltScrub & Director.seek).
   * Passed rules snap cleanly to their finished pose; unreached rules reset cleanly!
   */
  syncTo(ctx = {}) {
    this.active = null;
    this.queue.length = 0;
    this._idleTime = 0;
    this._idleFired = false;
    // Reset unreached rules in REVERSE order first (so chained state cleanly unwinds s3 -> s2 -> s1),
    // then snap triggered rules in FORWARD order (s1 -> s2 -> s3)!
    for (let i = this.rules.length - 1; i >= 0; i--) {
      const r = this.rules[i];
      if (!r.trigger(ctx)) {
        r.state = 'idle';
        r.elapsed = 0;
        if (r.onReset) r.onReset(ctx, r);
        else r.onUpdate?.(0, ctx, r);
      }
    }
    for (let i = 0; i < this.rules.length; i++) {
      const r = this.rules[i];
      if (r.trigger(ctx)) {
        this._finishRule(r, ctx, true);
      }
    }
    return this;
  }

  reset(ctx = {}) {
    this.active = null;
    this.queue.length = 0;
    this._idleTime = 0;
    this._idleFired = false;
    this._lastSignature = null;
    for (let i = this.rules.length - 1; i >= 0; i--) {
      const r = this.rules[i];
      r.state = 'idle';
      r.elapsed = 0;
      if (r.onReset) r.onReset(ctx, r);
      else r.onUpdate?.(0, ctx, r);
    }
    return this;
  }

  dispose() {
    this._disposed = true;
    this.active = null;
    this.queue.length = 0;
  }
}
