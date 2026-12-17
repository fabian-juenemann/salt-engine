import { BoxGeometry, Matrix4, MeshDepthMaterial, Quaternion, RGBADepthPacking, Vector3 } from 'three';
import { hookMaterial } from './material-hooks.js';

const MODES = Object.freeze({ curl: 0, fold: 1, planet: 2, twist: 3, wave: 4, pinch: 5 });

const WARP_POSITION = `vec4 saltWPos = vec4( transformed, 1.0 );
        #ifdef USE_INSTANCING
          saltWPos = instanceMatrix * saltWPos;
        #endif
        saltWPos = modelMatrix * saltWPos;`;

const WARP_GLSL = `
uniform int uWarpMode;
uniform float uWarpStrength;
uniform vec3 uWarpPivot;
uniform float uWarpRadius;
uniform float uWarpTime;
uniform float uWarpMaxAngle;

vec3 saltWarpWorld(vec3 wp) {
  float st = uWarpStrength;
  if (abs(st) < 0.0001) return wp;
  vec3 d = wp - uWarpPivot;
  float rad = max(uWarpRadius, 1.0);
  if (uWarpMode == 0) {
    // Full 360-degree+ smooth upward curl past pivot.z along -Z.
    // Optional uWarpMaxAngle (>0) continues C1-smoothly along the exact tangent vector (vertical wall, zero degenerate Jacobian!).
    float s = max(0.0, -d.z);
    if (s <= 0.0001) return wp;
    float k = st / rad;
    float absK = abs(k);
    float invK = absK > 1e-5 ? (1.0 / k) : 0.0;
    float aRaw = s * k;
    if (uWarpMaxAngle > 0.001 && abs(aRaw) > uWarpMaxAngle && absK > 1e-5) {
      float aMax = sign(k) * uWarpMaxAngle;
      float sMax = uWarpMaxAngle / absK;
      float extra = s - sMax;
      float arcY = invK * (1.0 - cos(aMax)) + extra * sin(aMax);
      float arcZ = -invK * sin(aMax) - extra * cos(aMax);
      return vec3(wp.x, uWarpPivot.y + arcY + d.y * cos(aMax), uWarpPivot.z + arcZ + d.y * sin(aMax));
    }
    float arcY = absK > 1e-5 ? invK * (1.0 - cos(aRaw)) : 0.0;
    float arcZ = absK > 1e-5 ? -invK * sin(aRaw) : -s;
    return vec3(wp.x, uWarpPivot.y + arcY + d.y * cos(aRaw), uWarpPivot.z + arcZ + d.y * sin(aRaw));
  } else if (uWarpMode == 1) {
    // Hinged world fold past pivot.z
    float s = max(0.0, -d.z);
    if (s <= 0.0001) return wp;
    float blend = smoothstep(0.0, 2.5, s);
    float a = st * 2.1 * blend;
    float ca = cos(a), sa = sin(a);
    return vec3(wp.x, uWarpPivot.y + s * sa + d.y * ca, uWarpPivot.z - s * ca + d.y * sa);
  } else if (uWarpMode == 2) {
    // Curved tiny-planet horizon drop (smooth everywhere, never clamps flat)
    float r = length(d.xz);
    if (r < 0.001) return wp;
    float k = st / rad;
    float a = r * k;
    float invK = abs(k) > 1e-5 ? (1.0 / k) : 0.0;
    vec2 dir = d.xz / r;
    float R = invK + d.y;
    return vec3(uWarpPivot.x + dir.x * R * sin(a), uWarpPivot.y + R * cos(a) - invK, uWarpPivot.z + dir.y * R * sin(a));
  } else if (uWarpMode == 3) {
    // Helical twist along -Z
    float a = (-d.z / rad) * st * 3.14159265;
    float ca = cos(a), sa = sin(a);
    return vec3(uWarpPivot.x + d.x * ca - d.y * sa, uWarpPivot.y + d.x * sa + d.y * ca, wp.z);
  } else if (uWarpMode == 4) {
    // Monumental architectural wave swell
    float h = sin(d.z * 0.14 + uWarpTime * 1.4) * cos(d.x * 0.09) * st * (rad * 0.12);
    return vec3(wp.x, wp.y + h, wp.z);
  } else {
    // Gravitational pinch / sinkhole around pivot
    float r2 = dot(d.xz, d.xz);
    float pull = st * (rad * 0.35) * exp(-r2 / (rad * rad * 0.35));
    return vec3(wp.x, wp.y - pull, wp.z);
  }
}

vec3 saltWarpNormal(vec3 wp, vec3 wn) {
  if (abs(uWarpStrength) < 0.0001) return wn;
  float eps = 0.05;
  vec3 p0 = saltWarpWorld(wp);
  vec3 jx = (saltWarpWorld(wp + vec3(eps, 0.0, 0.0)) - p0) / eps;
  vec3 jy = (saltWarpWorld(wp + vec3(0.0, eps, 0.0)) - p0) / eps;
  vec3 jz = (saltWarpWorld(wp + vec3(0.0, 0.0, eps)) - p0) / eps;
  // Cofactor (inverse-transpose) transforms surface normals accurately; guard length to make NaN impossible!
  vec3 c0 = cross(jy, jz);
  vec3 c1 = cross(jz, jx);
  vec3 c2 = cross(jx, jy);
  vec3 bent = c0 * wn.x + c1 * wn.y + c2 * wn.z;
  float len = length(bent);
  return len > 1e-4 ? (bent / len) : wn;
}
`;

