// qc-audit: behavioral, geometry, semantic world-logic & screenshot-gate QC for Salt 2.0.
// Complements photoreal-audit.js (which validates technical pipeline health) by catching
// real-world visual and logical failures: spinning bones, cloth clipping, hollow/clamped
// near-camera meshes, green deciduous trees in winter, stacked color casts, dry rain,
// missing loading screens, broken WebGL programs, and uncaptured scene states.
import { Color, Euler, Quaternion, Vector3 } from 'three';
import { getShaderPatchMisses } from './shader-patch.js';

const _qA = new Quaternion();
const _qB = new Quaternion();
const _e = new Euler();
const _v = new Vector3();
const _c = new Color();

const RE_LEAF = /(?:leaf|leaves|foliage|canopy|blossom|petal|frond)/i;
const RE_EVERGREEN = /(?:cypress|pine|spruce|fir|cedar|juniper|ivy|evergreen|holly|conifer|needle|agave|cactus|palm|olive)/i;
const RE_FLOWER = /(?:rose|flower|blossom|daisy|sunflower|tulip|marigold|poppy|bloom)/i;
const RE_ROAD = /(?:road|asphalt|tarmac|pavement|street|track|plaza|square|sidewalk|cobble|ground)/i;
const RE_SPRAY = /(?:spray|smoke|mist|wake|fog|steam|plume)/i;

// ---------------------------------------------------------------------------
// 1. Safe helpers (preventing bugs by construction)
// ---------------------------------------------------------------------------

/** Snapshot the local rest quaternion of every Bone under root. */
export function captureRestPose(root) {
  const map = new Map();
  root?.traverse?.(o => {
    if (o?.isBone || o?.isSkinnedMesh === false && /bone/i.test(o?.type || '')) {
      map.set(o, o.quaternion.clone());
    }
  });
  return map;
}

/**
 * Assign a bone's local orientation strictly relative to its captured rest pose:
 *   bone.quaternion.copy(rest).multiply(offset)
 * Prevents unbounded per-frame `bone.rotation += delta` drift on untracked clip bones.
 */
export function setBoneOffsetFromRest(bone, restPose, offset) {
  if (!bone?.quaternion) return false;
  const rest = restPose instanceof Map ? restPose.get(bone) : restPose;
  if (!rest?.isQuaternion) return false;
  if (offset?.isQuaternion) {
    _qA.copy(offset);
  } else if (offset?.isEuler) {
    _qA.setFromEuler(offset);
  } else if (Array.isArray(offset) && offset.length >= 3) {
    _e.set(offset[0], offset[1], offset[2], offset[3] || 'XYZ');
    _qA.setFromEuler(_e);
  } else {
    _qA.set(offset?.x || 0, offset?.y || 0, offset?.z || 0, offset?.w ?? 1).normalize();
  }
  bone.quaternion.copy(rest).multiply(_qA);
  return true;
}

/** Attach standardized semantic metadata to an Object3D or Material for world-logic audits. */
export function tagSceneSemantics(target, tags = {}) {
  if (!target || typeof target !== 'object') return target;
  target.userData = target.userData || {};
  target.userData.saltSemantic = { ...(target.userData.saltSemantic || {}), ...tags };
  return target;
}

/** Automatically hide deciduous foliage & flowers during winter/snow while preserving evergreens. */
export function applySeasonalVisibility(root, season = 'summer', { snow = 0 } = {}) {
  const isWinter = season === 'winter' || snow > 0.35;
  let hidden = 0;
  let shown = 0;
  root?.traverse?.(o => {
    const sem = o?.userData?.saltSemantic;
    if (!sem) return;
    if (sem.foliage === 'deciduous' || sem.kind === 'flower' || sem.bloom === true) {
      o.visible = !isWinter;
      if (isWinter) hidden++;
      else shown++;
    }
  });
  return { hidden, shown, isWinter };
}

/**
 * Create a self-contained themed loading overlay with a live progress bar & percentage.
 * Theme presets: 'dark' | 'light' | 'linen' | 'cosmos'.
 */
