import { Box3, BoxGeometry, InstancedMesh, Matrix4, Vector3, Vector4 } from 'three';
import { SunLight } from 'three/addons/lights/SunLight.js';
import { ContactShadows } from './contact-shadows.js';
import { claimUnits, hookMaterial, removeTextureUnits } from './material-hooks.js';

// Sun shadows of a Stage. Only flags and settings of this one light are used.
// renderer.shadowMap stays as the scene left it, so a scene with its own shadow
// schedule keeps it.
//
//   box      one shadow map around a point, drawn every frame (the default)
//   cached   the same map, drawn again only after a change
//   cascade  a Three.js SunLight with two maps fitted to the camera
//
// A cascade always draws both maps in every frame. Three.js has one needsUpdate
// flag per light and fits the two maps to the camera, so neither of them can be
// refreshed alone or kept while the camera moves. Large still scenes that need
// cheap shadows are better served by "cached" with follow().

export const SHADOW_MODES = Object.freeze(['box', 'cached', 'cascade']);

/** A sun with two shadow maps that follow the camera. range is the shadow distance in world units. */
export function makeSunLight({ color = 0xffffff, intensity = 3, range = 120, mapSize = 1024 } = {}) {
  const sun = new SunLight(color, intensity);
  sun.shadow.camera.far = range;
  sun.shadow.mapSize.set(mapSize, mapSize);
  return sun;
}

const UP = new Vector3(0, 1, 0), SIDE = new Vector3(0, 0, 1);
const axisX = new Vector3(), axisY = new Vector3(), axisZ = new Vector3();
const want = new Vector3(), ahead = new Vector3();
const local = new Matrix4(), shape = new Matrix4(), inverse = new Matrix4(), before = new Matrix4();

export class ShadowRig {
  constructor(stage, sun, { mode = sun?.isSunLight ? 'cascade' : 'box', half = 24, distance = 70, refreshHz = 0 } = {}) {
    if (!sun?.isLight || !sun.shadow) throw TypeError('ShadowRig expects a DirectionalLight or SunLight');
    if (!(half > 0 && distance > 0 && refreshHz >= 0)) throw RangeError('Invalid shadow rig size or rate');
    this.stage = stage;
    this.sun = sun;
    this.half = half;
    /** Distance of the light from the center of the box. */
    this.distance = this.minDistance = distance;
    /** Cached mode: draw the map at least this often per second. 0 waits for a change. */
    this.refreshHz = refreshHz;
    this.updates = 0;
    this.contacts = new Set();
    this._target = null;
    this._dirty = true;
    this._direction = new Vector3();
    this._last = -Infinity;
    this._frame = -1;
    this._geometries = -1;
    this.mode = mode;
  }

  get mode() { return this._mode; }
  set mode(name) {
    if (!SHADOW_MODES.includes(name)) throw RangeError(`Unknown shadow mode "${name}". Use ${SHADOW_MODES.join(', ')}`);
    if ((name === 'cascade') !== !!this.sun.isSunLight) {
      throw TypeError('Shadow mode "cascade" needs a SunLight. Choose it when the stage is created');
    }
    this._mode = name;
    this.sun.shadow.autoUpdate = name !== 'cached';
    this.invalidate();
  }

  /** Center of the shadow box in world units. */
  get center() { return this.sun.target?.position ?? null; }

  /** Draw a cached shadow map again on the next frame. */
  invalidate() { this._dirty = true; return this; }

  setMapSize(size) {
    if (!(Number.isInteger(size) && size >= 64 && size <= 8192)) throw RangeError('Shadow map size must be 64..8192');
    const { shadow } = this.sun;
    if (shadow.mapSize.x === size && shadow.mapSize.y === size) return this;
    shadow.mapSize.set(size, size);
    // Three.js allocates the map once. Release it, so the next draw uses the new size.
    if (shadow.map) {
      shadow.map.depthTexture?.dispose();
      shadow.map.dispose();
      shadow.map = null;
    }
    return this.invalidate();
  }

  /**
   * Keep the box around an object, a camera or a point. The box moves in whole
   * texels, so still edges do not crawl. A camera target looks ahead.
   */
  follow(target, { half = this.half } = {}) {
    if (target !== null && !target?.isObject3D && !target?.isVector3) {
      throw TypeError('follow() expects an Object3D, a camera, a Vector3 or null');
    }
    if (this.sun.isSunLight) return this; // Cascades follow the camera by themselves.
    this._target = target;
    if (half !== this.half) this._box(half);
    return this.invalidate();
  }

