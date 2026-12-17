import { BoxGeometry, Color, InstancedMesh, Material, MeshStandardMaterial, Object3D } from 'three';

function makeRng(seed) {
  let s = (seed | 0) || 1337;
  return () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
}

/**
 * Sightline-aware procedural architectural InstancedMesh front ('city' | 'colonnade' | 'ruins' | 'pylons').
 * Rises and settles cleanly along a moving progress front (0..1) while keeping a guaranteed clear sightline
 * corridor for hero typography and interactive handles - 100% WorldWarp & RealitySwap compatible!
 */
export function populateFront({
  count = 240,
  style = 'city',
  area = { minX: -48, maxX: 48, minZ: -80, maxZ: -6 },
  clearCorridor = { width: 9, centerX: 0 },
  clearSightline = null,
  keepClear = [],
  minHeight = 2.0,
  maxHeight = 14.0,
  minWidth = 1.4,
  maxWidth = 4.2,
  material: userMaterial = null,
  color = 0xb6aca0,
  colorVariation = 0.08,
  castShadow = true,
  receiveShadow = true,
  segmentsY = 4,
  baseSink = 0.9,
  seed = 707
} = {}) {
  const rnd = makeRng(seed);
  const ownsMaterial = !userMaterial;
  const material = userMaterial ?? new MeshStandardMaterial({ color, roughness: 0.88, metalness: 0.04 });
  const geometry = new BoxGeometry(1, 1, 1, 1, Math.max(1, segmentsY), 1);
  // Shift base to y = 0 so scaling Y grows cleanly upward from the ground plane!
  geometry.translate(0, 0.5, 0);

  const items = [];
  const halfCorridor = clearCorridor && clearCorridor.width > 0 ? clearCorridor.width * 0.5 : 0;
  const corX = clearCorridor?.centerX ?? 0;
  const spanX = (area.maxX ?? 48) - (area.minX ?? -48);
  const spanZ = (area.maxZ ?? -6) - (area.minZ ?? -80);
  const minX = area.minX ?? -48;
  const minZ = area.minZ ?? -80;
  const maxZ = area.maxZ ?? -6;

  const sightlines = (Array.isArray(clearSightline) ? clearSightline : clearSightline ? [clearSightline] : [])
    .filter(sl => sl && sl.from && sl.to)
    .map(sl => {
      const fx = sl.from.isVector3 ? sl.from.x : sl.from[0];
      const fz = sl.from.isVector3 ? sl.from.z : sl.from[2];
      const tx = sl.to.isVector3 ? sl.to.x : sl.to[0];
      const tz = sl.to.isVector3 ? sl.to.z : sl.to[2];
      return { fx, fz, tx, tz, radius: sl.radius ?? 4.5, expand: sl.expand ?? 0.08 };
    });

  function isBlocked(x, z, pad) {
    if (halfCorridor > 0 && Math.abs(x - corX) < halfCorridor + pad) return true;
    for (const sl of sightlines) {
      const dx = sl.tx - sl.fx, dz = sl.tz - sl.fz;
      const lenSq = dx * dx + dz * dz;
      const t = lenSq > 1e-5 ? Math.max(0, Math.min(1.15, ((x - sl.fx) * dx + (z - sl.fz) * dz) / lenSq)) : 0;
      const px = sl.fx + dx * t, pz = sl.fz + dz * t;
      const dist = Math.hypot(x - px, z - pz);
      const coneRad = sl.radius + Math.sqrt(lenSq) * t * sl.expand;
      if (dist < coneRad + pad) return true;
    }
    for (const zone of keepClear) {
      const c = zone?.center ?? [0, 0, 0];
      const r = (zone?.radius ?? 4) + pad;
      if (Math.hypot(x - c[0], z - c[2]) < r) return true;
    }
    return false;
  }

  let attempts = 0;
  const maxAttempts = Math.max(count * 8, 400);
  while (items.length < count && attempts++ < maxAttempts) {
    let x, z, w, d, h, rotY = 0, tilt = 0;
    if (style === 'colonnade') {
      const side = items.length % 2 === 0 ? -1 : 1;
      const row = Math.floor(items.length / 2);
      const rows = Math.max(1, Math.ceil(count / 2));
      const frac = row / Math.max(1, rows - 1);
      x = corX + side * (Math.max(halfCorridor + 2.2, 6.5) + (row % 2) * 0.4);
      z = maxZ - frac * Math.abs(spanZ);
      w = minWidth + 0.25;
      d = w;
      h = minHeight + (maxHeight - minHeight) * (0.65 + 0.35 * rnd());
    } else if (style === 'pylons') {
      const side = items.length % 2 === 0 ? -1 : 1;
      const idx = Math.floor(items.length / 2);
      const frac = idx / Math.max(1, Math.ceil(count / 2) - 1);
      x = corX + side * (Math.max(halfCorridor + 1.5, 5.5) + rnd() * Math.max(4, spanX * 0.22));
      z = maxZ - frac * Math.abs(spanZ);
      w = 0.55 + rnd() * 0.65;
      d = w;
      h = minHeight + (maxHeight - minHeight) * (0.4 + 0.6 * rnd());
    } else if (style === 'ruins') {
      x = minX + rnd() * spanX;
      z = minZ + rnd() * spanZ;
      w = minWidth + rnd() * (maxWidth - minWidth);
      d = minWidth * 0.6 + rnd() * (maxWidth - minWidth) * 0.8;
      h = minHeight + Math.pow(rnd(), 1.4) * (maxHeight - minHeight);
      rotY = (rnd() - 0.5) * 0.7;
      tilt = (rnd() - 0.5) * 0.16;
    } else {
      // 'city' - terraced architectural massing taller away from sightline corridor
      x = minX + rnd() * spanX;
      z = minZ + rnd() * spanZ;
      w = minWidth + rnd() * (maxWidth - minWidth);
      d = minWidth + rnd() * (maxWidth - minWidth);
      const edgeFactor = Math.min(1, Math.abs(x - corX) / Math.max(12, spanX * 0.38));
      h = minHeight + (0.25 + 0.75 * edgeFactor) * Math.pow(rnd(), 0.85) * (maxHeight - minHeight);
      rotY = (rnd() - 0.5) * 0.08;
    }
    if (isBlocked(x, z, Math.max(w, d) * 0.55)) continue;
    // Trigger progress 0..1 runs cleanly from near (maxZ) to far (minZ)
    const zNorm = Math.max(0, Math.min(1, (maxZ - z) / Math.max(1, maxZ - minZ)));
    const triggerAt = Math.max(0.02, Math.min(0.95, zNorm * 0.88 + rnd() * 0.08));
    items.push({ x, z, w, d, h, rotY, tilt, triggerAt });
  }

  const mesh = new InstancedMesh(geometry, material, Math.max(1, items.length));
  mesh.name = `PopulateFront_${style}`;
  mesh.castShadow = castShadow;
  mesh.receiveShadow = receiveShadow;
  mesh.frustumCulled = false;

  const baseColor = new Color(material.color?.isColor ? material.color : color);
  const tmpColor = new Color();
  for (let i = 0; i < items.length; i++) {
    const shade = 1 + (rnd() - 0.5) * 2 * colorVariation;
    tmpColor.copy(baseColor).multiplyScalar(shade);
    mesh.setColorAt(i, tmpColor);
  }
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;

  const dummy = new Object3D();
  let currentProgress = -1;

  function setProgress(progress = 1) {
    const p = Math.max(0, Math.min(1, Number(progress) || 0));
    if (Math.abs(p - currentProgress) < 1e-5) return api;
    currentProgress = p;
    for (let i = 0; i < items.length; i++) {
      const it = items[i];
      const local = Math.max(0, Math.min(1, (p - it.triggerAt * 0.78) / 0.22));
      const ease = local * local * (3 - 2 * local);
      if (ease <= 0.002) {
        dummy.position.set(it.x, -5, it.z);
        dummy.scale.set(0.001, 0.001, 0.001);
        dummy.rotation.set(0, 0, 0);
      } else {
        // Sink active building bases slightly underground so steep WorldWarp curls never expose floating gaps under corners!
        const sink = Math.max(0, baseSink) * Math.min(1, ease * 2);
        dummy.position.set(it.x, -sink, it.z);
        dummy.scale.set(it.w, Math.max(0.05, it.h * ease + sink), it.d);
        dummy.rotation.set(it.tilt * ease, it.rotY, 0);
      }
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
    }
    mesh.instanceMatrix.needsUpdate = true;
    return api;
  }

  const api = {
    mesh,
    material,
    geometry,
    get count() { return items.length; },
    get progress() { return currentProgress; },
    setProgress,
    dispose() {
      geometry.dispose();
      if (ownsMaterial) material.dispose();
    }
  };

  setProgress(0);
  return api;
}