export function createLoadingOverlay({
  title = 'Loading',
  subtitle = '',
  kicker = 'Salt 2.0',
  theme = 'dark',
  accent = null,
  container = typeof document !== 'undefined' ? document.body : null
} = {}) {
  if (!container || typeof document === 'undefined') {
    return { set() {}, done() {}, dispose() {}, element: null };
  }
  const palettes = {
    dark:   { bg: 'radial-gradient(ellipse at 50% 42%,#141c24 0%,#080c11 68%)', fg: '#f6f8fa', sub: '#aeb8c4', bar: '#ffffff1f', acc: accent || '#ff5240' },
    cosmos: { bg: 'radial-gradient(ellipse at 50% 42%,#101826 0%,#05070c 68%)', fg: '#fffdf9', sub: '#b8c2d0', bar: '#ffffff1c', acc: accent || '#ffda98' },
    linen:  { bg: 'radial-gradient(ellipse at 50% 45%,#f4ebd9 0%,#e6d7bc 75%)', fg: '#7c1d18', sub: '#5b4b3f', bar: '#7c1d1822', acc: accent || '#a32820' },
    light:  { bg: 'linear-gradient(180deg,#f5f7fa 0%,#e4e9f0 100%)',             fg: '#151b23', sub: '#4d5866', bar: '#151b231c', acc: accent || '#1d6ce0' }
  };
  const p = palettes[theme] || palettes.dark;
  const el = document.createElement('div');
  el.id = 'salt-loading-overlay';
  el.setAttribute('role', 'progressbar');
  el.setAttribute('aria-valuemin', '0');
  el.setAttribute('aria-valuemax', '100');
  el.setAttribute('aria-valuenow', '0');
  el.style.cssText = `position:fixed;inset:0;z-index:9999;display:grid;place-items:center;background:${p.bg};color:${p.fg};font-family:"Segoe UI",system-ui,sans-serif;transition:opacity .42s ease,visibility .42s ease;`;
  el.innerHTML = `
    <div style="width:min(420px,86vw);text-align:center">
      ${kicker ? `<div style="font:600 11px/1.3 inherit;letter-spacing:.24em;text-transform:uppercase;color:${p.acc};opacity:.9">${kicker}</div>` : ''}
      <div style="margin:.25em 0 .18em;font:600 clamp(30px,4.5vw,48px)/1.05 Georgia,serif;letter-spacing:.04em">${title}</div>
      ${subtitle ? `<div style="margin:0 0 24px;font:italic 400 15px/1.4 Georgia,serif;color:${p.sub}">${subtitle}</div>` : '<div style="height:22px"></div>'}
      <div style="height:4px;border-radius:99px;background:${p.bar};overflow:hidden">
        <div data-fill style="width:0%;height:100%;border-radius:99px;background:${p.acc};transition:width .16s ease-out"></div>
      </div>
      <div style="margin-top:10px;display:flex;justify-content:space-between;font-size:12.5px;color:${p.sub};font-variant-numeric:tabular-nums">
        <span data-msg>Wird vorbereitet …</span>
        <span data-pct style="color:${p.acc};font-weight:600">0 %</span>
      </div>
    </div>`;
  const fill = el.querySelector('[data-fill]');
  const msgEl = el.querySelector('[data-msg]');
  const pctEl = el.querySelector('[data-pct]');
  container.appendChild(el);
  let closed = false;
  return {
    element: el,
    set(pct, msg) {
      if (closed) return;
      const v = Math.max(0, Math.min(100, Math.round(Number(pct) || 0)));
      el.setAttribute('aria-valuenow', String(v));
      if (fill) fill.style.width = `${v}%`;
      if (pctEl) pctEl.textContent = `${v} %`;
      if (msg != null && msgEl) msgEl.textContent = String(msg);
    },
    done() {
      if (closed) return;
      this.set(100, 'Bereit');
      closed = true;
      el.style.opacity = '0';
      el.style.visibility = 'hidden';
      el.style.pointerEvents = 'none';
      setTimeout(() => el.remove(), 480);
    },
    dispose() { closed = true; el.remove(); }
  };
}

// ---------------------------------------------------------------------------
// 2. Auditors
// ---------------------------------------------------------------------------

