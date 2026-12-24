// Large static point clouds without gl_PointSize. Some drivers expand every point in a geometry stage, also the points
// outside of the picture. Here each point is one triangle around its disc. Its row comes from textures, the rows lie in
// the order of their place, and whole blocks outside of the picture are never sent.
import {
  BufferGeometry, ByteType, DataTexture, DoubleSide, FloatType, IntType, Matrix4, Mesh, RedFormat, RedIntegerFormat, RGBAFormat,
  RGBAIntegerFormat, RGFormat, RGIntegerFormat, ShortType, UnsignedByteType, UnsignedIntType, UnsignedShortType, Vector4
} from 'three';

// Sampler prefix, texture type and the word that a normalised attribute reads as 1.
const KINDS = new Map([[Int8Array, ['i', ByteType, 127]], [Uint8Array, ['u', UnsignedByteType, 255]],
  [Int16Array, ['i', ShortType, 32767]], [Uint16Array, ['u', UnsignedShortType, 65535]],
  [Int32Array, ['i', IntType, 2147483647]], [Uint32Array, ['u', UnsignedIntType, 4294967295]], [Float32Array, ['', FloatType, 1]]]);
const FORMATS = { i: [RedIntegerFormat, RGIntegerFormat, RGBAIntegerFormat, RGBAIntegerFormat], '': [RedFormat, RGFormat, RGBAFormat, RGBAFormat] };
// Four blocks share one uniform vector, and WebGL 2 promises 256 vectors to a vertex shader.
const MOST_BLOCKS = 640, ROW = 512, FILLER = 0xffffffff;
// Three.js r187 leaves out the draw call for a negative count. A count of zero still calls the graphics card, which
// checks every texture of the program.
const NOTHING = -1;
const COMMENT = /\/\*[^]*?\*\/|\/\/.*/g, DECLARED = /\b(?:attribute|in)\s+(?:(?:low|medium|high)p\s+)?(float|vec[234])\s+(\w+)\s*;/g;
const PLACED = /\blayout\s*\([^)]*\)\s*in\b[^;]*/, UNREAD = /\b(?:attribute|in)\s[^;(){}]*(?=;)/;
// Three.js declares these for every ShaderMaterial, so the shader can read them without a line of its own.
const BUILT_IN = ['normal', 'uv', 'uv1', 'uv2', 'uv3', 'tangent', 'color', 'skinIndex', 'skinWeight'];
// Each map of uniforms that belongs to one material alone.
const ownMaps = new WeakMap();
const MAIN = /\bvoid\s+main\s*\(\s*(?:void)?\s*\)/;

const bufferOf = attribute => attribute.data ?? attribute;
const words = attribute => bufferOf(attribute).array;
const strideOf = attribute => attribute.data?.stride ?? attribute.itemSize;
const spread = v => { v = (v | v << 8) & 0x00f00f; v = (v | v << 4) & 0x0c30c3; return (v | v << 2) & 0x249249; };

/** Five planes, the sides of the picture and the eye, in local units, each moved outwards by the footprint. A box is out if it lies behind one of them. */
function planesOf(clip, padX, padY, out) {
  const m = clip.elements;
  for (let j = 0; j < 4; j++) {
    const w = m[4 * j + 3], x = m[4 * j], y = m[4 * j + 1];
    out[j] = padX * w + x; out[4 + j] = padX * w - x; out[8 + j] = padY * w + y; out[12 + j] = padY * w - y; out[16 + j] = w;
  }
  return out;
}

/**
 * Draw static Points with a ShaderMaterial as one triangle per point. The Points keep their geometry, draw range,
 * visibility and uniforms, and stay the object to work with. A child mesh does the drawing.
 */
