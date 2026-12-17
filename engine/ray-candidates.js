// Method-of-images puddle reflection selector: signed frustum-plane distance, roughness-widened lobe,
// hysteresis slot-carry, sequential fade-out-before-fade-in, and no repeated slot uploads for stationary views.
const smooth = (a, b, x) => (x = x <= a ? 0 : x >= b ? 1 : (x - a) / (b - a), x * x * (3 - 2 * x));
export class RayCandidates {
  constructor({ items = [], capacity = 3, fade = 0.22, maxDistance = 40, planeY = 0, roughness = 0.18, hysteresis = 1.25 } = {}) {
    if(!Array.isArray(items)||!Number.isInteger(capacity)||capacity<1||capacity>16||
      ![fade,maxDistance,planeY,roughness,hysteresis].every(Number.isFinite)||fade<0||maxDistance<=0||
      roughness<0||roughness>1||hysteresis<1)throw RangeError('Bad candidate settings');
    this.items=items.slice();this.capacity=capacity;this.fade=fade;
    this._bound=new Int32Array(capacity);this._lamp=null;
    this.maxDistance = Math.max(1e-3, maxDistance); this.planeY = planeY; this.roughness = roughness; this.hysteresis = hysteresis;
    const n = items.length, cap = this.capacity, d = (this._d = new Float32Array(n * 9));
    for (let i = 0, o = 0; i < n; i++, o += 9) {
      const it = items[i], c = it.center, u = it.halfU, v = it.halfV, col = it.color;
      for(const a of [c,u,v])if(!a||a.length!==3||!Array.from(a).every(Number.isFinite))throw TypeError('Expected finite triplets');
      if(!Number.isFinite(it.power??1)||(it.power??1)<0)throw RangeError('Bad candidate power');
      
      const ul = Math.hypot(u[0], u[1], u[2]), vl = Math.hypot(v[0], v[1], v[2]);
      let nx = 0, ny = 0, nz = 1;
      if (it.normal) { nx = it.normal[0]; ny = it.normal[1]; nz = it.normal[2]; }
      else { nx = u[1] * v[2] - u[2] * v[1]; ny = u[2] * v[0] - u[0] * v[2]; nz = u[0] * v[1] - u[1] * v[0]; }
      const nl = Math.hypot(nx, ny, nz); if (nl > 1e-6) { nx /= nl; ny /= nl; nz /= nl; } else throw RangeError('Degenerate reflection plane');
      const lum = col && typeof col === 'object' ? (col[0] !== undefined ? 0.2126 * col[0] + 0.7152 * col[1] + 0.0722 * col[2] : 0.2126 * (col.r ?? 1) + 0.7152 * (col.g ?? 1) + 0.0722 * (col.b ?? 1)) : 1;
      d[o] = c[0]; d[o + 1] = c[1]; d[o + 2] = c[2]; d[o + 3] = nx; d[o + 4] = ny; d[o + 5] = nz;
      d[o + 6] = Math.max(0, it.power ?? 1) * Math.max(0.05, lum) * (0.25 + 4 * ul * vl);
      d[o + 7] = Math.hypot(ul, vl); d[o + 8] = it.roughness == null ? -1 : it.roughness;
    }
    this._cur = new Int32Array(cap); this._next = new Int32Array(cap); this._want = new Int32Array(cap); this._dir = new Int8Array(cap);
    this._w = new Float32Array(cap); this._topS = new Float32Array(cap); this._pose = new Float64Array(12);
    this._keep = new Uint8Array(cap); this._used = new Uint8Array(cap); this._asgn = new Uint8Array(cap); this.reset();
  }
  reset() { this._bound.fill(-1);this._cur.fill(-1); this._next.fill(-1); this._dir.fill(0); this._w.fill(0); this._primed = false; this._pose[0] = NaN; }
  update(dt, camera, level, reflector, cut = false) {
    if(!Number.isFinite(dt)||dt<0||!Number.isFinite(level))throw RangeError('Bad reflection update');
    const cap=this.capacity;
    if(!reflector?.set||reflector.capacity<cap)throw TypeError('Missing reflection slots');
    if(cut||this._lamp!==reflector){this.reset();this._lamp=reflector}
    const n = this.items.length, lv = level == null ? 1 : level < 0 ? 0 : level > 1 ? 1 : level, budget = lv <= 0 ? 0 : Math.min(cap, Math.ceil(lv * cap));
    const cur = this._cur, next = this._next, dir = this._dir, wt = this._w, pose = this._pose;
    const p = camera.position, q = camera.quaternion, py = reflector?.planeY ?? reflector?.y ?? this.planeY, baseR = reflector?.roughness ?? this.roughness;
    const tanY = Math.tan(((camera.fov || 50) * Math.PI) / 360)/(camera.zoom||1), tanX = tanY * (camera.aspect || 1.6);
    let settled = this._primed;
    for (let i = 0; settled && i < cap; i++) if (dir[i] < 0 || (dir[i] > 0 && wt[i] < 1)) settled = false;
    const same = settled && pose[0] === p.x && pose[1] === p.y && pose[2] === p.z && pose[3] === q.x && pose[4] === q.y &&
      pose[5] === q.z && pose[6] === q.w && pose[7] === lv && pose[8] === py && pose[9] === baseR && pose[10] === tanX && pose[11] === tanY;
    if(same)return;
    {
      pose[0] = p.x; pose[1] = p.y; pose[2] = p.z; pose[3] = q.x; pose[4] = q.y; pose[5] = q.z;
      pose[6] = q.w; pose[7] = lv; pose[8] = py; pose[9] = baseR; pose[10] = tanX; pose[11] = tanY;
      // Three.js PerspectiveCamera basis from quaternion (right +X, up +Y, forward -Z).
      const { x, y, z, w } = q;
      const rx = 1 - 2 * (y * y + z * z), ry = 2 * (x * y + w * z), rz = 2 * (x * z - w * y);
      const ux = 2 * (x * y - w * z), uy = 1 - 2 * (x * x + z * z), uz = 2 * (y * z + w * x);
      const fx = -2 * (x * z + w * y), fy = -2 * (y * z - w * x), fz = 2 * (x * x + y * y) - 1;
      const cosX = 1 / Math.hypot(1, tanX), sinX = tanX * cosX, cosY = 1 / Math.hypot(1, tanY), sinY = tanY * cosY;
      const maxD = this.maxDistance * (0.55 + 0.45 * lv), rcy = 2 * py - p.y, dArr = this._d;
      const want = this._want, topS = this._topS; let wc = 0;
      for (let k = 0, o = 0; k < n; k++, o += 9) {
        const dx = dArr[o] - p.x, dy = dArr[o + 1] - rcy, dz = dArr[o + 2] - p.z;
        const d2 = dx * dx + dy * dy + dz * dz, dist = Math.sqrt(d2) + 1e-4;
        if (dist >= maxD || dArr[o + 6] <= 0) continue;
        const invD = 1 / dist, face = smooth(-0.05, 0.25, -(dx * dArr[o + 3] + dy * dArr[o + 4] + dz * dArr[o + 5]) * invD);
        if (face <= 0) continue;
        // Reflected view ray mirrors Y across horizontal puddle plane y = py.
        const rvx = dx * invD, rvy = -dy * invD, rvz = dz * invD, zf = rvx * fx + rvy * fy + rvz * fz;
        const xf = Math.abs(rvx * rx + rvy * ry + rvz * rz), yf = Math.abs(rvx * ux + rvy * uy + rvz * uz);
        const r = dArr[o + 8] < 0 ? baseR : dArr[o + 8], rr = r < 0.02 ? 0.02 : r > 1 ? 1 : r;
        const margin = Math.min(zf * sinX - xf * cosX, zf * sinY - yf * cosY) + Math.min(0.4, dArr[o + 7] * invD);
        const frust = smooth(-(0.22 + rr * 0.65), 0.22, margin) * (0.65 + 0.35 * (zf > 0 ? zf : 0));
        const u = 1 - dist / maxD; let eff = dArr[o + 6] * face * frust * u * u / (d2 + 1 + rr * rr * d2 * 0.35);
        for (let i = 0; i < cap; i++) if (cur[i] === k && dir[i] > 0) { eff *= this.hysteresis; break; }
        if (budget > 0 && eff > 0 && (wc < budget || eff > topS[wc - 1])) {
          let pos = wc < budget ? wc++ : budget - 1;
          while (pos > 0 && eff > topS[pos - 1]) { topS[pos] = topS[pos - 1]; want[pos] = want[pos - 1]; pos--; }
          topS[pos] = eff; want[pos] = k;
        }
      }
      // Carry occupied slots in place; queue replacements onto empty or lowest-weight slots.
      const keep = this._keep.fill(0), used = this._used.fill(0), asgn = this._asgn.fill(0);
      for (let i = 0; i < cap; i++) if (cur[i] >= 0) for (let j = 0; j < wc; j++)
        if (!used[j] && want[j] === cur[i]) { keep[i] = used[j] = dir[i] = 1; next[i] = -1; break; }
      for (let j = 0; j < wc; j++) if (!used[j]) {
        let pick = -1, best = 2;
        for (let i = 0; i < cap; i++) if (!keep[i] && !asgn[i]) {
          const pri = cur[i] < 0 ? -2 : next[i] === want[j] ? -1 : wt[i];
          if (pri < best) { best = pri; pick = i; }
        }
        if (pick < 0) continue; asgn[pick] = 1;
        if (cur[pick] < 0) { cur[pick] = want[j]; next[pick] = -1; dir[pick] = 1; } else { next[pick] = want[j]; dir[pick] = -1; }
      }
      for (let i = 0; i < cap; i++) if (!keep[i] && !asgn[i] && cur[i] >= 0) { next[i] = -1; dir[i] = -1; }
    }
    const step = this.fade > 0 ? (dt > 0 ? dt / this.fade : 0) : 1;
    for (let i = 0; i < cap; i++) {
      if (!this._primed) wt[i] = cur[i] >= 0 ? 1 : 0;
      else if (dir[i] > 0) wt[i] = Math.min(1, wt[i] + step);
      else if (dir[i] < 0 && (wt[i] -= step) <= 0) {
        if (next[i] >= 0) { cur[i] = next[i]; next[i] = -1; dir[i] = 1; wt[i] = this.fade > 0 ? 0 : 1; } else { cur[i] = -1; dir[i] = 0; wt[i] = 0; }
      }
      const idx = cur[i], wv = wt[i];
      if(idx>=0&&wv>0){
        const it=this.items[idx],power=(it.power??1)*wv*wv*(3-2*wv);
        if(this._bound[i]===idx&&reflector.setPower)reflector.setPower(i,power);
        else reflector.set(i,it.center,it.halfU,it.halfV,it.color,power);
        this._bound[i]=idx
      }else if(this._bound[i]>=0||!this._primed){
        reflector.off(i);this._bound[i]=-1
      }
    }
    this._primed = true;
  }
}
