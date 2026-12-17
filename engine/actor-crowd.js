// A GPU-instanced crowd of real glTF actors (Rocketbox, Mixamo, RPM). One locomotion clip per actor file is baked into
// a half-float pose atlas per primitive (crowd-pose.js); every primitive is one instanced draw that keeps its own
// material, so 2 actor files with 3 primitives each draw 200 people in 6 calls. Agents walk with their phase locked to
// the distance they cover, so the feet stay planted. Styles, tints and skin light come from actor-rig.js.
import {
  AnimationClip, BufferAttribute, Color, DoubleSide, Frustum, Group, InstancedBufferGeometry, Matrix4, Mesh,
  MeshDepthMaterial, MeshDistanceMaterial, PlaneGeometry, RGBADepthPacking, ShaderMaterial, Sphere, Vector3, Vector4
} from 'three';
import { actorLook, findClip, loadActor, measureStride } from './actor-rig.js';
import { createPoseAtlas, poseMesh, simplifySkin, skinPart } from './crowd-pose.js';
import { crowdTransformGLSL, flushInstances, instanceColumns, putRaw4 } from './crowd-stream.js';
import { hookMaterial } from './material-hooks.js';

const TAU = Math.PI * 2;
/** Muted clothing colours for the per-person wardrobe tint. */
export const CROWD_PALETTE = /* @__PURE__ */ Object.freeze(['#3d5a80', '#9a3b3b', '#4a6b45', '#6b4f7a', '#8a6d3b', '#2f3138', '#b0a48a', '#5d7d8a', '#7a3f5c', '#c08a4a']);
const LOCOMOTION = /(walk|stroll|run|jog|march|stride)/i;

// The pose atlas layout comes in as uniforms, so every crowd primitive with the same material features shares one
// program. The texel math is the one of poseAtlasGLSL (crowd-pose.js).
const POSE_PARS = `
uniform highp sampler2D saltPoseMap;
uniform vec4 saltPoseLayout;
${crowdTransformGLSL}
vec2 saltPoseTexel( const in float vertex, const in float phase ) {
  highp int id = int( vertex );
  highp int width = int( saltPoseLayout.x );
  highp int bank = id / width;
  return vec2( ( float( id - bank * width ) + 0.5 ) / saltPoseLayout.x,
    float( bank ) / saltPoseLayout.y + ( phase * saltPoseLayout.z + 0.5 ) / saltPoseLayout.w );
}
vec4 saltPoseAt( out vec3 poseNormal ) {
  vec2 texel = saltPoseTexel( float( gl_VertexID ), fract( crowdRoot.w ) );
  poseNormal = textureLod( saltPoseMap, texel + vec2( 0.0, 0.5 / saltPoseLayout.y ), 0.0 ).xyz;
  return textureLod( saltPoseMap, texel, 0.0 );
}
`;

