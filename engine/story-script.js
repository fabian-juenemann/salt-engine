// Clock-driven coroutine / gesture story runner for interactive Salt scenes.
// Complements timeline-based Director when pacing belongs to the visitor's hand:
// write linear chapters with `yield* s.wait(sec)`, `yield* s.waitUntil(pred, { hints })`,
// `yield* s.whileHeld(pred, duration)`, and `yield* s.say(mixer, key, text)`.
// Driven strictly by `dt` (freezes cleanly with WorldClock / pause), with chapter jumping for `__saltScrub`.

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function normalizeHints(hints) {
  if (!Array.isArray(hints) || !hints.length) return [];
  const out = [];
  for (const h of hints) {
    if (Array.isArray(h) && h.length >= 2) {
      out.push({ after: Math.max(0, Number(h[0]) || 0), text: String(h[1]) });
    } else if (h && typeof h === 'object' && h.text) {
      out.push({ after: Math.max(0, Number(h.after) || 0), text: String(h.text) });
    }
  }
  out.sort((a, b) => a.after - b.after);
  return out;
}

export class StoryScript {
  constructor({
    onCaption = null,
    onHint = null,
    onChapter = null,
    onEnd = null,
    clock = null
  } = {}) {
    this._onCaption = typeof onCaption === 'function' ? onCaption : null;
    this._onHint = typeof onHint === 'function' ? onHint : null;
    this._onChapter = typeof onChapter === 'function' ? onChapter : null;
    this._onEnd = typeof onEnd === 'function' ? onEnd : null;
    this._clock = clock ?? null;

    this._chapters = [];
    this._chapterIndex = -1;
    this._gen = null;
    this._epoch = 0;
    this._paused = false;
    this._done = false;
    this._running = false;
    this._disposed = false;
    this._waiting = false;
    this._idleTime = 0;
    this._elapsed = 0;
    this._captionText = '';
    this._captionTimer = 0;
    this._hintText = '';
    this._lastDt = 0;
    this._ctx = this._makeContext();
  }

  get chapterNames() { return this._chapters.map(c => c.name); }
  get chapterIndex() { return this._chapterIndex; }
  get chapterName() { return this._chapters[this._chapterIndex]?.name ?? null; }
  get running() { return this._running; }
  get paused() { return this._paused; }
  get done() { return this._done; }
  get waiting() { return this._waiting; }
  get idleTime() { return this._idleTime; }
  get elapsed() { return this._elapsed; }
  get captionText() { return this._captionText; }
  get hintText() { return this._hintText; }
  get progress() {
    if (!this._chapters.length) return 0;
    if (this._done) return 1;
    if (this._chapterIndex < 0) return 0;
    return clamp(this._chapterIndex / this._chapters.length, 0, 1);
  }

  chapter(name, fn) {
    if (typeof name !== 'string' || !name.trim()) throw new TypeError('StoryScript.chapter expects a non-empty chapter name');
    if (typeof fn !== 'function') throw new TypeError('StoryScript.chapter expects a generator function');
    const clean = name.trim();
    const existing = this._chapters.findIndex(c => c.name === clean);
    if (existing >= 0) this._chapters[existing] = { name: clean, fn };
    else this._chapters.push({ name: clean, fn });
    return this;
  }

  _setCaption(text, duration = 0) {
    const next = text ? String(text) : '';
    this._captionText = next;
    this._captionTimer = duration > 0 ? duration : 0;
    this._onCaption?.(next);
  }

  _setHint(text) {
    const next = text ? String(text) : '';
    if (next === this._hintText) return;
    this._hintText = next;
    this._onHint?.(next);
  }