/** Detect unbounded bone spinning/drift between two pose snapshots (e.g. `rotation += delta`). */
export function auditBoneDrift(poseA, poseB, { maxRadians = 1.6, maxPerSecond = 6.0, dt = 1.0 } = {}) {
  const issues = [];
  if (!(poseA instanceof Map) || !(poseB instanceof Map)) return issues;
  const sec = Math.max(1e-4, Number(dt) || 1.0);
  for (const [bone, qA] of poseA.entries()) {
    const qB = poseB.get(bone);
    if (!qA?.isQuaternion || !qB?.isQuaternion) continue;
    _qA.copy(qA).normalize();
    _qB.copy(qB).normalize();
    const angle = _qA.angleTo(_qB);
    const rate = angle / sec;
    if (angle > maxRadians || rate > maxPerSecond) {
      issues.push({
        code: 'BONE_DRIFT',
        severity: 'error',
        target: bone.name || 'Bone',
        message: `Bone "${bone.name || 'Bone'}" drifted ${angle.toFixed(2)} rad (${rate.toFixed(2)} rad/s) — check for per-frame rotation += delta.`
      });
    }
  }
  return issues;
}

/**
 * Check visible meshes close to the camera for:
 *  - open 3D boundary loops on single-sided geometry (hollow cut FPV arms/sleeves),
 *    welding vertices by quantized 3D position so UV seams never trigger false positives;
 *  - KHR_mesh_quantization Int8/Int16 normalized POSITION saturation at |v| >= 0.9999.
 */
export function auditNearCameraMeshes(scene, camera, { maxDistance = 1.4, maxBoundaryEdges = 4, checkQuantizedOverflow = true } = {}) {
  const issues = [];
  if (!scene?.traverseVisible || !camera?.getWorldPosition) return issues;
  const camPos = camera.getWorldPosition(new Vector3());
  const center = new Vector3();
  const seen = new Set();

  scene.traverseVisible(o => {
    if (!o.isMesh || !o.geometry?.attributes?.position) return;
    if (o.userData?.saltSemantic?.allowOpen === true) return;
    const geo = o.geometry;
    if (seen.has(geo)) return;
    if (!geo.boundingSphere) geo.computeBoundingSphere();
    if (!geo.boundingSphere) return;
    center.copy(geo.boundingSphere.center).applyMatrix4(o.matrixWorld);
    const worldRadius = geo.boundingSphere.radius * (o.matrixWorld.getMaxScaleOnAxis?.() || 1);
    const dist = center.distanceTo(camPos) - worldRadius;
    if (dist > maxDistance) return;
    seen.add(geo);

    const pos = geo.attributes.position;
    if (checkQuantizedOverflow && pos.normalized && (pos.array instanceof Int16Array || pos.array instanceof Int8Array)) {
      let pinned = 0;
      for (let i = 0; i < pos.count; i++) {
        const ax = Math.abs(pos.getX(i)), ay = Math.abs(pos.getY(i)), az = Math.abs(pos.getZ(i));
        if (ax >= 0.9998 || ay >= 0.9998 || az >= 0.9998) pinned++;
      }
      if (pinned >= 8) {
        issues.push({
          code: 'QUANTIZED_CLAMP',
          severity: 'warning',
          target: o.name || geo.type,
          message: `Near-camera mesh "${o.name || geo.type}" has ${pinned} normalized integer vertices pinned near ±1.0 — dequantize to Float32Array before extruding/editing.`
        });
      }
    }

    const mat = Array.isArray(o.material) ? o.material[0] : o.material;
    if (mat && mat.side === 2 /* DoubleSide */) return; // closed visually with backface rendering
    const idx = geo.index;
    const triCount = idx ? Math.floor(idx.count / 3) : Math.floor(pos.count / 3);
    if (triCount < 4 || triCount > 60000) return;
    const pKeys = new Array(pos.count);
    for (let i = 0; i < pos.count; i++) {
      _v.fromBufferAttribute(pos, i);
      pKeys[i] = `${Math.round(_v.x * 1e4)}_${Math.round(_v.y * 1e4)}_${Math.round(_v.z * 1e4)}`;
    }
    const edges = new Map();
    const getIdx = k => (idx ? idx.getX(k) : k);
    for (let t = 0; t < triCount; t++) {
      const a = getIdx(t * 3), b = getIdx(t * 3 + 1), c = getIdx(t * 3 + 2);
      const pairs = [[a, b], [b, c], [c, a]];
      for (const [u, v] of pairs) {
        const ku = pKeys[u], kv = pKeys[v];
        if (ku === kv) continue;
        const ek = ku < kv ? `${ku}|${kv}` : `${kv}|${ku}`;
        edges.set(ek, (edges.get(ek) || 0) + 1);
      }
    }
    let open = 0;
    for (const cnt of edges.values()) if (cnt === 1) open++;
    if (open > maxBoundaryEdges) {
      issues.push({
        code: 'OPEN_NEAR_MESH',
        severity: 'warning',
        target: o.name || geo.type,
        message: `Single-sided near-camera mesh "${o.name || geo.type}" has ${open} open 3D boundary edges (risk of hollow/transparent tube or cutout).`
      });
    }
  });
  return issues;
}

