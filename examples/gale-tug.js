import {
  AdditiveBlending, Box3, BoxGeometry, Color, DoubleSide, FrontSide, Group,
  InstancedMesh, Matrix4, Mesh, MeshBasicMaterial, SphereGeometry, Vector3,
} from 'three';
import {gltfCoat} from '../engine/gltf-coat.js';
import {ModelCatalog} from '../engine/model-catalog.js';

const MODEL_KEY = 'tevy/tugboat';
const FALLBACK_BOUNDS = [[-6.02, -5.067, -15.508], [6.02, 14.649, 16.69]];
const GLASS_RE = /glass|window|windshield|porthole|glaz|pane/i;
const CUTOUT_RE = /rail|fence|net|rope|grill|grate|ladder|decal|text|sign|logo|flag/i;
const INTERIOR_RE = /interior|cabin|bridge|wheelhouse|helm|console|cockpit|room/i;
const LAMP_RE = /\b(lamp|light|beacon|lantern|bulb|navlight|spotlight|floodlight)\b/i;

// Two noise lookups total: waterline soak, rain film, and subtle dried salt wash.
const EXTERIOR_COAT = `{
  float n1 = noiseAt(P.xz * 0.42 + vec2(P.y * 0.3, -P.y * 0.22));
  float n2 = noiseAt(vec2(P.x + P.z, P.y * 2.1) * 0.85);
  float wl = P.y + (n1 - 0.5) * 0.55;
  float sub = 1.0 - smoothstep(-0.35, 0.75, wl);
  float spray = (1.0 - smoothstep(0.15, 2.6, wl)) * clamp(0.55 + 0.45 * n2, 0.2, 1.0);
  float up = smoothstep(0.35, 0.88, N.y);
  float rain = clamp(saltRain * (0.42 + 0.58 * up) + saltWet * 0.52, 0.0, 1.0);
  float wet = clamp(max(sub, max(spray, rain * clamp(0.55 + 0.45 * n1, 0.2, 1.0))), 0.0, 1.0);
  base *= mix(1.0, 0.66, wet * (1.0 - metal * 0.65));
  rough = mix(rough, max(0.06, rough * 0.22), wet);
  float band = smoothstep(0.18, 0.7, wl) * (1.0 - smoothstep(1.15, 2.45, wl));
  float salt = clamp(band * (1.0 - up * 0.7) * smoothstep(0.42, 0.86, n1 * 0.65 + n2 * 0.35) * (1.0 - wet * 0.62) * 0.24, 0.0, 0.32);
  base = mix(base, vec3(0.76, 0.79, 0.81), salt);
  rough = mix(rough, max(rough, 0.78), salt);
}`;

const CABIN_COAT = `{
  float warm = 0.6 + 0.4 * smoothstep(-0.5, 0.7, N.y);
  emit += vec3(0.85, 0.40, 0.12) * warm;
  rough = max(rough, 0.72);
}`;

const LAMP_COAT = `{
  emit += max(base, vec3(0.45, 0.38, 0.28)) * vec3(1.6, 1.25, 0.78);
  rough = min(rough, 0.18);
}`;

function classify(node, mat) {
  const label = `${node.name || ''} ${mat.name || ''}`;
  if (GLASS_RE.test(label)) return 'glass';
  if (!CUTOUT_RE.test(label) && (mat.transmission > 0.05 || (mat.transparent && mat.opacity < 0.92 && !(mat.alphaTest > 0) && !mat.map))) return 'glass';
  if (LAMP_RE.test(label) || /^(red|green|screen)$/.test(mat.name)) return 'lamp';
  if (INTERIOR_RE.test(label)) return 'cabin';
  return 'exterior';
}

// Locate the mast centerline from the highest mesh vertices without duplicating geometry.
function sampleMastTop(topMesh, topBox, maxY) {
  const v = new Vector3();
  const pos = topMesh?.geometry?.attributes?.position;
  if (pos?.count) {
    const step = Math.max(1, Math.floor(pos.count / 2048));
    let peakY = -Infinity, sumX = 0, sumZ = 0, hits = 0;
    for (let i = 0; i < pos.count; i += step) {
      v.fromBufferAttribute(pos, i).applyMatrix4(topMesh.matrixWorld);
      if (v.y >= maxY - 1.5) { sumX += v.x; sumZ += v.z; hits++; if (v.y > peakY) peakY = v.y; }
    }
    if (hits > 0) return new Vector3(sumX / hits, peakY, sumZ / hits);
  }
  topBox.getCenter(v);
  v.y = maxY;
  return v;
}