  _makeContext() {
    const self = this;
    const ctx = {
      get dt() { return self._lastDt; },
      get elapsed() { return self._elapsed; },
      get chapterName() { return self.chapterName; },
      caption(text, duration = 0) {
        self._setCaption(text, duration);
      },
      clearCaption() {
        self._setCaption('', 0);
      },
      hint(text) {
        self._setHint(text);
      },
      clearHint() {
        self._setHint('');
      },
      *wait(seconds) {
        const target = Math.max(0, Number(seconds) || 0);
        if (target <= 0) return;
        let t = 0;
        while (t < target) {
          const dt = yield;
          t += dt;
        }
      },
      *waitUntil(predicate, {
        hints = null,
        hint = null,
        hintAfter = 6,
        minWait = 0,
        maxWait = Infinity,
        onAuto = null
      } = {}) {
        if (typeof predicate !== 'function') throw new TypeError('waitUntil expects a predicate function');
        const list = normalizeHints(hints ?? (hint ? [[hintAfter, hint]] : []));
        let t = 0;
        let hintCursor = -1;
        self._waiting = true;
        self._idleTime = 0;
        try {
          while (true) {
            if (t >= minWait && predicate(t)) return true;
            if (t >= maxWait) {
              onAuto?.(self);
              return false;
            }
            for (let i = list.length - 1; i >= 0; i--) {
              if (t >= list[i].after) {
                if (hintCursor !== i) {
                  hintCursor = i;
                  self._setHint(list[i].text);
                }
                break;
              }
            }
            const dt = yield;
            t += dt;
            self._idleTime = t;
          }
        } finally {
          self._waiting = false;
          self._idleTime = 0;
          if (list.length) self._setHint('');
        }
      },
      *whileHeld(predicate, duration = 1, {
        decay = 0.5,
        onProgress = null,
        hints = null,
        hint = null,
        hintAfter = 6
      } = {}) {
        if (typeof predicate !== 'function') throw new TypeError('whileHeld expects a predicate function');
        const goal = Math.max(1e-4, Number(duration) || 1);
        const list = normalizeHints(hints ?? (hint ? [[hintAfter, hint]] : []));
        let held = 0;
        let idle = 0;
        let hintCursor = -1;
        self._waiting = true;
        self._idleTime = 0;
        try {
          while (true) {
            const dt = yield;
            const active = Boolean(predicate());
            if (active) {
              held = Math.min(goal, held + dt);
              idle = 0;
              if (hintCursor >= 0) {
                hintCursor = -1;
                self._setHint('');
              }
            } else {
              held = Math.max(0, held - dt * Math.max(0, Number(decay) || 0));
              idle += dt;
            }
            self._idleTime = idle;
            const p = clamp(held / goal, 0, 1);
            onProgress?.(p, active);
            if (p >= 1) return true;
            if (!active) {
              for (let i = list.length - 1; i >= 0; i--) {
                if (idle >= list[i].after) {
                  if (hintCursor !== i) {
                    hintCursor = i;
                    self._setHint(list[i].text);
                  }
                  break;
                }
              }
            }
          }
        } finally {
          self._waiting = false;
          self._idleTime = 0;
          if (list.length) self._setHint('');
        }
      },
      *say(mixer, key, text = '', {
        duration = 0,
        pad = 0.25,
        playOptions = null
      } = {}) {
        if (text) self._setCaption(text, 0);
        let voice = null;
        if (mixer && typeof mixer.play === 'function' && key) {
          voice = mixer.play(key, { speech: true, ...(playOptions || {}) });
        }
        try {
          if (duration > 0) {
            yield* ctx.wait(duration);
          } else if (voice) {
            let waited = 0;
            while (voice.active || voice.pendingLoad) {
              const dt = yield;
              waited += dt;
              if (waited > 60) break;
            }
            if (pad > 0) yield* ctx.wait(pad);
          } else if (text) {
            const est = Math.max(1.2, Math.min(8, text.length * 0.055));
            yield* ctx.wait(est);
          }
        } finally {
          if (voice && (voice.active || voice.pendingLoad) && typeof voice.stop === 'function') {
            try { voice.stop(); } catch {}
          }
          if (text) self._setCaption('', 0);
        }
        return voice;
      }
    };
    return ctx;
  }

