import {
  BoxGeometry,
  Color,
  InstancedMesh,
  MeshStandardMaterial,
  Object3D,
  Vector3
} from 'three';

function makeRng(seed) {
  let s = (seed | 0) || 1337;
  return () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
}

function smoothstep(a, b, x) {
  const t = Math.max(0, Math.min(1, (x - a) / Math.max(1e-5, b - a)));
  return t * t * (3 - 2 * t);
}

function sampleFromTarget(target, count, defaultColor, defaultBlockSize, rnd) {
  const baseCol = new Color(defaultColor);
  const positions = new Float32Array(count * 3);
  const colors = new Float32Array(count * 3);
  const scales = new Float32Array(count * 3);

  // 1. Custom sampler object: { sample(i, outPos, outColor, outScale) }
  if (target && typeof target.sample === 'function') {
    const p = new Vector3(), c = new Color(), s = new Vector3();
    for (let i = 0; i < count; i++) {
      p.set(0, 0, 0); c.copy(baseCol); s.set(defaultBlockSize, defaultBlockSize, defaultBlockSize);
      target.sample(i, p, c, s);
      positions[i * 3] = p.x; positions[i * 3 + 1] = p.y; positions[i * 3 + 2] = p.z;
      colors[i * 3] = c.r; colors[i * 3 + 1] = c.g; colors[i * 3 + 2] = c.b;
      scales[i * 3] = s.x; scales[i * 3 + 1] = s.y; scales[i * 3 + 2] = s.z;
    }
    return { positions, colors, scales };
  }

  // 2. Explicit array of points / { pos, color?, scale? }
  if (Array.isArray(target) && target.length) {
    const tmpCol = new Color();
    for (let i = 0; i < count; i++) {
      const item = target[i % target.length];
      const rawP = item?.pos ?? item?.position ?? item;
      const px = rawP?.isVector3 ? rawP.x : Array.isArray(rawP) ? rawP[0] : (rawP?.x ?? 0);
      const py = rawP?.isVector3 ? rawP.y : Array.isArray(rawP) ? rawP[1] : (rawP?.y ?? 0);
      const pz = rawP?.isVector3 ? rawP.z : Array.isArray(rawP) ? rawP[2] : (rawP?.z ?? 0);
      positions[i * 3] = px; positions[i * 3 + 1] = py; positions[i * 3 + 2] = pz;
      if (item?.color !== undefined) tmpCol.set(item.color); else tmpCol.copy(baseCol);
      colors[i * 3] = tmpCol.r; colors[i * 3 + 1] = tmpCol.g; colors[i * 3 + 2] = tmpCol.b;
      const sc = item?.scale;
      const sx = Array.isArray(sc) ? sc[0] : (typeof sc === 'number' ? sc : defaultBlockSize);
      const sy = Array.isArray(sc) ? (sc[1] ?? sx) : sx;
      const sz = Array.isArray(sc) ? (sc[2] ?? sx) : sx;
      scales[i * 3] = sx; scales[i * 3 + 1] = sy; scales[i * 3 + 2] = sz;
    }
    return { positions, colors, scales };
  }

  // 3. Three.js Object3D / Mesh / Group / makeSign3D (uniform triangle-area surface sampling!)
  const objRoot = target?.group?.isObject3D ? target.group : target;
  if (objRoot?.isObject3D) {
    objRoot.updateWorldMatrix(true, true);
    const tris = [];
    const cumArea = [];
    let totalArea = 0;
    const va = new Vector3(), vb = new Vector3(), vc = new Vector3();
    const ab = new Vector3(), ac = new Vector3(), cross = new Vector3();

    objRoot.traverse(obj => {
      if (!obj.isMesh || !obj.geometry?.attributes?.position) return;
      const posAttr = obj.geometry.attributes.position;
      const idx = obj.geometry.index;
      const mat = Array.isArray(obj.material) ? obj.material[0] : obj.material;
      const col = mat?.color?.isColor ? mat.color.clone() : baseCol.clone();
      const m = obj.matrixWorld;
      const triCount = idx ? Math.floor(idx.count / 3) : Math.floor(posAttr.count / 3);
      for (let t = 0; t < triCount; t++) {
        const i0 = idx ? idx.getX(t * 3) : t * 3;
        const i1 = idx ? idx.getX(t * 3 + 1) : t * 3 + 1;
        const i2 = idx ? idx.getX(t * 3 + 2) : t * 3 + 2;
        va.fromBufferAttribute(posAttr, i0).applyMatrix4(m);
        vb.fromBufferAttribute(posAttr, i1).applyMatrix4(m);
        vc.fromBufferAttribute(posAttr, i2).applyMatrix4(m);
        ab.subVectors(vb, va);
        ac.subVectors(vc, va);
        const area = cross.crossVectors(ab, ac).length() * 0.5;
        if (area <= 1e-7) continue;
        totalArea += area;
        tris.push([va.x, va.y, va.z, vb.x, vb.y, vb.z, vc.x, vc.y, vc.z, col.r, col.g, col.b]);
        cumArea.push(totalArea);
      }
    });

    if (tris.length) {
      for (let i = 0; i < count; i++) {
        const r = rnd() * totalArea;
        let lo = 0, hi = cumArea.length - 1;
        while (lo < hi) {
          const mid = (lo + hi) >> 1;
          if (cumArea[mid] < r) lo = mid + 1; else hi = mid;
        }
        const tr = tris[lo];
        let u = rnd(), v = rnd();
        if (u + v > 1) { u = 1 - u; v = 1 - v; }
        const w = 1 - u - v;
        positions[i * 3]     = tr[0] * w + tr[3] * u + tr[6] * v;
        positions[i * 3 + 1] = tr[1] * w + tr[4] * u + tr[7] * v;
        positions[i * 3 + 2] = tr[2] * w + tr[5] * u + tr[8] * v;
        const shade = 0.92 + rnd() * 0.16;
        colors[i * 3] = Math.min(1, tr[9] * shade);
        colors[i * 3 + 1] = Math.min(1, tr[10] * shade);
        colors[i * 3 + 2] = Math.min(1, tr[11] * shade);
        const j = 0.78 + rnd() * 0.44;
        scales[i * 3] = defaultBlockSize * j;
        scales[i * 3 + 1] = defaultBlockSize * j;
        scales[i * 3 + 2] = defaultBlockSize * j;
      }
      return { positions, colors, scales };
    }
  }

  throw TypeError('Assembler requires a target (Three.js Object3D/Mesh/Group, makeSign3D, point array, or { sample(i, pos, color, scale) }).');
}

