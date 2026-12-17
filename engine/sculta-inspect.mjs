import { createHash } from 'node:crypto';

const MAX_BYTES = 12 * 1024 * 1024;
const MAX_TRIANGLES = 300_000;
const MAX_DEPTH = 96;
const LIMITS = { scenes: 64, nodes: 4096, meshes: 4096, accessors: 16384, bufferViews: 16384, materials: 1024, textures: 1024, images: 1024, samplers: 256 };
const COMP_SIZE = { 5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4 };
const TYPE_COMPS = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT2: 4, MAT3: 9, MAT4: 16 };
const INERT_EXT = /^(KHR_materials_[A-Za-z0-9_]+|KHR_texture_transform|KHR_xmp_json_ld)$/;

const fail = (msg) => { throw new Error(`Invalid Sculta GLB: ${msg}`); };
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isUInt = (v) => typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= Number.MAX_SAFE_INTEGER;
const isIdx = (v, n) => typeof v === 'number' && Number.isInteger(v) && v >= 0 && v < n;
const cleanName = (v) => (typeof v === 'string' ? v.trim() : '');

function checkList(val, name) {
  if (val === undefined) return [];
  if (!Array.isArray(val) || val.length > LIMITS[name]) fail(`bad ${name}`);
  return val;
}

function checkNoUriDeep(val, budget, depth) {
  if (depth > 8 || --budget.n < 0) fail('extension metadata too deep');
  if (Array.isArray(val)) {
    for (const item of val) checkNoUriDeep(item, budget, depth + 1);
  } else if (isObj(val)) {
    for (const [k, v] of Object.entries(val)) {
      if (/^(uri|url|href)$/i.test(k)) fail('URI in extension metadata');
      checkNoUriDeep(v, budget, depth + 1);
    }
  }
}

function checkInertExt(ext) {
  if (ext === undefined) return;
  if (!isObj(ext)) fail('bad extensions');
  for (const [name, val] of Object.entries(ext)) {
    if (!INERT_EXT.test(name)) fail(`disallowed extension ${name}`);
    checkNoUriDeep(val, { n: 256 }, 0);
  }
}

function verifyIndices(binDv, bv, acc, vertCount) {
  const base = (bv.byteOffset ?? 0) + acc.off;
  const ct = acc.componentType;
  const step = ct === 5121 ? 1 : ct === 5123 ? 2 : 4;
  const sentinel = ct === 5121 ? 0xff : ct === 5123 ? 0xffff : 0xffffffff;
  for (let i = 0; i < acc.count; i++) {
    const off = base + i * step;
    const v = ct === 5121 ? binDv.getUint8(off) : ct === 5123 ? binDv.getUint16(off, true) : binDv.getUint32(off, true);
    if (v >= vertCount || v === sentinel) fail('index out of range');
  }
}