/** Check cloth vertex positions against spherical body colliders for interpenetration. */
export function auditClothInterpenetration(positions, colliders, { tolerance = 0.01 } = {}) {
  const issues = [];
  if (!positions || !Array.isArray(colliders) || !colliders.length) return issues;
  const isFlat = ArrayBuffer.isView(positions) || typeof positions[0] === 'number';
  const count = isFlat ? Math.floor(positions.length / 3) : positions.length;
  for (const col of colliders) {
    const cx = col.center?.x ?? col.center?.[0] ?? 0;
    const cy = col.center?.y ?? col.center?.[1] ?? 0;
    const cz = col.center?.z ?? col.center?.[2] ?? 0;
    const r = Number(col.radius) || 0;
    if (r <= 0) continue;
    let worst = 0, hits = 0;
    for (let i = 0; i < count; i++) {
      const px = isFlat ? positions[i * 3] : positions[i].x;
      const py = isFlat ? positions[i * 3 + 1] : positions[i].y;
      const pz = isFlat ? positions[i * 3 + 2] : positions[i].z;
      const pen = r - Math.hypot(px - cx, py - cy, pz - cz);
      if (pen > tolerance) {
        hits++;
        if (pen > worst) worst = pen;
      }
    }
    if (hits > 0) {
      issues.push({
        code: 'CLOTH_CLIPPING',
        severity: worst > 0.04 ? 'error' : 'warning',
        target: col.name || 'collider',
        message: `Cloth penetrates "${col.name || 'collider'}" by ${(worst * 100).toFixed(1)} cm (${hits} vertices).`
      });
    }
  }
  return issues;
}

/** Inspect compiled WebGL programs for link/compile failures (catches silent `useProgram: program not valid`). */
export function auditShaderHealth(renderer) {
  const issues = [];
  const gl = renderer?.getContext?.();
  const progs = renderer?.info?.programs;
  if (!gl || !Array.isArray(progs)) return issues;
  for (const p of progs) {
    if (!p?.program) continue;
    try {
      if (!gl.getProgramParameter(p.program, gl.LINK_STATUS)) {
        issues.push({
          code: 'SHADER_LINK_FAIL',
          severity: 'error',
          target: p.name || 'ShaderProgram',
          message: `Shader program "${p.name || 'ShaderProgram'}" failed to link.`,
          programLog: gl.getProgramInfoLog(p.program) || '',
          vertexLog: (p.vertexShader ? gl.getShaderInfoLog(p.vertexShader) : '')?.slice(0, 600) || '',
          fragmentLog: (p.fragmentShader ? gl.getShaderInfoLog(p.fragmentShader) : '')?.slice(0, 600) || ''
        });
      }
    } catch { /* ignore lost context */ }
  }
  return issues;
}

function colorBiasWarm(val) {
  if (val == null) return 0;
  try {
    _c.set(val);
    return _c.r - _c.b;
  } catch { return 0; }
}

/**
 * Deterministic semantic world-logic audit (zero AI cost).
 * Checks season/foliage coherence, rain/wetness, ice-rink asphalt, clothing vs. weather,
 * lamps vs. time of day, stacked color casts, double suns, point-disc spray & loading screens.
 */
