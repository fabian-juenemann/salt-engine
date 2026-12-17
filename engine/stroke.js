import {
  BoxGeometry,
  Group,
  Mesh,
  MeshStandardMaterial,
  Plane,
  Raycaster,
  Vector2,
  Vector3
} from 'three';

const UP = new Vector3(0, 1, 0);
const tmpNdc = new Vector2();
const tmpHit = new Vector3();

function toVec3(p, planeY = 0) {
  if (p?.isVector3) return p.clone();
  if (Array.isArray(p)) return p.length >= 3 ? new Vector3(p[0], p[1], p[2]) : new Vector3(p[0], planeY, p[1]);
  return new Vector3(p?.x ?? 0, p?.y ?? planeY, p?.z ?? 0);
}

/**
 * Horizon-safe freehand 3D drawing / line-cutting input controller for state-based scenes.
 * Supports freehand strokes or straight creases, live 3D ribbon preview, undo/clear/replay history,
 * optional auto-carving onto GroundCanvas, and exact horizon clamping (never shoots points to infinity).
 */
export class StrokePad {
  constructor({
    camera,
    domElement = null,
    scene = null,
    planeY = 0,
    target = null,
    maxDistance = 85,
    minStep = 0.25,
    minLength = 0.4,
    straighten = false,
    closeThreshold = 0,
    preview = true,
    previewColor = 0xd93829,
    previewWidth = 0.35,
    previewHeight = 0.08,
    ground = null,
    carve = null,
    enabled = true,
    onStart = null,
    onMove = null,
    onEnd = null,
    onUndo = null,
    onClear = null
  } = {}) {
    if (!camera) throw TypeError('StrokePad requires a Three.js camera');
    this.camera = camera;
    this.domElement = domElement ?? globalThis.document?.querySelector?.('canvas') ?? null;
    this.scene = scene;
    this.planeY = planeY;
    this.target = target;
    this.maxDistance = Math.max(2, maxDistance);
    this.minStep = Math.max(0.02, minStep);
    this.minLength = Math.max(0.05, minLength);
    this.straighten = straighten;
    this.closeThreshold = closeThreshold;
    this.preview = preview;
    this.previewWidth = previewWidth;
    this.previewHeight = previewHeight;
    // Accept both { ground, carve } and GrabRig's unified { carve: { ground, width, depth } } shape!
    this.ground = ground ?? carve?.ground ?? null;
    this.carve = carve;
    this.enabled = enabled;
    this.onStart = onStart;
    this.onMove = onMove;
    this.onEnd = onEnd;
    this.onUndo = onUndo;
    this.onClear = onClear;

    this.raycaster = new Raycaster();
    this._plane = new Plane(UP, -planeY);
    this.strokes = [];
    this.drawing = false;
    this._current = null;
    this._nextId = 1;
    this._disposed = false;

    this.previewGroup = new Group();
    this.previewGroup.name = 'StrokePadPreview';
    this._barGeo = new BoxGeometry(1, previewHeight, previewWidth);
    this._previewMat = new MeshStandardMaterial({ color: previewColor, roughness: 0.48, metalness: 0.08 });
    this._activeGroup = new Group();
    this._activeGroup.name = 'StrokePadActive';
    this.previewGroup.add(this._activeGroup);
    if (scene?.add) scene.add(this.previewGroup);

    this._onDown = e => this._handleDown(e);
    this._onMove = e => this._handleMove(e);
    this._onUp = e => this._handleUp(e);

    if (this.domElement?.addEventListener) {
      this.domElement.addEventListener('pointerdown', this._onDown);
    }
    if (typeof globalThis.window?.addEventListener === 'function') {
      globalThis.window.addEventListener('pointermove', this._onMove);
      globalThis.window.addEventListener('pointerup', this._onUp);
      globalThis.window.addEventListener('pointercancel', this._onUp);
    }
  }

  /**
   * Horizon-safe raycast onto target mesh(es) or horizontal plane y = planeY.
   * When the user drags above the horizon or beyond maxDistance, clamps smoothly onto the maxDistance circle
   * around the camera's XZ ground projection instead of returning null or shooting to infinity!
   */
  pickEvent(e) {
    if (!this.domElement) return null;
    const rect = this.domElement.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    tmpNdc.set(
      ((e.clientX - rect.left) / rect.width) * 2 - 1,
      -(((e.clientY - rect.top) / rect.height) * 2 - 1)
    );
    return this.pickNdc(tmpNdc.x, tmpNdc.y);
  }

