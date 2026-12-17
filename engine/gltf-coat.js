// Convert a Three.js MeshStandardMaterial to Lighting.surface options.
const DIRECT = [
  'color', 'opacity', 'roughness', 'metalness',
  'side', 'vertexColors', 'transparent', 'depthTest', 'depthWrite', 'toneMapped',
];

const glslFloat = (n) => {
  const s = String(n);
  return s.includes('.') || s.includes('e') || s.includes('E') ? s : `${s}.0`;
};

export function gltfCoat(src, coat = '') {
  const m = src || {};
  const opts = {};
  if (m.name) opts.name = m.name;
  for (const k of DIRECT) if (m[k] !== undefined) opts[k] = m[k];
  if (m.emissive !== undefined) opts.emission = m.emissive;
  if (m.emissiveIntensity !== undefined) opts.intensity = m.emissiveIntensity;
  if (m.alphaTest > 0) opts.alphaTest = m.alphaTest;
  if (m.map) opts.map = m.map;
  if (m.normalMap) opts.normalMap = m.normalMap;
  if (m.normalScale !== undefined) {
    opts.normalScale = typeof m.normalScale === 'number' ? m.normalScale : (m.normalScale?.x ?? 1);
  }

  const rm = m.roughnessMap || null;
  const mm = m.metalnessMap || null;
  const aoScale = Number.isFinite(m.aoMapIntensity) ? m.aoMapIntensity : 1;
  const am = m.aoMap && aoScale !== 0 ? m.aoMap : null;
  const em = m.emissiveMap || null;
  const uv = m.map || m.normalMap || rm || mm || am || em;
  if (uv?.repeat && (uv.repeat.x !== 1 || uv.repeat.y !== 1)) opts.tile = [uv.repeat.x, uv.repeat.y];
  if (uv?.offset && (uv.offset.x !== 0 || uv.offset.y !== 0)) opts.offset = [uv.offset.x, uv.offset.y];

  const uniforms = {};
  const header = [];
  const body = [];
  const seen = new Map();
  // Deduplicate shared textures (e.g. GLTF metallic-roughness or ORM maps).
  const read = (tex) => {
    let v = seen.get(tex);
    if (!v) {
      const id = seen.size;
      const u = `gltfMap${id}`;
      v = `gltfS${id}`;
      seen.set(tex, v);
      uniforms[u] = { value: tex };
      header.push(`uniform sampler2D ${u};`);
      body.push(`vec3 ${v} = texture2D(${u}, uv0).rgb;`);
    }
    return v;
  };

  if (rm) body.push(`rough *= ${read(rm)}.g;`);
  if (mm) body.push(`metal *= ${read(mm)}.b;`);
  if (am) body.push(aoScale === 1 ? `ao *= ${read(am)}.r;` : `ao *= mix(1.0, ${read(am)}.r, ${glslFloat(aoScale)});`);
  if (em) body.push(`emit *= ${read(em)};`);
  if (header.length) Object.assign(opts, { uniforms, fragmentHeader: header.join('\n') });
  const extra = typeof coat === 'string' ? coat.trim() : '';
  const blocks = [body.length && `{\n${body.join('\n')}\n}`, extra && `{\n${extra}\n}`].filter(Boolean);
  if (blocks.length) opts.coat = blocks.join('\n');
  return opts;
}
