// Safe, audited GLSL string patching for Three.js shaders.
// Replaces an exact anchor substring once and records misses in a module-level
// registry so qc-audit.auditShaderPatches() surfaces stale Three.js hooks.

import { hookMaterial, materialHooks } from './material-hooks.js';

const MAX_MISSES = 200;
const _misses = [];

/** Record a shader patch miss (used internally by replaceOnce and patchMaterial). */
export function recordShaderPatchMiss(entry) {
  if (!entry || typeof entry !== 'object') return;
  if (_misses.length >= MAX_MISSES) _misses.shift();
  _misses.push({
    scope: String(entry.scope ?? 'shader-patch'),
    what: String(entry.what ?? 'unknown'),
    count: Number.isFinite(entry.count) ? entry.count : 0,
    anchor: String(entry.anchor ?? '').slice(0, 120),
    time: Date.now()
  });
}

/** Return a shallow copy of all recorded shader patch misses. */
export function getShaderPatchMisses() {
  return _misses.slice();
}

/** Clear the shader patch miss registry (useful between test runs). */
export function clearShaderPatchMisses() {
  _misses.length = 0;
}

/**
 * Replace `from` with `to` inside `text` only when `from` occurs exactly once.
 * Throws TypeError by default (`strict: true`) if `from` matches 0 or >= 2 times,
 * and records the miss so `auditShaderPatches()` reports it.
 */
export function replaceOnce(text, from, to, what = 'shader anchor not unique', options = {}) {
  if (typeof text !== 'string' || typeof from !== 'string' || !from.length) {
    throw TypeError(`${options.scope ?? 'shader-patch'}: ${what}`);
  }
  const { strict = true, record = true, scope = 'shader-patch' } = options;
  const count = text.split(from).length - 1;
  if (count !== 1) {
    if (record) recordShaderPatchMiss({ scope, what, count, anchor: from });
    if (strict) throw TypeError(`${scope}: ${what} (expected 1 match, found ${count})`);
    return text;
  }
  return text.replace(from, () => String(to));
}

/**
 * Patch a Three.js ShaderMaterial (or built-in material via onBeforeCompile).
 * `stage` must be 'vertex' or 'fragment'. Returns true when matched synchronously
 * (for ShaderMaterial) or when the hook was installed (for built-in materials).
 */
export function patchMaterial(material, stage, from, to, options = {}) {
  if (!material || (stage !== 'vertex' && stage !== 'fragment')) {
    throw TypeError('patchMaterial: expected a Three.js material and stage "vertex" or "fragment"');
  }
  const field = stage === 'vertex' ? 'vertexShader' : 'fragmentShader';
  const label = options.label ?? material.name ?? material.type ?? 'material';
  const strict = options.strict !== false;
  const what = `${label} ${field}`;

  if (typeof material[field] === 'string' && material.isShaderMaterial) {
    const before = material[field];
    const after = replaceOnce(before, from, to, what, { strict, scope: 'patchMaterial' });
    if (after !== before) {
      material[field] = after;
      material.needsUpdate = true;
      return true;
    }
    return false;
  }

  // Three uses the callback's source text by default. It cannot see the
  // closed-over edits. Include the literal edit and its order in Salt's
  // composable key, without exposing the hook separators in user GLSL.
  const hooks = materialHooks(material);
  let index = 0;
  for (const id of hooks) {
    // Removed hooks leave gaps. A count can collide with a surviving edit.
    const m = /^salt-patch:(\d+):/.exec(id);
    if (m && Number.isSafeInteger(Number(m[1]) + 1)) index = Math.max(index, Number(m[1]) + 1);
  }
  const edit = JSON.stringify([stage, from, to, strict]).replaceAll('|', '\\u007c').replaceAll('~', '\\u007e');
  const apply = ({ shader }) => {
    shader[field] = replaceOnce(shader[field], from, to, what, { strict, scope: 'patchMaterial' });
  };
  // Match the existing lazy contract, including foreign compile callbacks.
  apply[Symbol.for('saltkit.shader-patch.deferred')] = true;
  hookMaterial(material, 'salt-patch:' + index + ':' + edit, apply);
  return true;
}