function toVec3(v, fallback) {
  if (v?.isVector3) return v.clone();
  if (Array.isArray(v) && v.length === 3) return new Vector3(v[0], v[1], v[2]);
  return fallback.clone();
}

/**
 * Space-as-a-material world deformation controller (curl, fold, tiny-planet, twist, wave, pinch).
 * Patches Three.js MeshStandardMaterial / MeshPhysicalMaterial / InstancedMesh + PCFShadowMap depth
 * materials automatically and exposes an exact CPU mirror warp.point(vec3) for grabbing & framing.
 */
export class WorldWarp {
  constructor({ mode = 'curl', strength = 0, pivot = [0, 0, -10], radius = 36, time = 0, maxAngle = 0 } = {}) {
    this._modeName = Object.hasOwn(MODES, mode) ? mode : 'curl';
    this.uniforms = {
      uWarpMode: { value: MODES[this._modeName] },
      uWarpStrength: { value: strength },
      uWarpPivot: { value: toVec3(pivot, new Vector3(0, 0, -10)) },
      uWarpRadius: { value: Math.max(1, radius) },
      uWarpTime: { value: time },
      uWarpMaxAngle: { value: Math.max(0, Number(maxAngle) || 0) }
    };
    this._patched = new WeakSet();
    this._depthMaterial = null;
  }

  get mode() { return this._modeName; }
  set mode(name) {
    if (!Object.hasOwn(MODES, name)) throw RangeError(`Unknown WorldWarp mode "${name}". Allowed: ${Object.keys(MODES).join(', ')}`);
    this._modeName = name;
    this.uniforms.uWarpMode.value = MODES[name];
  }

  get strength() { return this.uniforms.uWarpStrength.value; }
  set strength(v) { this.uniforms.uWarpStrength.value = v; }

  get pivot() { return this.uniforms.uWarpPivot.value; }
  set pivot(v) { this.uniforms.uWarpPivot.value.copy(toVec3(v, this.uniforms.uWarpPivot.value)); }

  get radius() { return this.uniforms.uWarpRadius.value; }
  set radius(v) { this.uniforms.uWarpRadius.value = Math.max(1, v); }

  /** Recommended minimum ground plane width/depth (>= radius * 8) so curled horizons never expose raw edges! */
  get recommendedGroundSize() { return Math.ceil(this.uniforms.uWarpRadius.value * 8); }

  get time() { return this.uniforms.uWarpTime.value; }
  set time(v) { this.uniforms.uWarpTime.value = v; }

  /** Optional max curl angle in radians (0 = unlimited 360+ ring; e.g. Math.PI * 0.48 stops smoothly as a vertical wall!). */
  get maxAngle() { return this.uniforms.uWarpMaxAngle.value; }
  set maxAngle(v) { this.uniforms.uWarpMaxAngle.value = Math.max(0, Number(v) || 0); }

  _getDepthMaterial() {
    if (this._depthMaterial) return this._depthMaterial;
    const dm = new MeshDepthMaterial({ depthPacking: RGBADepthPacking });
    hookMaterial(dm, 'salt-world-warp-depth-v2', patch => patch
      .uniforms(this.uniforms)
      .vertex('common', WARP_GLSL)
      .vertex('project_vertex', `${WARP_POSITION}
        mvPosition = viewMatrix * vec4( saltWarpWorld( saltWPos.xyz ), 1.0 );
        gl_Position = projectionMatrix * mvPosition;`));
    this._depthMaterial = dm;
    return dm;
  }