// Batch all practical bulbs and soft halos into 2 draws sharing 1 tiny sphere.
function addLampBatches(root, specs, ownedGeom, ownedMat, instanced) {
  const visible = specs.filter(s => s.radius > 0);
  if (!visible.length) return 0;
  const geom = new SphereGeometry(1, 10, 8);
  const coreMat = new MeshBasicMaterial({color: 0xffffff, toneMapped: false});
  const haloMat = new MeshBasicMaterial({
    color: 0xffffff, transparent: true, opacity: 0.22,
    blending: AdditiveBlending, depthWrite: false, toneMapped: false,
  });
  ownedGeom.add(geom);
  ownedMat.add(coreMat);
  ownedMat.add(haloMat);
  const cores = new InstancedMesh(geom, coreMat, visible.length);
  const halos = new InstancedMesh(geom, haloMat, visible.length);
  cores.name = 'tug-lamp-cores';
  halos.name = 'tug-lamp-halos';
  const m = new Matrix4(), c = new Color();
  visible.forEach((s, i) => {
    c.setHex(s.color);
    m.makeScale(s.radius, s.radius, s.radius).setPosition(s.position);
    cores.setMatrixAt(i, m);
    cores.setColorAt(i, c);
    const hr = s.halo ?? s.radius * 3.8;
    m.makeScale(hr, hr, hr).setPosition(s.position);
    halos.setMatrixAt(i, m);
    halos.setColorAt(i, c);
  });
  for (const mesh of [cores, halos]) {
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.computeBoundingSphere();
    instanced.push(mesh);
    root.add(mesh);
  }
  return 2;
}