const rng = seed => { let s = (seed >>> 0) || 1; return () => { s = (s + 0x6d2b79f5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; };
const finite = (value, name) => { if (!Number.isFinite(value)) throw TypeError(`${name} expects a finite number`); return value; };
function colorOf(value, name) {
  if (value === null || value === undefined) return null;
  if (value?.isColor) return value.clone();
  if (Array.isArray(value)) { if (value.length < 3 || !value.every(Number.isFinite)) throw TypeError(`${name} expects finite [r, g, b]`); return new Color(value[0], value[1], value[2]); }
  if (typeof value === 'string' || typeof value === 'number') return new Color(value);
  throw TypeError(`${name} expects a Color, a CSS colour, a hex number or [r, g, b]`);
}
const pointOf = (value, name) => {
  if (!(Array.isArray(value) && value.length === 2 && value.every(Number.isFinite))) throw TypeError(`${name} expects [x, z]`);
  return [value[0], value[1]];
};
const range = (value, name) => {
  if (!Array.isArray(value) || value.length !== 2 || !value.every(v => Number.isFinite(v) && v > 0) || value[0] > value[1]) throw RangeError(`${name} expects [min, max] with 0 < min <= max`);
  return value;
};

/** The locomotion clip of a crowd: the named one, else walk, else stroll, else the first clip. */
function crowdClip(clips, id) {
  if (id !== null && id !== undefined) {
    const clip = findClip(clips, id);
    if (!clip) throw RangeError(`Unknown clip ${id}. Clips: ${clips.map(c => c.name).join(', ') || 'none'}`);
    return clip;
  }
  return findClip(clips, 'walk') ?? findClip(clips, 'stroll') ?? clips[0] ?? null;
}

const CAPSULE_VERT = `
attribute vec4 capRoot;
attribute vec4 capScale;
varying vec2 vCapUv;
void main() {
  vCapUv = uv * 2.0 - 1.0;
  vec2 s = vec2(capScale.z, capScale.w);
  float sn = capScale.x, cs = capScale.y;
  vec2 p = position.xz * s;
  vec3 world = capRoot.xyz + vec3(p.x * cs + p.y * sn, 0.018 * capScale.z, -p.x * sn + p.y * cs);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(world, 1.0);
}
`;
const CAPSULE_FRAG = `
uniform float capOpacity;
varying vec2 vCapUv;
void main() {
  float r2 = dot(vCapUv, vCapUv);
  if (r2 >= 1.0) discard;
  float soft = exp(-r2 * 3.6) * (1.0 - r2);
  gl_FragColor = vec4(0.0, 0.0, 0.0, clamp(soft * capOpacity, 0.0, 0.85));
}
`;

let _lazySimplifier = null;
async function loadSimplifier() {
  if (_lazySimplifier) return _lazySimplifier;
  const mod = await import('three/addons/libs/meshopt_simplifier.module.js');
  const simp = mod.MeshoptSimplifier;
  await simp.ready;
  _lazySimplifier = simp;
  return simp;
}

function buildLodIndices(mesh, fullTris, simplifier, midRatio, farRatio) {
  if (!simplifier || fullTris.length < 36) return { mid: null, far: null };
  const triCount = Math.floor(fullTris.length / 3);
  const midTarget = Math.max(12, Math.floor(triCount * midRatio));
  const farRatioRel = Math.max(0.1, Math.min(0.95, farRatio / Math.max(0.05, midRatio)));
  try {
    // Full-mesh primitive path: call simplifySkin directly and remap back to source vertex IDs
    // so LOD0, LOD1 and LOD2 share ONE single baked pose atlas with 0 extra VRAM.
    if (fullTris === mesh.geometry.index.array) {
      const sim = simplifySkin(mesh, midTarget, simplifier, { farRatio: farRatioRel, permissive: true });
      const Type = mesh.geometry.attributes.position.count <= 65535 ? Uint16Array : Uint32Array;
      const mid = Type.from(sim.tris, i => sim.vertices[i]);
      const far = Type.from(sim.far, i => sim.vertices[i]);
      return { mid: mid.length >= 3 ? mid : null, far: far.length >= 3 ? far : null };
    }
    // Multi-material slice path: simplify this slice's index buffer directly against source attributes.
    const pos = mesh.geometry.attributes.position;
    const norm = mesh.geometry.attributes.normal;
    const uv = mesh.geometry.attributes.uv;
    const n = pos.count;
    const pts = new Float32Array(n * 3);
    const feat = new Float32Array(n * 5);
    for (let i = 0; i < n; i++) {
      pts[3 * i] = pos.getX(i); pts[3 * i + 1] = pos.getY(i); pts[3 * i + 2] = pos.getZ(i);
      feat[5 * i] = norm.getX(i); feat[5 * i + 1] = norm.getY(i); feat[5 * i + 2] = norm.getZ(i);
      if (uv) { feat[5 * i + 3] = uv.getX(i); feat[5 * i + 4] = uv.getY(i); }
    }
    const idx = Uint32Array.from(fullTris);
    const [midOut] = simplifier.simplifyWithAttributes(idx, pts, 3, feat, 5, [0.01, 0.01, 0.01, 0.05, 0.05], null, midTarget * 3, 1, ['Permissive', 'Prune']);
    const farTarget = Math.max(6, Math.floor(triCount * farRatio));
    const [farOut] = simplifier.simplifyWithAttributes(midOut.length ? midOut : idx, pts, 3, feat, 5, [0.004, 0.004, 0.004, 0.011, 0.011], null, farTarget * 3, 0.02, ['ErrorAbsolute', 'Permissive', 'Prune']);
    const Type = n <= 65535 ? Uint16Array : Uint32Array;
    return {
      mid: midOut.length >= 3 ? Type.from(midOut) : null,
      far: farOut.length >= 3 ? Type.from(farOut) : null
    };
  } catch {
    return { mid: null, far: null };
  }
}

/** Bake one actor file: its clip into one pose atlas per primitive. The rig stays alive for its textures. */
async function bakeVariant(source, clips, { clip, steps, maxSize, load, locomotion, simplifier = null, lodRatios = [0.45, 0.18], useLods = false }) {
  const rig = await loadActor(source, { ...load, clipsUrl: clips, autoBlink: false, skin: false, castShadow: false, receiveShadow: false });
  const atlases = [];
  try {
    rig.eyeLife = 0;
    const chosen = crowdClip(rig.clips, clip);
    if (!chosen || !(chosen.duration > 0)) throw RangeError('makeActorCrowd needs an animation clip with a duration (pass clipsUrl)');
    const root = rig.root;
    root.position.set(0, 0, 0); root.quaternion.identity(); root.scale.set(1, 1, 1);
    root.updateMatrixWorld(true);
    const measure = measureStride(root, chosen, { forward: rig.forward }), stride = measure.length;
    const meshes = [], parts = [];
    root.traverse(o => { if (o.isSkinnedMesh) meshes.push(o); });
    for (const mesh of meshes) {
      const base = skinPart(mesh);
      if (Array.isArray(mesh.material)) {
        // One draw per material group, each over the triangles of its group.
        const index = mesh.geometry.index.array;
        for (const g of mesh.geometry.groups) {
          const material = mesh.material[g.materialIndex];
          if (!material) continue;
          const tris = index.slice(g.start, g.start + Math.min(g.count, index.length - g.start));
          if (tris.length >= 3) {
            const lods = useLods ? buildLodIndices(mesh, tris, simplifier, lodRatios[0], lodRatios[1]) : { mid: null, far: null };
            parts.push({ part: { ...base, tris, far: lods.far || tris }, mid: lods.mid, far: lods.far, material, mesh });
          }
        }
      } else if (mesh.material) {
        const lods = useLods ? buildLodIndices(mesh, base.tris, simplifier, lodRatios[0], lodRatios[1]) : { mid: null, far: null };
        parts.push({ part: { ...base, far: lods.far || base.tris }, mid: lods.mid, far: lods.far, material: mesh.material, mesh });
      }
    }
    if (!parts.length) throw Error('makeActorCrowd found no skinned mesh in this actor');
    for (const p of parts) atlases.push(createPoseAtlas([p.part], steps, { maxSize }));
    const at = rig.clips.indexOf(chosen), saved = meshes.map(() => new Matrix4());
    for (let i = 0; i < steps; i++) {
      rig.sample(at, (chosen.duration * i) / steps, { loop: true, inPlace: true });
      root.updateMatrixWorld(true);
      // The atlas holds root-space positions: fold the mesh transform and the bind mode into the inverse bind matrix
      // the writer reads (identical for the usual attached glTF skins, where they cancel).
      for (const [k, mesh] of meshes.entries()) { mesh.skeleton.update(); saved[k].copy(mesh.bindMatrixInverse); mesh.bindMatrixInverse.premultiply(mesh.matrixWorld); }
      try { for (const atlas of atlases) atlas.encode(i); } finally { for (const [k, mesh] of meshes.entries()) mesh.bindMatrixInverse.copy(saved[k]); }
    }
    for (const atlas of atlases) atlas.finish();
    // A walk by name or by root motion travels: its phase follows distance. Anything else plays in time.
    const travels = locomotion ?? (LOCOMOTION.test(chosen.name) || measure.travel);
    const forward = rig.forward;
    return {
      rig, clip: chosen, stride, duration: chosen.duration, speed: stride / chosen.duration, locomotion: travels, yaw0: Math.atan2(forward.x, forward.z),
      parts: parts.map((p, k) => ({
        material: p.material,
        atlas: atlases[k],
        midIndex: p.mid,
        farIndex: p.far,
        triangles: p.part.tris.length / 3,
        midTriangles: (p.mid ? p.mid.length : p.part.tris.length) / 3,
        farTriangles: (p.far ? p.far.length : p.part.tris.length) / 3,
        vertices: p.part.vertices.length
      }))
    };
  } catch (error) {
    for (const a of atlases) a.dispose();
    rig.dispose();
    throw error;
  }
}

/** One person of the crowd. Writing x, z or yaw takes it off its ring lane; set() checks the values. */
class CrowdAgent {
  #x = 0; #z = 0; #yaw = 0; #crowd;
  constructor(crowd, index, variant) {
    this.#crowd = crowd;
    Object.defineProperty(this, 'index', { value: index, enumerable: true });
    Object.defineProperty(this, 'variant', { value: variant, enumerable: true });
    /** Height of the feet; set by groundHeight on every update when it is given. */
    this.y = 0;
    /** Ground speed (units per second). Locomotion clips cycle once per stride; 0 holds the pose. */
    this.speed = 0;
    /** Clip phase 0..1. */
    this.phase = 0;
    this.scale = 1;
    /** Wardrobe tint (Color) or null. */
    this.tint = null;
    this.visible = true;
    /** Ring lane while the crowd moves it around a circle, else null. */
    this.lane = null;
  }
  get x() { return this.#x; }
  set x(v) { this.#x = v; this.lane = null; }
  get z() { return this.#z; }
  set z(v) { this.#z = v; this.lane = null; }
  get yaw() { return this.#yaw; }
  set yaw(v) { this.#yaw = v; this.lane = null; }
  /** Move without leaving the lane (the crowd's own update). */
  place(x, z, yaw) { this.#x = x; this.#z = z; this.#yaw = yaw; return this; }
  /** Change several fields at once: { x, y, z, yaw, speed, phase, scale, tint, visible }. */
  set(patch) { this.#crowd.setAgent(this.index, patch); return this; }
}

const FIELDS = new Set(['x', 'y', 'z', 'yaw', 'speed', 'phase', 'scale', 'tint', 'visible']);

/**
 * Many real glTF people in a few draws. Build it with makeActorCrowd(); add crowd.root to the scene and call
 * crowd.update(dt) every frame.
 */
export class ActorCrowd {
  #variants; #agents; #root = new Group(); #meshes = []; #depth = []; #hooks = []; #look; #ground; #move; #center; #rand;
  #tintAmount; #sphere = new Sphere(); #atlasBytes = 0; #stats; #disposed = false; #byVariant;
  #useLods = false; #lodNear2 = 10 * 10; #lodFar2 = 24 * 24;
  #frustumCull = true; #shadowMargin = 8;
  #capsuleMesh = null; #capsuleCols = null; #capsuleOpacity = 0.42; #capsuleBaseGeom = null;
  #camera = null;
  // Pre-allocated scratch for zero-allocation frustum culling & LOD distance checks.
  #frustum = new Frustum(); #projScreen = new Matrix4(); #worldMat = new Matrix4();
  #camLocal = new Vector3(); #agentSphere = new Sphere(); #rootInv = new Matrix4();
  #lodCounts = [0, 0, 0]; #lodRows = new Int32Array(3);

  constructor(variants, {
    count, style, skin, tint, palette, tintAmount, scaleRange, speedRange, layout, radius, center, move, groundHeight,
    castShadow, receiveShadow, seed, lods = null, capsuleShadows = false, capsuleOpacity = 0.42, alphaHash = false,
    frustumCull = true, shadowMargin = 8
  }) {
    this.#variants = variants; this.#ground = groundHeight; this.#move = move; this.#center = center; this.#rand = rng(seed);
    this.#tintAmount = tintAmount;
    this.#useLods = Boolean(lods);
    this.#frustumCull = frustumCull !== false;
    this.#shadowMargin = Number.isFinite(shadowMargin) && shadowMargin >= 0 ? shadowMargin : 8;
    if (Array.isArray(lods) && lods.length >= 2) {
      this.#lodNear2 = lods[0] * lods[0];
      this.#lodFar2 = lods[1] * lods[1];
    }
    this.#root.name = 'Salt actor crowd';
    this.#byVariant = variants.map(() => []);
    this.#agents = Array.from({ length: count }, (_, i) => {
      const v = i % variants.length, agent = new CrowdAgent(this, i, v);
      this.#byVariant[v].push(agent);
      return agent;
    });
    const pick = (lo, hi) => lo + (hi - lo) * this.#rand();
    for (const a of this.#agents) {
      const v = variants[a.variant];
      a.scale = pick(scaleRange[0], scaleRange[1]);
      a.speed = v.locomotion ? v.speed * a.scale * pick(speedRange[0], speedRange[1]) : 0;
      a.phase = this.#rand();
      a.tint = palette?.length ? palette[Math.floor(this.#rand() * palette.length)].clone() : null;
    }
    const tiers = this.#useLods ? 3 : 1;
    try {
      // One set of instance columns per variant (and per LOD tier when 3-LOD mode is active), shared by all primitives.
      for (const [k, v] of variants.entries()) {
        const capacity = Math.max(1, this.#byVariant[k].length);
        v.lodColumns = [];
        v.lodMeshes = [];
        for (let t = 0; t < tiers; t++) {
          v.lodColumns.push(instanceColumns(capacity, { Root: 'f32', Scale: 'f32', Tint: 'unorm8' }, { track: ['Scale', 'Tint'] }));
          v.lodMeshes.push([]);
        }
        v.columns = v.lodColumns[0];
        v.meshes = v.lodMeshes[0];
        for (const part of v.parts) {
          const { atlas } = part, { width, height } = atlas.map.image, banks = height / (atlas.steps + 1) / 2;
          const layoutU = { value: new Vector4(width, banks, atlas.steps, height) }, map = { value: atlas.map };
          const material = part.material.clone();
          material.name = part.material.name;
          this.#hooks.push(hookMaterial(material, 'salt-actor-crowd', patch => {
            patch.uniforms({ saltPoseMap: map, saltPoseLayout: layoutU });
            patch.vertex('common', POSE_PARS + 'attribute vec4 crowdTint;\nvarying vec4 vSaltCrowdTint;');
            patch.vertex('beginnormal_vertex', 'vec3 saltPoseNormal;\nvec4 saltPose = saltPoseAt( saltPoseNormal );\nobjectNormal = crowdNormal( saltPoseNormal );');
            patch.vertex('begin_vertex', 'transformed = crowdPoint( saltPose.xyz );\nvSaltCrowdTint = crowdTint;');
          }));
          const shadow = patch => {
            patch.uniforms({ saltPoseMap: map, saltPoseLayout: layoutU });
            patch.vertex('common', POSE_PARS);
            patch.vertex('begin_vertex', '{ vec3 saltPoseNormal; transformed = crowdPoint( saltPoseAt( saltPoseNormal ).xyz ); }');
          };
          const depth = new MeshDepthMaterial({ depthPacking: RGBADepthPacking }), distance = new MeshDistanceMaterial();
          depth.name = distance.name = 'salt-actor-crowd-shadow';
          this.#hooks.push(hookMaterial(depth, 'salt-actor-crowd-depth', shadow), hookMaterial(distance, 'salt-actor-crowd-depth', shadow));
          this.#depth.push(depth, distance);
          const isHairCard = !/glass|visor|goggle|lens|shield|flashlight/i.test(material.name || '') && (material.transparent || /(?:opacity|hair|(?:^|[^a-z])lash|eyelash)/i.test(material.name || ''));
          const allowCast = castShadow && !(material.transparent || material.alphaTest > 0 || material.alphaHash || (alphaHash && isHairCard));
          for (let t = 0; t < tiers; t++) {
            const mesh = poseMesh(atlas, material, v.lodColumns[t], { distant: t === 2, prefix: 'crowd' });
            if (t === 1 && part.midIndex) mesh.geometry.setIndex(new BufferAttribute(part.midIndex, 1));
            mesh.customDepthMaterial = depth; mesh.customDistanceMaterial = distance;
            // Far LOD2 uses capsule shadows instead of directional shadow-map draws when capsuleShadows is on.
            mesh.castShadow = allowCast && (!capsuleShadows || t < 2);
            mesh.receiveShadow = receiveShadow;
            mesh.raycast = () => {};
            mesh.geometry.boundingSphere = this.#sphere;
            mesh.frustumCulled = true;
            mesh.userData.saltCrowdVariant = k;
            mesh.userData.saltCrowdLod = t;
            this.#root.add(mesh);
            this.#meshes.push(mesh);
            v.lodMeshes[t].push(mesh);
          }
        }
      }
      if (capsuleShadows) {
        this.#capsuleOpacity = Number.isFinite(capsuleOpacity) ? Math.max(0, Math.min(1, capsuleOpacity)) : 0.42;
        const capCols = instanceColumns(Math.max(1, count), { Root: 'f32', Scale: 'f32' }, { track: ['Scale'] });
        const basePlane = new PlaneGeometry(1, 1);
        basePlane.rotateX(-Math.PI / 2);
        const geo = new InstancedBufferGeometry();
        geo.setIndex(basePlane.index);
        geo.setAttribute('position', basePlane.attributes.position);
        geo.setAttribute('uv', basePlane.attributes.uv);
        geo.setAttribute('capRoot', capCols.Root);
        geo.setAttribute('capScale', capCols.Scale);
        geo.instanceCount = 0;
        geo.boundingSphere = this.#sphere;
        const mat = new ShaderMaterial({
          name: 'salt-actor-crowd-capsule-shadow',
          uniforms: { capOpacity: { value: this.#capsuleOpacity } },
          vertexShader: CAPSULE_VERT,
          fragmentShader: CAPSULE_FRAG,
          transparent: true,
          depthWrite: false,
          side: DoubleSide,
          polygonOffset: true,
          polygonOffsetFactor: -1,
          polygonOffsetUnits: -1
        });
        const capMesh = new Mesh(geo, mat);
        capMesh.name = 'Salt crowd capsule shadows';
        capMesh.renderOrder = 1;
        capMesh.frustumCulled = true;
        capMesh.raycast = () => {};
        this.#root.add(capMesh);
        this.#capsuleMesh = capMesh;
        this.#capsuleCols = capCols;
        this.#capsuleBaseGeom = basePlane;
      }
      this.#look = actorLook(this.#root, { style, skin, tint, instanceTint: 'vSaltCrowdTint', alphaHash });
      this.#root.userData.saltKind = 'crowd';
      this.#root.userData.saltHandle = this;
      let atlasBytes = 0;
      for (let k = 0; k < variants.length; k++) {
        const parts = variants[k].parts;
        for (let p = 0; p < parts.length; p++) atlasBytes += parts[p].atlas.bytes;
      }
      this.#atlasBytes = atlasBytes;
      this.#stats = {
        count: this.#agents.length, visible: 0, culled: 0, variants: variants.length, draws: 0, triangles: 0,
        atlasBytes, style: this.#look.style, lods: tiers, lodCounts: [0, 0, 0], capsuleShadows: Boolean(capsuleShadows)
      };
      if (layout === 'grid') this.placeGrid();
      else this.placeRing({ radius });
      this.update(0);
    } catch (err) {
      this.dispose();
      throw err;
    }
  }

  /** Optional camera bound for automatic per-agent frustum culling and 3-LOD selection when update(dt) is called without a camera. */
  get camera() { return this.#camera; }
  set camera(cam) { this.#camera = cam ?? null; }
  /** Enable/disable per-agent camera frustum culling (disable during 360-degree probe captures). */
  get frustumCull() { return this.#frustumCull; }
  set frustumCull(v) { this.#frustumCull = Boolean(v); }
  /** Extra world-metre sphere padding for frustum culling so off-screen shadow casters do not pop out. */
  get shadowMargin() { return this.#shadowMargin; }
  set shadowMargin(v) { if (Number.isFinite(v) && v >= 0) this.#shadowMargin = v; }
  /** Capsule shadow instanced mesh (1 draw call, 0 texture units), or null when capsuleShadows is false. */
  get capsuleShadows() { return this.#capsuleMesh; }

  /** Add this to the scene. Agent coordinates are local to it. */
  get root() { return this.#root; }
  get agents() { return this.#agents; }
  /** Per actor file: clip, stride (m per cycle), duration, natural speed, whether it travels, and its draws. */
  get variants() {
    return this.#variants.map((v, k) => Object.freeze({
      index: k, clip: v.clip.name, stride: v.stride, duration: v.duration, speed: v.speed, locomotion: v.locomotion,
      agents: this.#byVariant[k].length, primitives: v.parts.length, triangles: v.parts.reduce((n, p) => n + p.triangles, 0),
      vertices: v.parts.reduce((n, p) => n + p.vertices, 0)
    }));
  }
  /** The instanced meshes, one per primitive per actor file. */
  get meshes() { return [...this.#meshes]; }
  /** Style, tint and skin light of every crowd material. */
  get look() { return this.#look; }
  get style() { return this.#look.style; }
  get stats() { return { ...this.#stats, lodCounts: [...this.#stats.lodCounts] }; }
  get disposed() { return this.#disposed; }
  /** When true (default), update() walks every agent along its ring lane or its heading. */
  get move() { return this.#move; }
  set move(value) { this.#move = !!value; }

  /** Switch the look of the whole crowd: 'realistic', 'painterly', 'clay' or 'matte', with tint, color and skin. */
  setStyle(style, options) { this.#check(); this.#look.setStyle(style, options); this.#stats.style = style; return this; }

  /** Change one agent: { x, y, z, yaw, speed, phase, scale, tint, visible }. x, z or yaw take it off its lane. */
  setAgent(index, patch) {
    this.#check();
    const agent = this.#agents[index];
    if (!agent) throw RangeError(`setAgent expects an index 0..${this.#agents.length - 1}`);
    if (!patch || typeof patch !== 'object') throw TypeError('setAgent expects a patch object');
    for (const key of Object.keys(patch)) if (!FIELDS.has(key)) throw RangeError(`Unknown agent field ${key}. Fields: ${[...FIELDS].join(', ')}`);
    for (const key of ['x', 'y', 'z', 'yaw', 'phase']) if (key in patch) finite(patch[key], key);
    if ('speed' in patch && !(finite(patch.speed, 'speed') >= 0)) throw RangeError('speed expects >= 0');
    if ('scale' in patch && !(finite(patch.scale, 'scale') > 0)) throw RangeError('scale expects > 0');
    for (const key of ['x', 'y', 'z', 'yaw', 'speed', 'phase', 'scale']) if (key in patch) agent[key] = patch[key];
    if ('tint' in patch) agent.tint = colorOf(patch.tint, 'tint');
    if ('visible' in patch) agent.visible = !!patch.visible;
    return agent;
  }

  /**
   * Stand everyone on a grid, facing `yaw`, centred on `center`. They walk straight ahead when they have speed and
   * move is on; set speed 0 (or move = false) to keep the block in place. All walkers share one ground speed, so
   * nobody walks into the person ahead; each cadence follows its own stride.
   */
  placeGrid({ columns = Math.ceil(Math.sqrt(this.#agents.length)), spacing = 1.2, center = this.#center, yaw = 0, jitter = 0.15 } = {}) {
    this.#check();
    if (!(Number.isInteger(columns) && columns > 0)) throw RangeError('placeGrid expects columns >= 1');
    if (!(spacing > 0)) throw RangeError('placeGrid expects spacing > 0');
    finite(yaw, 'yaw'); finite(jitter, 'jitter');
    const rows = Math.ceil(this.#agents.length / columns), [cx, cz] = (this.#center = pointOf(center, 'center'));
    const c = Math.cos(yaw), s = Math.sin(yaw);
    for (const a of this.#agents) {
      const i = a.index % columns, j = Math.floor(a.index / columns);
      const u = (i - (columns - 1) / 2) * spacing + (this.#rand() - 0.5) * jitter, w = (j - (rows - 1) / 2) * spacing + (this.#rand() - 0.5) * jitter;
      a.place(cx + u * c + w * s, cz - u * s + w * c, yaw);
      a.lane = null;
    }
    this.#share(this.#agents);
    return this;
  }
  /**
   * Put everyone on concentric lanes around `center`, alternating direction per lane: walkers go round forever
   * with planted feet; standing clips face the centre. The walkers of a lane share one ground speed, so they keep
   * their spacing; each cadence follows its own stride.
   */
  placeRing({ radius = null, center = this.#center, spacing = 1.3, gap = 1.4 } = {}) {
    this.#check();
    const n = this.#agents.length, r0 = radius ?? 2.5;
    if (!(r0 > 0 && spacing > 0 && gap > 0)) throw RangeError('placeRing expects radius, spacing and gap > 0');
    center = this.#center = pointOf(center, 'center');
    const lanes = [];
    for (let k = 0, left = n; left > 0; k++) { const r = r0 + k * gap, c = Math.min(left, Math.max(4, Math.floor((TAU * r) / spacing))); lanes.push({ r, c, dir: k % 2 ? -1 : 1 }); left -= c; }
    let i = 0;
    for (const lane of lanes) {
      const offset = this.#rand() * TAU;
      this.#share(this.#agents.slice(i, i + lane.c));
      for (let j = 0; j < lane.c; j++, i++) {
        const a = this.#agents[i], angle = offset + (TAU * (j + 0.3 * (this.#rand() - 0.5))) / lane.c;
        const v = this.#variants[a.variant], walking = v.locomotion && a.speed > 0;
        a.place(center[0] + lane.r * Math.sin(angle), center[1] + lane.r * Math.cos(angle), walking ? angle + (lane.dir * Math.PI) / 2 : angle + Math.PI);
        a.lane = { r: lane.r, angle, dir: lane.dir };
      }
    }
    return this;
  }

  /** Advance dt seconds (>= 0; 0 freezes): walk agents, per-agent frustum cull, assign 3 LODs, capsule shadows & upload (zero per-frame heap allocs). */
  update(dt, camera = this.#camera) {
    this.#check();
    if (!(dt >= 0 && Number.isFinite(dt))) throw RangeError('update expects dt >= 0');
    const g = this.#ground, gIsFn = typeof g === 'function', gIsNum = typeof g === 'number';
    const cx = this.#center[0], cz = this.#center[1];
    const move = this.#move, tintAmount = this.#tintAmount;
    const variants = this.#variants, byVariant = this.#byVariant;
    const useLods = this.#useLods, near2 = this.#lodNear2, far2 = this.#lodFar2;
    const hasCam = Boolean(camera && camera.projectionMatrix && camera.matrixWorldInverse);
    const doCull = hasCam && this.#frustumCull;
    let camX = 0, camY = 0, camZ = 0, rootScale = 1, rootScale2 = 1, marginLocal = 0;
    if (hasCam) {
      this.#root.updateWorldMatrix(true, false);
      if (typeof camera.updateWorldMatrix === 'function') camera.updateWorldMatrix(true, false);
      if (typeof camera.updateMatrixWorld === 'function') camera.updateMatrixWorld();
      if (camera.matrixWorld) camera.matrixWorldInverse.copy(camera.matrixWorld).invert();
      this.#worldMat.copy(this.#root.matrixWorld);
      const e = this.#worldMat.elements;
      rootScale = Math.hypot(e[0], e[1], e[2]) || 1;
      rootScale2 = rootScale * rootScale;
      marginLocal = this.#shadowMargin / rootScale;
      this.#projScreen.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse).multiply(this.#worldMat);
      this.#frustum.setFromProjectionMatrix(this.#projScreen);
      this.#camLocal.setFromMatrixPosition(camera.matrixWorld);
      this.#rootInv.copy(this.#worldMat).invert();
      this.#camLocal.applyMatrix4(this.#rootInv);
      camX = this.#camLocal.x; camY = this.#camLocal.y; camZ = this.#camLocal.z;
    }
    const frustum = this.#frustum, agSphere = this.#agentSphere;
    const capCols = this.#capsuleCols, capRoot = capCols?.Root, capScale = capCols?.Scale;
    let capRow = 0;
    let visible = 0, culled = 0, draws = 0, triangles = 0, tall = 0;
    let loX = Infinity, loY = Infinity, loZ = Infinity;
    let hiX = -Infinity, hiY = -Infinity, hiZ = -Infinity;
    const lodCounts = this.#lodCounts;
    lodCounts[0] = 0; lodCounts[1] = 0; lodCounts[2] = 0;
    const lodRows = this.#lodRows;
    const tiers = useLods ? 3 : 1;

    for (let k = 0; k < variants.length; k++) {
      const v = variants[k];
      const lodCols = v.lodColumns;
      const list = byVariant[k];
      lodRows[0] = 0; lodRows[1] = 0; lodRows[2] = 0;
      for (let i = 0; i < list.length; i++) {
        const a = list[i];
        if (dt > 0 && a.speed > 0) {
          const step = a.speed * dt;
          if (move) {
            const lane = a.lane;
            if (lane) { lane.angle += (lane.dir * step) / lane.r; a.place(cx + lane.r * Math.sin(lane.angle), cz + lane.r * Math.cos(lane.angle), lane.angle + (lane.dir * Math.PI) / 2); }
            else a.place(a.x + Math.sin(a.yaw) * step, a.z + Math.cos(a.yaw) * step, a.yaw);
          }
        }
        if (dt > 0) {
          const rate = v.locomotion ? (a.speed > 0 ? a.speed / (v.stride * a.scale) : 0) : 1 / v.duration;
          a.phase = (a.phase + rate * dt) % 1;
        }
        if (gIsFn) a.y = g(a.x, a.z); else if (gIsNum) a.y = g;
        if (!a.visible) continue;
        const ax = a.x, ay = a.y, az = a.z, ayaw = a.yaw, ascale = a.scale;
        if (!Number.isFinite(ax + ay + az + ayaw + a.phase + ascale)) throw RangeError(`Agent ${a.index} has a non-finite field`);
        let tier = 0;
        if (hasCam) {
          if (doCull) {
            agSphere.center.set(ax, ay + 0.95 * ascale, az);
            agSphere.radius = 1.25 * ascale + marginLocal;
            if (!frustum.intersectsSphere(agSphere)) { culled++; continue; }
          }
          if (useLods) {
            const dx = ax - camX, dy = ay - camY, dz = az - camZ;
            const d2 = (dx * dx + dy * dy + dz * dz) * rootScale2;
            tier = d2 >= far2 ? 2 : (d2 >= near2 ? 1 : 0);
          }
        }
        const cols = lodCols[tier];
        const row = lodRows[tier]++;
        lodCounts[tier]++;
        const phase = a.phase - Math.floor(a.phase);
        putRaw4(cols.Root, row, ax, ay, az, phase);
        const relYaw = ayaw - v.yaw0;
        const sn = Math.sin(relYaw), cs = Math.cos(relYaw);
        putRaw4(cols.Scale, row, sn, cs, ascale, ascale);
        const t = a.tint;
        if (t) {
          const r = t.r < 0 ? 0 : t.r > 1 ? 1 : t.r;
          const gr = t.g < 0 ? 0 : t.g > 1 ? 1 : t.g;
          const b = t.b < 0 ? 0 : t.b > 1 ? 1 : t.b;
          putRaw4(cols.Tint, row, Math.round(r * 255), Math.round(gr * 255), Math.round(b * 255), Math.round(tintAmount * 255));
        } else {
          putRaw4(cols.Tint, row, 255, 255, 255, 0);
        }
        if (capCols) {
          putRaw4(capRoot, capRow, ax, ay, az, 0);
          putRaw4(capScale, capRow, Math.sin(ayaw), Math.cos(ayaw), 1.05 * ascale, 1.35 * ascale);
          capRow++;
        }
        if (ax < loX) loX = ax; if (ay < loY) loY = ay; if (az < loZ) loZ = az;
        if (ax > hiX) hiX = ax; if (ay > hiY) hiY = ay; if (az > hiZ) hiZ = az;
        if (ascale > tall) tall = ascale;
      }
      const parts = v.parts;
      for (let t = 0; t < tiers; t++) {
        const row = lodRows[t];
        const cols = lodCols[t];
        flushInstances(cols.Root, row);
        flushInstances(cols.Scale, row);
        flushInstances(cols.Tint, row);
        const meshes = v.lodMeshes[t];
        for (let m = 0; m < meshes.length; m++) {
          const mesh = meshes[m];
          mesh.geometry.instanceCount = row;
          mesh.visible = row > 0;
          if (row) {
            draws++;
            const tri = t === 0 ? parts[m].triangles : (t === 1 ? parts[m].midTriangles : parts[m].farTriangles);
            triangles += row * tri;
          }
        }
        visible += row;
      }
    }
    if (this.#capsuleMesh) {
      flushInstances(capRoot, capRow);
      flushInstances(capScale, capRow);
      this.#capsuleMesh.geometry.instanceCount = capRow;
      this.#capsuleMesh.visible = capRow > 0;
      if (capRow > 0) draws++;
    }
    // A generous sphere around every visible person (2.2 m tall figures, scaled), for frustum and shadow culling.
    if (visible) {
      const h = 2.2 * tall, x = (loX + hiX) * 0.5, y = (loY + hiY) * 0.5 + h * 0.5, z = (loZ + hiZ) * 0.5;
      this.#sphere.center.set(x, y, z);
      this.#sphere.radius = Math.hypot(hiX - loX, hiY - loY + h, hiZ - loZ) * 0.5 + h;
    } else { this.#sphere.center.set(cx, 0, cz); this.#sphere.radius = 0; }
    const st = this.#stats;
    st.count = this.#agents.length;
    st.visible = visible;
    st.culled = culled;
    st.variants = variants.length;
    st.draws = draws;
    st.triangles = triangles;
    st.atlasBytes = this.#atlasBytes;
    st.style = this.#look.style;
    st.lodCounts[0] = lodCounts[0]; st.lodCounts[1] = lodCounts[1]; st.lodCounts[2] = lodCounts[2];
    return this;
  }

  #check() { if (this.#disposed) throw Error('ActorCrowd is disposed'); }
  /** One ground speed (their mean) for every walker of a group: nobody catches up with anybody. */
  #share(group) {
    const walkers = group.filter(a => this.#variants[a.variant].locomotion && a.speed > 0);
    const mean = walkers.reduce((sum, a) => sum + a.speed, 0) / Math.max(1, walkers.length);
    for (const a of walkers) a.speed = mean;
  }

  /** Remove from the scene and free geometry, atlases, materials and the source actors. */
  dispose() {
    if (this.#disposed) return;
    this.#disposed = true;
    this.#camera = null;
    this.#root.removeFromParent();
    this.#look?.dispose();
    for (const h of this.#hooks) h.remove();
    const disposedMats = new Set();
    for (const mesh of this.#meshes) {
      mesh.geometry.dispose();
      if (mesh.material && !disposedMats.has(mesh.material)) {
        disposedMats.add(mesh.material);
        mesh.material.dispose();
      }
    }
    if (this.#capsuleMesh) {
      this.#capsuleMesh.geometry.dispose();
      this.#capsuleMesh.material.dispose();
      this.#capsuleBaseGeom?.dispose();
      this.#capsuleMesh = null;
      this.#capsuleCols = null;
      this.#capsuleBaseGeom = null;
    }
    for (const m of this.#depth) m.dispose();
    for (const v of this.#variants) {
      for (const p of v.parts) p.atlas.dispose();
      v.rig.dispose();
      v.lodMeshes = [];
      v.lodColumns = [];
    }
    this.#root.clear();
    delete this.#root.userData.saltKind; delete this.#root.userData.saltHandle;
    this.#meshes = []; this.#depth = []; this.#hooks = [];
  }
}

/**
 * Load one or more rigged glTF actors and make a crowd of `count` people from them in a few instanced draws.
 * `clipsUrl` is one clip file for all actors or one per actor; `clip` names the clip (default walk, then stroll, then
 * the first). Rocketbox: clipsUrl 'salt-actors/anims-female.glb' or anims-male.glb by actor.
 */
export async function makeActorCrowd({
  actors, clipsUrl = null, count = 60, clip = null, locomotion = null, steps = 24, style = 'realistic', skin, tint = null,
  palette = CROWD_PALETTE, tintAmount = 0.75, scaleRange = [0.94, 1.06], speedRange = [0.9, 1.1], layout = 'ring',
  radius = null, center = [0, 0], move = true, groundHeight = null, renderer = null, transcoderPath, castShadow = true,
  receiveShadow = true, seed = 1, signal, maxTextureSize = null, ktx2, meshopt, draco, configure, basePath,
  lods = null, lodRatios = [0.38, 0.14], simplifier = null, capsuleShadows = false, capsuleOpacity = 0.42, alphaHash = false,
  frustumCull = true, shadowMargin = 8
} = {}) {
  const list = Array.isArray(actors) ? actors : actors === undefined || actors === null ? [] : [actors];
  if (!list.length) throw TypeError('makeActorCrowd expects actors: one actor source or an array of them');
  if (list.length > 16) throw RangeError('makeActorCrowd takes at most 16 actor files');
  if (!(Number.isInteger(count) && count >= 1 && count <= 4096)) throw RangeError('makeActorCrowd expects count 1..4096');
  if (!Number.isFinite(steps)) throw RangeError('steps expects a number');
  const bakeSteps = Math.round(Math.min(48, Math.max(8, steps)));
  const clipList = Array.isArray(clipsUrl) && !clipsUrl.every(c => c instanceof AnimationClip) ? clipsUrl : list.map(() => clipsUrl);
  if (clipList.length !== list.length) throw RangeError('clipsUrl expects one source, or one per actor');
  if (!(tintAmount >= 0 && tintAmount <= 1)) throw RangeError('tintAmount expects 0..1');
  if (!['ring', 'grid'].includes(layout)) throw RangeError('layout expects ring or grid');
  if (radius !== null && !(Number.isFinite(radius) && radius > 0)) throw RangeError('radius expects a positive number or null');
  if (locomotion !== null && typeof locomotion !== 'boolean') throw TypeError('locomotion expects true, false or null');
  pointOf(center, 'center');
  if (groundHeight !== null && typeof groundHeight !== 'function' && !Number.isFinite(groundHeight)) throw TypeError('groundHeight expects a function (x, z) => y, a number or null');
  if (!Number.isFinite(seed)) throw TypeError('seed expects a number');
  if (!Number.isFinite(shadowMargin) || shadowMargin < 0) throw RangeError('shadowMargin expects a non-negative number');
  range(scaleRange, 'scaleRange'); range(speedRange, 'speedRange');
  const colours = palette === null ? null : (Array.isArray(palette) ? palette : [palette]).map((c, i) => colorOf(c, `palette[${i}]`));
  const maxSize = Math.min(8192, Math.max(2048, maxTextureSize ?? renderer?.capabilities?.maxTextureSize ?? 2048));
  const load = { renderer, transcoderPath, signal, ktx2, meshopt, draco, configure, basePath };
  for (const key of Object.keys(load)) if (load[key] === undefined) delete load[key];
  let resolvedLods = null;
  if (lods === true) resolvedLods = [10, 24];
  else if (Array.isArray(lods)) {
    if (lods.length !== 2 || !lods.every(v => Number.isFinite(v) && v > 0) || lods[0] >= lods[1]) {
      throw RangeError('lods expects [near, far] with 0 < near < far');
    }
    resolvedLods = [lods[0], lods[1]];
  } else if (lods !== null && lods !== false && lods !== undefined) {
    throw TypeError('lods expects true, false, null or [near, far]');
  }
  const useLods = resolvedLods !== null;
  if (useLods) {
    if (!Array.isArray(lodRatios) || lodRatios.length !== 2 || !lodRatios.every(v => Number.isFinite(v) && v > 0 && v < 1) || lodRatios[0] <= lodRatios[1]) {
      throw RangeError('lodRatios expects [mid, far] with 0 < far < mid < 1');
    }
  }
  let resolvedSimplifier = simplifier;
  if (useLods && (!resolvedSimplifier || resolvedSimplifier === 'auto')) {
    try { resolvedSimplifier = await loadSimplifier(); } catch { resolvedSimplifier = null; }
  }
  const variants = [];
  try {
    const built = await Promise.all(list.map((src, i) => {
      signal?.throwIfAborted();
      return bakeVariant(src, clipList[i], {
        clip, steps: bakeSteps, maxSize, load, locomotion,
        simplifier: resolvedSimplifier, lodRatios, useLods
      });
    }));
    variants.push(...built);
    signal?.throwIfAborted();
    return new ActorCrowd(variants, {
      count, style, skin, tint, palette: colours, tintAmount, scaleRange, speedRange, layout, radius, center: [...center], move,
      groundHeight, castShadow, receiveShadow, seed,
      lods: resolvedLods, capsuleShadows, capsuleOpacity, alphaHash, frustumCull, shadowMargin
    });
  } catch (error) {
    for (const v of variants) { for (const p of v.parts) p.atlas.dispose(); v.rig.dispose(); }
    throw error;
  }
}