  patchMaterial(material) {
    if (!material || this._patched.has(material) || material.isShaderMaterial) return material;
    // Sprites face the camera and have no projection chunk to bend.
    if (material.isSpriteMaterial) return material;
    hookMaterial(material, 'salt-world-warp-v3', this._effect ??= patch => {
      const { material } = patch;
      const hasNormals =
        !material.isMeshBasicMaterial &&
        !material.isLineBasicMaterial &&
        !material.isLineDashedMaterial &&
        !material.isPointsMaterial &&
        patch.has('vertex', 'beginnormal_vertex') &&
        patch.has('vertex', 'normal_vertex');
      const normalPatch = hasNormals
        ? `#ifndef FLAT_SHADED
            #ifdef USE_INSTANCING
              mat3 saltNMat = mat3( modelMatrix ) * mat3( instanceMatrix );
            #else
              mat3 saltNMat = mat3( modelMatrix );
            #endif
            vec3 saltWNorm = normalize( saltNMat * objectNormal );
            vec3 saltBentNorm = saltWarpNormal( saltWPos.xyz, saltWNorm );
            vNormal = normalize( mat3( viewMatrix ) * saltBentNorm );
          #endif`
        : '';
      patch
        .uniforms(this.uniforms)
        .vertex('common', WARP_GLSL)
        .vertex('project_vertex', `${WARP_POSITION}
          vec3 saltBentPos = saltWarpWorld( saltWPos.xyz );
          ${normalPatch}
          mvPosition = viewMatrix * vec4( saltBentPos, 1.0 );
          gl_Position = projectionMatrix * mvPosition;`);
    });
    this._patched.add(material);
    return material;
  }

  /** Forgiving alias for patchMaterial(material). */
  applyToMaterial(material) {
    return this.patchMaterial(material);
  }

  /**
   * Apply world deformation to a Three.js Scene, Group or Mesh (including shadows and InstancedMesh).
   * Set userData.noWarp = true on ANY mesh OR parent Group to exclude it and all descendants automatically.
   */
  apply(root, { shadows = true } = {}) {
    if (!root?.traverse) throw TypeError('WorldWarp.apply expects a Three.js Scene, Group or Mesh');
    const depthMat = shadows ? this._getDepthMaterial() : null;
    if (root.userData && !root.userData.noWarp) root.userData.__saltWarp = this;
    const isExcluded = obj => {
      let cur = obj;
      while (cur) {
        if (cur.userData?.noWarp) return true;
        cur = cur.parent;
      }
      return false;
    };
    root.traverse(obj => {
      if (isExcluded(obj)) return;
      if (obj.userData) obj.userData.__saltWarp = this;
      if (!obj.isMesh && !obj.isLine && !obj.isPoints) return;
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      let patchedAny = false;
      for (const m of mats) {
        if (m && !m.isShaderMaterial) {
          this.patchMaterial(m);
          if (m.userData) m.userData.__saltWarp = this;
          patchedAny = true;
        }
      }
      if (patchedAny) {
        obj.frustumCulled = false; // warped vertices can move outside original unbent AABB
        if (depthMat && obj.isMesh && obj.castShadow && !obj.customDepthMaterial) obj.customDepthMaterial = depthMat;
      }
    });
    return this;
  }

  /**
   * Exact CPU mirror of the GPU vertex warp. Use to keep GrabRig handles, labels and framing synced.
   */
  point(worldPoint, out = new Vector3()) {
    const wp = toVec3(worldPoint, new Vector3());
    const st = this.uniforms.uWarpStrength.value;
    if (Math.abs(st) < 1e-4) return out.copy(wp);
    const piv = this.uniforms.uWarpPivot.value;
    const rad = Math.max(this.uniforms.uWarpRadius.value, 1.0);
    const dx = wp.x - piv.x, dy = wp.y - piv.y, dz = wp.z - piv.z;
    const mode = this.uniforms.uWarpMode.value;

    if (mode === 0) {
      const s = Math.max(0, -dz);
      if (s <= 1e-4) return out.copy(wp);
      const k = st / rad;
      const absK = Math.abs(k);
      const invK = absK > 1e-5 ? 1 / k : 0;
      const aRaw = s * k;
      const maxAng = this.uniforms.uWarpMaxAngle.value;
      if (maxAng > 0.001 && Math.abs(aRaw) > maxAng && absK > 1e-5) {
        const aMax = Math.sign(k) * maxAng;
        const sMax = maxAng / absK;
        const extra = s - sMax;
        const arcY = invK * (1 - Math.cos(aMax)) + extra * Math.sin(aMax);
        const arcZ = -invK * Math.sin(aMax) - extra * Math.cos(aMax);
        return out.set(wp.x, piv.y + arcY + dy * Math.cos(aMax), piv.z + arcZ + dy * Math.sin(aMax));
      }
      const arcY = absK > 1e-5 ? invK * (1 - Math.cos(aRaw)) : 0;
      const arcZ = absK > 1e-5 ? -invK * Math.sin(aRaw) : -s;
      return out.set(wp.x, piv.y + arcY + dy * Math.cos(aRaw), piv.z + arcZ + dy * Math.sin(aRaw));
    }
    if (mode === 1) {
      const s = Math.max(0, -dz);
      if (s <= 1e-4) return out.copy(wp);
      const t = Math.max(0, Math.min(1, s / 2.5));
      const blend = t * t * (3 - 2 * t);
      const a = st * 2.1 * blend;
      const ca = Math.cos(a), sa = Math.sin(a);
      return out.set(wp.x, piv.y + s * sa + dy * ca, piv.z - s * ca + dy * sa);
    }
    if (mode === 2) {
      const r = Math.hypot(dx, dz);
      if (r < 1e-3) return out.copy(wp);
      const k = st / rad;
      const a = r * k;
      const invK = Math.abs(k) > 1e-5 ? 1 / k : 0;
      const R = invK + dy;
      return out.set(piv.x + (dx / r) * R * Math.sin(a), piv.y + R * Math.cos(a) - invK, piv.z + (dz / r) * R * Math.sin(a));
    }
    if (mode === 3) {
      const a = (-dz / rad) * st * Math.PI;
      const ca = Math.cos(a), sa = Math.sin(a);
      return out.set(piv.x + dx * ca - dy * sa, piv.y + dx * sa + dy * ca, wp.z);
    }
    if (mode === 4) {
      const h = Math.sin(dz * 0.14 + this.uniforms.uWarpTime.value * 1.4) * Math.cos(dx * 0.09) * st * (rad * 0.12);
      return out.set(wp.x, wp.y + h, wp.z);
    }
    const r2 = dx * dx + dz * dz;
    const pull = st * (rad * 0.35) * Math.exp(-r2 / (rad * rad * 0.35));
    return out.set(wp.x, wp.y - pull, wp.z);
  }