/**
 * Single-draw InstancedMesh block/rubble assembler & shape morpher.
 * Turns any 3D mesh, sign, sculpture or custom point sampler into thousands of oriented blocks
 * with deterministic seek-safe setProgress(0..1) ('swarm'|'scatter'|'stack'|'rise'|'collapse')
 * and morphTo(nextTarget, progress) - 100% WorldWarp & RealitySwap compatible!
 */
export class Assembler {
  constructor({
    target,
    count = 1200,
    blockSize = 0.45,
    style = 'scatter',
    scatterRadius = 28,
    scatterHeight = 14,
    floorY = 0,
    color = 0xd8d2c6,
    material: userMaterial = null,
    castShadow = true,
    receiveShadow = true,
    seed = 1337
  } = {}) {
    this.count = Math.max(1, Math.round(count));
    this.blockSize = blockSize;
    this.style = style;
    this.floorY = floorY;
    this.seed = seed;
    this._defaultColor = color;
    this._rnd = makeRng(seed);

    this._base = sampleFromTarget(target, this.count, color, blockSize, this._rnd);
    this._morphCache = new WeakMap();
    this._morphKey = null;
    this._morphData = null;

    // Precompute deterministic resting scatter positions, arrival stagger & spins
    this._scatterPos = new Float32Array(this.count * 3);
    this._scatterRot = new Float32Array(this.count * 3);
    this._order = new Float32Array(this.count);
    let minY = Infinity, maxY = -Infinity;
    for (let i = 0; i < this.count; i++) {
      const ty = this._base.positions[i * 3 + 1];
      if (ty < minY) minY = ty;
      if (ty > maxY) maxY = ty;
    }
    const spanY = Math.max(0.5, maxY - minY);
    for (let i = 0; i < this.count; i++) {
      const ang = this._rnd() * Math.PI * 2;
      const rad = Math.sqrt(this._rnd()) * scatterRadius;
      const sx = Math.cos(ang) * rad;
      const sz = Math.sin(ang) * rad;
      const sy = style === 'swarm'
        ? floorY + 0.5 + this._rnd() * scatterHeight
        : style === 'rise'
          ? floorY - 2.5 - this._rnd() * 4.0
          : floorY + this._base.scales[i * 3 + 1] * 0.5;
      this._scatterPos[i * 3] = sx;
      this._scatterPos[i * 3 + 1] = sy;
      this._scatterPos[i * 3 + 2] = sz;
      this._scatterRot[i * 3] = (this._rnd() - 0.5) * Math.PI * 2.5;
      this._scatterRot[i * 3 + 1] = (this._rnd() - 0.5) * Math.PI * 2.5;
      this._scatterRot[i * 3 + 2] = (this._rnd() - 0.5) * Math.PI * 2.5;
      const yFrac = (this._base.positions[i * 3 + 1] - minY) / spanY;
      this._order[i] = style === 'stack' ? (yFrac * 0.72 + this._rnd() * 0.14) : (this._rnd() * 0.55);
    }

    this.geometry = new BoxGeometry(1, 1, 1);
    this._ownsMaterial = !userMaterial;
    this.material = userMaterial ?? new MeshStandardMaterial({ color: 0xffffff, roughness: 0.82, metalness: 0.06 });
    this.mesh = new InstancedMesh(this.geometry, this.material, this.count);
    this.mesh.name = 'Assembler';
    this.mesh.castShadow = castShadow;
    this.mesh.receiveShadow = receiveShadow;
    this.mesh.frustumCulled = false;

    const c = new Color();
    for (let i = 0; i < this.count; i++) {
      c.setRGB(this._base.colors[i * 3], this._base.colors[i * 3 + 1], this._base.colors[i * 3 + 2]);
      this.mesh.setColorAt(i, c);
    }
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;

    this._dummy = new Object3D();
    this._tmpColor = new Color();
    this._progress = -1;
    this.setProgress(0);
  }

