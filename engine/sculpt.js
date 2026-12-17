import {
  Box3, BoxGeometry, CatmullRomCurve3, Color, CylinderGeometry, ExtrudeGeometry, Group,
  Matrix3, Mesh, MeshStandardMaterial, Path, Quaternion, Shape, TubeGeometry, Vector2, Vector3
} from 'three';

/** Offline or load-time shape editing for authored meshes while preserving UV seams and transforming normals/tangents. */
export function deformSurface(geometry, map, { step = 0.0001 } = {}) {
  const pos = geometry.getAttribute('position'), normal = geometry.getAttribute('normal'), tan = geometry.getAttribute('tangent');
  if (!pos || pos.itemSize !== 3 || !Number.isFinite(step) || step <= 0 || typeof map !== 'function') throw TypeError('Expected position data and a differentiable map');
  const jac = new Matrix3(), inv = new Matrix3(), v = new Vector3(), p = new Vector3(), a = new Vector3(), b = new Vector3(), dx = new Vector3(), dy = new Vector3(), dz = new Vector3();
  const out = new Float32Array(pos.count * 3), norm = normal && new Float32Array(out.length), tgt = tan && new Float32Array(out.length);
  const deriv = (axis, d) => {
    p[axis] += step; map(p, a); p[axis] -= 2 * step; map(p, b); p[axis] += step;
    d.subVectors(a, b).multiplyScalar(0.5 / step);
  };
  if (normal && normal.count !== pos.count || tan && tan.count !== pos.count) throw RangeError('Mismatched surface attributes');
  for (let i = 0; i < pos.count; i++) {
    p.fromBufferAttribute(pos, i); map(p, v);
    if (!Number.isFinite(v.x + v.y + v.z)) throw RangeError('Invalid surface point');
    v.toArray(out, 3 * i);
    if (!norm && !tgt) continue;
    deriv('x', dx); deriv('y', dy); deriv('z', dz);
    jac.set(dx.x, dy.x, dz.x, dx.y, dy.y, dz.y, dx.z, dy.z, dz.z);
    const det = jac.determinant();
    if (!(det > 1e-10 && Number.isFinite(det))) throw RangeError('Degenerate or flipped surface at vertex ' + i);
    if (norm) v.fromBufferAttribute(normal, i).applyMatrix3(inv.copy(jac).invert().transpose()).normalize().toArray(norm, 3 * i);
    if (tgt) v.fromBufferAttribute(tan, i).applyMatrix3(jac).normalize().toArray(tgt, 3 * i);
  }
  for (const [key, values] of [[pos, out], [normal, norm], [tan, tgt]]) if (values) {
    for (let i = 0; i < pos.count; i++) key.setXYZ(i, values[3 * i], values[3 * i + 1], values[3 * i + 2]);
    key.needsUpdate = true;
  }
  geometry.boundingBox = geometry.boundingSphere = null;
  return geometry;
}

function toVec3(v, fallback = [0, 0, 0]) {
  if (v?.isVector3) return v.clone();
  if (Array.isArray(v) && v.length >= 3) return new Vector3(Number(v[0]) || 0, Number(v[1]) || 0, Number(v[2]) || 0);
  return new Vector3(fallback[0], fallback[1], fallback[2]);
}