  _enterChapter(index) {
    const prev = this._gen;
    this._epoch++;
    this._gen = null;
    if (prev?.return) {
      try { prev.return(); } catch {}
    }
    this._waiting = false;
    this._idleTime = 0;
    this._setHint('');
    this._setCaption('', 0);
    if (this._disposed) return false;
    if (index < 0 || index >= this._chapters.length) {
      this._chapterIndex = this._chapters.length;
      this._done = true;
      this._running = false;
      this._onEnd?.(this);
      return false;
    }
    const epoch = this._epoch;
    this._chapterIndex = index;
    this._done = false;
    this._running = true;
    const ch = this._chapters[index];
    this._onChapter?.(ch.name, index, this);
    if (this._epoch !== epoch || this._disposed || !this._running) return false;
    const it = ch.fn(this._ctx);
    if (this._epoch !== epoch || this._disposed || !this._running) return false;
    if (!it || typeof it.next !== 'function') {
      return this._enterChapter(index + 1);
    }
    this._gen = it;
    this._lastDt = 0;
    const first = it.next(0);
    if (this._epoch !== epoch || this._gen !== it || this._disposed || !this._running) {
      return false;
    }
    if (first.done) {
      return this._enterChapter(index + 1);
    }
    return true;
  }

  start(chapterNameOrIndex = 0) {
    this._disposed = false;
    this._paused = false;
    this._elapsed = 0;
    return this.jump(chapterNameOrIndex);
  }

  jump(chapterNameOrIndex) {
    if (!this._chapters.length) return this;
    let idx = 0;
    if (typeof chapterNameOrIndex === 'number') {
      if (!Number.isFinite(chapterNameOrIndex)) {
        throw new RangeError('StoryScript.jump expects a finite chapter index or name');
      }
      idx = clamp(Math.floor(chapterNameOrIndex), 0, this._chapters.length - 1);
    } else if (typeof chapterNameOrIndex === 'string') {
      idx = this._chapters.findIndex(c => c.name === chapterNameOrIndex);
      if (idx < 0) throw new RangeError(`Unknown StoryScript chapter "${chapterNameOrIndex}". Chapters: ${this.chapterNames.join(', ')}`);
    } else if (chapterNameOrIndex !== undefined) {
      throw new TypeError('StoryScript.jump expects a chapter index or name');
    }
    this._enterChapter(idx);
    return this;
  }

  scrub(progress01) {
    if (!this._chapters.length) return this;
    const p = clamp(Number(progress01) || 0, 0, 1);
    const idx = Math.min(this._chapters.length - 1, Math.floor(p * this._chapters.length));
    return this.jump(idx);
  }

  restart() {
    return this.start(0);
  }

  pause(value = true) {
    this._paused = Boolean(value);
    return this;
  }

  update(dt) {
    if (this._disposed || this._paused || this._done || !this._running || !this._gen) return this;
    const step = this._clock && typeof this._clock.forwardDt === 'number'
      ? Math.max(0, this._clock.forwardDt)
      : Math.max(0, Number(dt) || 0);
    if (step <= 0) return this;

    this._elapsed += step;
    this._lastDt = step;

    if (this._captionTimer > 0) {
      this._captionTimer -= step;
      if (this._captionTimer <= 0) {
        this._captionTimer = 0;
        this._setCaption('', 0);
      }
    }

    const activeGen = this._gen;
    const epoch = this._epoch;
    const res = activeGen.next(step);
    if (this._epoch !== epoch || this._gen !== activeGen || this._disposed || !this._running) {
      return this;
    }
    if (res.done) {
      this._enterChapter(this._chapterIndex + 1);
    }
    return this;
  }

  dispose() {
    this._disposed = true;
    this._epoch++;
    const prev = this._gen;
    this._gen = null;
    this._running = false;
    this._waiting = false;
    if (prev?.return) {
      try { prev.return(); } catch {}
    }
    this._setHint('');
    this._setCaption('', 0);
  }
}