  pickNdc(ndcX, ndcY) {
    this.camera.updateMatrixWorld?.(true);
    this.raycaster.setFromCamera(tmpNdc.set(ndcX, ndcY), this.camera);
    if (this.target) {
      const targets = Array.isArray(this.target) ? this.target : [this.target];
      const hits = this.raycaster.intersectObjects(targets, true);
      if (hits.length) {
        const pt = hits[0].point.clone();
        const camXZ = Math.hypot(pt.x - this.camera.position.x, pt.z - this.camera.position.z);
        if (camXZ <= this.maxDistance) return pt;
      }
    }
    this._plane.constant = -this.planeY;
    const ray = this.raycaster.ray;
    const hit = ray.intersectPlane(this._plane, tmpHit);
    const ox = this.camera.position.x, oz = this.camera.position.z;
    if (hit) {
      const dx = hit.x - ox, dz = hit.z - oz;
      const dist = Math.hypot(dx, dz);
      if (dist <= this.maxDistance) return hit.clone();
      const scale = this.maxDistance / Math.max(dist, 1e-4);
      return new Vector3(ox + dx * scale, this.planeY, oz + dz * scale);
    }
    // Ray pointed above horizon: clamp onto maxDistance circle along ray horizontal direction
    const hLen = Math.hypot(ray.direction.x, ray.direction.z);
    const ux = hLen > 1e-4 ? ray.direction.x / hLen : 0;
    const uz = hLen > 1e-4 ? ray.direction.z / hLen : -1;
    return new Vector3(ox + ux * this.maxDistance, this.planeY, oz + uz * this.maxDistance);
  }