  _box(half) {
    if (!(half > 0)) throw RangeError('Shadow box size must be above zero');
    const camera = this.sun.shadow.camera;
    this.half = half;
    this.distance = Math.max(this.minDistance, half * 2.4);
    camera.left = camera.bottom = -half;
    camera.right = camera.top = half;
    camera.near = 1;
    camera.far = this.distance * 2.5;
    camera.updateProjectionMatrix();
  }

  // Moving the light together with its target keeps the direction.
  _moveTo(point) {
    const { target, position } = this.sun;
    position.sub(target.position).add(point);
    target.position.copy(point);
    target.updateMatrixWorld();
    this.sun.updateMatrixWorld();
  }

  /** Fit the box around objects, or around every visible mesh that casts a shadow. */
  fit(objects = null, { margin = 1.22, minRadius = 12, maxRadius = 160 } = {}) {
    const box = new Box3(), part = new Box3(), size = new Vector3();
    const list = objects ? (Array.isArray(objects) ? objects : [objects]) : [];
    if (list.length) {
      for (const object of list) {
        if (!object?.isObject3D) continue;
        object.updateWorldMatrix(true, true);
        part.setFromObject(object);
        if (!part.isEmpty()) box.union(part);
      }
    } else {
      this.stage.scene.traverse(object => {
        if (!object.isMesh || !object.visible || !object.castShadow) return;
        object.updateWorldMatrix(true, false);
        part.setFromObject(object);
        if (part.isEmpty()) return;
        part.getSize(size);
        if (Math.max(size.x, size.z) > 190) return; // A ground plane is no reason for a huge box.
        box.union(part);
      });
    }
    if (box.isEmpty()) return { center: [0, 0, 0], half: this.half };
    const center = box.getCenter(new Vector3());
    box.getSize(size);
    const half = Math.max(minRadius, Math.min(maxRadius, Math.max(size.x, size.y, size.z) * 0.55 * margin + 4));
    if (this.sun.isSunLight) {
      this.half = half;
      this.sun.shadow.camera.far = Math.min(1000, half * 5);
      return { center: center.toArray(), half };
    }
    this._target = null;
    this._box(half);
    const { sun } = this;
    axisZ.subVectors(sun.position, sun.target.position);
    if (axisZ.lengthSq() < 1e-12) axisZ.copy(UP);
    sun.position.copy(sun.target.position).addScaledVector(axisZ.normalize(), this.distance);
    this._moveTo(center);
    this.invalidate();
    return { center: center.toArray(), half };
  }

  _recenter() {
    const { sun, _target: target, half } = this;
    if (target.isVector3) want.copy(target);
    else want.setFromMatrixPosition(target.matrixWorld);
    if (target.isCamera) {
      // Most of the box belongs in front of the viewer.
      target.getWorldDirection(ahead).setY(0);
      if (ahead.lengthSq() > 1e-6) want.addScaledVector(ahead.normalize(), half * 0.62);
    }
    if (this._mode === 'cached' && want.distanceTo(sun.target.position) < half * 0.25 && !this._dirty) return;
    axisZ.subVectors(sun.position, sun.target.position).normalize();
    axisX.crossVectors(Math.abs(axisZ.y) > 0.9999 ? SIDE : UP, axisZ).normalize();
    axisY.crossVectors(axisZ, axisX);
    const texel = 2 * half / sun.shadow.mapSize.x;
    const u = Math.round(want.dot(axisX) / texel) * texel, v = Math.round(want.dot(axisY) / texel) * texel;
    const w = want.dot(axisZ);
    want.copy(axisX).multiplyScalar(u).addScaledVector(axisY, v).addScaledVector(axisZ, w);
    if (want.distanceToSquared(sun.target.position) < 1e-10) return;
    this._moveTo(want);
    if (this._mode === 'cached') this._dirty = true;
  }