export function auditWorldLogic(scene, state = {}) {
  const issues = [];
  const visionChecklist = [];
  const {
    season = null,
    weather = null,
    rain = 0,
    snow = 0,
    timeOfDay = 'day',
    wetness = null,
    sunColor = null,
    skyTint = null,
    fogColor = null,
    fillColor = null,
    sunDirections = null,
    expectedTexts = [],
    hasLoadingScreen = null,
    startupMs = 0
  } = state || {};

  const isWinter = season === 'winter' || snow > 0.35;
  const isRaining = weather === 'rain' || rain > 0.45;
  let deciduousHits = 0, flowerHits = 0, iceHits = 0, summerClothHits = 0, lampHits = 0, sprayHits = 0;

  scene?.traverseVisible?.(o => {
    const sem = o.userData?.saltSemantic || {};
    const name = o.name || '';
    const mats = Array.isArray(o.material) ? o.material : (o.material ? [o.material] : []);
    const matNames = mats.map(m => m?.name || '').join(' ');
    const full = `${name} ${matNames}`;
    const matSem = mats.reduce((acc, m) => ({ ...acc, ...(m?.userData?.saltSemantic || {}) }), {});
    const tag = { ...sem, ...matSem };

    if (o.isMesh && isWinter) {
      const isEvergreen = tag.foliage === 'evergreen' || RE_EVERGREEN.test(full);
      const isDeciduous = tag.foliage === 'deciduous' || (!isEvergreen && RE_LEAF.test(full) && !/bark|trunk|wood|branch|stem/i.test(matNames));
      if (isDeciduous && deciduousHits < 5) {
        deciduousHits++;
        issues.push({
          code: 'WL_DECIDUOUS_IN_WINTER',
          severity: 'error',
          target: full.trim() || 'mesh',
          message: `Laub/Blattwerk "${full.trim()}" ist im Winter (season=${season}, snow=${snow}) noch sichtbar.`
        });
      }
      if ((tag.kind === 'flower' || tag.bloom === true || (!isEvergreen && RE_FLOWER.test(full))) && flowerHits < 5) {
        flowerHits++;
        issues.push({
          code: 'WL_FLOWERS_IN_WINTER',
          severity: 'error',
          target: full.trim() || 'mesh',
          message: `Blühende Pflanze "${full.trim()}" ist im Winter noch sichtbar.`
        });
      }
    }

    if (o.isMesh && isRaining && (tag.kind === 'road' || RE_ROAD.test(full))) {
      for (const m of mats) {
        if (m?.isMeshStandardMaterial && !m.roughnessMap && m.roughness < 0.14 && iceHits < 3) {
          iceHits++;
          issues.push({
            code: 'WL_ICE_RINK_RAIN',
            severity: 'warning',
            target: m.name || name || 'road',
            message: `Regen-Fläche "${m.name || name}" hat gleichmäßige roughness=${m.roughness.toFixed(2)} ohne Roughness-Map (Eisbahn-Gefahr).`
          });
        }
      }
    }

    if ((isRaining || isWinter) && tag.kind === 'person' && tag.clothing === 'summer' && summerClothHits < 3) {
      summerClothHits++;
      issues.push({
        code: 'WL_CLOTHING_WEATHER',
        severity: 'warning',
        target: name || 'person',
        message: `Figur "${name || 'person'}" trägt Sommerkleidung bei ${isWinter ? 'Winter/Schnee' : 'Regen'}.`
      });
    }

    if (tag.kind === 'lamp' && lampHits < 3) {
      if (timeOfDay === 'night' && tag.lit === false) {
        lampHits++;
        issues.push({ code: 'WL_LAMP_OFF_NIGHT', severity: 'warning', target: name || 'lamp', message: `Lampe "${name || 'lamp'}" ist nachts ausgeschaltet.` });
      } else if (timeOfDay === 'day' && !isRaining && tag.lit === true) {
        lampHits++;
        issues.push({ code: 'WL_LAMP_ON_DAY', severity: 'warning', target: name || 'lamp', message: `Lampe "${name || 'lamp'}" brennt bei hellem Tageslicht.` });
      }
    }

    if (o.isPoints && RE_SPRAY.test(name) && sprayHits < 3) {
      sprayHits++;
      issues.push({
        code: 'WL_POINT_DISC_SPRAY',
        severity: 'warning',
        target: name,
        message: `"${name}" nutzt THREE.Points (gl_PointSize) für Gischt/Rauch — instanzierte FBM-Quads nutzen.`
      });
    }
  });

  if (isRaining && wetness !== null && wetness < 0.25) {
    issues.push({
      code: 'WL_DRY_GROUND_RAIN',
      severity: 'error',
      target: 'weather',
      message: `Starker Regen (rain=${rain}), aber Boden-Nässe ist nur ${wetness.toFixed(2)}.`
    });
  }

  const warmBias = [sunColor, skyTint, fogColor, fillColor].map(colorBiasWarm);
  if (warmBias.filter(b => b > 0.22).length >= 3) {
    issues.push({
      code: 'WL_STACKED_COLOR_CAST',
      severity: 'warning',
      target: 'lighting',
      message: 'Sonne, Himmelstönung, Nebel und Fülllicht sind alle stark orange/warm (Mexiko-Filter-Risiko). Schatten/Nebel kühler balancieren.'
    });
  }

  if (Array.isArray(sunDirections) && sunDirections.length >= 2) {
    const dirs = sunDirections.map(d => (d.isVector3 ? d.clone() : new Vector3(d[0] ?? d.x, d[1] ?? d.y, d[2] ?? d.z)).normalize());
    for (let i = 0; i < dirs.length; i++) {
      for (let j = i + 1; j < dirs.length; j++) {
        const deg = Math.acos(Math.max(-1, Math.min(1, dirs[i].dot(dirs[j])))) * 180 / Math.PI;
        if (deg > 12) {
          issues.push({
            code: 'WL_DOUBLE_SUN',
            severity: 'error',
            target: 'sky',
            message: `Zwei Sonnenrichtungen weichen um ${deg.toFixed(1)}° ab — Gefahr einer doppelten Sonne am Himmel.`
          });
        }
      }
    }
  }

  const hasDomLoader = typeof document !== 'undefined' && !!document.querySelector('[id*="load" i], [role="progressbar"]');
  if (hasLoadingScreen === false || (startupMs > 1200 && !hasDomLoader && hasLoadingScreen !== true)) {
    issues.push({
      code: 'WL_MISSING_LOADER',
      severity: 'warning',
      target: 'boot',
      message: `Startzeit ${Math.round(startupMs)} ms ohne registrierten Fortschritts-Ladebildschirm.`
    });
  }

  // Generate explicit blind-reviewer visual checklist
  if (isWinter) visionChecklist.push('Sind alle Laubbäume kahl, Blumen weg und Dächer/Äste/Steine schneebedeckt?');
  if (isRaining) visionChecklist.push('Wirkt der Asphalt körnig-nass mit lokalen Pfützen (keine Eisbahn), und passen Kleidung/Gischt/Regenstriche?');
  if (season === 'autumn') visionChecklist.push('Haben Laubbäume warmes Herbstlaub statt grellem Sommergrün?');
  if (Array.isArray(expectedTexts)) {
    for (const txt of expectedTexts) {
      visionChecklist.push(`Buchstabengetreuer Lesetest im Vollbild: Steht dort exakt "${txt}"?`);
    }
  }
  visionChecklist.push('Keine schwebenden/versunkenen Figuren, kein Stoff-Clipping, keine hohlen/schwarzen Kanten am Bildschirmrand.');
  visionChecklist.push('Stimmen Lichtfarbe, Schattenrichtung und Atmosphäre ohne doppelte Sonne oder unnatürlichen Farbstich?');

  return { issues, visionChecklist };
}

