// Optional CPU BVH ray-mask baker for direct lamps and sun on planar charts.
import { BufferAttribute, BufferGeometry, DoubleSide, Matrix4, Ray, Vector3 } from 'three';
import { MeshBVH, SAH } from 'three-mesh-bvh';

const TAU = Math.PI * 2;
const MiB = 1048576;
const R2A = 0.7548776662466927;
const R2B = 0.5698402909980532;
const INV32 = 2.3283064365386963e-10;

function num(x, min, max, int = false) {
  if (!Number.isFinite(x) || x < min || x > max || (int && !Number.isSafeInteger(x))) {
    throw RangeError('Bad ray-mask bake parameter');
  }
  return x;
}
function vec3(v, label) {
  const x = v?.length === 3 ? v[0] : v?.x;
  const y = v?.length === 3 ? v[1] : v?.y;
  const z = v?.length === 3 ? v[2] : v?.z;
  if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) {
    throw TypeError(`Expected finite 3D vector for ${label}`);
  }
  return [x, y, z];
}
function checkAbort(signal) {
  if (!signal?.aborted) return;
  if (typeof signal.throwIfAborted === 'function') signal.throwIfAborted();
  throw Object.assign(new Error('Ray-mask bake aborted'), { name: 'AbortError' });
}
function hash32(a, b, c, d) {
  let h = Math.imul(a | 0, 0x9e3779b1) ^ Math.imul(b | 0, 0x85ebca77) ^
    Math.imul(c | 0, 0xc2b2ae3d) ^ Math.imul(d | 0, 0x27d4eb2f);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return (h ^ (h >>> 16)) >>> 0;
}
function onb(dx, dy, dz, out) {
  const s = dz >= 0 ? 1 : -1, a = -1 / (s + dz), b = dx * dy * a;
  out[0] = 1 + s * dx * dx * a; out[1] = s * b; out[2] = -s * dx;
  out[3] = b; out[4] = s + dy * dy * a; out[5] = -dy;
}
function parseSource(s) {
  if (!s || typeof s !== 'object') throw TypeError('Invalid ray-mask source');
  if (s.direction != null) {
    if (s.position != null || s.origin != null) throw TypeError('Ambiguous ray-mask source');
    const [x, y, z] = vec3(s.direction, 'source.direction');
    const len = Math.hypot(x, y, z);
    if (!(len > 1e-12)) throw RangeError('Invalid source direction');
    const dx = x / len, dy = y / len, dz = z / len;
    const ang = num(s.angularRadius ?? 0, 0, Math.PI * 0.5 - 1e-6);
    const basis = new Float64Array(6);
    onb(dx, dy, dz, basis);
    return { kind: 0, dx, dy, dz, ang, cosMax: Math.cos(ang), area: ang > 0, basis };
  }
  const hasRect = s.u != null || s.v != null || s.width != null || s.height != null || s.size != null;
  if (hasRect) {
    let su, sv, cx, cy, cz;
    if (s.u != null || s.v != null) {
      su = vec3(s.u, 'source.u'); sv = vec3(s.v, 'source.v');
      if (s.origin != null) { [cx, cy, cz] = vec3(s.origin, 'source.origin'); }
      else {
        const p = vec3(s.position, 'source.position');
        cx = p[0] - 0.5 * (su[0] + sv[0]); cy = p[1] - 0.5 * (su[1] + sv[1]); cz = p[2] - 0.5 * (su[2] + sv[2]);
      }
    } else {
      const p = vec3(s.position ?? s.origin, 'source.position');
      if (s.size != null && (!Array.isArray(s.size) || s.size.length !== 2)) throw TypeError('Bad source.size');
      const w = num(s.size ? s.size[0] : s.width, 0, 1e9), h = num(s.size ? s.size[1] : s.height, 0, 1e9);
      const n = s.normal != null ? vec3(s.normal, 'source.normal') : [0, 1, 0];
      const nl = Math.hypot(n[0], n[1], n[2]);
      if (!(nl > 1e-12)) throw RangeError('Invalid rect source normal');
      const b = new Float64Array(6);
      onb(n[0] / nl, n[1] / nl, n[2] / nl, b);
      su = [b[0] * w, b[1] * w, b[2] * w]; sv = [b[3] * h, b[4] * h, b[5] * h];
      cx = p[0] - 0.5 * (su[0] + sv[0]); cy = p[1] - 0.5 * (su[1] + sv[1]); cz = p[2] - 0.5 * (su[2] + sv[2]);
    }
    const area = (su[0] * su[0] + su[1] * su[1] + su[2] * su[2] > 0) || (sv[0] * sv[0] + sv[1] * sv[1] + sv[2] * sv[2] > 0);
    return { kind: 2, cx, cy, cz, ux: su[0], uy: su[1], uz: su[2], vx: sv[0], vy: sv[1], vz: sv[2], area };
  }
  const [px, py, pz] = vec3(s.position, 'source.position');
  const r = num(s.radius ?? 0, 0, 1e9);
  return { kind: 1, px, py, pz, r, area: r > 0 };
}
function horizonStatus(src, o0x, o0y, o0z, nx, ny, nz) {
  if (src.kind === 0) {
    const nd = src.dx * nx + src.dy * ny + src.dz * nz, sinA = Math.sin(src.ang);
    return nd <= -sinA ? -1 : nd > sinA ? 1 : 0;
  }
  if (src.kind === 1) {
    const h = (src.px - o0x) * nx + (src.py - o0y) * ny + (src.pz - o0z) * nz;
    return h <= -src.r ? -1 : h > src.r ? 1 : 0;
  }
  const h0 = (src.cx - o0x) * nx + (src.cy - o0y) * ny + (src.cz - o0z) * nz;
  const hu = src.ux * nx + src.uy * ny + src.uz * nz, hv = src.vx * nx + src.vy * ny + src.vz * nz;
  const hMin = Math.min(h0, h0 + hu, h0 + hv, h0 + hu + hv);
  const hMax = Math.max(h0, h0 + hu, h0 + hv, h0 + hu + hv);
  return hMax <= 0 ? -1 : hMin > 0 ? 1 : 0;
}
function buildOccluder(root, { include, maxTriangles, maxBytes, baseBytes, signal }) {
  root.updateWorldMatrix(true, true);
  const items = [];
  let triangles = 0, instancesTotal = 0;
  function collect(obj) {
    checkAbort(signal);
    if (!obj.visible || obj.userData?.noBake) return;
    if (obj.isMesh && !obj.isSkinnedMesh && !obj.isBatchedMesh && !obj.geometry?.morphAttributes?.position?.length &&
        (include ? include(obj) : obj.material?.visible!==false && !(obj.material?.transparent && !obj.material.alphaTest))) {
      const geom = obj.geometry, pos = geom?.getAttribute?.('position');
      if (pos && pos.itemSize >= 3 && pos.count >= 3) {
        const index = geom.index, total = index ? index.count : pos.count;
        const start = Math.max(0, Math.min(total, geom.drawRange?.start ?? 0));
        const end = Math.min(total, start + (geom.drawRange?.count ?? total));
        const triCount = Math.floor(Math.max(0, end - start) / 3);
        const inst = obj.isInstancedMesh ? Math.max(0, Math.min(obj.count | 0, obj.instanceMatrix?.count ?? 0)) : 1;
        if (triCount > 0 && inst > 0) {
          triangles += triCount * inst;
          if (triangles > maxTriangles) throw RangeError('Occlusion geometry exceeds maxTriangles');
          instancesTotal += inst;
          items.push({ obj, pos, index, start, triCount, inst });
        }
      }
    }
    const ch = obj.children;
    for (let i = 0; i < ch.length; i++) collect(ch[i]);
  }
  collect(root);
  if (!triangles) return { triangles: 0, meshes: 0, instances: 0, vertsBytes: 0, flatBytes: 0, anyHit: null };
  // Reserve conservative space for positions, the BVH nodes, indices and build scratch.
  if (baseBytes + triangles * 144 > maxBytes) throw RangeError('Occlusion buffers exceed maxBytes');
  const verts = new Float32Array(triangles * 9);
  const wm = new Matrix4(), im = new Matrix4(), p = new Vector3();
  let out = 0;
  for (const { obj, pos, index, start, triCount, inst } of items) {
    checkAbort(signal);
    for (let k = 0; k < inst; k++) {
      if (obj.isInstancedMesh) { obj.getMatrixAt(k, im); wm.multiplyMatrices(obj.matrixWorld, im); }
      else wm.copy(obj.matrixWorld);
      for (let t = 0; t < triCount; t++) {
        const base = start + t * 3;
        for (let c = 0; c < 3; c++) {
          const vi = index ? index.getX(base + c) : base + c;
          p.fromBufferAttribute(pos, vi).applyMatrix4(wm);
          if(!Number.isFinite(p.x+p.y+p.z))throw RangeError('Bad triangle position');
          verts[out++] = p.x; verts[out++] = p.y; verts[out++] = p.z;
        }
      }
    }
  }
  const geom = new BufferGeometry();
  geom.setAttribute('position', new BufferAttribute(verts, 3));
  try {
    const tree = new MeshBVH(geom, {strategy: SAH, indirect: true});
    const ray = new Ray();
    function anyHit(x,y,z,dx,dy,dz,far){
      ray.origin.set(x,y,z);ray.direction.set(dx,dy,dz);
      return tree.raycastFirst(ray, DoubleSide, 0, far)!==null;
    }
    let nodes=0;
    tree.traverse(()=>{nodes++});
    return {triangles,meshes:items.length,instances:instancesTotal,vertsBytes:verts.byteLength,
      flatBytes:32*nodes+4*triangles,anyHit,geom}
  } catch(error) {geom.dispose();throw error}
}