  /** Once per frame, after the light has its direction for this frame. */
  update(stage = this.stage) {
    const { sun } = this;
    if (this._target && sun.target) this._recenter();
    for (const contact of this.contacts) contact.update();
    const frame = stage.frame ?? 0;
    const restored = frame < this._frame; // A new graphics context starts with empty maps.
    this._frame = frame;
    if (restored) for (const contact of this.contacts) contact.field.invalidate();
    if (this._mode !== 'cached') return;
    const { shadow } = sun, time = stage.time ?? 0;
    const since = time - this._last;
    axisZ.copy(sun.position);
    if (sun.target) axisZ.sub(sun.target.position);
    axisZ.normalize();
    const turned = 1 - axisZ.dot(this._direction);
    // Loaded or removed models change this counter. Moving ones need invalidate() or refreshHz.
    const geometries = stage.renderer?.info?.memory?.geometries ?? 0;
    if (this._dirty || restored || geometries !== this._geometries || since < 0 ||
      turned > 3.4e-6 || turned > 1e-9 && since > 0.25 || this.refreshHz > 0 && since >= 1 / this.refreshHz - 0.006) {
      this._dirty = false;
      this._geometries = geometries;
      this._direction.copy(axisZ);
      this._last = time;
      this.updates++;
      shadow.needsUpdate = true;
    }
  }

  /**
   * Soft dark contact under objects on a flat floor. Works on the built-in
   * Three.js materials of the floor. Casters are treated as oriented boxes.
   */
  contact(ground, casters, options = {}) {
    const contact = new GroundContact(this, ground, casters, options);
    this.contacts.add(contact);
    return contact;
  }

  report() {
    const { shadow } = this.sun;
    return {
      mode: this._mode, half: this.half, mapSize: shadow.mapSize.x, updates: this.updates,
      center: this.center?.toArray() ?? null, following: !!this._target, contacts: this.contacts.size
    };
  }

  dispose() {
    for (const contact of [...this.contacts]) contact.dispose();
    this._target = null;
  }
}

const listOf = value => Array.isArray(value) ? value : [value];

// A material keeps one effect per id, so all contacts on it share one effect
// with one dark area for each of them.
const MAX_CONTACTS = 4;
const PAINTED = new WeakMap(); // material -> { contacts, hook }

function paint(material, contact, add) {
  const entry = PAINTED.get(material) ?? { contacts: [], hook: null };
  const contacts = entry.contacts.filter(c => c !== contact);
  if (add) contacts.push(contact);
  if (contacts.length === entry.contacts.length) return;
  if (contacts.length > MAX_CONTACTS) {
    throw RangeError(`contact() allows ${MAX_CONTACTS} areas on one material. Pass several objects in one call instead`);
  }
  // Claim first: a refused claim leaves the old hook, its contacts and its unit record in place.
  const n = contacts.length;
  if (n) claimUnits(material, n, 'salt-contact');
  entry.hook?.remove();
  entry.hook = null;
  entry.contacts = contacts;
  if (!n) {
    removeTextureUnits(material, 'salt-contact');
    PAINTED.delete(material);
    return;
  }
  PAINTED.set(material, entry);
  const uniforms = {};
  contacts.forEach(({ uniforms: own }, i) => { for (const name in own) uniforms[name + i] = own[name]; });
  const each = code => contacts.map((_, i) => code.replaceAll('#', i)).join('');
  entry.hook = hookMaterial(material, `salt-contact-v1${n > 1 ? `-x${n}` : ''}`, patch => patch
    .uniforms(uniforms)
    .vertex('common', 'varying vec3 vSaltContact;')
    .vertex('project_vertex', `{
  vec4 saltContactP = vec4( transformed, 1.0 );
  #ifdef USE_INSTANCING
    saltContactP = instanceMatrix * saltContactP;
  #endif
  vSaltContact = ( modelMatrix * saltContactP ).xyz;
}`)
    .fragment('common', `varying vec3 vSaltContact;
${each('uniform sampler2D saltContactMask#;\nuniform vec4 saltContactUV#, saltContactFloor#;\n')}
float saltContactAt( sampler2D mask, vec4 area, vec4 ground ) {
  vec2 at = ( vSaltContact.xz - area.xy ) * area.zw;
  vec2 border = min( at, 1.0 - at );
  float cover = smoothstep( 0.0, 0.034, min( border.x, border.y ) )
    * ( 1.0 - smoothstep( 0.0, 1.0, abs( vSaltContact.y - ground.x ) * ground.y ) );
  return mix( 1.0, texture2D( mask, at ).r, cover );
}`)
    .fragment('aomap_fragment', `{
  float saltContactLight = 1.0;
${each('  saltContactLight *= saltContactAt( saltContactMask#, saltContactUV#, saltContactFloor# );\n')}  reflectedLight.indirectDiffuse *= saltContactLight;
  reflectedLight.indirectSpecular *= saltContactLight;
  reflectedLight.directDiffuse *= mix( 1.0, saltContactLight, 0.35 );
}`));
}