  get progress() { return this._progress; }

  /** Deterministically assemble or disassemble blocks at normalized progress 0..1 (100% scrub/seek-safe). */
  setProgress(progress = 1) {
    const p = Math.max(0, Math.min(1, Number(progress) || 0));
    if (Math.abs(p - this._progress) < 1e-5) return this;
    this._progress = p;
    const isCollapse = this.style === 'collapse';
    const drive = isCollapse ? 1 - p : p;
    const bp = this._base.positions, bs = this._base.scales;
    const sp = this._scatterPos, sr = this._scatterRot;
    const d = this._dummy;

    for (let i = 0; i < this.count; i++) {
      const start = this._order[i];
      const u = smoothstep(start, Math.min(1, start + 0.45), drive);
      const iu = 1 - u;
      const i3 = i * 3;
      const arc = this.style === 'scatter' || this.style === 'collapse' ? Math.sin(u * Math.PI) * (3.5 + (i % 7) * 0.6) : 0;
      const swirl = this.style === 'swarm' ? Math.sin(u * Math.PI) * 4.0 : 0;
      const x = sp[i3] * iu + bp[i3] * u + (swirl ? Math.cos(i + u * 5) * swirl : 0);
      const y = sp[i3 + 1] * iu + bp[i3 + 1] * u + arc;
      const z = sp[i3 + 2] * iu + bp[i3 + 2] * u + (swirl ? Math.sin(i + u * 5) * swirl : 0);

      d.position.set(x, y, z);
      d.rotation.set(sr[i3] * iu, sr[i3 + 1] * iu, sr[i3 + 2] * iu);
      const scMul = this.style === 'rise' ? Math.max(0.01, u) : 1;
      d.scale.set(bs[i3] * scMul, bs[i3 + 1] * scMul, bs[i3 + 2] * scMul);
      d.updateMatrix();
      this.mesh.setMatrixAt(i, d.matrix);
    }
    this.mesh.instanceMatrix.needsUpdate = true;
    return this;
  }

