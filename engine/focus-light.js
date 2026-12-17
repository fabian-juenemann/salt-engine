// Local exposure of existing light sources, independent of global camera gain.
export const FOCUS_LIMITS = Object.freeze({
  contrastEV: Object.freeze([0.25, 1.5]), maxBoostEV: 0.65, stepEV: 0.325, marginEV: 0.1
});

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const finite = v => typeof v === 'number' && Number.isFinite(v);

function isClipped(m, g) {
  if (m?.clipped || (Array.isArray(m?.issues) && m.issues.includes('highlights-clipped'))) return true;
  const w = m?.frame?.white ?? m?.white, lim = Array.isArray(g?.white) ? g.white[1] : g?.white;
  return finite(w) && finite(lim) && w > lim;
}

export function improveFocus(measured, goals, priorEV = 0) {
  const prior = finite(priorEV) ? priorEV : 0;
  const c = measured?.contrastEV, target = goals?.contrastEV ?? FOCUS_LIMITS.contrastEV;
  const [lo, hi] = Array.isArray(target) ? target : [target, target];
  if (!finite(c) || !finite(lo) || !finite(hi) || lo > hi) return prior;
  if (isClipped(measured, goals) || (c >= lo && c <= hi)) return prior;
  const maxEV = finite(goals?.maxBoostEV) && goals.maxBoostEV >= 0 ? goals.maxBoostEV : FOCUS_LIMITS.maxBoostEV;
  const stepEV = Math.min(FOCUS_LIMITS.stepEV, maxEV), margin = Math.min(FOCUS_LIMITS.marginEV, (hi - lo) * 0.25);
  const err = c < lo ? lo + margin - c : hi - margin - c;
  return clamp(prior + clamp(err, -stepEV, stepEV), -maxEV, maxEV);
}

export function FocusLight({ uniforms, maxBoostEV = FOCUS_LIMITS.maxBoostEV } = {}) {
  const raw = Array.isArray(uniforms) ? uniforms : (uniforms && typeof uniforms === 'object' && finite(uniforms.value) ? [uniforms] : null);
  if (!raw) throw new TypeError('Expected uniforms array');
  if (!finite(maxBoostEV) || maxBoostEV < 0 || maxBoostEV > 6) throw new RangeError('Bad maxBoostEV');
  const slots = [], seen = new Set();
  for (const u of raw) {
    if (!u || typeof u !== 'object' || !finite(u.value)) throw new TypeError('Expected finite scalar uniform');
    if (!seen.has(u)) { seen.add(u); slots.push({ u, base: u.value, last: null }); }
  }
  let appliedEV = 0, disposed = false;
  const api = {
    get ev() { return appliedEV; },
    get disposed() { return disposed; },
    apply(ev) {
      if (!finite(ev)) throw new RangeError('Expected finite EV');
      if (disposed) return api;
      appliedEV = clamp(ev, -maxBoostEV, maxBoostEV);
      if (appliedEV === 0) return api.restore();
      const gain = 2 ** appliedEV;
      for (const s of slots) {
        const v = s.u.value;
        if (finite(v)) { if (s.last !== v) s.base = v; s.last = s.u.value = s.base * gain; }
      }
      return api;
    },
    restore() {
      if (disposed) return api;
      for (const s of slots) { if (s.last !== null && s.u.value === s.last) s.u.value = s.base; s.last = null; }
      appliedEV = 0;
      return api;
    },
    dispose() { if (!disposed) { api.restore(); disposed = true; slots.length = 0; } }
  };
  return api;
}