/** Verify that every registered act/season/weather/transition + loading screen was captured at full resolution. */
export function auditCaptureManifest(requiredStates = [], capturedStates = [], { minWidth = 1280, minHeight = 600 } = {}) {
  const issues = [];
  const capMap = new Map();
  for (const item of capturedStates) {
    if (typeof item === 'string') capMap.set(item, null);
    else if (item?.name) capMap.set(item.name, item);
  }
  for (const req of requiredStates) {
    if (!capMap.has(req)) {
      issues.push({
        code: 'CAPTURE_MISSING',
        severity: 'error',
        target: req,
        message: `Pflicht-Screenshot für Zustand "${req}" fehlt im Capture-Manifest.`
      });
    } else {
      const info = capMap.get(req);
      if (info && ((info.width && info.width < minWidth) || (info.height && info.height < minHeight))) {
        issues.push({
          code: 'CAPTURE_LOW_RES',
          severity: 'warning',
          target: req,
          message: `Screenshot "${req}" ist nur ${info.width}×${info.height} (erwartet ≥ ${minWidth}×${minHeight}).`
        });
      }
    }
  }
  return issues;
}

/** Report any shader patch anchors recorded as missed (0 or >= 2 matches) by shader-patch.js. */
export function auditShaderPatches() {
  const misses = getShaderPatchMisses();
  return misses.map(m => ({
    code: 'SHADER_PATCH_MISS',
    severity: 'error',
    target: `${m.scope}:${m.what}`,
    message: `Shader patch anchor failed (expected 1 match, found ${m.count}): "${m.anchor}"`
  }));
}