  /**
   * Smoothly morph all blocks from the primary target into a second 3D mesh, sign, or sampler (0..1, seek-safe).
   * Pass `{ arcHeight, spin, stagger }` to tune mid-morph cohesion (default `arcHeight: 0.65` keeps blocks framed cleanly!).
   */
  morphTo(nextTarget, progress = 1, { arcHeight = 0.65, spin = 0.85, stagger = 0.55 } = {}) {
    const p = Math.max(0, Math.min(1, Number(progress) || 0));
    if (this._morphKey !== nextTarget) {
      let cached = typeof nextTarget === 'object' && nextTarget ? this._morphCache.get(nextTarget) : null;
      if (!cached) {
        cached = sampleFromTarget(nextTarget, this.count, this._defaultColor, this.blockSize, makeRng(this.seed + 7919));
        if (typeof nextTarget === 'object' && nextTarget) this._morphCache.set(nextTarget, cached);
      }
      this._morphKey = nextTarget;
      this._morphData = cached;
    }
    const ap = this._base.positions, ac = this._base.colors, as = this._base.scales;
    const bp = this._morphData.positions, bc = this._morphData.colors, bs = this._morphData.scales;
    const sr = this._scatterRot;
    const d = this._dummy, col = this._tmpColor;
    const st = Math.max(0, Math.min(0.85, Number(stagger) ?? 0.55));
    const win = Math.max(0.15, 1 - st);
    const liftAmp = Math.max(0, Number(arcHeight) ?? 0.65);
    const spinAmp = Math.max(0, Number(spin) ?? 0.85);
    for (let i = 0; i < this.count; i++) {
      const start = this._order[i] * st;
      const u = smoothstep(start, Math.min(1, start + win), p);
      const iu = 1 - u;
      const i3 = i * 3;
      const lift = Math.sin(u * Math.PI) * liftAmp;
      d.position.set(
        ap[i3] * iu + bp[i3] * u,
        ap[i3 + 1] * iu + bp[i3 + 1] * u + lift,
        ap[i3 + 2] * iu + bp[i3 + 2] * u
      );
      const sp = Math.sin(u * Math.PI) * spinAmp;
      d.rotation.set(sr[i3] * sp, sr[i3 + 1] * sp, sr[i3 + 2] * sp);
      d.scale.set(as[i3] * iu + bs[i3] * u, as[i3 + 1] * iu + bs[i3 + 1] * u, as[i3 + 2] * iu + bs[i3 + 2] * u);
      d.updateMatrix();
      this.mesh.setMatrixAt(i, d.matrix);
      col.setRGB(ac[i3] * iu + bc[i3] * u, ac[i3 + 1] * iu + bc[i3 + 1] * u, ac[i3 + 2] * iu + bc[i3 + 2] * u);
      this.mesh.setColorAt(i, col);
    }
    this.mesh.instanceMatrix.needsUpdate = true;
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
    return this;
  }

  dispose() {
    this.geometry.dispose();
    if (this._ownsMaterial) this.material.dispose();
  }
}
