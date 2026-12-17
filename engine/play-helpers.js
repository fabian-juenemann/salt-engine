// Salt 1.5 Creative & Game-Feel Helpers:
//   - createSaveSlot(): versioned localStorage persistence with corrupt-JSON safety
//   - showCaption() / showChoices(): click-safe WCAG-shadowed caption & dialogue choice overlay
//   - hitstop(): crisp 40-80 ms impact freeze over WorldClock (overlapping-safe)
//   - dialogueShot(): 180-degree-rule-safe OTS / two-shot dialogue camera framing via framePair + Spring3

import { framePair, applyCameraPose } from './camera-guide.js';
import { Spring3 } from './spring.js';

/**
 * Versioned localStorage save slot for 15-minute games and branching stories.
 * Never throws on private browsing, quota errors, or corrupted JSON.
 */
export function createSaveSlot(gameId, { version = 1, storage = null } = {}) {
  const key = `salt_save_${String(gameId || 'world').replace(/[^a-zA-Z0-9_-]/g, '_')}_v${version}`;
  const getStore = () => {
    if (storage) return storage;
    try { return globalThis.localStorage ?? null; } catch { return null; }
  };
  return {
    key,
    version,
    hasSave() {
      try { return getStore()?.getItem(key) != null; } catch { return false; }
    },
    save(data) {
      const st = getStore();
      if (!st) return false;
      try {
        st.setItem(key, JSON.stringify({ v: version, ts: Date.now(), data }));
        return true;
      } catch { return false; }
    },
    load(fallback = null) {
      const st = getStore();
      if (!st) return fallback;
      try {
        const raw = st.getItem(key);
        if (raw == null) return fallback;
        const parsed = JSON.parse(raw);
        if (!parsed || parsed.v !== version) return fallback;
        return parsed.data ?? fallback;
      } catch { return fallback; }
    },
    clear() {
      try { getStore()?.removeItem(key); return true; } catch { return false; }
    }
  };
}

const activeHitstops = new WeakMap();

/**
 * Brief game-feel impact freeze (`40-80 ms`) over a Salt `WorldClock` or `StageRig`.
 * Safe to trigger repeatedly without permanently zeroing `clock.scale`.
 */
export function hitstop(rigOrClock, seconds = 0.06, { slowScale = 0.02 } = {}) {
  const clock = rigOrClock?.clock ?? rigOrClock;
  if (!clock || typeof clock.scale !== 'number') return () => {};
  if (clock.paused) return () => {};
  const durMs = Math.max(10, Math.min(600, Math.round((Number(seconds) || 0.06) * 1000)));
  const prev = activeHitstops.get(clock);
  const restoreScale = prev ? prev.restoreScale : (clock.scale > 0.05 ? clock.scale : 1);
  if (prev?.timer) clearTimeout(prev.timer);
  clock.scale = Math.max(0, Math.min(0.5, Number(slowScale) || 0));
  const finish = () => {
    const cur = activeHitstops.get(clock);
    if (cur?.timer) clearTimeout(cur.timer);
    activeHitstops.delete(clock);
    if (!clock.paused) clock.scale = restoreScale;
  };
  const timer = setTimeout(finish, durMs);
  activeHitstops.set(clock, { timer, restoreScale });
  return finish;
}

/**
 * 180-degree-rule-safe dialogue camera controller built on `framePair` + `Spring3`.
 * Call `cut('a' | 'b' | 'two-shot')` on speaker changes and `update(dt)` each frame.
 */
export function dialogueShot(actorA, actorB, {
  camera,
  side = 'right',
  freq = 3.2,
  damping = 0.92
} = {}) {
  if (!camera) throw TypeError('dialogueShot requires a camera');
  const eyeSpring = new Spring3([camera.position.x, camera.position.y, camera.position.z], { freq, damping });
  const lookSpring = new Spring3([0, 1.4, 0], { freq, damping });
  let targetFov = camera.fov || 45;
  let activeMode = 'two-shot';

  function solve(speaker = 'two-shot') {
    activeMode = speaker;
    const mode = speaker === 'two-shot' ? 'two-shot' : 'ots';
    const oppSide = side === 'left' ? 'right' : 'left';
    const pair = speaker === 'b'
      ? framePair(actorB, actorA, { mode, side: oppSide })
      : framePair(actorA, actorB, { mode, side });
    const pose = Array.isArray(pair?.shots) ? pair.shots[0] : (pair?.pose ?? pair);
    return pose;
  }

  return {
    get mode() { return activeMode; },
    cut(speaker = 'two-shot', instant = false) {
      const pose = solve(speaker);
      if (!pose?.eye || !pose?.look) return pose;
      if (pose.fov) targetFov = pose.fov;
      if (instant) {
        eyeSpring.set(pose.eye);
        lookSpring.set(pose.look);
        applyCameraPose(camera, pose);
      } else {
        eyeSpring.x.target = pose.eye[0];
        eyeSpring.y.target = pose.eye[1];
        eyeSpring.z.target = pose.eye[2];
        lookSpring.x.target = pose.look[0];
        lookSpring.y.target = pose.look[1];
        lookSpring.z.target = pose.look[2];
      }
      return pose;
    },
    update(dt) {
      const eye = eyeSpring.step(dt);
      const look = lookSpring.step(dt);
      camera.position.copy(eye);
      camera.lookAt(look);
      if (Math.abs(camera.fov - targetFov) > 0.05) {
        camera.fov += (targetFov - camera.fov) * Math.min(1, dt * 6);
        camera.updateProjectionMatrix();
      }
    }
  };
}