export function attachPointTriangles(points, { extent = 1, maxDiameterPx, reach = 1, later = {}, sliceMs = 0, ready } = {}) {
  const geometry = points?.geometry, position = geometry?.attributes?.position, material = points?.material;
  if (!points?.isPoints || !material?.isShaderMaterial || material.isRawShaderMaterial || !position || position.itemSize !== 3 || !KINDS.has(words(position).constructor)) {
    throw new TypeError('Expected Points with a ShaderMaterial and three words per position');
  }
  if (!(position.count > 0) || !(extent > 0 && Number.isFinite(extent)) || !(maxDiameterPx >= 1 && Number.isFinite(maxDiameterPx)) ||
      !(reach > 0 && reach <= 1) || !(sliceMs >= 0 && Number.isFinite(sliceMs))) {
    throw new RangeError('Invalid extent, diameter, reach or slice budget');
  }
  if (geometry.index) throw new TypeError('Points with an index are not supported');
  if (material.uniforms.uSaltRows) throw new TypeError('This material already draws triangles. Each cloud needs a material of its own');
  const { vertexShader, fragmentShader, side } = material, { mask } = points.layers;
  const vertex = vertexShader.replace(COMMENT, ' '), fragment = fragmentShader.replace(COMMENT, ' ');
  if (!MAIN.test(vertex) || !MAIN.test(fragment)) throw new TypeError('Expected a main function in both shaders');
  const [unread] = PLACED.exec(vertex) ?? UNREAD.exec(vertex.replace(DECLARED, '')) ?? [];
  if (unread) throw new TypeError('Declare each attribute as one float or vec, without a layout: ' + unread);

  const count = position.count, buffer = bufferOf(position), source = buffer.array, { version } = buffer;
  let block = ROW; while (count > block * MOST_BLOCKS) block *= 2;
  let width = ROW; while (Math.ceil(count / width) > 4 * width) width *= 2;
  const blocks = Math.ceil(count / block), size = Math.ceil(blocks * block / width) * width;

  // One texture per attribute. Attributes that share a buffer of up to four words share a texture.
  const columns = [{ type: 'vec3', name: 'position' }];
  for (const [, type, name] of vertex.matchAll(DECLARED)) columns.push({ type, name });
  const hidden = BUILT_IN.find(name => geometry.attributes[name] && !columns.some(c => c.name === name) && new RegExp(`\\b${name}\\b`).test(vertex));
  if (hidden || material.vertexColors) throw new TypeError(`Give the attribute ${hidden ?? 'color'} a name of its own and declare it in the shader`);
  const textures = [];
  for (const column of columns) {
    const found = geometry.attributes[column.name], plan = found ?? later[column.name];
    const kind = found ? words(found).constructor : plan?.type, [prefix, type, unit] = KINDS.get(kind) ?? [];
    if (type === undefined || !(plan.itemSize >= 1 && plan.itemSize <= 4) || found?.count < count) throw new TypeError('Unknown layout of the attribute ' + column.name);
    const shared = found?.isInterleavedBufferAttribute && strideOf(found) <= 4 ? found.data : null;
    let texture = shared && textures.find(t => t.shared === shared);
    if (!texture) {
      const items = shared ? shared.stride : plan.itemSize, channels = items === 3 ? 4 : items;
      texture = { id: textures.length, shared, kind, prefix, type, items, channels, columns: [], held: null, buffer: null, version: -1, map: null, empty: null };
      textures.push(texture);
    }
    texture.columns.push(column);
    Object.assign(column, { texture, offset: shared ? found.offset : 0, items: plan.itemSize, normalized: !!plan.normalized, unit: plan.normalized ? unit : 0, signed: prefix === 'i' });
  }

  const image = (texture, data, w, h) => {
    const map = new DataTexture(data, w, h, FORMATS[texture.prefix && 'i'][texture.channels - 1], texture.type);
    map.unpackAlignment = 1; map.needsUpdate = true;
    return map;
  };
  // An attribute that is still missing reads its default value, as it does with plain points.
  for (const texture of textures) {
    const data = new texture.kind(texture.channels);
    for (const { name, offset, items, unit } of texture.columns) {
      const value = material.defaultAttributeValues?.[name] ?? [0, 0, 0, 1];
      for (let k = 0; k < items; k++) data[offset + k] = (value[k] ?? 0) * (unit || 1);
    }
    texture.empty = image(texture, data, 1, 1);
    texture.map = { value: texture.empty }; texture.on = { value: 0 };
  }

  // The shaders. A row keeps its number, so that gl_VertexID still means the row in the attributes. Row numbers need
  // more than the 16 bits of medium precision.
  const swizzle = 'xyzw', fill = ['0.', '0.', '0.', '1.'];
  const read = ({ type, name, texture, offset, items, unit, signed }) => {
    const want = type === 'float' ? 1 : +type[3], have = Math.min(want, items), from = `saltWords${texture.id}.${swizzle.slice(offset, offset + have)}`;
    const value = `${have === 1 ? 'float' : 'vec' + have}(${from})${unit ? `/${unit}.` : ''}`, safe = unit && signed ? `max(${value},-1.)` : value;
    return `${name === 'position' ? 'saltPosition' : name}=${have === want ? safe : `${type}(${[safe, ...fill.slice(have, want)].join()})`};`;
  };
  // Three.js defines varying as out and in for every ShaderMaterial, also with GLSL3 (WebGLProgram.js), and raw materials
  // are refused above. So this word fits both versions.
  const bits = Math.log2(block), across = Math.log2(width), vectors = Math.ceil(blocks / 4);
  material.vertexShader = `uniform highp usampler2D uSaltRows;
${textures.map(t => `uniform highp ${t.prefix}sampler2D uSaltData${t.id};uniform highp int uSaltOn${t.id};`).join('\n')}
uniform highp ivec4 uSaltBlocks[${vectors}];uniform highp ivec2 uSaltRange;uniform highp vec2 uSaltView;
varying vec2 vSaltAt;highp int saltRow;highp float saltDiameter=1.;
${columns.map(({ type, name }) => `highp ${type} ${name === 'position' ? 'saltPosition' : name};`).join('')}
` + vertex.replace(DECLARED, '').replace(/(^|[^.\w])position\b/g, '$1saltPosition')
    .replace(/\bgl_PointSize\b/g, 'saltDiameter').replace(/\bgl_VertexID\b/g, 'saltRow').replace(MAIN, 'void saltMain()') + `
void main(){
  highp int point=gl_VertexID/3,corner=gl_VertexID-3*point,part=point>>${bits};
  highp int at=(uSaltBlocks[part>>2][part&3]<<${bits})+(point&${block - 1});
  highp ivec2 cell=ivec2(at&${width - 1},at>>${across});
  saltRow=int(texelFetch(uSaltRows,cell,0).r);
  vSaltAt=vec2(0.);
  if(saltRow<uSaltRange.x||saltRow>=uSaltRange.y){gl_Position=vec4(2.,2.,2.,1.);return;}
  ${textures.map(t => `highp ${t.prefix}vec4 saltWords${t.id}=texelFetch(uSaltData${t.id},cell*uSaltOn${t.id},0);`).join('')}
  ${columns.map(read).join('')}
  saltMain();
  if(saltDiameter<=0.){gl_Position=vec4(2.,2.,2.,1.);return;}
  vec2 away=${reach.toFixed(5)}*(corner==0?vec2(0.,2.):vec2(corner==1?-1.7320508:1.7320508,-1.));
  vSaltAt=vec2(away.x,-away.y);
  gl_Position.xy+=away*max(saltDiameter,1.)/uSaltView*gl_Position.w;
}`;
  material.fragmentShader = 'varying vec2 vSaltAt;\n' + fragment.replace(/\bgl_PointCoord\b/g, '(vSaltAt*.5+.5)').replace(MAIN, 'void saltMain()') +
    '\nvoid main(){if(dot(vSaltAt,vSaltAt)>1.)discard;saltMain();}';
  const list = new Int32Array(4 * vectors), range = new Int32Array(2), viewport = new Vector4(), view = { value: [1, 1] };
  const own = { uSaltRows: { value: null }, uSaltBlocks: { value: list }, uSaltRange: { value: range }, uSaltView: view };
  for (const { id, map, on } of textures) { own['uSaltData' + id] = map; own['uSaltOn' + id] = on; }
  // Other materials may share the map, not the values in it. A material that comes back keeps its map, since Three.js
  // holds on to the one that a program was first used with.
  if (ownMaps.get(material.uniforms) !== material) ownMaps.set(material.uniforms = { ...material.uniforms }, material);
  Object.assign(material.uniforms, own);
  // A point has no back. A triangle has one, and a mirrored parent or another side of the material would hide it.
  material.side = DoubleSide;
  material.needsUpdate = true;

  const shape = new BufferGeometry(), mesh = new Mesh(shape, material);
  if (!geometry.boundingSphere) { geometry.computeBoundingSphere(); geometry.boundingSphere.radius *= extent; geometry.boundingSphere.center.multiplyScalar(extent); }
  shape.boundingSphere = geometry.boundingSphere;
  shape.setDrawRange(0, 0);
  // The ball holds the middles of the points. The layer tests its blocks with room for the discs instead.
  mesh.name = points.name; mesh.renderOrder = points.renderOrder; mesh.frustumCulled = false;
  mesh.raycast = () => {};
  points.layers.mask = 0; mesh.layers.mask = mask;
  points.add(mesh);

  // The rows in the order of a curve through 64 cells per axis. Neighbours in the list are neighbours in space.
  let order = null, boxes = null, rows = null, timer = null, closed = false, alone = -1, home = 0;
  function* sort() {
    const stride = strideOf(position), first = position.offset ?? 0, lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < count; i++) {
      for (let k = 0; k < 3; k++) { const v = source[i * stride + first + k]; if (v < lo[k]) lo[k] = v; if (v > hi[k]) hi[k] = v; }
      if (!(i + 1 & 4095)) yield;
    }
    const scale = 63.999 / Math.max(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2], Number.MIN_VALUE);
    const keys = new Uint32Array(count), start = new Uint32Array((1 << 18) + 1);
    for (let i = 0; i < count; i++) {
      const at = i * stride + first;
      const key = keys[i] = spread((source[at] - lo[0]) * scale) | spread((source[at + 1] - lo[1]) * scale) << 1 | spread((source[at + 2] - lo[2]) * scale) << 2;
      start[key + 1]++;
      if (!(i + 1 & 2047)) yield;
    }
    for (let i = 1; i < start.length; i++) start[i] += start[i - 1];
    yield;
    const sorted = new Uint32Array(size).fill(FILLER);
    for (let i = 0; i < count; i++) { sorted[start[keys[i]]++] = i; if (!(i + 1 & 4095)) yield; }
    // Middle and half size of every block, in local units. The shader reads the lowest signed word as -1 too.
    const [prefix, , one] = KINDS.get(source.constructor), box = new Float32Array(6 * blocks), unit = extent / (position.normalized ? one : 1);
    const floor = position.normalized && prefix === 'i' ? -one : -Infinity;
    for (let b = 0; b < blocks; b++) {
      for (let k = 0; k < 3; k++) {
        let least = Infinity, most = -Infinity;
        for (let i = b * block, end = Math.min(count, i + block); i < end; i++) { const v = Math.max(floor, source[sorted[i] * stride + first + k]); if (v < least) least = v; if (v > most) most = v; }
        box[6 * b + k] = (least + most) / 2 * unit; box[6 * b + 3 + k] = (most - least) / 2 * unit;
      }
      if (!(b + 1 & 3)) yield;
    }
    for (const texture of textures) if (geometry.attributes[texture.columns[0].name]) yield* fillIn(texture, sorted);
    rows = new DataTexture(sorted, width, size / width, RedIntegerFormat, UnsignedIntType); rows.needsUpdate = true;
    own.uSaltRows.value = rows; boxes = box; order = sorted;
    shape.setDrawRange(0, 3 * block * blocks);
  }
  // An attribute has to arrive in the layout that the shader was written for. Attributes of one buffer stay together.
  const fits = ({ shared, kind, items, columns }) => {
    const first = geometry.attributes[columns[0].name];
    for (const column of columns) {
      const a = geometry.attributes[column.name];
      if (!a !== !first) return false;
      if (a && !(a.count >= count && words(a).constructor === kind && a.itemSize === column.items && a.normalized === column.normalized &&
        (!shared || a.data === first.data && a.offset === column.offset && a.data.stride === items))) return false;
    }
    return true;
  };
  function* fillIn(texture, sorted) {
    // Words can change between two slices. The version of the first slice makes the next frame read them again.
    const { columns: [{ name }], items, channels, kind } = texture, held = geometry.attributes[name], buffer = bufferOf(held), { version, array: from } = buffer;
    const stride = strideOf(held), first = texture.shared ? 0 : held.offset ?? 0, data = new kind(size * channels);
    for (let i = 0; i < count; i++) {
      const at = sorted[i] * stride + first;
      for (let k = 0; k < items; k++) data[i * channels + k] = from[at + k];
      if (!(i + 1 & 4095)) yield;
    }
    texture.map.value.dispose();
    texture.map.value = image(texture, data, width, size / width);
    texture.on.value = 1; Object.assign(texture, { held, buffer, version });
  }
  // Moved positions need another order, another layout needs another shader. Plain points draw them from the next frame on.
  const intact = () => points.geometry === geometry && points.material === material && !geometry.index && geometry.attributes.position === position &&
    bufferOf(position) === buffer && buffer.array === source && buffer.version === version && textures.every(fits);
  const leave = () => { dispose(); ready?.(); };
  const stale = ({ columns: [{ name }], held, buffer: read, version: seen }) => {
    const a = geometry.attributes[name];
    return !!a && (a !== held || bufferOf(a) !== read || read.version !== seen);
  };
  function* refill() { for (const texture of textures) if (stale(texture)) yield* fillIn(texture, order); }
  // First the order of the rows, later the words that arrive or change. The layer shows what it had until they are here.
  let task = sort();
  function prepare() {
    timer = null;
    if (closed) return;
    if (!intact()) return leave();
    const until = sliceMs ? performance.now() + sliceMs : Infinity;
    let step;
    do step = task.next(); while (!step.done && performance.now() < until);
    if (!step.done) { timer = setTimeout(prepare, 0); return; }
    task = null;
    if (sliceMs) ready?.();
  }

  const clip = new Matrix4(), planes = new Float64Array(20);
  /** Fill the list with the blocks that this view can show. Returns how many there are. */
  function gather(camera, w, h) {
    const { start, count: some } = geometry.drawRange, from = Math.max(0, start), to = Math.min(count, start + some);
    if (!(to > from)) return 0;
    range[0] = from; range[1] = to;
    if (range[1] - range[0] === 1) {
      if (alone !== range[0]) { alone = range[0]; home = order.indexOf(alone) >> bits; }
      list[0] = home;
      return 1;
    }
    let shown = 0;
    if (camera.isArrayCamera) { for (; shown < blocks; shown++) list[shown] = shown; return shown; }
    clip.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse).multiply(points.matrixWorld);
    planesOf(clip, 1.0001 + (maxDiameterPx + 2) / w, 1.0001 + (maxDiameterPx + 2) / h, planes);
    for (let b = 0, at = 0; b < blocks; b++, at += 6) {
      let out = false;
      for (let p = 0; p < 20; p += 4) {
        const x = planes[p], y = planes[p + 1], z = planes[p + 2];
        const middle = x * boxes[at] + y * boxes[at + 1] + z * boxes[at + 2] + planes[p + 3];
        const half = Math.abs(x) * boxes[at + 3] + Math.abs(y) * boxes[at + 4] + Math.abs(z) * boxes[at + 5];
        // Allow for rounding against the size of the numbers before they cancel out.
        if (middle + half < -1e-6 * (Math.abs(planes[p + 3]) + half + Math.abs(x * boxes[at]) + Math.abs(y * boxes[at + 1]) + Math.abs(z * boxes[at + 2]))) { out = true; break; }
      }
      if (!out) list[shown++] = b;
    }
    return shown;
  }
  mesh.onBeforeRender = (renderer, scene, camera, _, __, group) => {
    shape.drawRange.count = NOTHING;
    points.onBeforeRender(renderer, scene, camera, geometry, material, group);
    if (closed) return;
    if (!intact()) return leave();
    if (!order) return;
    for (const texture of textures) if (texture.held && !geometry.attributes[texture.columns[0].name]) {
      texture.map.value.dispose(); texture.map.value = texture.empty; texture.on.value = 0; texture.held = texture.buffer = null;
    }
    if (!task && textures.some(stale)) {
      task = refill();
      if (sliceMs) timer = setTimeout(prepare, 0); else prepare();
    }
    renderer.getCurrentViewport(viewport);
    view.value[0] = Math.max(1, viewport.z); view.value[1] = Math.max(1, viewport.w);
    shape.drawRange.count = 3 * block * gather(camera, view.value[0], view.value[1]) || NOTHING;
    material.uniformsNeedUpdate = true;
  };
  // Whoever asks between two frames finds a layer that has something to draw.
  mesh.onAfterRender = (renderer, scene, camera, _, __, group) => {
    shape.drawRange.count = order ? 3 * block * blocks : 0;
    points.onAfterRender(renderer, scene, camera, geometry, material, group);
  };

  function dispose() {
    if (closed) return;
    closed = true;
    clearTimeout(timer);
    geometry.removeEventListener('dispose', dispose);
    shape.drawRange.count = NOTHING;
    mesh.removeFromParent(); shape.dispose(); rows?.dispose();
    for (const { map } of textures) { map.value.dispose(); map.value = null; }
    textures.length = 0; own.uSaltRows.value = null;
    points.layers.mask = mask;
    for (const name of Object.keys(own)) delete material.uniforms[name];
    Object.assign(material, { vertexShader, fragmentShader, side, needsUpdate: true });
    rows = order = boxes = task = null;
  }
  geometry.addEventListener('dispose', dispose);
  if (sliceMs) timer = setTimeout(prepare, 0); else prepare();
  return {
    mesh, blocks, block, dispose,
    get ready() { return order !== null; },
    get waiting() { return task !== null; },
    /** Bytes of the textures and the boxes. The renderer holds a second copy of the textures. */
    get byteLength() { return (boxes?.byteLength ?? 0) + (order?.byteLength ?? 0) + textures.reduce((sum, { map }) => sum + map.value.image.data.byteLength, 0); }
  };
}
