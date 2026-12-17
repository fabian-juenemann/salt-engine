import { Box3, CatmullRomCurve3, Color, Object3D, Plane, Raycaster, Vector2, Vector3 } from 'three';
import { clamp, lerp } from './math.js';

const tmpBox = new Box3();
const tmpHit = new Vector3();

const tmpVec = new Vector3();
const tmpVec2 = new Vector3();
const tmpWorld = new Vector3();
const tmpNdc = new Vector2();
const tmpPlane = new Plane();

function parseSvgPathXZ(svgStr, { scale = 1, y = 0, offset = [0, 0] } = {}) {
  const tokens = String(svgStr).match(/[MmLlHhVvQqCcZz]|[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/g);
  if (!tokens?.length) return [];
  const pts = [];
  let i = 0, cmd = 'M', cx = 0, cz = 0, sx = 0, sz = 0;
  const num = () => Number(tokens[i++]);
  const push = (x, z) => {
    const vx = x * scale + (offset[0] ?? 0);
    const vz = z * scale + (offset[1] ?? 0);
    const last = pts[pts.length - 1];
    if (!last || Math.hypot(last.x - vx, last.z - vz) > 1e-4) pts.push(new Vector3(vx, y, vz));
  };
  while (i < tokens.length) {
    if (/^[A-Za-z]$/.test(tokens[i])) cmd = tokens[i++];
    const rel = cmd === cmd.toLowerCase();
    const op = cmd.toUpperCase();
    if (op === 'Z') {
      push(sx, sz); cx = sx; cz = sz;
    } else if (op === 'M' || op === 'L') {
      const x = num(), z = num();
      if (!Number.isFinite(x) || !Number.isFinite(z)) break;
      cx = rel ? cx + x : x; cz = rel ? cz + z : z;
      if (op === 'M') { sx = cx; sz = cz; cmd = rel ? 'l' : 'L'; }
      push(cx, cz);
    } else if (op === 'H') {
      const x = num(); if (!Number.isFinite(x)) break;
      cx = rel ? cx + x : x; push(cx, cz);
    } else if (op === 'V') {
      const z = num(); if (!Number.isFinite(z)) break;
      cz = rel ? cz + z : z; push(cx, cz);
    } else if (op === 'Q') {
      const x1 = num(), z1 = num(), x = num(), z = num();
      if (!Number.isFinite(z)) break;
      const ax = cx, az = cz;
      const bx = rel ? cx + x1 : x1, bz = rel ? cz + z1 : z1;
      const ex = rel ? cx + x : x, ez = rel ? cz + z : z;
      for (let s = 1; s <= 8; s++) {
        const t = s / 8, it = 1 - t;
        push(it * it * ax + 2 * it * t * bx + t * t * ex, it * it * az + 2 * it * t * bz + t * t * ez);
      }
      cx = ex; cz = ez;
    } else if (op === 'C') {
      const x1 = num(), z1 = num(), x2 = num(), z2 = num(), x = num(), z = num();
      if (!Number.isFinite(z)) break;
      const ax = cx, az = cz;
      const bx = rel ? cx + x1 : x1, bz = rel ? cz + z1 : z1;
      const dx = rel ? cx + x2 : x2, dz = rel ? cz + z2 : z2;
      const ex = rel ? cx + x : x, ez = rel ? cz + z : z;
      for (let s = 1; s <= 10; s++) {
        const t = s / 10, it = 1 - t;
        push(
          it * it * it * ax + 3 * it * it * t * bx + 3 * it * t * t * dx + t * t * t * ex,
          it * it * it * az + 3 * it * it * t * bz + 3 * it * t * t * dz + t * t * t * ez
        );
      }
      cx = ex; cz = ez;
    } else {
      i++;
    }
  }
  return pts;
}

function resolvePathCurve(curveInput, opts = {}) {
  if (curveInput && typeof curveInput.getPointAt === 'function' && typeof curveInput.getTangentAt === 'function') {
    return curveInput;
  }
  let pts = null;
  if (typeof curveInput === 'string') {
    pts = parseSvgPathXZ(curveInput, { scale: opts.svgScale ?? 1, y: opts.pathY ?? 0, offset: opts.pathOffset ?? [0, 0] });
  } else if (Array.isArray(curveInput)) {
    pts = curveInput.map(p => {
      if (p?.isVector3) return p.clone();
      if (Array.isArray(p)) return p.length >= 3 ? new Vector3(p[0], p[1], p[2]) : new Vector3(p[0], opts.pathY ?? 0, p[1]);
      return new Vector3(p?.x ?? 0, p?.y ?? (opts.pathY ?? 0), p?.z ?? 0);
    });
  }
  if (!pts || pts.length < 2) {
    throw TypeError('GrabRig mode:"path" requires a curve (Three.js Curve, array of >=2 points, or SVG path string).');
  }
  return new CatmullRomCurve3(pts, !!opts.closed);
}

function toVec3(v, fallback) {
  if (v?.isVector3) return v.clone();
  if (Array.isArray(v) && v.length === 3) return new Vector3(v[0], v[1], v[2]);
  if (v && typeof v === 'object' && Number.isFinite(v.x)) return new Vector3(v.x, v.y, v.z);
  return fallback.clone();
}

function setEmissiveTint(object, hex, cache) {
  if (hex === null || hex === undefined) return;
  object.traverse(child => {
    if (!child.isMesh || !child.material) return;
    const mats = Array.isArray(child.material) ? child.material : [child.material];
    for (const m of mats) {
      if (!m.emissive?.isColor) continue;
      if (!cache.has(m)) cache.set(m, m.emissive.clone());
      m.emissive.copy(cache.get(m)).add(new Color(hex));
    }
  });
}

function clearEmissiveTint(cache) {
  for (const [m, orig] of cache) {
    if (m.emissive?.isColor) m.emissive.copy(orig);
  }
  cache.clear();
}

function hasNoWarp(obj) {
  let cur = obj;
  while (cur) {
    if (cur.userData?.noWarp) return true;
    cur = cur.parent;
  }
  return false;
}

/**
 * Tactile desktop, touch & keyboard 3D manipulation controller (rail slide, plane drag, dial turn, button press)
 * with physical weight/inertia, detent ticks, hover highlight, normalized 0..1 progress and idle hints.
 */
export class GrabRig {
  constructor({ camera, domElement, enabled = true, hintAfter = 6, onHint = null, warp = null } = {}) {
    if (!camera) throw TypeError('GrabRig requires a Three.js camera');
    this.camera = camera;
    this.domElement = domElement ?? globalThis.document?.querySelector?.('canvas') ?? null;
    this.enabled = enabled;
    this.hintAfter = hintAfter;
    this.onHint = onHint;
    this.warp = warp;
    this.items = [];
    this.active = null;
    this.hovered = null;
    this.raycaster = new Raycaster();
    this._idleTime = 0;
    this._hintFired = false;
    this._everTouched = false;
    this._keysDown = new Set();
    this._disposed = false;

    this._onPointerDown = e => this._handleDown(e);
    this._onPointerMove = e => this._handleMove(e);
    this._onPointerUp = e => this._handleUp(e);
    this._onKeyDown = e => { if (this.enabled) this._keysDown.add(e.code); };
    this._onKeyUp = e => { this._keysDown.delete(e.code); };

    if (this.domElement?.addEventListener) {
      // Capture phase ensures GrabRig handles claim pointerdown before background StrokePad drawing listeners!
      this.domElement.addEventListener('pointerdown', this._onPointerDown, true);
      this.domElement.addEventListener('pointermove', this._onPointerMove);
    }
    if (typeof globalThis.window?.addEventListener === 'function') {
      globalThis.window.addEventListener('pointermove', this._onPointerMove);
      globalThis.window.addEventListener('pointerup', this._onPointerUp);
      globalThis.window.addEventListener('pointercancel', this._onPointerUp);
      globalThis.window.addEventListener('keydown', this._onKeyDown);
      globalThis.window.addEventListener('keyup', this._onKeyUp);
    }
  }

  add(object, options = {}) {
    if (!object?.isObject3D) throw TypeError('GrabRig.add expects a Three.js Object3D');
    const mode = options.mode ?? 'rail';
    const curve = mode === 'path' ? resolvePathCurve(options.curve, options) : null;
    const axis = toVec3(options.axis, new Vector3(0, 0, -1)).normalize();
    const normal = toVec3(options.normal, new Vector3(0, 1, 0)).normalize();
    const pathUp = toVec3(options.up, new Vector3(0, 1, 0)).normalize();
    const min = options.min ?? 0;
    const max = options.max ?? (mode === 'dial' ? Math.PI * 1.5 : mode === 'path' ? 1 : 10);
    const weight = clamp(options.weight ?? 0.35, 0, 0.96);
    const detents = Array.isArray(options.detents) ? [...options.detents].sort((a, b) => a - b) : null;
    const basePos = object.position.clone();
    const baseRot = object.rotation.clone();
    const baseQuat = object.quaternion.clone();

    const item = {
      object,
      mode,
      curve,
      alignToTangent: options.alignToTangent ?? true,
      pathUp,
      carve: options.carve ?? null,
      axis,
      normal,
      min,
      max,
      bounds: options.bounds ?? null,
      weight,
      detents,
      snap: options.snap ?? false,
      hitBox: options.hitBox ?? true,
      hitPadding: options.hitPadding ?? 0.15,
      pixelsPerRange: options.pixelsPerRange ?? (mode === 'path' ? 380 : null),
      screenAxis: options.screenAxis ?? null,
      hoverEmissive: options.hoverEmissive ?? 0x26160c,
      hoverScale: options.hoverScale ?? 1.0,
      cursor: options.cursor ?? 'grab',
      keys: options.keys ?? null,
      keySpeed: options.keySpeed ?? 0.45,
      onStart: options.onStart ?? null,
      onMove: options.onMove ?? null,
      onDrop: options.onDrop ?? null,
      onDetent: options.onDetent ?? null,
      onPress: options.onPress ?? null,
      basePos,
      baseRot,
      baseQuat,
      baseScale: object.scale.clone(),
      value: options.initial ?? ((mode === 'plane' || mode === 'screen') ? [0, 0, 0] : min),
      target: options.initial ?? ((mode === 'plane' || mode === 'screen') ? [0, 0, 0] : min),
      velocity: 0,
      speed: 0,
      dragging: false,
      hovered: false,
      _lastDetent: -1,
      _lastCarvedPos: null,
      _suppressCarve: false,
      _emissiveCache: new Map(),
      _dragPlane: new Plane(),
      _grabOffset: new Vector3(),
      _grabStartVal: 0,
      _grabStartAngle: 0,
      pointAt: u => (curve ? curve.getPointAt(clamp(u, 0, 1)) : item.object.position.clone()),
      tangentAt: u => (curve ? curve.getTangentAt(clamp(u, 0, 1)) : item.axis.clone()),
      carveTo: (u, { clear = true, steps = 96 } = {}) => {
        if (!curve || !item.carve?.ground) return item;
        const ground = item.carve.ground;
        if (clear && typeof ground.clear === 'function') ground.clear();
        const endU = clamp(u, 0, 1);
        const n = Math.max(2, Math.round(steps * Math.max(0.05, endU)));
        let prev = curve.getPointAt(0);
        if (endU > 1e-4) {
          for (let k = 1; k <= n; k++) {
            const cur = curve.getPointAt((endU * k) / n);
            ground.rake(prev.x, prev.z, cur.x, cur.z, { ...item.carve, commit: false });
            prev = cur;
          }
          ground.commit();
        }
        item._lastCarvedPos = prev.clone();
        return item;
      },
      get progress() {
        if (this.mode === 'plane' || this.mode === 'screen') return 0;
        const span = this.max - this.min;
        return Math.abs(span) > 1e-6 ? clamp((this.value - this.min) / span, 0, 1) : 0;
      },
      setProgress: (p, immediate = true) => {
        if (item.mode === 'plane' || item.mode === 'screen') return item;
        const v = lerp(item.min, item.max, clamp(p, 0, 1));
        item.target = v;
        if (immediate) {
          item.value = v;
          this._applyTransform(item);
        }
        return item;
      },
      setValue: (v, immediate = true) => {
        if (item.mode === 'plane' || item.mode === 'screen') {
          item.target = Array.isArray(v) ? [...v] : [v.x, v.y, v.z];
          if (immediate) {
            item.value = [...item.target];
            this._applyTransform(item);
          }
          return item;
        }
        const c = clamp(v, Math.min(item.min, item.max), Math.max(item.min, item.max));
        item.target = c;
        if (immediate) {
          item.value = c;
          this._applyTransform(item);
        }
        return item;
      }
    };

    if (mode === 'plane' || mode === 'screen') {
      item.value = Array.isArray(item.value) ? [...item.value] : [0, 0, 0];
      item.target = [...item.value];
    } else {
      item.value = clamp(item.value, Math.min(min, max), Math.max(min, max));
      item.target = item.value;
    }
    this._applyTransform(item);
    this.items.push(item);
    return item;
  }

  /**
   * Add a drag-anywhere world/canvas gesture controller (never steals clicks from explicit 3D handles!).
   * Ideal when a pushed object goes over the horizon of a planet or offscreen -- keeps weighted drag, detents, keys & IndustrialFoley.scrape(surface.speed) working anywhere on screen!
   */
  addSurface({
    axis = 'up',
    min = 0,
    max = 1,
    initial = min,
    weight = 0.45,
    detents = null,
    snap = false,
    pixelsPerRange = 640,
    keys = ['ArrowUp', 'ArrowDown'],
    keySpeed = 0.45,
    cursor = 'grab',
    onStart = null,
    onMove = null,
    onDrop = null,
    onDetent = null
  } = {}) {
    const proxy = new Object3D();
    proxy.name = 'GrabRigSurface';
    proxy.visible = false;
    const item = this.add(proxy, {
      mode: 'rail',
      axis: [0, 0, -1],
      min,
      max,
      initial,
      weight,
      detents,
      snap,
      hitBox: false,
      pixelsPerRange,
      screenAxis: axis,
      hoverEmissive: null,
      hoverScale: 1,
      cursor,
      keys,
      keySpeed,
      onStart,
      onMove,
      onDrop,
      onDetent
    });
    item._isSurface = true;
    this._surfaceItem = item;
    return item;
  }

  remove(item) {
    if (this._surfaceItem === item) this._surfaceItem = null;
    const idx = this.items.indexOf(item);
    if (idx >= 0) {
      clearEmissiveTint(item._emissiveCache);
      if (this.active === item) this.active = null;
      if (this.hovered === item) this.hovered = null;
      this.items.splice(idx, 1);
    }
    return this;
  }

  _ndcFromEvent(e) {
    if (!this.domElement) return null;
    const rect = this.domElement.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    tmpNdc.set(((e.clientX - rect.left) / rect.width) * 2 - 1, -(((e.clientY - rect.top) / rect.height) * 2 - 1));
    return tmpNdc;
  }

  _pick(e) {
    const ndc = this._ndcFromEvent(e);
    if (!ndc) return null;
    this.raycaster.setFromCamera(ndc, this.camera);
    const visible = this.items.filter(it => !it._isSurface && it.object.visible);
    if (!visible.length) return null;
    const warpActive = !!(this.warp && Math.abs(this.warp.strength ?? 0) >= 0.01);
    // 1. Direct mesh raycast for every handle NOT actively displaced by WorldWarp (respects userData.noWarp!)
    const directCandidates = warpActive ? visible.filter(it => hasNoWarp(it.object)) : visible;
    if (directCandidates.length) {
      const hits = this.raycaster.intersectObjects(directCandidates.map(it => it.object), true);
      if (hits.length) {
        const hit = hits[0];
        let o = hit.object;
        while (o) {
          const found = directCandidates.find(it => it.object === o);
          if (found) return { item: found, point: hit.point.clone() };
          o = o.parent;
        }
      }
    }
    // 2. Forgiving bounding-box fallback (catches hollow frame handles, slender levers & WorldWarp-displaced handles!)
    let best = null, bestDist = Infinity;
    for (const it of visible) {
      if (!it.hitBox) continue;
      it.object.updateWorldMatrix(true, true);
      tmpBox.setFromObject(it.object);
      if (tmpBox.isEmpty()) {
        it.object.getWorldPosition(tmpWorld);
        tmpBox.setFromCenterAndSize(tmpWorld, new Vector3(1, 1, 1));
      }
      if (warpActive && !hasNoWarp(it.object)) {
        const min = tmpBox.min.clone(), max = tmpBox.max.clone();
        tmpBox.makeEmpty();
        for (let ix = 0; ix < 2; ix++) for (let iy = 0; iy < 2; iy++) for (let iz = 0; iz < 2; iz++) {
          tmpBox.expandByPoint(this.warp.point([ix ? max.x : min.x, iy ? max.y : min.y, iz ? max.z : min.z]));
        }
      }
      if (it.hitPadding > 0) tmpBox.expandByScalar(it.hitPadding);
      if (this.raycaster.ray.intersectBox(tmpBox, tmpHit)) {
        const d = this.raycaster.ray.origin.distanceTo(tmpHit);
        if (d < bestDist) { bestDist = d; best = { item: it, point: tmpHit.clone() }; }
      }
    }
    return best;
  }

  _setHover(next) {
    if (this.hovered === next) return;
    if (this.hovered) {
      this.hovered.hovered = false;
      clearEmissiveTint(this.hovered._emissiveCache);
      this.hovered.object.scale.copy(this.hovered.baseScale);
    }
    this.hovered = next;
    if (next) {
      next.hovered = true;
      setEmissiveTint(next.object, next.hoverEmissive, next._emissiveCache);
      if (next.hoverScale !== 1) next.object.scale.copy(next.baseScale).multiplyScalar(next.hoverScale);
    }
    if (this.domElement && !this.active) {
      this.domElement.style.cursor = next ? next.cursor : '';
    }
  }

  _buildDragPlane(item, hitPoint) {
    if (item.mode === 'screen') {
      this.camera.getWorldDirection(tmpVec);
      if (tmpVec.lengthSq() < 1e-6) tmpVec.set(0, 0, -1);
      item.object.getWorldPosition(tmpWorld);
      item._dragPlane.setFromNormalAndCoplanarPoint(tmpVec.negate().normalize(), tmpWorld);
    } else if (item.mode === 'plane' || item.mode === 'dial') {
      item._dragPlane.setFromNormalAndCoplanarPoint(item.normal, hitPoint);
    } else {
      // Choose a plane containing item.axis that faces the camera as directly as possible
      this.camera.getWorldDirection(tmpVec);
      const side = tmpVec2.crossVectors(tmpVec, item.axis);
      if (side.lengthSq() < 1e-4) {
        item._dragPlane.setFromNormalAndCoplanarPoint(item.normal, hitPoint);
      } else {
        const planeNormal = new Vector3().crossVectors(item.axis, side).normalize();
        item._dragPlane.setFromNormalAndCoplanarPoint(planeNormal, hitPoint);
      }
    }
  }

  _handleDown(e) {
    if (!this.enabled || e.button > 0 || e.__saltPointerClaimed) return;
    const pick = this._pick(e) ?? (this._surfaceItem ? { item: this._surfaceItem, point: new Vector3() } : null);
    if (!pick) return;
    e.__saltPointerClaimed = true;
    const { item, point } = pick;
    this._everTouched = true;
    this._idleTime = 0;

    if (item.mode === 'button') {
      item.value = item.value ? 0 : 1;
      item.target = item.value;
      item.onPress?.(item.value, item);
      return;
    }

    this.active = item;
    item.dragging = true;
    this._setHover(item);
    item._grabOffset.copy(point);
    item._grabStartVal = (item.mode === 'plane' || item.mode === 'screen') ? [...item.target] : item.target;
    item._grabStartClient = [e.clientX, e.clientY];

    if (item.mode === 'rail' || item.mode === 'path') {
      // Optional explicit screen-space drag axis ('up' | 'down' | 'left' | 'right' | [sx, sy])
      if (item.screenAxis) {
        let sx = 0, sy = -1;
        if (item.screenAxis === 'up') { sx = 0; sy = -1; }
        else if (item.screenAxis === 'down') { sx = 0; sy = 1; }
        else if (item.screenAxis === 'left') { sx = -1; sy = 0; }
        else if (item.screenAxis === 'right') { sx = 1; sy = 0; }
        else if (Array.isArray(item.screenAxis) && item.screenAxis.length >= 2) {
          sx = Number(item.screenAxis[0]) || 0;
          sy = Number(item.screenAxis[1]) || 0;
        }
        const m = Math.hypot(sx, sy) || 1;
        const pxPerUnit = item.pixelsPerRange && item.pixelsPerRange > 0
          ? item.pixelsPerRange / Math.max(Math.abs(item.max - item.min), 1e-4)
          : 26;
        const ax = (sx / m) * pxPerUnit, ay = (sy / m) * pxPerUnit;
        item._railScreen = { ax, ay, len: pxPerUnit, denom: pxPerUnit * pxPerUnit };
      } else {
        // Project rail axis (or local curve tangent for mode:'path') from pivot clamped below eye level
        // so tall handles NEVER silently flip perspective drag direction!
        const rect = this.domElement?.getBoundingClientRect();
        const w = rect?.width || 1920, h = rect?.height || 1080;
        this.camera.updateMatrixWorld?.(true);
        const dirVec = item.mode === 'path' && item.curve ? item.curve.getTangentAt(clamp(item.progress, 0, 1)) : item.axis;
        const p0 = new Vector3();
        item.object.getWorldPosition(p0);
        if (Math.abs(dirVec.y) < 0.35 && p0.y >= this.camera.position.y - 0.3) {
          p0.y = this.camera.position.y - 1.2;
        }
        const p1 = p0.clone().add(dirVec);
        const warpThis = !!(this.warp && Math.abs(this.warp.strength ?? 0) >= 0.01 && !hasNoWarp(item.object));
        const wp0 = warpThis ? this.warp.point(p0) : p0;
        const wp1 = warpThis ? this.warp.point(p1) : p1;
        wp0.project(this.camera);
        wp1.project(this.camera);
        const ax = (wp1.x - wp0.x) * 0.5 * w;
        const ay = -(wp1.y - wp0.y) * 0.5 * h;
        const lenSq = ax * ax + ay * ay;
        if (lenSq < 16) {
          item._railScreen = { ax: 0, ay: -28, len: 28, denom: 28 * 28 };
        } else {
          item._railScreen = { ax, ay, len: Math.sqrt(lenSq), denom: lenSq };
        }
      }
    } else {
      this._buildDragPlane(item, point);
    }

    if (item.mode === 'dial') {
      item.object.getWorldPosition(tmpWorld);
      const rel = point.clone().sub(tmpWorld);
      const u = new Vector3(0, 1, 0);
      if (Math.abs(u.dot(item.axis)) > 0.9) u.set(0, 0, 1);
      u.cross(item.axis).normalize();
      const v = new Vector3().crossVectors(item.axis, u).normalize();
      item._dialU = u;
      item._dialV = v;
      this.camera.getWorldDirection(tmpVec);
      const grazingDial = Math.abs(tmpVec.dot(item.normal)) < 0.35;
      item._dialLinear = rel.length() < 0.28 || (item.pixelsPerRange > 0) || grazingDial;
      item._dialLastAngle = Math.atan2(rel.dot(v), rel.dot(u));
      item._dialAccum = 0;
    }

    if (this.domElement) this.domElement.style.cursor = 'grabbing';
    try { this.domElement?.setPointerCapture?.(e.pointerId); } catch { /* synthetic mouse events */ }
    item.onStart?.(item.progress, item.value, item);
  }

  _handleMove(e) {
    if (!this.enabled) return;
    if (!this.active) {
      if (e.target === this.domElement) {
        const pick = this._pick(e) ?? (this._surfaceItem ? { item: this._surfaceItem, point: new Vector3() } : null);
        this._setHover(pick?.item ?? null);
      }
      return;
    }
    const item = this.active;
    if ((item.mode === 'rail' || item.mode === 'path') && item._railScreen) {
      const dx = e.clientX - item._grabStartClient[0];
      const dy = e.clientY - item._grabStartClient[1];
      const { ax, ay, len, denom } = item._railScreen;
      let delta;
      if (item.pixelsPerRange && item.pixelsPerRange > 0) {
        const alongPx = (dx * ax + dy * ay) / Math.max(len, 1);
        delta = (alongPx / item.pixelsPerRange) * (item.max - item.min);
      } else {
        delta = (dx * ax + dy * ay) / denom;
      }
      const lo = Math.min(item.min, item.max), hi = Math.max(item.min, item.max);
      item.target = clamp(item._grabStartVal + delta, lo, hi);
      return;
    }
    if (item.mode === 'dial' && item._dialLinear) {
      const lo = Math.min(item.min, item.max), hi = Math.max(item.min, item.max);
      const dx = e.clientX - item._grabStartClient[0];
      const dy = e.clientY - item._grabStartClient[1];
      const pxSpan = item.pixelsPerRange && item.pixelsPerRange > 0 ? item.pixelsPerRange : 280;
      const delta = ((dx - dy * 0.35) / pxSpan) * (item.max - item.min);
      item.target = clamp(item._grabStartVal + delta, lo, hi);
      return;
    }
    const ndc = this._ndcFromEvent(e);
    if (!ndc) return;
    this.raycaster.setFromCamera(ndc, this.camera);
    if (!this.raycaster.ray.intersectPlane(item._dragPlane, tmpVec)) return;

    if (item.mode === 'plane' || item.mode === 'screen') {
      const d = tmpVec.sub(item._grabOffset);
      let nx = item._grabStartVal[0] + d.x;
      let ny = item._grabStartVal[1] + d.y;
      let nz = item._grabStartVal[2] + d.z;
      if (item.bounds) {
        if (item.bounds.minX !== undefined) nx = Math.max(item.bounds.minX, nx);
        if (item.bounds.maxX !== undefined) nx = Math.min(item.bounds.maxX, nx);
        if (item.bounds.minY !== undefined) ny = Math.max(item.bounds.minY, ny);
        if (item.bounds.maxY !== undefined) ny = Math.min(item.bounds.maxY, ny);
        if (item.bounds.minZ !== undefined) nz = Math.max(item.bounds.minZ, nz);
        if (item.bounds.maxZ !== undefined) nz = Math.min(item.bounds.maxZ, nz);
      }
      item.target = [nx, ny, nz];
    } else if (item.mode === 'dial') {
      const lo = Math.min(item.min, item.max), hi = Math.max(item.min, item.max);
      item.object.getWorldPosition(tmpWorld);
      const rel = tmpVec.sub(tmpWorld);
      if (rel.lengthSq() > 1e-4) {
        const ang = Math.atan2(rel.dot(item._dialV), rel.dot(item._dialU));
        let step = ang - item._dialLastAngle;
        while (step > Math.PI) step -= Math.PI * 2;
        while (step < -Math.PI) step += Math.PI * 2;
        item._dialLastAngle = ang;
        item._dialAccum += step;
        item.target = clamp(item._grabStartVal + item._dialAccum, lo, hi);
      }
    }
  }

  _handleUp() {
    if (!this.active) return;
    const item = this.active;
    item.dragging = false;
    this.active = null;
    if (item.snap && item.detents?.length && item.mode !== 'plane' && item.mode !== 'screen') {
      const p = item.progress;
      let best = item.detents[0], bestDist = Infinity;
      for (const d of item.detents) {
        const dist = Math.abs(p - d);
        if (dist < bestDist) { bestDist = dist; best = d; }
      }
      item.target = lerp(item.min, item.max, best);
    }
    if (this.domElement) this.domElement.style.cursor = this.hovered ? this.hovered.cursor : '';
    item.onDrop?.(item.progress, item.value, item);
  }

  _applyTransform(item) {
    if (item.mode === 'rail') {
      item.object.position.copy(item.basePos).addScaledVector(item.axis, item.value);
      if (item.carve?.ground && !item._suppressCarve) {
        const pos = item.object.position;
        if (item._lastCarvedPos && pos.distanceTo(item._lastCarvedPos) > 0.05) {
          item.carve.ground.rake(item._lastCarvedPos.x, item._lastCarvedPos.z, pos.x, pos.z, item.carve);
        }
        item._lastCarvedPos = pos.clone();
      }
    } else if (item.mode === 'path' && item.curve) {
      const u = clamp(item.progress, 0, 1);
      const pos = item.curve.getPointAt(u);
      item.object.position.copy(pos);
      if (item.alignToTangent) {
        const tan = item.curve.getTangentAt(u);
        if (tan.lengthSq() > 1e-6) {
          item.object.up.copy(item.pathUp);
          tmpVec.copy(pos).add(tan);
          item.object.lookAt(tmpVec);
        }
      }
      if (item.carve?.ground && !item._suppressCarve) {
        if (item._lastCarvedPos && pos.distanceTo(item._lastCarvedPos) > 0.05) {
          item.carve.ground.rake(item._lastCarvedPos.x, item._lastCarvedPos.z, pos.x, pos.z, item.carve);
        }
        item._lastCarvedPos = pos.clone();
      }
    } else if (item.mode === 'plane' || item.mode === 'screen') {
      item.object.position.set(
        item.basePos.x + item.value[0],
        item.basePos.y + item.value[1],
        item.basePos.z + item.value[2]
      );
    } else if (item.mode === 'dial') {
      item.object.quaternion.copy(item.baseQuat);
      item.object.rotateOnAxis(item.axis, item.value);
    }
  }

  update(dt = 1 / 60) {
    if (this._disposed || !this.enabled) return;
    const safeDt = Math.max(0, Math.min(dt, 0.12));

    if (!this._everTouched && !this._hintFired && this.hintAfter > 0 && this.items.length) {
      this._idleTime += safeDt;
      if (this._idleTime >= this.hintAfter) {
        this._hintFired = true;
        this.onHint?.(this.items[0], this);
      }
    }

    for (const item of this.items) {
      // Optional keyboard accessibility fallback (e.g. keys: ['ArrowUp', 'ArrowDown'] or true)
      if (item.keys && item.mode !== 'plane' && item.mode !== 'screen' && item.mode !== 'button') {
        const [incKey, decKey] = Array.isArray(item.keys) ? item.keys : ['ArrowRight', 'ArrowLeft'];
        const dir = (this._keysDown.has(incKey) ? 1 : 0) - (this._keysDown.has(decKey) ? 1 : 0);
        if (dir !== 0) {
          this._everTouched = true;
          const span = item.max - item.min;
          const lo = Math.min(item.min, item.max), hi = Math.max(item.min, item.max);
          item.target = clamp(item.target + dir * span * item.keySpeed * safeDt, lo, hi);
        }
      }

      const rate = lerp(26, 3.0, item.weight);
      const alpha = safeDt > 0 ? (1 - Math.exp(-rate * safeDt)) : 1;
      let changed = false;

      if (item.mode === 'plane' || item.mode === 'screen') {
        let moveSq = 0;
        for (let i = 0; i < 3; i++) {
          const prev = item.value[i];
          const next = Math.abs(item.target[i] - prev) < 1e-4 ? item.target[i] : lerp(prev, item.target[i], alpha);
          const d = next - prev;
          if (Math.abs(d) > 1e-5) { changed = true; moveSq += d * d; }
          item.value[i] = next;
        }
        item.velocity = safeDt > 1e-4 ? Math.sqrt(moveSq) / safeDt : 0;
        item.speed = clamp(item.velocity / 8, 0, 1);
      } else if (item.mode !== 'button') {
        const prev = item.value;
        const next = Math.abs(item.target - prev) < 1e-4 ? item.target : lerp(prev, item.target, alpha);
        const d = next - prev;
        if (Math.abs(d) > 1e-5) changed = true;
        item.value = next;
        item.velocity = safeDt > 1e-4 ? d / safeDt : 0;
        const span = Math.max(Math.abs(item.max - item.min), 0.1);
        item.speed = clamp(Math.abs(item.velocity) / (span * 0.8), 0, 1);
      }

      if (changed) {
        this._applyTransform(item);
        item.onMove?.(item.progress, item.value, item);
        if (item.detents?.length && item.mode !== 'plane' && item.mode !== 'screen') {
          const p = item.progress;
          let nearest = 0, best = Infinity;
          for (let i = 0; i < item.detents.length; i++) {
            const d = Math.abs(p - item.detents[i]);
            if (d < best) { best = d; nearest = i; }
          }
          if (best < 0.04 && nearest !== item._lastDetent) {
            item._lastDetent = nearest;
            item.onDetent?.(nearest, item.detents[nearest], item);
          }
        }
      }
    }
  }

  dispose() {
    if (this._disposed) return;
    this._disposed = true;
    for (const item of this.items) clearEmissiveTint(item._emissiveCache);
    this.items.length = 0;
    this.active = this.hovered = null;
    if (this.domElement?.removeEventListener) {
      this.domElement.removeEventListener('pointerdown', this._onPointerDown, true);
      this.domElement.removeEventListener('pointermove', this._onPointerMove);
      this.domElement.style.cursor = '';
    }
    if (typeof globalThis.window?.removeEventListener === 'function') {
      globalThis.window.removeEventListener('pointermove', this._onPointerMove);
      globalThis.window.removeEventListener('pointerup', this._onPointerUp);
      globalThis.window.removeEventListener('pointercancel', this._onPointerUp);
      globalThis.window.removeEventListener('keydown', this._onKeyDown);
      globalThis.window.removeEventListener('keyup', this._onKeyUp);
    }
  }
}