function traceSample(src, ox, oy, oz, nx, ny, nz, u1, u2, eps, anyHit, basis, stats) {
  let dx, dy, dz, far = Infinity;
  if (src.kind === 0) {
    if (src.area) {
      const cosT = 1 - u1 * (1 - src.cosMax), sinT = Math.sqrt(Math.max(0, 1 - cosT * cosT));
      const phi = TAU * u2, cp = Math.cos(phi) * sinT, sp = Math.sin(phi) * sinT, b = src.basis;
      dx = src.dx * cosT + b[0] * cp + b[3] * sp;
      dy = src.dy * cosT + b[1] * cp + b[4] * sp;
      dz = src.dz * cosT + b[2] * cp + b[5] * sp;
    } else { dx = src.dx; dy = src.dy; dz = src.dz; }
    if (dx * nx + dy * ny + dz * nz <= 0) return 0;
  } else if (src.kind === 1) {
    const vx = src.px - ox, vy = src.py - oy, vz = src.pz - oz, d2 = vx * vx + vy * vy + vz * vz, d = Math.sqrt(d2);
    if (d <= src.r) return (vx * nx + vy * ny + vz * nz) + src.r > 0 ? 1 : 0;
    const invD = 1 / d, lx = vx * invD, ly = vy * invD, lz = vz * invD;
    let dist = d;
    if (src.area) {
      const cosMax = Math.sqrt(Math.max(0, 1 - (src.r * src.r) / d2));
      const cosT = 1 - u1 * (1 - cosMax), sinT = Math.sqrt(Math.max(0, 1 - cosT * cosT));
      const phi = TAU * u2, cp = Math.cos(phi) * sinT, sp = Math.sin(phi) * sinT;
      onb(lx, ly, lz, basis);
      dx = lx * cosT + basis[0] * cp + basis[3] * sp;
      dy = ly * cosT + basis[1] * cp + basis[4] * sp;
      dz = lz * cosT + basis[2] * cp + basis[5] * sp;
      dist = d * cosT - Math.sqrt(Math.max(0, src.r * src.r - d2 * sinT * sinT));
    } else { dx = lx; dy = ly; dz = lz; }
    if (dx * nx + dy * ny + dz * nz <= 0) return 0;
    far = dist - eps;
    if (far <= 0) return 1;
  } else {
    const vx = src.cx + src.ux * u1 + src.vx * u2 - ox;
    const vy = src.cy + src.uy * u1 + src.vy * u2 - oy;
    const vz = src.cz + src.uz * u1 + src.vz * u2 - oz;
    if (vx * nx + vy * ny + vz * nz <= 0) return 0;
    const dist = Math.hypot(vx, vy, vz);
    far = dist - eps;
    if (far <= 0) return 1;
    const invD = 1 / dist;
    dx = vx * invD; dy = vy * invD; dz = vz * invD;
  }
  if (!anyHit) return 1;
  stats.rays++;
  return anyHit(ox, oy, oz, dx, dy, dz, far) ? 0 : 1;
}
export async function bakeRayMask(root, {
  origin, u, v, width = 128, height = 128, sources, samples = 12,
  epsilon = 0.003, seed = 12, include, maxTriangles = 250000,
  maxBytes = 128 * MiB, maxRays = 128 * MiB, adaptive = true, signal, onProgress
} = {}) {
  checkAbort(signal);
  if (!root || typeof root.traverse !== 'function' || typeof root.updateWorldMatrix !== 'function') {
    throw TypeError('Expected a THREE.Object3D root');
  }
  if (!Array.isArray(sources) || sources.length < 1 || sources.length > 4) {
    throw RangeError('Expected 1 to 4 ray-mask sources');
  }
  if (include != null && typeof include !== 'function') throw TypeError('Expected include callback');
  if (onProgress != null && typeof onProgress !== 'function') throw TypeError('Expected onProgress callback');
  const [ox0, oy0, oz0] = vec3(origin, 'origin'), [ux, uy, uz] = vec3(u, 'u'), [vx, vy, vz] = vec3(v, 'v');
  const cx = uy * vz - uz * vy, cy = uz * vx - ux * vz, cz = ux * vy - uy * vx, cl = Math.hypot(cx, cy, cz);
  if (!(cl > 1e-12)) throw RangeError('Degenerate chart basis');
  const nx = cx / cl, ny = cy / cl, nz = cz / cl;
  width = num(width, 1, 4096, true); height = num(height, 1, 4096, true);
  samples = num(samples, 1, 1024, true); epsilon = num(epsilon, 1e-9, 1e6);
  seed = num(seed, -2147483648, 2147483647, true);
  maxTriangles = num(maxTriangles, 1, 2500000, true); maxBytes = num(maxBytes, 1, Number.MAX_SAFE_INTEGER, true);
  const parsed = sources.map(parseSource), channels = parsed.length, texels = width * height;
  const bound = texels*parsed.reduce((sum,source)=>sum+(source.area?samples:1),0);
  if(bound>num(maxRays,1,Number.MAX_SAFE_INTEGER,true))throw RangeError('Ray budget exceeded');
  if(typeof adaptive!=='boolean')throw TypeError('Expected boolean adaptive');
  const baseBytes = texels * (channels + 1);
  if (baseBytes > maxBytes) throw RangeError('Ray-mask output exceeds maxBytes');
  const occ = buildOccluder(root, { include, maxTriangles, maxBytes, baseBytes, signal });
  const data = new Uint8Array(texels * channels), probe = new Uint8Array(texels);
  const basis = new Float64Array(6), cooperative = !!(signal || onProgress), total = channels * texels;
  const stats = {
    triangles: occ.triangles, meshes: occ.meshes, instances: occ.instances, texels, channels, samples,
    rays: 0, bruteForceRays: bound, savedRatio: 1, edgeTexels: 0, adaptive,
    bytes: baseBytes + occ.vertsBytes + occ.flatBytes, flatBytes: occ.flatBytes, indirect: occ.triangles > 0
  };
  const bx0 = ox0 + nx * epsilon, by0 = oy0 + ny * epsilon, bz0 = oz0 + nz * epsilon;
  // Stratify the initial four trials over the source. Save full samples for
  // all mixed pixels and a two-texel guard band. Disable adaptive to integrate
  // thin or far silhouettes at every texel. Both paths use the same sequence.
  let sinceYield=0;
  try {
    for(let ci=0;ci<channels;ci++){
      const src=parsed[ci], horizon=horizonStatus(src,bx0,by0,bz0,nx,ny,nz);
      if(horizon===-1||(!occ.anyHit&&horizon===1)){
        if(horizon===1)for(let i=0;i<texels;i++)data[i*channels+ci]=255;
        onProgress?.({channel:ci,channels,done:(ci+1)*texels,total,rays:stats.rays});
        checkAbort(signal);continue
      }
      const limit=src.area?samples:1,probeCount=Math.min(4,limit);
      const passes=adaptive&&limit>probeCount?2:1;
      for(let part=0;part<passes;part++){
        const end=(part||passes===1)?limit:probeCount;
        const start=part?probeCount:0;
        for(let iy=0;iy<height;iy++){
          checkAbort(signal);
          const fv=(iy+.5)/height,rx=bx0+vx*fv,ry=by0+vy*fv,rz=bz0+vz*fv;
          for(let ix=0;ix<width;ix++){
            const id=iy*width+ix;
            let hits=part?probe[id]:0;
            if(part){
              let edge=hits>0&&hits<probeCount;
              for(let j=Math.max(0,iy-2);!edge&&j<=Math.min(height-1,iy+2);j++){
                for(let i=Math.max(0,ix-2);i<=Math.min(width-1,ix+2);i++)
                  if(probe[j*width+i]!==hits){edge=true;break}
              }
              if(!edge)continue;
              stats.edgeTexels++
            }
            const fu=(ix+.5)/width,ox=rx+ux*fu,oy=ry+uy*fu,oz=rz+uz*fu;
            const h=hash32(seed,ci,ix,iy),r1=h*INV32,r2=(Math.imul(h^(h>>>16),0x45d9f3b)>>>0)*INV32;
            for(let k=start;k<end;k++){
              const q=(k+(h>>>30))&3,layer=k>>2;
              const u1=limit===1?.5:((q&1)+(r1+layer*R2A)%1)*.5;
              const u2=limit===1?.5:((q>>1)+(r2+layer*R2B)%1)*.5;
              hits+=traceSample(src,ox,oy,oz,nx,ny,nz,u1,u2,epsilon,occ.anyHit,basis,stats);
            }
            if(!part)probe[id]=hits;
            data[id*channels+ci]=Math.round(255*hits/end);
            sinceYield+=end-start;
            if(cooperative&&sinceYield>=16384){
              sinceYield=0;await new Promise(r=>setTimeout(r,0));checkAbort(signal)
            }
          }
          onProgress?.({channel:ci,channels,done:ci*texels+Math.floor((part*texels+(iy+1)*width)/passes),total,rays:stats.rays});
        }
      }
    }
    checkAbort(signal);
    stats.savedRatio=1-stats.rays/stats.bruteForceRays;
    return {origin:[ox0,oy0,oz0],u:[ux,uy,uz],v:[vx,vy,vz],width,height,channels,data,stats}
  } finally {occ.geom?.dispose()}
}