/** Parse a compact subset of SVG path commands (M/m, L/l, H/h, V/v, Q/q, C/c, Z/z) into Three.js Shape / Path. */
function parseSvgToShape(d, { flipY = true, isHole = false } = {}) {
  const shape = isHole ? new Path() : new Shape();
  const ySign = flipY ? -1 : 1;
  const tokens = String(d || '').match(/[a-zA-Z]|[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/g);
  if (!tokens?.length) return shape;

  let i = 0, cmd = '', cx = 0, cy = 0, sx = 0, sy = 0;
  const nextNum = () => {
    const n = Number(tokens[i++]);
    return Number.isFinite(n) ? n : 0;
  };
  const hasNum = () => i < tokens.length && !/^[a-zA-Z]$/.test(tokens[i]);

  while (i < tokens.length) {
    if (/^[a-zA-Z]$/.test(tokens[i])) cmd = tokens[i++];
    if (!cmd) break;
    const rel = cmd === cmd.toLowerCase();
    const C = cmd.toUpperCase();

    if (C === 'M') {
      const x = nextNum() + (rel ? cx : 0);
      const y = nextNum() + (rel ? cy : 0);
      cx = sx = x; cy = sy = y;
      shape.moveTo(cx, cy * ySign);
      cmd = rel ? 'l' : 'L';
      while (hasNum()) {
        const lx = nextNum() + (rel ? cx : 0);
        const ly = nextNum() + (rel ? cy : 0);
        cx = lx; cy = ly;
        shape.lineTo(cx, cy * ySign);
      }
    } else if (C === 'L') {
      do {
        const x = nextNum() + (rel ? cx : 0);
        const y = nextNum() + (rel ? cy : 0);
        cx = x; cy = y;
        shape.lineTo(cx, cy * ySign);
      } while (hasNum());
    } else if (C === 'H') {
      do {
        cx = nextNum() + (rel ? cx : 0);
        shape.lineTo(cx, cy * ySign);
      } while (hasNum());
    } else if (C === 'V') {
      do {
        cy = nextNum() + (rel ? cy : 0);
        shape.lineTo(cx, cy * ySign);
      } while (hasNum());
    } else if (C === 'Q') {
      do {
        const x1 = nextNum() + (rel ? cx : 0), y1 = nextNum() + (rel ? cy : 0);
        const x = nextNum() + (rel ? cx : 0), y = nextNum() + (rel ? cy : 0);
        cx = x; cy = y;
        shape.quadraticCurveTo(x1, y1 * ySign, cx, cy * ySign);
      } while (hasNum());
    } else if (C === 'C') {
      do {
        const x1 = nextNum() + (rel ? cx : 0), y1 = nextNum() + (rel ? cy : 0);
        const x2 = nextNum() + (rel ? cx : 0), y2 = nextNum() + (rel ? cy : 0);
        const x = nextNum() + (rel ? cx : 0), y = nextNum() + (rel ? cy : 0);
        cx = x; cy = y;
        shape.bezierCurveTo(x1, y1 * ySign, x2, y2 * ySign, cx, cy * ySign);
      } while (hasNum());
    } else if (C === 'A') {
      // SVG elliptical arc (rx ry xAxisRotation largeArcFlag sweepFlag x y)
      do {
        let rx = Math.abs(nextNum()), ry = Math.abs(nextNum());
        const rot = (nextNum() * Math.PI) / 180;
        const largeArc = nextNum() ? 1 : 0;
        const sweep = nextNum() ? 1 : 0;
        const ex = nextNum() + (rel ? cx : 0);
        const ey = nextNum() + (rel ? cy : 0);
        if (rx < 1e-5 || ry < 1e-5) {
          cx = ex; cy = ey;
          shape.lineTo(cx, cy * ySign);
        } else {
          const dx2 = (cx - ex) * 0.5, dy2 = (cy - ey) * 0.5;
          const cosR = Math.cos(rot), sinR = Math.sin(rot);
          const x1p = cosR * dx2 + sinR * dy2;
          const y1p = -sinR * dx2 + cosR * dy2;
          const lam = (x1p * x1p) / (rx * rx) + (y1p * y1p) / (ry * ry);
          if (lam > 1) { const sc = Math.sqrt(lam); rx *= sc; ry *= sc; }
          const num = Math.max(0, rx * rx * ry * ry - rx * rx * y1p * y1p - ry * ry * x1p * x1p);
          const den = Math.max(1e-9, rx * rx * y1p * y1p + ry * ry * x1p * x1p);
          const coef = (largeArc === sweep ? -1 : 1) * Math.sqrt(num / den);
          const cxp = coef * ((rx * y1p) / ry);
          const cyp = coef * (-(ry * x1p) / rx);
          const arcCx = cosR * cxp - sinR * cyp + (cx + ex) * 0.5;
          const arcCy = sinR * cxp + cosR * cyp + (cy + ey) * 0.5;
          const ang = (ux, uy, vx, vy) => {
            const d = Math.max(-1, Math.min(1, (ux * vx + uy * vy) / (Math.hypot(ux, uy) * Math.hypot(vx, vy) || 1)));
            return (ux * vy - uy * vx < 0 ? -1 : 1) * Math.acos(d);
          };
          const a0 = ang(1, 0, (x1p - cxp) / rx, (y1p - cyp) / ry);
          let da = ang((x1p - cxp) / rx, (y1p - cyp) / ry, (-x1p - cxp) / rx, (-y1p - cyp) / ry);
          if (!sweep && da > 0) da -= Math.PI * 2;
          if (sweep && da < 0) da += Math.PI * 2;
          const segs = Math.max(8, Math.ceil((Math.abs(da) / (Math.PI * 2)) * 28));
          for (let sIdx = 1; sIdx <= segs; sIdx++) {
            const theta = a0 + (da * sIdx) / segs;
            const px = Math.cos(theta) * rx, py = Math.sin(theta) * ry;
            const wx = cosR * px - sinR * py + arcCx;
            const wy = sinR * px + cosR * py + arcCy;
            shape.lineTo(wx, wy * ySign);
          }
          cx = ex; cy = ey;
        }
      } while (hasNum());
    } else if (C === 'Z') {
      shape.closePath();
      cx = sx; cy = sy;
      cmd = '';
    } else {
      // Skip unsupported command token gracefully
      cmd = '';
    }
  }
  return shape;
}

function pointsToShape(points, { smooth = false, isHole = false } = {}) {
  const shape = isHole ? new Path() : new Shape();
  if (!Array.isArray(points) || points.length < 3) return shape;
  const pts = points.map(p => Array.isArray(p) ? new Vector2(Number(p[0]) || 0, Number(p[1]) || 0) : new Vector2(Number(p.x) || 0, Number(p.y) || 0));
  if (smooth) {
    shape.moveTo(pts[0].x, pts[0].y);
    shape.splineThru([...pts.slice(1), pts[0]]);
  } else {
    shape.moveTo(pts[0].x, pts[0].y);
    for (let i = 1; i < pts.length; i++) shape.lineTo(pts[i].x, pts[i].y);
    shape.closePath();
  }
  return shape;
}

/**
 * Extrude any 2D SVG path string (`M/L/H/V/Q/C/Z`), `[x, y][]` polygon, or multi-zone colored spec array
 * into a crisp beveled 3D sculptural Group -- ready for direct staging, `Assembler`, `PresenceRig`, `WorldWarp` and `RealitySwap`!
 */
export function extrudeSilhouette(spec, {
  depth = 1.0,
  bevel = 0.08,
  color = 0xd6cfc2,
  sideColor = null,
  roughness = 0.78,
  metalness = 0.06,
  height = null,
  scale = 1,
  ground = true,
  center = true,
  flipY = true,
  smooth = false,
  curveSegments = 18,
  castShadow = true,
  receiveShadow = true
} = {}) {
  const zonesInput = typeof spec === 'string'
    ? [{ name: 'body', path: spec }]
    : Array.isArray(spec) && spec.length && (typeof spec[0] === 'object' && !Array.isArray(spec[0]) && ('path' in spec[0] || 'points' in spec[0]))
      ? spec
      : Array.isArray(spec)
        ? [{ name: 'body', points: spec }]
        : spec && typeof spec === 'object' && ('path' in spec || 'points' in spec)
          ? [spec]
          : null;
  if (!zonesInput) throw TypeError('extrudeSilhouette expects an SVG path string, [x,y][] polygon, or array of { path|points, color?, depth?, z? } zones');

  const root = new Group();
  root.name = 'SculptSilhouette';
  const inner = new Group();
  const zones = {};
  const ownedGeos = [];
  const ownedMats = [];

  for (let idx = 0; idx < zonesInput.length; idx++) {
    const z = zonesInput[idx];
    const zDepth = Math.max(0.02, Number(z.depth ?? depth) || 1);
    const zBevel = Math.max(0, Number(z.bevel ?? bevel) || 0);
    const shape = typeof z.path === 'string'
      ? parseSvgToShape(z.path, { flipY: z.flipY ?? flipY, isHole: false })
      : pointsToShape(z.points, { smooth: z.smooth ?? smooth, isHole: false });

    if (Array.isArray(z.holes)) {
      for (const h of z.holes) {
        const hole = typeof h === 'string'
          ? parseSvgToShape(h, { flipY: z.flipY ?? flipY, isHole: true })
          : pointsToShape(h, { smooth: z.smooth ?? smooth, isHole: true });
        shape.holes.push(hole);
      }
    }

    const geo = new ExtrudeGeometry(shape, {
      depth: zDepth,
      bevelEnabled: zBevel > 0,
      bevelThickness: zBevel,
      bevelSize: zBevel * 0.85,
      bevelSegments: zBevel > 0 ? 3 : 1,
      curveSegments: z.curveSegments ?? curveSegments
    });
    // Center extrusion thickness along local Z before applying zone z offset
    geo.translate(0, 0, -zDepth * 0.5);
    ownedGeos.push(geo);

    const zColor = z.color ?? color;
    const zSide = z.sideColor ?? sideColor;
    const matMain = z.material ?? new MeshStandardMaterial({
      color: zColor,
      roughness: z.roughness ?? roughness,
      metalness: z.metalness ?? metalness
    });
    if (!z.material) ownedMats.push(matMain);

    let material = matMain;
    if (zSide != null && !z.material) {
      const matSide = new MeshStandardMaterial({
        color: zSide,
        roughness: z.roughness ?? roughness,
        metalness: z.metalness ?? metalness
      });
      ownedMats.push(matSide);
      material = [matMain, matSide];
    }

    const mesh = new Mesh(geo, material);
    mesh.name = z.name || `zone_${idx}`;
    mesh.position.set(z.x ?? 0, z.y ?? 0, z.z ?? 0);
    mesh.castShadow = castShadow;
    mesh.receiveShadow = receiveShadow;
    inner.add(mesh);
    zones[mesh.name] = mesh;
  }

  // Compute combined unscaled bounds so height normalization & grounding align cleanly across all zones
  inner.updateWorldMatrix(true, true);
  const box = new Box3().setFromObject(inner);
  const sz = box.getSize(new Vector3());
  const ctr = box.getCenter(new Vector3());
  const s = Number.isFinite(height) && height > 0 && sz.y > 1e-4 ? (height / sz.y) * scale : scale;

  inner.scale.setScalar(s);
  if (center) {
    inner.position.x = -ctr.x * s;
    inner.position.z = -ctr.z * s;
  }
  if (ground) {
    inner.position.y = -box.min.y * s;
  } else if (center) {
    inner.position.y = -ctr.y * s;
  }
  // Normalize UVs to real world meters (1 UV unit = 4m tile) so procedural PBR bump/albedo maps render crisply!
  const uvScale = s * 0.25;
  for (const g of ownedGeos) {
    const uv = g.getAttribute('uv');
    if (uv) {
      for (let k = 0; k < uv.count; k++) uv.setXY(k, uv.getX(k) * uvScale, uv.getY(k) * uvScale);
      uv.needsUpdate = true;
    }
  }
  const ySign = flipY ? -1 : 1;
  /** Convert any original SVG/2D coordinate (x, y, z?) directly into local 3D space on this grounded/scaled Group! */
  const svgToLocal = (sx, sy, szOff = 0) => new Vector3(
    sx * s + inner.position.x,
    sy * ySign * s + inner.position.y,
    szOff * s + inner.position.z
  );
  root.add(inner);
  root.zones = zones;
  root.svgToLocal = svgToLocal;
  root.anchor = svgToLocal;
  root.dispose = () => {
    for (const g of ownedGeos) g.dispose();
    for (const m of ownedMats) m.dispose();
    root.removeFromParent();
  };
  return root;
}

/**
 * Sagged physical tension cable / suspension wire / bridge catenary between two 3D points.
 * Call `setEndpoints(a, b, sag?)` anytime for live gantry or moving-anchor tension cables!
 */
export function makeCatenary(from, to, {
  sag = 1.2,
  radius = 0.045,
  segments = 24,
  radialSegments = 8,
  color = 0x262a30,
  roughness = 0.45,
  metalness = 0.78,
  material: userMaterial = null,
  castShadow = true,
  receiveShadow = false
} = {}) {
  const mat = userMaterial ?? new MeshStandardMaterial({ color, roughness, metalness });
  const ownsMat = !userMaterial;
  let curSag = Number(sag) || 0;
  let curTension = 0;
  let curLength = toVec3(from).distanceTo(toVec3(to));
  let followCfg = null;
  let pluckAmp = 0;
  let pluckPhase = 0;
  const lastA = toVec3(from);
  const lastB = toVec3(to);
  const tmpA = new Vector3();
  const tmpB = new Vector3();

  function resolveTarget(target, offset, out) {
    const src = typeof target === 'function' ? target() : target;
    if (src?.isObject3D) {
      src.updateWorldMatrix?.(true, false);
      src.getWorldPosition(out);
    } else if (src?.isVector3) {
      out.copy(src);
    } else if (Array.isArray(src)) {
      out.set(Number(src[0]) || 0, Number(src[1]) || 0, Number(src[2]) || 0);
    } else if (src && typeof src === 'object') {
      out.set(Number(src.x) || 0, Number(src.y) || 0, Number(src.z) || 0);
    }
    if (offset) {
      if (Array.isArray(offset)) out.x += offset[0] || 0, out.y += offset[1] || 0, out.z += offset[2] || 0;
      else out.x += offset.x || 0, out.y += offset.y || 0, out.z += offset.z || 0;
    }
    return out;
  }

  function buildGeo(a, b, s, vib = 0) {
    const pA = toVec3(a), pB = toVec3(b);
    const pts = [];
    const n = Math.max(4, Math.round(segments));
    for (let i = 0; i <= n; i++) {
      const t = i / n;
      const p = new Vector3().lerpVectors(pA, pB, t);
      const arch = 4 * t * (1 - t);
      p.y -= arch * s - arch * vib;
      pts.push(p);
    }
    const curve = new CatmullRomCurve3(pts);
    return new TubeGeometry(curve, n, Math.max(0.005, radius), Math.max(4, radialSegments), false);
  }

  const mesh = new Mesh(buildGeo(from, to, curSag, 0), mat);
  mesh.name = 'SculptCatenary';
  mesh.castShadow = castShadow;
  mesh.receiveShadow = receiveShadow;

  const handle = {
    mesh,
    material: mat,
    get sag() { return curSag; },
    get tension() { return curTension; },
    get length() { return curLength; },
    setEndpoints(a, b, nextSag = curSag) {
      curSag = Number(nextSag) || 0;
      lastA.copy(toVec3(a));
      lastB.copy(toVec3(b));
      curLength = lastA.distanceTo(lastB);
      const old = mesh.geometry;
      mesh.geometry = buildGeo(lastA, lastB, curSag, 0);
      old.dispose();
      return handle;
    },
    follow(fromTarget, toTarget, {
      restLength = null,
      maxSag = Math.max(0.3, Math.abs(Number(sag) || 1.2)),
      minSag = 0.02,
      damping = 10,
      fromOffset = null,
      toOffset = null
    } = {}) {
      if (!fromTarget || !toTarget) {
        followCfg = null;
        return handle;
      }
      resolveTarget(fromTarget, fromOffset, tmpA);
      resolveTarget(toTarget, toOffset, tmpB);
      const d0 = tmpA.distanceTo(tmpB);
      const rNum = Number(restLength);
      const validRest = restLength !== null && restLength !== undefined && Number.isFinite(rNum) && rNum > 0;
      const safeMaxSag = Number.isFinite(Number(maxSag)) ? Math.max(0, Number(maxSag)) : Math.max(0.3, Math.abs(Number(sag) || 1.2));
      const safeMinSag = Number.isFinite(Number(minSag)) ? Math.max(0, Number(minSag)) : 0.02;
      const safeDamping = Number.isFinite(Number(damping)) && Number(damping) > 0 ? Math.max(0.5, Number(damping)) : 10;
      followCfg = {
        fromTarget,
        toTarget,
        restLength: validRest ? Math.max(0.05, rNum) : Math.max(0.1, d0 * 1.08),
        maxSag: Math.max(safeMinSag, safeMaxSag),
        minSag: safeMinSag,
        damping: safeDamping,
        fromOffset,
        toOffset
      };
      return handle.update(0);
    },
    pluck(amount = 0.14) {
      pluckAmp = Math.min(0.6, pluckAmp + Math.max(0, Number(amount) || 0));
      return handle;
    },
    update(dt = 1 / 60) {
      const safeDt = Math.max(0, Math.min(Number(dt) || 0, 0.1));
      if (!followCfg && pluckAmp < 1e-4) return handle;
      let a = lastA, b = lastB;
      let targetSag = curSag;
      if (followCfg) {
        a = resolveTarget(followCfg.fromTarget, followCfg.fromOffset, tmpA);
        b = resolveTarget(followCfg.toTarget, followCfg.toOffset, tmpB);
        const dist = a.distanceTo(b);
        curLength = dist;
        const slack = Math.max(0, followCfg.restLength - dist);
        curTension = Math.max(0, Math.min(1, dist / Math.max(1e-4, followCfg.restLength)));
        targetSag = slack > 1e-4
          ? Math.max(followCfg.minSag, Math.min(followCfg.maxSag, Math.sqrt(slack * followCfg.restLength) * 0.45))
          : followCfg.minSag;
        curSag = safeDt > 0 ? curSag + (targetSag - curSag) * (1 - Math.exp(-followCfg.damping * safeDt)) : targetSag;
      }
      let vib = 0;
      if (pluckAmp > 1e-4) {
        pluckPhase += safeDt * (28 + curTension * 24);
        pluckAmp *= Math.exp(-safeDt * 4.5);
        vib = Math.sin(pluckPhase) * pluckAmp;
      }
      const moved = a.distanceToSquared(lastA) + b.distanceToSquared(lastB) + Math.abs(vib) + Math.abs(targetSag - curSag);
      if (moved > 1e-7 || safeDt === 0) {
        lastA.copy(a);
        lastB.copy(b);
        const old = mesh.geometry;
        mesh.geometry = buildGeo(lastA, lastB, curSag, vib);
        old.dispose();
      }
      return handle;
    },
    dispose() {
      followCfg = null;
      mesh.geometry.dispose();
      if (ownsMat) mat.dispose();
      mesh.removeFromParent();
    }
  };
  return handle;
}

/**
 * Architectural steel I-beam / industrial gantry / bridge girder centered at origin along local X,
 * with top & bottom flanges, center web, and evenly spaced stiffener ribs -- auto-subdivided for WorldWarp!
 */
export function makeRibbedBeam(length = 12, {
  width = 0.7,
  height = 0.9,
  flange = 0.12,
  web = 0.14,
  ribs = 6,
  color = 0x3a4048,
  roughness = 0.52,
  metalness = 0.72,
  material: userMaterial = null,
  warpStep = 1.5,
  castShadow = true,
  receiveShadow = true
} = {}) {
  const L = Math.max(0.5, Number(length) || 12);
  const segX = Math.max(2, Math.min(96, Math.ceil(L / Math.max(0.4, warpStep))));
  const mat = userMaterial ?? new MeshStandardMaterial({ color, roughness, metalness });
  const ownsMat = !userMaterial;
  const group = new Group();
  group.name = 'SculptRibbedBeam';
  const geos = [];

  const addPart = (geo, x, y, z) => {
    geos.push(geo);
    const m = new Mesh(geo, mat);
    m.position.set(x, y, z);
    m.castShadow = castShadow;
    m.receiveShadow = receiveShadow;
    group.add(m);
    return m;
  };

  // Top & bottom flanges (subdivided along X for clean WorldWarp curvature)
  const flangeGeo = new BoxGeometry(L, flange, width, segX, 1, 1);
  addPart(flangeGeo, 0, height * 0.5 - flange * 0.5, 0);
  addPart(flangeGeo.clone(), 0, -height * 0.5 + flange * 0.5, 0);

  // Center structural web
  const webH = Math.max(0.05, height - flange * 2);
  addPart(new BoxGeometry(L, webH, web, segX, 1, 1), 0, 0, 0);

  // Stiffener ribs along both faces
  const ribCount = Math.max(0, Math.round(ribs));
  if (ribCount > 0) {
    const ribDepth = Math.max(0.04, width - 0.04);
    const ribThick = Math.max(0.05, Math.min(0.14, L / (ribCount * 10)));
    const ribGeo = new BoxGeometry(ribThick, webH, ribDepth);
    geos.push(ribGeo);
    for (let i = 0; i < ribCount; i++) {
      const f = ribCount === 1 ? 0 : (i / (ribCount - 1) - 0.5);
      const x = f * (L - ribThick * 2);
      const m = new Mesh(ribGeo, mat);
      m.position.set(x, 0, 0);
      m.castShadow = castShadow;
      m.receiveShadow = receiveShadow;
      group.add(m);
    }
  }

  group.dispose = () => {
    for (const g of geos) g.dispose();
    if (ownsMat) mat.dispose();
    group.removeFromParent();
  };
  return group;
}

/**
 * Articulated hydraulic piston / industrial strut spanning two live 3D points (`setEndpoints(a, b)`),
 * keeping realistic rigid barrel + sliding chrome rod without stretching geometry!
 */
export function makePiston(from, to, {
  radius = 0.14,
  rodRadius = radius * 0.58,
  color = 0x2d333b,
  rodColor = 0xd2d7de,
  collarColor = 0xd88c28,
  castShadow = true,
  receiveShadow = true
} = {}) {
  const group = new Group();
  group.name = 'SculptPiston';
  const barrelMat = new MeshStandardMaterial({ color, roughness: 0.48, metalness: 0.72 });
  const rodMat = new MeshStandardMaterial({ color: rodColor, roughness: 0.18, metalness: 0.94 });
  const collarMat = new MeshStandardMaterial({ color: collarColor, roughness: 0.42, metalness: 0.55 });

  const barrelGeo = new CylinderGeometry(radius, radius, 1, 14);
  barrelGeo.translate(0, 0.5, 0);
  const collarGeo = new CylinderGeometry(radius * 1.18, radius * 1.18, 0.14, 14);
  const rodGeo = new CylinderGeometry(rodRadius, rodRadius, 1, 12);
  rodGeo.translate(0, 0.5, 0);

  const cylinder = new Mesh(barrelGeo, barrelMat);
  const collar = new Mesh(collarGeo, collarMat);
  const rod = new Mesh(rodGeo, rodMat);
  for (const m of [cylinder, collar, rod]) {
    m.castShadow = castShadow;
    m.receiveShadow = receiveShadow;
    group.add(m);
  }

  const up = new Vector3(0, 1, 0);
  const dir = new Vector3();
  const q = new Quaternion();

  function setEndpoints(a, b) {
    const pA = toVec3(a), pB = toVec3(b);
    dir.subVectors(pB, pA);
    const dist = Math.max(0.15, dir.length());
    dir.multiplyScalar(1 / dist);
    group.position.copy(pA);
    q.setFromUnitVectors(up, dir);
    group.quaternion.copy(q);

    const barrelLen = Math.max(0.1, dist * 0.52);
    cylinder.scale.set(1, barrelLen, 1);
    collar.position.set(0, barrelLen, 0);
    rod.position.set(0, barrelLen * 0.65, 0);
    rod.scale.set(1, Math.max(0.08, dist - barrelLen * 0.65), 1);
    return handle;
  }

  const handle = {
    group,
    cylinder,
    rod,
    setEndpoints,
    dispose() {
      barrelGeo.dispose(); collarGeo.dispose(); rodGeo.dispose();
      barrelMat.dispose(); rodMat.dispose(); collarMat.dispose();
      group.removeFromParent();
    }
  };
  setEndpoints(from, to);
  return handle;
}