  _buildRibbon(points, container) {
    while (container.children.length) container.remove(container.children[0]);
    if (!this.preview || points.length < 2) return container;
    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1], b = points[i];
      const dx = b.x - a.x, dy = b.y - a.y, dz = b.z - a.z;
      const len = Math.hypot(dx, dy, dz);
      if (len < 1e-3) continue;
      const seg = new Mesh(this._barGeo, this._previewMat);
      seg.position.set((a.x + b.x) * 0.5, (a.y + b.y) * 0.5 + this.previewHeight * 0.5, (a.z + b.z) * 0.5);
      seg.scale.set(len + this.previewWidth * 0.35, 1, 1);
      seg.rotation.y = -Math.atan2(dz, dx);
      seg.castShadow = true;
      seg.receiveShadow = true;
      container.add(seg);
    }
    return container;
  }

  _finalizeStroke(rawPoints) {
    const start = rawPoints[0].clone();
    const end = rawPoints[rawPoints.length - 1].clone();
    let closed = false;
    if (this.closeThreshold > 0 && rawPoints.length > 3 && start.distanceTo(end) <= this.closeThreshold) {
      closed = true;
      rawPoints.push(start.clone());
    }
    const pts = this.straighten ? [start.clone(), end.clone()] : rawPoints.map(p => p.clone());
    let length = 0;
    for (let i = 1; i < pts.length; i++) length += pts[i].distanceTo(pts[i - 1]);
    if (length < this.minLength) return null;

    const dir = end.clone().sub(start);
    if (dir.lengthSq() > 1e-6) dir.normalize(); else dir.set(1, 0, 0);
    const normalXZ = new Vector3(-dir.z, 0, dir.x);
    if (normalXZ.lengthSq() > 1e-6) normalXZ.normalize(); else normalXZ.set(0, 0, 1);
    const mid = start.clone().add(end).multiplyScalar(0.5);

    const mesh = new Group();
    mesh.name = `Stroke_${this._nextId}`;
    this._buildRibbon(pts, mesh);
    if (this.preview) this.previewGroup.add(mesh);

    if (this.ground && typeof this.ground.tracePath === 'function') {
      this.ground.tracePath(pts, { width: this.previewWidth * 3.5, depth: 0.75, ...(this.carve ?? {}) });
    }

    const stroke = {
      id: this._nextId++,
      points: pts,
      rawPoints: rawPoints.map(p => p.clone()),
      start,
      end,
      mid,
      dir,
      normalXZ,
      length,
      closed,
      mesh
    };
    this.strokes.push(stroke);
    return stroke;
  }

  _handleDown(e) {
    if (!this.enabled || this._disposed || e.button > 0 || e.__saltPointerClaimed) return;
    const pt = this.pickEvent(e);
    if (!pt) return;
    e.__saltPointerClaimed = true;
    this.drawing = true;
    this._current = [pt];
    this.onStart?.(pt, this);
  }

  _handleMove(e) {
    if (!this.drawing || !this.enabled || !this._current) return;
    const pt = this.pickEvent(e);
    if (!pt) return;
    const last = this._current[this._current.length - 1];
    if (pt.distanceTo(last) < this.minStep) return;
    this._current.push(pt);
    const livePts = this.straighten ? [this._current[0], pt] : this._current;
    this._buildRibbon(livePts, this._activeGroup);
    this.onMove?.(pt, livePts, this);
  }

  _handleUp(e) {
    if (!this.drawing || !this._current) return;
    const pt = this.pickEvent(e);
    if (pt && pt.distanceTo(this._current[this._current.length - 1]) > 0.05) {
      this._current.push(pt);
    }
    const raw = this._current;
    this.drawing = false;
    this._current = null;
    while (this._activeGroup.children.length) this._activeGroup.remove(this._activeGroup.children[0]);
    const stroke = this._finalizeStroke(raw);
    if (stroke) this.onEnd?.(stroke, this);
  }

  /** Programmatically add a stroke ({ start, end } or array of points) - ideal for capture.mjs playtests & replay! */
  addStroke(spec) {
    const pts = Array.isArray(spec)
      ? spec.map(p => toVec3(p, this.planeY))
      : Array.isArray(spec?.points)
        ? spec.points.map(p => toVec3(p, this.planeY))
        : (spec?.start && spec?.end)
          ? [toVec3(spec.start, this.planeY), toVec3(spec.end, this.planeY)]
          : [];
    if (pts.length < 2) return null;
    const stroke = this._finalizeStroke(pts);
    if (stroke) this.onEnd?.(stroke, this);
    return stroke;
  }

  /** Remove and return the most recent stroke. */
  undo() {
    const removed = this.strokes.pop() ?? null;
    if (removed) {
      if (removed.mesh?.parent) removed.mesh.parent.remove(removed.mesh);
      if (this.ground && typeof this.ground.clear === 'function') {
        this.ground.clear();
        for (const s of this.strokes) {
          this.ground.tracePath(s.points, { width: this.previewWidth * 3.5, depth: 0.75, ...(this.carve ?? {}), commit: false });
        }
        this.ground.commit();
      }
      this.onUndo?.(removed, this);
    }
    return removed;
  }

  /** Clear all strokes and reset any attached GroundCanvas. */
  clear() {
    for (const s of this.strokes) {
      if (s.mesh?.parent) s.mesh.parent.remove(s.mesh);
    }
    this.strokes.length = 0;
    while (this._activeGroup.children.length) this._activeGroup.remove(this._activeGroup.children[0]);
    if (this.ground && typeof this.ground.clear === 'function') this.ground.clear();
    this.onClear?.(this);
    return this;
  }

  /** Deterministically clear and replay an ordered array of stroke specs. */
  replay(specs = []) {
    this.clear();
    const out = [];
    for (const sp of specs) {
      const s = this.addStroke(sp);
      if (s) out.push(s);
    }
    return out;
  }

  dispose() {
    if (this._disposed) return;
    this._disposed = true;
    this.clear();
    if (this.previewGroup.parent) this.previewGroup.parent.remove(this.previewGroup);
    this._barGeo.dispose();
    this._previewMat.dispose();
    if (this.domElement?.removeEventListener) {
      this.domElement.removeEventListener('pointerdown', this._onDown);
    }
    if (typeof globalThis.window?.removeEventListener === 'function') {
      globalThis.window.removeEventListener('pointermove', this._onMove);
      globalThis.window.removeEventListener('pointerup', this._onUp);
      globalThis.window.removeEventListener('pointercancel', this._onUp);
    }
  }
}
