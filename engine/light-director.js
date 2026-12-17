import { INTENTS, directLight } from './light-direction.js';
import { improveFocus } from './focus-light.js';

const FOCUS_EPS = 1e-5;
import { readLightFrame, releaseLightScratch } from './light-frame.js';
import { analyzeLightFrame } from './light-review.js';

const MIN_IMPROVEMENT = 0.03;
const TIE_EPS = 1e-6;
const SETTING_EPS = 1e-4;
const MAX_CORRECTIONS = 2;
const MAX_EXCLUDE = 8;
const RECT_EPS = 1e-6;

function abortError(signal) {
  if (signal?.reason !== undefined) return signal.reason;
  if (typeof DOMException === 'function') return new DOMException('Light direction aborted', 'AbortError');
  const err = new Error('Light direction aborted');
  err.name = 'AbortError';
  return err;
}

function checkSignal(signal) {
  if (signal?.aborted) throw abortError(signal);
}

function intInRange(v, min, max, name) {
  if (typeof v !== 'number' || !Number.isInteger(v) || v < min || v > max) {
    throw new RangeError(`Expected ${name} integer between ${min} and ${max}`);
  }
  return v;
}

function validateRect(rect, label) {
  if (!Array.isArray(rect) || rect.length !== 4) throw new TypeError(`Expected ${label} rect [x, y, w, h]`);
  const [x, y, w, h] = rect;
  if (![x, y, w, h].every(n => typeof n === 'number' && Number.isFinite(n))) {
    throw new RangeError(`Expected finite ${label} rect coordinates`);
  }
  if (x < 0 || y < 0 || w <= 0 || h <= 0 || x > 1 || y > 1 || w > 1 || h > 1 ||
      x + w > 1 + RECT_EPS || y + h > 1 + RECT_EPS) {
    throw new RangeError(`${label} rect out of [0, 1] bounds`);
  }
}

function copyNumbers(obj) {
  if (!obj || typeof obj !== 'object') return null;
  const out = {};
  for (const [k, v] of Object.entries(obj)) {
    if (typeof v === 'number' && Number.isFinite(v)) out[k] = v;
  }
  return out;
}

function sameSettings(a, b) {
  if (a === b) return true;
  if (!a || !b) return false;
  const ka = Object.keys(a);
  if (ka.length !== Object.keys(b).length) return false;
  for (let i = 0; i < ka.length; i++) {
    const k = ka[i];
    if (!Object.hasOwn(b, k) || Math.abs(a[k] - b[k]) > SETTING_EPS) return false;
  }
  return true;
}

function sameState(a, b) {
  return sameSettings(a.settings, b.settings) && Math.abs(a.focusEV - b.focusEV) <= FOCUS_EPS;
}

function isClipped(ev, metrics) {
  const white = metrics?.frame?.white ?? 0;
  const limit = ev?.goals?.white?.[1];
  return (Array.isArray(ev?.issues) && ev.issues.includes('highlights-clipped'))
    || (typeof limit === 'number' && Number.isFinite(limit) && white > limit);
}

function improvedEnough(bestLoss, candLoss) {
  return bestLoss > 0 && (bestLoss - candLoss) / bestLoss >= MIN_IMPROVEMENT - 1e-9;
}

function decide(best, cand, isSeed) {
  if (cand.metrics.frame.black>Math.max(cand.eval.goals.black[1],best.metrics.frame.black+.005))
    return {kept:false,reason:'crushed'};
  if (cand.clipped && (!best.clipped || cand.white >= best.white - SETTING_EPS)) {
    return { kept: false, reason: 'clipped' };
  }
  if (best.accepted) {
    if (!cand.accepted) return { kept: false, reason: 'regressed' };
    if (isSeed && cand.loss <= best.loss + TIE_EPS) return { kept: true, reason: 'seed-tie' };
    if (improvedEnough(best.loss, cand.loss)) return { kept: true, reason: 'improved' };
    return { kept: false, reason: cand.loss > best.loss + TIE_EPS ? 'regressed' : 'insufficient-improvement' };
  }
  if (cand.accepted && cand.loss <= best.loss + TIE_EPS) return { kept: true, reason: 'accepted' };
  if (best.clipped && !cand.clipped && cand.loss <= best.loss + TIE_EPS) return { kept: true, reason: 'unclipped' };
  if (cand.loss > best.loss + TIE_EPS) return { kept: false, reason: 'regressed' };
  if (improvedEnough(best.loss, cand.loss)) return { kept: true, reason: 'improved' };
  return { kept: false, reason: 'insufficient-improvement' };
}

function summarizeState(s) {
  return {
    focusEV:s.focusEV,loss: s.loss,
    accepted: s.accepted,
    clipped: s.clipped,
    issues: [...s.issues],
    metrics: {
      frame: copyNumbers(s.metrics.frame),
      subject: copyNumbers(s.metrics.subject),
      background: copyNumbers(s.metrics.background),
      contrastEV: typeof s.metrics.contrastEV === 'number' && Number.isFinite(s.metrics.contrastEV)
        ? s.metrics.contrastEV : null,
    },
  };
}