class GroundContact {
  constructor(owner, ground, casters, {
    size = 192, area = null, height = null, reach = 0.47, softness = 0.108, strength = 0.92
  } = {}) {
    const surfaces = listOf(ground), objects = listOf(casters);
    if (!objects.length || !objects.every(o => o?.isObject3D)) throw TypeError('contact() expects objects that touch the floor');
    this.owner = owner;
    this._boxes = [];
    this._materials = new Set();
    const floor = new Box3(), around = new Box3(), part = new Box3();
    for (const surface of surfaces) {
      if (surface?.isMaterial) this._materials.add(surface);
      else if (surface?.isMesh) {
        for (const material of listOf(surface.material)) this._materials.add(material);
        surface.updateWorldMatrix(true, false);
        floor.union(part.setFromObject(surface));
      } else throw TypeError('contact() expects the floor as a mesh or material');
    }
    for (const object of objects) {
      object.updateWorldMatrix(true, true);
      around.union(part.setFromObject(object));
      this._boxes.push({ object, shape: boxOf(object) });
    }
    const edge = reach + 4 * softness;
    const [min, max] = area ?? [
      [around.min.x - edge, around.min.z - edge], [around.max.x + edge, around.max.z + edge]
    ];
    this.height = height ?? (floor.isEmpty() ? 0 : floor.max.y);
    this.field = new ContactShadows({ size, min, max, height: this.height, reach, softness, strength });
    this._proxy = new InstancedMesh(new BoxGeometry(1, 1, 1), undefined, objects.length);
    const { saltContactMask, saltContactUV } = this.field.surface().uniforms;
    this.uniforms = { saltContactMask, saltContactUV, saltContactFloor: { value: new Vector4(this.height, 1 / reach, 0, 0) } };
    try {
      for (const material of this._materials) paint(material, this, true);
    } catch (error) {
      this.dispose();
      throw error;
    }
    this.update();
  }

  /** Moves the dark areas with their objects. The field is redrawn only after a change. */
  update() {
    const { _proxy: proxy } = this;
    let changed = false;
    this._boxes.forEach(({ object, shape: box }, i) => {
      let visible = true;
      for (let o = object; o; o = o.parent) visible &&= o.visible;
      object.updateWorldMatrix(true, false);
      local.multiplyMatrices(object.matrixWorld, box);
      if (!visible) local.makeScale(0, 0, 0);
      proxy.getMatrixAt(i, before);
      if (near(before.elements, local.elements)) return;
      proxy.setMatrixAt(i, local);
      changed = true;
    });
    if (changed) proxy.instanceMatrix.needsUpdate = true;
    return this.field.update(proxy);
  }

  dispose() {
    for (const material of this._materials) paint(material, this, false);
    this._proxy.geometry.dispose();
    this._proxy.dispose();
    this.field.dispose();
    this.owner.contacts.delete(this);
  }
}

// Stored matrices are 32-bit, so equality needs a small margin.
function near(a, b) {
  for (let i = 0; i < 16; i++) if (Math.abs(a[i] - b[i]) > 1e-4) return false;
  return true;
}

// Box of an object in its own space, as a matrix for a unit cube.
function boxOf(object) {
  const box = new Box3(), part = new Box3();
  inverse.copy(object.matrixWorld).invert();
  object.traverse(child => {
    if (!child.isMesh || !child.geometry?.attributes?.position) return;
    if (child.isInstancedMesh) {
      child.computeBoundingBox();
      part.copy(child.boundingBox);
    } else {
      if (!child.geometry.boundingBox) child.geometry.computeBoundingBox();
      part.copy(child.geometry.boundingBox);
    }
    box.union(part.applyMatrix4(shape.multiplyMatrices(inverse, child.matrixWorld)));
  });
  if (box.isEmpty()) throw RangeError('contact() needs objects with geometry');
  const center = box.getCenter(new Vector3()), extent = box.getSize(new Vector3());
  return new Matrix4().makeScale(Math.max(extent.x, 1e-4), Math.max(extent.y, 1e-4), Math.max(extent.z, 1e-4)).setPosition(center);
}