export function inspectSculta(data) {
  const buf = data instanceof Uint8Array ? data : data instanceof ArrayBuffer ? new Uint8Array(data) : null;
  if (!buf) fail('expected Buffer or Uint8Array');
  const len = buf.byteLength;
  if (len < 20 || len > MAX_BYTES) fail(`GLB size out of bounds (${len})`);

  // Parse GLB v2 header and embedded JSON + optional BIN chunks
  const dv = new DataView(buf.buffer, buf.byteOffset, len);
  if (dv.getUint32(0, true) !== 0x46546c67 || dv.getUint32(4, true) !== 2 || dv.getUint32(8, true) !== len) fail('bad GLB v2 header');
  const jsonLen = dv.getUint32(12, true);
  if (dv.getUint32(16, true) !== 0x4e4f534a || jsonLen === 0 || jsonLen % 4 || jsonLen > 2 * 1024 * 1024 || jsonLen > len - 20) fail('bad JSON chunk');
  let off = 20 + jsonLen;
  let bin = null;
  if (off < len) {
    if (off + 8 > len) fail('truncated BIN header');
    const binLen = dv.getUint32(off, true);
    if (dv.getUint32(off + 4, true) !== 0x004e4942 || binLen % 4 || binLen > len - off - 8) fail('bad BIN chunk');
    bin = buf.subarray(off + 8, off + 8 + binLen);
    off += 8 + binLen;
  }
  if (off !== len) fail('unexpected trailing chunks');

  let gltf;
  try { gltf = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(buf.subarray(20, 20 + jsonLen))); } catch { fail('malformed JSON'); }
  if (!bin) fail('missing geometry');
  if (!isObj(gltf) || !isObj(gltf.asset) || typeof gltf.asset.version !== 'string' || !gltf.asset.version.startsWith('2.')) fail('not glTF 2.0');
  if (gltf.extensionsRequired !== undefined && (!Array.isArray(gltf.extensionsRequired) || gltf.extensionsRequired.length > 0)) fail('required extensions forbidden');
  if (gltf.extensionsUsed !== undefined) {
    if (!Array.isArray(gltf.extensionsUsed) || gltf.extensionsUsed.length > 64) fail('bad extensionsUsed');
    for (const name of gltf.extensionsUsed) if (typeof name !== 'string' || !INERT_EXT.test(name)) fail(`disallowed extension ${name}`);
  }
  checkInertExt(gltf.extensions);
  checkInertExt(gltf.asset.extensions);
  if (gltf.animations !== undefined && (!Array.isArray(gltf.animations) || gltf.animations.length > 0)) fail('animations not allowed');
  if (gltf.skins !== undefined && (!Array.isArray(gltf.skins) || gltf.skins.length > 0)) fail('skins not allowed');

  // Validate single embedded buffer, bufferViews, and accessors
  const buffers = gltf.buffers === undefined ? [] : gltf.buffers;
  if (!Array.isArray(buffers) || buffers.length > 1) fail('at most one embedded buffer allowed');
  if (buffers.length === 1) {
    const b = buffers[0];
    if (!isObj(b) || b.uri !== undefined || b.extensions !== undefined || !bin || !isUInt(b.byteLength) || b.byteLength > bin.byteLength) fail('bad buffer');
  }
  const bufferViews = checkList(gltf.bufferViews, 'bufferViews');
  for (const bv of bufferViews) {
    const bOff = bv?.byteOffset ?? 0;
    if (!isObj(bv) || bv.extensions !== undefined || !isIdx(bv.buffer, buffers.length) || !isUInt(bOff) || !isUInt(bv.byteLength) || bv.byteLength === 0) fail('bad bufferView');
    if (bOff + bv.byteLength > buffers[bv.buffer].byteLength) fail('bufferView OOB');
    if (bv.byteStride !== undefined && (!isUInt(bv.byteStride) || bv.byteStride < 4 || bv.byteStride > 252 || bv.byteStride % 4 !== 0)) fail('bad byteStride');
    if (bv.target !== undefined && bv.target !== 34962 && bv.target !== 34963) fail('bad bufferView target');
  }
  const accessors = checkList(gltf.accessors, 'accessors');
  const accMeta = accessors.map((a) => {
    if (!isObj(a) || a.extensions !== undefined) fail('bad accessor');
    const compSize = COMP_SIZE[a.componentType];
    const numComps = TYPE_COMPS[a.type];
    if (!compSize || !numComps || !isUInt(a.count) || a.count === 0) fail('bad accessor type/count');
    const matCols = a.type === 'MAT2' ? 2 : a.type === 'MAT3' ? 3 : 0;
    const elemBytes = matCols ? matCols * Math.ceil((matCols * compSize) / 4) * 4 : numComps * compSize;
    const aOff = a.byteOffset ?? 0;
    if (!isUInt(aOff)) fail('bad accessor byteOffset');
    if (a.bufferView !== undefined) {
      if (!isIdx(a.bufferView, bufferViews.length)) fail('bad accessor bufferView');
      const bv = bufferViews[a.bufferView];
      const stride = bv.byteStride ?? elemBytes;
      if (aOff % compSize !== 0 || ((bv.byteOffset ?? 0) + aOff) % compSize !== 0 || stride < elemBytes) fail('bad accessor alignment');
      if (aOff + (a.count - 1) * stride + elemBytes > bv.byteLength) fail('accessor exceeds bufferView');
    } else if (a.byteOffset !== undefined) fail('byteOffset without bufferView');
    if (a.sparse !== undefined) fail('sparse accessor');
    return {
      elemBytes, count: a.count, type: a.type, componentType: a.componentType,
      bv: a.bufferView, off: aOff, sparse: a.sparse !== undefined,
      min: Array.isArray(a.min) && a.min.length === 3 && a.min.every(Number.isFinite) ? a.min : null,
      max: Array.isArray(a.max) && a.max.length === 3 && a.max.every(Number.isFinite) ? a.max : null
    };
  });

  // This bridge accepts Sculta's static colour/metal/roughness export.
  // Custom textures stay in the regular map library, out of the model source.
  if (gltf.images || gltf.textures || gltf.samplers || gltf.skins) fail('expected static geometry and factors only');
  const materials = checkList(gltf.materials, 'materials');
  for (const m of materials) {
    if (!isObj(m) || (m.pbrMetallicRoughness !== undefined && !isObj(m.pbrMetallicRoughness))) fail('bad material');
    checkInertExt(m.extensions);
    const pbr = m.pbrMetallicRoughness;
    for (const ti of [pbr?.baseColorTexture, pbr?.metallicRoughnessTexture, m.normalTexture, m.occlusionTexture, m.emissiveTexture]) {
      if (ti === undefined) continue;
      fail('texture reference in a geometry-only file');
    }
  }

  // Validate meshes, triangle primitives, and index values
  const meshes = checkList(gltf.meshes, 'meshes');
  if (meshes.length === 0) fail('no meshes');
  const binDv = bin ? new DataView(bin.buffer, bin.byteOffset, bin.byteLength) : null;
  const usedGeoViews = new Set();
  const usedGeoAccs = new Set();
  const meshTris = new Array(meshes.length);
  const meshBounds = new Array(meshes.length);
  let uniqueTris = 0;
  let primTotal = 0;
  for (let mi = 0; mi < meshes.length; mi++) {
    const mesh = meshes[mi];
    if (!isObj(mesh) || !Array.isArray(mesh.primitives) || mesh.primitives.length === 0) fail('bad mesh');
    checkInertExt(mesh.extensions);
    let mTris = 0;
    const bMin = [Infinity, Infinity, Infinity], bMax = [-Infinity, -Infinity, -Infinity];
    let hasBounds = false;
    for (const p of mesh.primitives) {
      if (++primTotal > 8192 || !isObj(p) || !isObj(p.attributes)) fail('bad primitive');
      checkInertExt(p.extensions);
      const mode = p.mode ?? 4;
      if (mode !== 4 && mode !== 5 && mode !== 6) fail('non-triangle primitive');
      if (p.material !== undefined && !isIdx(p.material, materials.length)) fail('bad material index');
      if (!isIdx(p.attributes.POSITION, accMeta.length)) fail('bad POSITION accessor');
      const pos = accMeta[p.attributes.POSITION];
      if (pos.type !== 'VEC3' || pos.componentType !== 5126 || pos.count < 3 || (pos.bv === undefined && !pos.sparse)) fail('bad POSITION format');
      if (pos.min && pos.max) {
        for (let a = 0; a < 3; a++) {
          if (pos.min[a] < bMin[a]) bMin[a] = pos.min[a];
          if (pos.max[a] > bMax[a]) bMax[a] = pos.max[a];
        }
        hasBounds = true;
      }
      for (const aIdx of Object.values(p.attributes)) {
        if (!isIdx(aIdx, accMeta.length) || accMeta[aIdx].count !== pos.count) fail('bad attribute accessor');
        if (accMeta[aIdx].bv !== undefined) {
          if (bufferViews[accMeta[aIdx].bv].target === 34963) fail('attribute uses element buffer');
          usedGeoViews.add(accMeta[aIdx].bv);
        }
        usedGeoAccs.add(aIdx);
      }
      if (p.targets !== undefined) fail('expected static geometry');
      let elemCount = pos.count;
      let idxAcc = null;
      if (p.indices !== undefined) {
        if (!isIdx(p.indices, accMeta.length)) fail('bad indices accessor');
        idxAcc = accMeta[p.indices];
        if (idxAcc.type !== 'SCALAR' || (idxAcc.componentType !== 5121 && idxAcc.componentType !== 5123 && idxAcc.componentType !== 5125)) fail('bad index type');
        if (idxAcc.bv === undefined || idxAcc.sparse || bufferViews[idxAcc.bv].byteStride !== undefined || bufferViews[idxAcc.bv].target === 34962) fail('bad index bufferView');
        usedGeoViews.add(idxAcc.bv);
        usedGeoAccs.add(p.indices);
        elemCount = idxAcc.count;
      }
      const tris = mode === 4 ? (elemCount % 3 === 0 ? elemCount / 3 : -1) : elemCount - 2;
      if (tris < 1) fail('invalid triangle count');
      mTris += tris;
      uniqueTris += tris;
      if (uniqueTris > MAX_TRIANGLES) fail('triangle limit exceeded');
      if (idxAcc) verifyIndices(binDv, bufferViews[idxAcc.bv], idxAcc, pos.count);
    }
    meshTris[mi] = mTris;
    meshBounds[mi] = hasBounds ? [bMin, bMax] : null;
  }

  // Validate node trees, detect cycles, and collect active scene parts
  const nodes = checkList(gltf.nodes, 'nodes');
  if (!nodes.length || !gltf.scenes?.length) fail('missing scene or nodes');
  const parentCount = new Uint32Array(nodes.length);
  for (let i = 0; i < nodes.length; i++) {
    const n = nodes[i];
    if (!isObj(n) || n.skin !== undefined) fail('bad node');
    checkInertExt(n.extensions);
    if (n.mesh !== undefined && !isIdx(n.mesh, meshes.length)) fail('bad node mesh');
    if (n.matrix !== undefined && (n.translation !== undefined || n.rotation !== undefined || n.scale !== undefined)) fail('node mixes matrix and TRS');
    for (const [k, arity] of [['matrix', 16], ['translation', 3], ['rotation', 4], ['scale', 3]]) {
      if (n[k] !== undefined && (!Array.isArray(n[k]) || n[k].length !== arity || !n[k].every(Number.isFinite))) fail(`bad node ${k}`);
    }
    if (n.children !== undefined) {
      if (!Array.isArray(n.children)) fail('bad node children');
      for (const c of n.children) {
        if (!isIdx(c, nodes.length) || c === i || ++parentCount[c] > 1) fail('bad node hierarchy');
      }
    }
  }
  const visit = new Uint8Array(nodes.length);
  const checkCycles = (idx, depth) => {
    if (depth > MAX_DEPTH) fail('node depth exceeded');
    if (visit[idx] === 1) fail('node cycle detected');
    if (visit[idx] === 2) return;
    visit[idx] = 1;
    if (nodes[idx].children) for (const c of nodes[idx].children) checkCycles(c, depth + 1);
    visit[idx] = 2;
  };
  for (let i = 0; i < nodes.length; i++) if (visit[i] === 0) checkCycles(i, 0);

  const scenes = checkList(gltf.scenes, 'scenes');
  if (gltf.scene !== undefined && !isIdx(gltf.scene, scenes.length)) fail('bad scene index');
  for (const sc of scenes) {
    if (!isObj(sc)) fail('bad scene');
    checkInertExt(sc.extensions);
    if (sc.nodes !== undefined) {
      if (!Array.isArray(sc.nodes)) fail('bad scene nodes');
      const seen = new Set();
      for (const r of sc.nodes) {
        if (!isIdx(r, nodes.length) || parentCount[r] !== 0 || seen.has(r)) fail('bad scene root');
        seen.add(r);
      }
    }
  }

  let triangles = 0;
  const parts = [];
  const totalMin = [Infinity, Infinity, Infinity], totalMax = [-Infinity, -Infinity, -Infinity];
  let hasTotalBounds = false;
  const mergeBounds = (mb, tx, ty, tz, sx, sy, sz) => {
    if (!mb) return;
    const t = [tx, ty, tz], s = [sx, sy, sz];
    for (let a = 0; a < 3; a++) {
      const lo = Math.min(mb[0][a] * s[a], mb[1][a] * s[a]) + t[a];
      const hi = Math.max(mb[0][a] * s[a], mb[1][a] * s[a]) + t[a];
      if (lo < totalMin[a]) totalMin[a] = lo;
      if (hi > totalMax[a]) totalMax[a] = hi;
    }
    hasTotalBounds = true;
  };
  if (nodes.length === 0) {
    triangles = uniqueTris;
    for (const mb of meshBounds) mergeBounds(mb, 0, 0, 0, 1, 1, 1);
  } else {
    const roots = scenes.length > 0 ? (scenes[gltf.scene ?? 0].nodes ?? []) : nodes.map((_, i) => i).filter((i) => parentCount[i] === 0);
    const walk = (idx, ptx, pty, ptz, psx, psy, psz) => {
      const n = nodes[idx];
      const tr = n.translation ?? [0, 0, 0];
      const sc = n.scale ?? [1, 1, 1];
      const tx = ptx + tr[0] * psx, ty = pty + tr[1] * psy, tz = ptz + tr[2] * psz;
      const sx = psx * sc[0], sy = psy * sc[1], sz = psz * sc[2];
      if (n.mesh !== undefined) {
        triangles += meshTris[n.mesh];
        if (triangles > MAX_TRIANGLES) fail('triangle limit exceeded');
        mergeBounds(meshBounds[n.mesh], tx, ty, tz, sx, sy, sz);
        const label = cleanName(n.name) || cleanName(meshes[n.mesh].name);
        if (label) parts.push(label.slice(0, 96));
      }
      if (n.children) for (const c of n.children) walk(c, tx, ty, tz, sx, sy, sz);
    };
    for (const r of roots) walk(r, 0, 0, 0, 1, 1, 1);
  }
  if (triangles <= 0) fail('no mesh triangles');

  // Conservative CPU + GPU loaded memory estimate in bytes
  let geoViewBytes = 0;
  for (const i of usedGeoViews) geoViewBytes += bufferViews[i].byteLength;
  let geoAccBytes = 0;
  for (const i of usedGeoAccs) geoAccBytes += accMeta[i].count * accMeta[i].elemBytes;
  const overhead = jsonLen * 2 + nodes.length * 256 + materials.length * 256 + meshes.length * 128;
  const memory = Math.max(len, Math.ceil(Math.max(geoViewBytes, geoAccBytes) * 2 + overhead));

  const r3 = v => Math.round(v * 1000) / 1000;
  const bounds = hasTotalBounds ? [totalMin.map(r3), totalMax.map(r3)] : null;
  const size = hasTotalBounds ? [r3(totalMax[0] - totalMin[0]), r3(totalMax[1] - totalMin[1]), r3(totalMax[2] - totalMin[2])] : null;
  if (memory > 64 * 1024 * 1024) fail('model geometry budget exceeded');
  return {
    triangles,
    memory,
    parts,
    ...(bounds ? { bounds, size } : {}),
    bytes: len,
    sha256: createHash('sha256').update(buf).digest('hex'),
    approximate: gltf.asset.extras?.boolean_approximate === true,
  };
}