// Synchronously calibrate scene lighting on load or cut (never during active play).
export function directScene(stage, options = {}) {
  if (!stage || typeof stage !== 'object') throw new TypeError('Expected stage object');
  if (typeof stage.draw !== 'function') throw new TypeError('Expected stage.draw function');
  if (stage.disposed) throw new Error('Stage is disposed');
  if (stage.lost || stage.renderer?.getContext?.()?.isContextLost?.()) throw new Error('WebGL context is lost');
  if (stage.drawing) throw new Error('Do not re-enter Stage.draw');

  const control = stage.lightControl;
  if (!control || typeof control !== 'object' || typeof control.report !== 'function') {
    throw new TypeError('Expected stage.lightControl with report()');
  }
  if (control.disposed) throw new Error('Light control is disposed');
  if (options === null || typeof options !== 'object' || Array.isArray(options)) {
    throw new TypeError('Expected options object');
  }

  const {
    intent = 'natural', subject = null, exclude = null,
    width = 192, height = 108, steps = 2, beforeDraw = null, signal = null,
    focus:focusCtrl=control.focus??null,
  } = options;

  if (!INTENTS.includes(intent)) throw new RangeError('Unknown lighting intent');
  intInRange(width, 1, 1024, 'width');
  intInRange(height, 1, 1024, 'height');
  intInRange(steps, 0, 3, 'steps');
  if (beforeDraw !== null && typeof beforeDraw !== 'function') throw new TypeError('Expected beforeDraw function');
  if (signal !== null && (typeof signal !== 'object' || typeof signal.aborted !== 'boolean')) {
    throw new TypeError('Expected AbortSignal');
  }
  checkSignal(signal);

  const reviewOpts = {};
  if (subject !== null) {
    validateRect(subject, 'subject');
    reviewOpts.subject = subject;
  }
  if (exclude !== null) {
    if (!Array.isArray(exclude)) throw new TypeError('Expected exclude rect array');
    if (exclude.length > MAX_EXCLUDE) throw new RangeError(`Expected at most ${MAX_EXCLUDE} exclude rects`);
    for (let i = 0; i < exclude.length; i++) validateRect(exclude[i], `exclude[${i}]`);
    reviewOpts.exclude = exclude;
  }

  const studio=control.studio,savedSettings=studio.capture();
  if (focusCtrl && (typeof focusCtrl.apply!=='function'||typeof focusCtrl.restore!=='function'||
      !Number.isFinite(focusCtrl.ev)||focusCtrl.disposed))throw TypeError('Expected active focus light');
  const baseFocusEV=focusCtrl?.ev??0;
  let touchedStudio=false,appliedSettings=savedSettings,touchedFocus=false,appliedFocusEV=baseFocusEV;
  function restoreBaselineStudio(){studio.set(savedSettings)}
  function restoreBaselineFocus(){
    if (baseFocusEV===0) focusCtrl.restore();
    else focusCtrl.apply(baseFocusEV)
  }
  function syncState(settings,ev){
    if (!sameSettings(appliedSettings,settings)){
      touchedStudio=true;studio.set(settings);appliedSettings=settings
    }
    if (focusCtrl && Math.abs(appliedFocusEV-ev)>FOCUS_EPS){
      touchedFocus=true;
      if (ev===baseFocusEV) restoreBaselineFocus();
      else focusCtrl.apply(ev);
      appliedFocusEV=focusCtrl.ev
    }
  }

  function runDraw(kind, step, settings) {
    checkSignal(signal);
    if (stage.disposed) throw new Error('Stage is disposed');
    if (stage.lost || stage.renderer?.getContext?.()?.isContextLost?.()) throw new Error('WebGL context is lost');
    if (stage.drawing) throw new Error('Do not re-enter Stage.draw');
    if (beforeDraw) {
      beforeDraw({ stage, intent, kind, step, focusEV:appliedFocusEV, settings: copyNumbers(settings) });
      checkSignal(signal);
    }
    // Each candidate gets a clean lens history and identical world time.
    control.lens?.cut?.();
    stage.draw(0);
    checkSignal(signal);
  }

  function measure(kind, step, settings, focusEV) {
    runDraw(kind, step, settings);
    const frame = readLightFrame(stage, { width, height });
    const metrics=analyzeLightFrame(frame.rgba,frame.width,frame.height,reviewOpts);
    if(subject!==null&&(!metrics.subject.samples||!metrics.background.samples))
      throw RangeError('Need samples in subject and background');
    if (!metrics?.frame || metrics.frame.samples < 1) throw new RangeError('Light frame has no unexcluded samples');
    const scene = control.report();
    const ev = directLight({ intent, scene, metrics, prior: settings });
    if (!ev || typeof ev !== 'object' || typeof ev.loss !== 'number' || !Number.isFinite(ev.loss) ||
        typeof ev.accepted !== 'boolean' || !Array.isArray(ev.issues)) {
      throw new TypeError('Invalid directLight evaluation');
    }
    const clipped = isClipped(ev, metrics);
    return {
      kind, focusEV, settings: copyNumbers(settings), metrics, scene, eval: ev,
      loss: ev.loss, accepted: ev.accepted && !clipped, clipped,
      white: metrics.frame.white ?? 0, issues: [...ev.issues],
    };
  }

  function proposeFocus(state) {
    if (!focusCtrl || !subject) return null;
    const measured = {
      contrastEV: state.metrics.contrastEV,
      frame: state.metrics.frame,
      clipped: state.clipped,
      issues: state.issues,
    };
    const goals = state.eval.goals;
    const nextEV = improveFocus(measured, goals, state.focusEV);
    return Math.abs(nextEV - state.focusEV) > FOCUS_EPS ? nextEV : null;
  }

  const baseSettings = savedSettings;
  const attempts = [];
  const tried = [{ settings: baseSettings, focusEV: baseFocusEV }];
  let base;
  let best;

  function tryCandidate(kind, rawSettings, rawFocusEV) {
    const nextSettings = copyNumbers(rawSettings);
    if (!nextSettings) return false;
    const nextFocusEV = focusCtrl ? rawFocusEV : 0;
    if (tried.some(s => sameState(s, { settings: nextSettings, focusEV: nextFocusEV }))) return false;
    syncState(nextSettings, nextFocusEV);
    const actualFocusEV = focusCtrl ? appliedFocusEV : 0;
    if (Math.abs(actualFocusEV - nextFocusEV) > FOCUS_EPS &&
        tried.some(s => sameState(s, { settings: nextSettings, focusEV: actualFocusEV }))) {
      return false;
    }
    tried.push({ settings: nextSettings, focusEV: actualFocusEV });
    const step = attempts.length + 1;
    const cand = measure(kind, step, nextSettings, actualFocusEV);
    const { kept, reason } = decide(best, cand, kind === 'seed');
    const entry = {
      step, kind, settings: nextSettings, loss: cand.loss, accepted: cand.accepted,
      clipped: cand.clipped, issues: [...cand.issues], kept, reason,
    };
    if (focusCtrl) entry.focusEV = cand.focusEV;
    attempts.push(entry);
    if (kept) best = cand;
    return kept;
  }

  try {
    base = measure('baseline', 0, baseSettings, baseFocusEV);
    best = base;
    appliedSettings = base.settings;

    if (steps > 0) {
      const seedPlan = directLight({ intent, scene: base.scene });
      if (seedPlan?.settings && !sameSettings(seedPlan.settings, base.settings)) {
        tryCandidate('seed', seedPlan.settings, best.focusEV);
      }
      let corrections = 0;
      let correctionStalled = false;
      let focusStalled = false;
      while (!best.accepted && attempts.length < steps) {
        const nextFocus = !focusStalled ? proposeFocus(best) : null;
        if (nextFocus !== null && !tried.some(s => sameState(s, { settings: best.settings, focusEV: nextFocus }))) {
          if (tryCandidate('focus', best.settings, nextFocus)) {
            correctionStalled = false;
          } else {
            focusStalled = true;
          }
          continue;
        }
        const next = !correctionStalled && corrections < MAX_CORRECTIONS ? best.eval.settings : null;
        if (next && !tried.some(s => sameState(s, { settings: next, focusEV: best.focusEV }))) {
          corrections++;
          if (tryCandidate('correction', next, best.focusEV)) {
            focusStalled = false;
          } else {
            correctionStalled = true;
          }
          continue;
        }
        break;
      }
    }

    const needStudio = !sameSettings(appliedSettings, best.settings);
    const needFocus = Math.abs(appliedFocusEV - best.focusEV) > FOCUS_EPS;
    if (needStudio || needFocus) {
      syncState(best.settings, best.focusEV);
      runDraw('restore', attempts.length, best.settings);
    }
  } catch (err) {
    if (touchedFocus && focusCtrl && !focusCtrl.disposed) restoreBaselineFocus();
    if (touchedStudio && !stage.disposed && !control.disposed) restoreBaselineStudio();
    if ((touchedStudio || touchedFocus) && !stage.disposed && !control.disposed && !stage.lost) {
      try { control.lens?.cut?.(); stage.draw(0); } catch {}
    }
    throw err;
  } finally {
    releaseLightScratch(stage);
  }

  let reason;
  if (best === base) {
    reason = best.accepted ? 'baseline-accepted' : (steps === 0 ? 'baseline-only' : (attempts.length ? 'held' : 'no-change'));
  } else if (base.accepted && best.accepted && best.kind === 'seed') {
    reason = 'seed-preferred';
  } else {
    reason = best.accepted ? 'accepted' : 'improved';
  }

  return {
    intent,focusEV:best.focusEV,
    settings: copyNumbers(best.settings),
    before: summarizeState(base),
    after: summarizeState(best),
    attempts,
    accepted: best.accepted,
    reason,
  };
}