export async function makeTug(stage, light, options = {}) {
  if (!stage?.renderer || typeof light?.surface !== 'function' || typeof light?.glass !== 'function') {
    throw new TypeError('Expected stage.renderer and light.{surface,glass}');
  }
  const root = new Group();
  root.name = 'gale-tug';
  const ownedMat = new Set(), ownedGeom = new Set(), instanced = [];
  let catalog = null, lease = null, actor = null, disposed = false;

  const dispose = () => {
    if (disposed) return;
    disposed = true;
    root.removeFromParent();
    for (const m of instanced) m.dispose();
    instanced.length = 0;
    for (const g of ownedGeom) g.dispose();
    ownedGeom.clear();
    for (const m of ownedMat) m.dispose();
    ownedMat.clear();
    root.clear();
    try { actor?.dispose?.(); } finally { actor = null; }
    try {
      if (typeof lease?.release === 'function') lease.release();
      else lease?.dispose?.();
    } finally { lease = null; }
    try { catalog?.dispose?.(); } finally { catalog = null; }
  };

  try {
    catalog = await ModelCatalog.open(new URL('../assets/catalog.json', location.href), {
      renderer: stage.renderer, workers: 1, bytes: 46 * 1024 * 1024, idleBytes: 0,
    });
    const entry = catalog.get(MODEL_KEY);
    lease = catalog.acquire(MODEL_KEY);
    const asset = await lease.ready;
    actor = asset.instantiate();
    root.add(actor.root);
    root.updateMatrixWorld(true);

    // Pass 1: measure model bounds and locate the highest mast mesh.
    const modelBox = new Box3(), tmpBox = new Box3(), meshBoxes = new Map();
    let topMesh = null, topBox = new Box3(), topY = -Infinity;
    actor.root.traverse(node => {
      if (!node.isMesh || !node.geometry) return;
      if (!node.geometry.boundingBox) node.geometry.computeBoundingBox();
      if (!node.geometry.boundingBox || node.geometry.boundingBox.isEmpty()) return;
      tmpBox.copy(node.geometry.boundingBox).applyMatrix4(node.matrixWorld);
      meshBoxes.set(node, tmpBox.clone());
      modelBox.union(tmpBox);
      if (tmpBox.max.y > topY) { topY = tmpBox.max.y; topMesh = node; topBox.copy(tmpBox); }
    });

    const bounds = modelBox.isEmpty()
      ? (entry?.bounds ?? FALLBACK_BOUNDS)
      : [modelBox.min.toArray(), modelBox.max.toArray()];
    const min = bounds[0], max = bounds[1];

    // Pass 2: deduplicate and swap all materials onto light.surface / light.glass.
    const cache = new Map(), bridgeBox = new Box3(), lamps = [];
    const stats = {meshes: 0, materials: 0, glass: 0, extraDraws: 0};
    const swap = (src, node, box) => {
      const role = classify(node, src);
      const isBridgeGlass = role === 'glass' && box && box.min.y > 1.2 && box.max.y < max[1] * 0.85;
      if (isBridgeGlass) bridgeBox.union(box);
      const bucket = isBridgeGlass ? 'bridge-glass' : role;
      let byRole = cache.get(src);
      if (!byRole) cache.set(src, byRole = {});
      if (byRole[bucket]) return byRole[bucket];
      let next;
      if (role === 'glass') {
        stats.glass++;
        next = light.glass({
          tint: isBridgeGlass ? 0x9ab0b8 : (src.color ? src.color.getHex() : 0x7c96a0),
          opacity: isBridgeGlass ? 0.34 : Math.min(0.45, Math.max(0.2, src.opacity ?? 0.35)),
          edge: 0.78, roughness: 0.08, side: src.side ?? DoubleSide,
        });
      } else {
        const coat = role === 'cabin' ? CABIN_COAT : role === 'lamp' ? LAMP_COAT : EXTERIOR_COAT;
        next = light.surface({...gltfCoat(src,coat),wet:false});
      }
      ownedMat.add(next);
      stats.materials++;
      byRole[bucket] = next;
      return next;
    };

    actor.root.traverse(node => {
      if (!node.isMesh || !node.material) return;
      stats.meshes++;
      const box = meshBoxes.get(node);
      node.material = Array.isArray(node.material)
        ? node.material.map(m => (m ? swap(m, node, box) : m))
        : swap(node.material, node, box);
    });

    // Recessed warm wheelhouse interior glow fitted strictly inside detected bridge windows.
    if (!bridgeBox.isEmpty()) {
      const center = bridgeBox.getCenter(new Vector3());
      const size = bridgeBox.getSize(new Vector3());
      if (size.x > 0.8 && size.y > 0.45 && size.z > 0.6) {
        const coreGeom = new BoxGeometry(1, 1, 1);
        const coreMat = light.surface({color: 0x3b2a1c, roughness: 0.85, metalness: 0, coat: CABIN_COAT});
        ownedGeom.add(coreGeom);
        ownedMat.add(coreMat);
        const core = new Mesh(coreGeom, coreMat);
        core.name = 'tug-wheelhouse-glow';
        core.position.copy(center);
        core.scale.set(size.x * 0.72, size.y * 0.62, size.z * 0.64);
        root.add(core);
        stats.extraDraws++;
      }
      lamps.push({name: 'wheelhouse', kind: 'interior', color: 0xffa64d, intensity: 0.9, position: center, radius: 0, optional: false});
    }

    // Practical masthead and towing lights anchored to measured mast geometry.
    const mast = sampleMastTop(topMesh, topBox, max[1]);
    lamps.push(
      {name: 'masthead-top', kind: 'mast', color: 0xfff0d4, intensity: 1.4, position: new Vector3(mast.x, mast.y - 0.15, mast.z + 0.16), radius: 0.13, halo: 0.54, optional: false},
      {name: 'masthead-towing', kind: 'mast', color: 0xffe4b5, intensity: 1.15, position: new Vector3(mast.x, mast.y - 1.2, mast.z + 0.2), radius: 0.12, halo: 0.46, optional: false},
      {name: 'mast-aft', kind: 'mast', color: 0xffb454, intensity: 0.85, position: new Vector3(mast.x, mast.y - 2.25, mast.z - 0.22), radius: 0.11, halo: 0.4, optional: false},
    );

    // Optional subtle exterior position lights (+X port red, -X starboard green for bow +Z).
    const navOpt = options?.positionLights;
    if (navOpt !== false && !bridgeBox.isEmpty()) {
      const bc = bridgeBox.getCenter(new Vector3()), bs = bridgeBox.getSize(new Vector3());
      const y = bc.y + bs.y * 0.12, z = bc.z + bs.z * 0.12;
      lamps.push(
        {name: 'port', kind: 'nav', color: 0xff3828, intensity: 0.6, position: new Vector3(bridgeBox.max.x + 0.12, y, z), radius: 0.09, halo: 0.34, optional: true},
        {name: 'starboard', kind: 'nav', color: 0x2ee668, intensity: 0.6, position: new Vector3(bridgeBox.min.x - 0.12, y, z), radius: 0.09, halo: 0.34, optional: true},
      );
    } else if (navOpt === true) {
      const y = max[1] * 0.45, z = max[2] * 0.18;
      lamps.push(
        {name: 'port', kind: 'nav', color: 0xff3828, intensity: 0.6, position: new Vector3(max[0] * 0.58, y, z), radius: 0.09, halo: 0.34, optional: true},
        {name: 'starboard', kind: 'nav', color: 0x2ee668, intensity: 0.6, position: new Vector3(min[0] * 0.58, y, z), radius: 0.09, halo: 0.34, optional: true},
      );
    }
    if (navOpt === true) {
      lamps.push({name: 'stern', kind: 'nav', color: 0xfff2dc, intensity: 0.5, position: new Vector3(0, Math.max(2.2, max[1] * 0.22), min[2] + 0.6), radius: 0.08, halo: 0.3, optional: true});
    }

    stats.extraDraws += addLampBatches(root, lamps, ownedGeom, ownedMat, instanced);

    const report = () => {
      let pool = null;
      if (catalog && !disposed) { try { pool = catalog.report(); } catch { pool = null; } }
      return {
        key: MODEL_KEY, disposed, bounds,
        length: +(max[2] - min[2]).toFixed(3),
        bow: max[2] - min[2] > max[0] - min[0] ? '+Z' : 'unverified',
        meshes: stats.meshes, materials: stats.materials, glass: stats.glass,
        lamps: lamps.length, extraDraws: stats.extraDraws, pool,
      };
    };

    return {root, dispose, report, lamps};
  } catch (err) {
    dispose();
    throw err;
  }
}