let captionTimer = null;

/**
 * Click-safe, WCAG-shadowed subtitle caption bar (`pointer-events: none` so it never blocks 3D drags).
 */
export function showCaption(text, { speaker = '', duration = 4.5, container = null } = {}) {
  const doc = globalThis.document;
  if (!doc) return () => {};
  const root = container ?? doc.body;
  let el = doc.getElementById('caption');
  if (!el) {
    el = doc.createElement('div');
    el.id = 'caption';
    Object.assign(el.style, {
      position: 'fixed', left: '50%', bottom: '36px', transform: 'translateX(-50%)',
      maxWidth: 'min(760px, 88vw)', padding: '9px 18px', borderRadius: '10px',
      background: 'rgba(10,12,16,0.78)', color: '#f6f3ee', font: '500 16px/1.45 system-ui,sans-serif',
      textAlign: 'center', textShadow: '0 1px 3px rgba(0,0,0,0.85)',
      pointerEvents: 'none', zIndex: '18', transition: 'opacity .2s ease'
    });
    root.appendChild(el);
  }
  if (captionTimer) { clearTimeout(captionTimer); captionTimer = null; }
  const msg = String(text ?? '').trim();
  if (!msg) {
    el.style.opacity = '0';
    el.textContent = '';
    return () => {};
  }
  el.textContent = speaker ? `${speaker}: ${msg}` : msg;
  el.style.opacity = '1';
  const hide = () => { if (el) el.style.opacity = '0'; };
  if (duration > 0) captionTimer = setTimeout(hide, Math.round(duration * 1000));
  return hide;
}

/**
 * Promise-based dialogue choice overlay with 1..9 keyboard shortcuts (1-line bridge to `saltkit-webgl/story`).
 * Resolves to the chosen index (`0..options.length-1`).
 */
let activeChoiceCancel = null;

export function showChoices(options = [], { title = '', container = null } = {}) {
  const doc = globalThis.document;
  if (!doc || !Array.isArray(options) || !options.length) return Promise.resolve(0);
  const root = container ?? doc.body;
  if (activeChoiceCancel) { activeChoiceCancel(); activeChoiceCancel = null; }
  return new Promise(resolve => {
    const prev = doc.getElementById('salt-choices');
    if (prev) prev.remove();
    const box = doc.createElement('div');
    box.id = 'salt-choices';
    Object.assign(box.style, {
      position: 'fixed', left: '50%', bottom: '92px', transform: 'translateX(-50%)',
      display: 'flex', flexDirection: 'column', gap: '8px', minWidth: '280px', maxWidth: 'min(560px, 90vw)',
      padding: '12px', borderRadius: '12px', background: 'rgba(10,12,16,0.86)',
      border: '1px solid rgba(255,255,255,0.16)', zIndex: '22', fontFamily: 'system-ui,sans-serif'
    });
    if (title) {
      const hdr = doc.createElement('div');
      hdr.textContent = title;
      Object.assign(hdr.style, { fontSize: '12px', opacity: '0.72', color: '#f4efe6', padding: '0 4px 2px' });
      box.appendChild(hdr);
    }
    let settled = false;
    const finish = idx => {
      if (settled) return;
      settled = true;
      if (activeChoiceCancel === cancel) activeChoiceCancel = null;
      globalThis.removeEventListener?.('keydown', onKey, true);
      box.remove();
      resolve(idx);
    };
    const cancel = () => finish(-1);
    activeChoiceCancel = cancel;
    const onKey = e => {
      const n = Number(e.key);
      if (n >= 1 && n <= options.length) {
        e.preventDefault();
        finish(n - 1);
      }
    };
    options.forEach((opt, i) => {
      const label = typeof opt === 'string' ? opt : (opt?.text ?? String(opt));
      const btn = doc.createElement('button');
      btn.type = 'button';
      btn.textContent = `${i + 1}. ${label}`;
      Object.assign(btn.style, {
        textAlign: 'left', padding: '10px 14px', borderRadius: '8px', cursor: 'pointer',
        background: 'rgba(255,255,255,0.08)', color: '#f8f5ef', border: '1px solid rgba(255,255,255,0.16)',
        font: '500 14px/1.35 system-ui,sans-serif'
      });
      btn.addEventListener('click', () => finish(i));
      box.appendChild(btn);
    });
    globalThis.addEventListener?.('keydown', onKey, true);
    root.appendChild(box);
  });
}