  /**
   * Compute an exact orthonormal surface frame `{ position, forward, up, right, quaternion }` on the bent world
   * at `worldPoint` (with central differences on `point()`). Use to ride rigid objects cleanly around a planet or 360 deg ring!
   */
  frame(worldPoint, { eps = 0.08 } = {}) {
    const wp = toVec3(worldPoint, new Vector3());
    const p0 = this.point(wp, new Vector3());
    const pUp = this.point([wp.x, wp.y + eps, wp.z], new Vector3());
    const pFwd = this.point([wp.x, wp.y, wp.z - eps], new Vector3());
    const pRight = this.point([wp.x + eps, wp.y, wp.z], new Vector3());

    const up = pUp.sub(p0);
    if (up.lengthSq() < 1e-10) up.set(0, 1, 0); else up.normalize();

    const forward = pFwd.sub(p0);
    if (forward.lengthSq() < 1e-10) {
      // At exact antipode/pole fallback to right cross up
      forward.set(0, 0, -1);
    } else {
      forward.normalize();
    }
    const right = new Vector3().crossVectors(forward, up);
    if (right.lengthSq() < 1e-8) {
      right.copy(pRight.sub(p0));
      if (right.lengthSq() < 1e-10) right.set(1, 0, 0); else right.normalize();
    } else {
      right.normalize();
    }
    forward.crossVectors(up, right).normalize();
    const back = forward.clone().negate();
    const m = new Matrix4().makeBasis(right, up, back);
    const quaternion = new Quaternion().setFromRotationMatrix(m);
    return { position: p0, forward, up, right, quaternion };
  }

  /**
   * Place & orient a rigid `noWarp` Three.js Object3D directly onto the bent world surface (curl, planet, fold, wave)
   * without squashing or shearing at the far pole! Accepts either a 3D world point OR a scalar travel distance along -Z from pivot.
   */
  carry(object, pointOrDist, { heading = 0, yOffset = 0, markNoWarp = true } = {}) {
    if (!object?.position || !object?.quaternion) throw TypeError('WorldWarp.carry expects a Three.js Object3D');
    if (markNoWarp && object.userData) object.userData.noWarp = true;
    const piv = this.uniforms.uWarpPivot.value;
    const wp = typeof pointOrDist === 'number'
      ? [piv.x, piv.y + yOffset, piv.z - pointOrDist]
      : toVec3(pointOrDist, new Vector3());
    const f = this.frame(wp);
    object.position.copy(f.position);
    object.quaternion.copy(f.quaternion);
    if (heading) {
      object.quaternion.multiply(new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), heading));
    }
    return f;
  }

  dispose() {
    this._depthMaterial?.dispose();
    this._depthMaterial = null;
  }
}

/**
 * Create an automatically subdivided BoxGeometry scaled to stepMeters so architectural walls, monoliths and girders
 * bend smoothly under WorldWarp instead of remaining rigidly planar!
 */
export function warpBox(width = 2, height = 4, depth = 2, stepMeters = 1.5) {
  const step = Math.max(0.25, stepMeters);
  const sx = Math.max(1, Math.min(48, Math.ceil(width / step)));
  const sy = Math.max(1, Math.min(48, Math.ceil(height / step)));
  const sz = Math.max(1, Math.min(48, Math.ceil(depth / step)));
  return new BoxGeometry(width, height, depth, sx, sy, sz);
}