/**
 * Flag white-clipped frames or luma outliers compared against the median of peer shots.
 * Each entry accepts `{ name, metrics }` (from `analyzeLightFrame`) or `{ name, mean, white }`.
 */
export function auditLightOutliers(
  frames = [],
  { maxWhite = 0.08, lumaRatio = 2.5, maxMean = 0.85, minBaseline = 0.02, useSubject = true } = {}
) {
  if (!Array.isArray(frames) || !frames.length) return [];
  const rows = [];
  for (let i = 0; i < frames.length; i++) {
    const f = frames[i];
    if (!f) continue;
    const reg = f.metrics ? (useSubject ? (f.metrics.roi ?? f.metrics.subject ?? f.metrics.frame) : f.metrics.frame) : f;
    if (!reg || !Number.isFinite(reg.mean)) continue;
    rows.push({
      name: String(f.name ?? `frame-${i}`),
      mean: reg.mean,
      white: Number.isFinite(reg.white) ? reg.white : 0
    });
  }
  if (!rows.length) return [];
  const sorted = rows.map(r => r.mean).sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  const median = sorted.length % 2 ? sorted[mid] : 0.5 * (sorted[mid - 1] + sorted[mid]);
  const base = Math.max(median, minBaseline);
  const issues = [];
  for (const r of rows) {
    if (r.white > maxWhite || r.mean > maxMean) {
      issues.push({
        code: 'LIGHT_CLIP',
        severity: 'warning',
        target: r.name,
        message: `Frame "${r.name}" is over-exposed (mean=${(r.mean * 255).toFixed(1)}, white=${(r.white * 100).toFixed(1)}%).`
      });
    } else if (rows.length >= 3 && r.mean > base * lumaRatio) {
      issues.push({
        code: 'LIGHT_OUTLIER',
        severity: 'warning',
        target: r.name,
        message: `Frame "${r.name}" mean luma ${(r.mean * 255).toFixed(1)} exceeds ${(lumaRatio).toFixed(1)}x peer median ${(median * 255).toFixed(1)}.`
      });
    }
  }
  return issues;
}

/** Single-call combined QC audit returning { ok, errors, warnings, issues, visionChecklist, summary }. */
export function runSceneQC({
  scene = null,
  camera = null,
  renderer = null,
  state = {},
  restPoseA = null,
  restPoseB = null,
  dt = 1.0,
  cloth = null,
  colliders = null,
  requiredStates = null,
  capturedStates = null,
  lightFrames = null,
  lightOptions = undefined
} = {}) {
  const issues = [];
  issues.push(...auditShaderPatches());
  if (renderer) issues.push(...auditShaderHealth(renderer));
  if (restPoseA && restPoseB) issues.push(...auditBoneDrift(restPoseA, restPoseB, { dt }));
  if (scene && camera) issues.push(...auditNearCameraMeshes(scene, camera));
  if (cloth && colliders) issues.push(...auditClothInterpenetration(cloth, colliders));
  const wl = scene || state ? auditWorldLogic(scene, state) : { issues: [], visionChecklist: [] };
  issues.push(...wl.issues);
  if (Array.isArray(requiredStates)) issues.push(...auditCaptureManifest(requiredStates, capturedStates || []));
  if (Array.isArray(lightFrames)) issues.push(...auditLightOutliers(lightFrames, lightOptions));

  const errors = issues.filter(i => i.severity === 'error');
  const warnings = issues.filter(i => i.severity === 'warning');
  return {
    ok: errors.length === 0,
    errors,
    warnings,
    issues,
    visionChecklist: wl.visionChecklist,
    summary: `QC ${errors.length === 0 ? 'PASS' : 'FAIL'}: ${errors.length} error(s), ${warnings.length} warning(s)`
  };
}
