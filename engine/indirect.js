// One diffuse indirect path for photoreal30. Salt's own code.
//
// Three adds diffuse ambient from several places at once: AmbientLight, HemisphereLight, LightProbe and the
// PMREM irradiance of scene.environment. Stacked, they double the ambient and flatten shadowed regions. A
// material hooked here replaces all of them with exactly one source, chosen per material:
//   'sh9'       order-2 spherical harmonics irradiance (EnvLight.sh9 of an HDRI, or a sky LUT projection),
//               evaluated along the bent normal of the visibility buffer when the material reads it.
//   'probe'     a box probe: its own SH9 inside an axis-aligned box, faded into the sh9 source over
//               `blend` metres outside it (rooms, tunnels, interiors under an open sky).
//   'lightmap'  the material's baked lightMap only.
// The specular PMREM radiance stays. The chosen irradiance replaces Three's IBL irradiance, so it feeds the
// same physical path: the diffuse share, the multi-scatter specular of rough metals and the sheen. Multi-bounce AO and specular
// occlusion come from vis-buffer.js (AO multiplies indirect diffuse, specular occlusion indirect specular).
// SH9 and probes are uniforms: 0 texture units. exclusive(scene) sets every hemisphere, ambient and light
// probe to intensity 0, so materials that are not hooked cannot add a second ambient either (ambient: 'env').
// Coefficients use Three's SphericalHarmonics3 order and scale (env-light.js computeSH9), evaluated with
// Three's own shGetIrradianceAt. Nothing allocates per frame.

import { Vector3, Vector4 } from 'three';
import { hookMaterial } from './material-hooks.js';

export const INDIRECT_SOURCES = Object.freeze(['sh9', 'probe', 'lightmap']);
const ID = 'salt-indirect-v1';

const PARS = `
uniform vec3 saltIndSH[9];
uniform vec3 saltIndProbeSH[9];
uniform vec4 saltIndProbeMin,saltIndProbeMax;
uniform vec4 saltIndMix;
`;

// Inserted before lights_fragment_end, after Three summed its irradiance terms and the lightmap.
const MAIN = `
#if defined( RE_IndirectDiffuse )
{
  vec3 saltIn=normal;
#ifdef SALT_VIS
  vec3 saltMix=mix(normal,saltVisBentN,saltIndMix.y);
  saltIn=dot(saltMix,saltMix)>1.e-6?normalize(saltMix):normal;
#endif
  vec3 saltWN=inverseTransformDirection(saltIn,viewMatrix);
  vec3 saltE=vec3(0.);
  if(saltIndMix.x<.5)saltE=shGetIrradianceAt(saltWN,saltIndSH);
  else if(saltIndMix.x<1.5){
    vec3 saltWP=((vec4(geometryPosition,1.)-viewMatrix[3])*viewMatrix).xyz;
    vec3 saltOut=max(max(saltIndProbeMin.xyz-saltWP,saltWP-saltIndProbeMax.xyz),vec3(0.));
    float saltIn01=1.-clamp(length(saltOut)/max(saltIndProbeMin.w,1.e-4),0.,1.);
    saltE=mix(shGetIrradianceAt(saltWN,saltIndSH),shGetIrradianceAt(saltWN,saltIndProbeSH),saltIn01);
  }
#ifdef USE_LIGHTMAP
  else saltE=lightMapIrradiance;
#endif
  // Through the IBL slot: RE_IndirectSpecular turns it into diffuse, multi-scatter specular and sheen, and
  // RE_IndirectDiffuse gets nothing, so no second ambient adds up.
  irradiance=vec3(0.);
  iblIrradiance=max(saltE,vec3(0.))*saltIndMix.z;
}
#endif
`;

const unit = v => Math.max(0, Math.min(1, Number.isFinite(v) ? v : 1));

function shTarget() { return Array.from({ length: 9 }, () => new Vector3()); }

// Copy 27 floats (or 9 vec3-like, or a SphericalHarmonics3) into 9 Vector3s. No allocation.
function copySH(out, source) {
  if (!source) { for (const v of out) v.set(0, 0, 0); return; }
  const coeffs = source.coefficients ?? source;
  if (coeffs.length === 27) { for (let i = 0; i < 9; i++) out[i].set(coeffs[3 * i], coeffs[3 * i + 1], coeffs[3 * i + 2]); return; }
  if (coeffs.length === 9) { for (let i = 0; i < 9; i++) out[i].set(coeffs[i].x, coeffs[i].y, coeffs[i].z); return; }
  throw TypeError('IndirectLight: SH9 must be 27 numbers, 9 vectors or a SphericalHarmonics3');
}

/** One diffuse indirect source for hooked materials. See the file header. */
export class IndirectLight {
  constructor(renderer = null, { source = 'sh9', sh9 = null, env = null, intensity = 1, bent = 1, probe = null } = {}) {
    if (!INDIRECT_SOURCES.includes(source)) throw RangeError(`IndirectLight source must be one of ${INDIRECT_SOURCES.join(', ')}`);
    this.renderer = renderer;
    this.source = source;
    this._env = null;
    this._sh = shTarget();
    this._probeSH = shTarget();
    this.uniforms = {
      saltIndSH: { value: this._sh },
      saltIndProbeSH: { value: this._probeSH },
      saltIndProbeMin: { value: new Vector4(0, 0, 0, 1) },
      saltIndProbeMax: { value: new Vector4(0, 0, 0, 0) },
      saltIndMix: { value: new Vector4(INDIRECT_SOURCES.indexOf(source), unit(bent), Math.max(0, Number(intensity) || 0), 0) }
    };
    this._materials = new Map();
    this._silenced = [];
    this.disposed = false;
    if (env) this.follow(env);
    else if (sh9) this.setSH9(sh9);
    if (probe) this.setProbe(probe);
  }

  /** Current SH9 of the sh9 source as 9 Vector3s (the live uniform). */
  get sh9() { return this._sh; }
  get intensity() { return this.uniforms.saltIndMix.value.z; }
  set intensity(v) { this.uniforms.saltIndMix.value.z = Math.max(0, Number(v) || 0); }

  /** Set the SH9 of the sh9 source: 27 numbers (EnvLight.sh9), 9 vectors or a SphericalHarmonics3. */
  setSH9(values) {
    copySH(this._sh, values);
    return this;
  }

  /** Track an EnvLight (or any object with an sh9 getter): update() copies its coefficients. */
  follow(env) {
    if (!env || !('sh9' in env)) throw TypeError('IndirectLight.follow expects an object with an sh9 property (EnvLight)');
    this._env = env;
    return this.update();
  }

  /** Copy the followed coefficients. Call after the environment changed; cheap enough for every frame. */
  update() {
    const sh = this._env?.sh9;
    if (sh) copySH(this._sh, sh);
    return this;
  }

  /** Box probe: {sh9, min:[x,y,z], max:[x,y,z], blend = 1}. Only used by source 'probe'. */
  setProbe({ sh9, min, max, blend = 1 } = {}) {
    const ok = v => v?.isVector3 || v?.length === 3;
    if (!ok(min) || !ok(max)) throw TypeError('IndirectLight.setProbe needs min and max as 3 numbers or a Vector3');
    const at = (v, i) => v.isVector3 ? (i === 0 ? v.x : i === 1 ? v.y : v.z) : v[i];
    const x0 = at(min, 0), y0 = at(min, 1), z0 = at(min, 2), x1 = at(max, 0), y1 = at(max, 1), z1 = at(max, 2);
    if (!(x1 >= x0 && y1 >= y0 && z1 >= z0)) throw RangeError('IndirectLight.setProbe: max must not be below min');
    copySH(this._probeSH, sh9);
    // NaN or a negative blend falls back to the smallest fade.
    this.uniforms.saltIndProbeMin.value.set(x0, y0, z0, Number.isFinite(blend) ? Math.max(1e-3, blend) : 1e-3);
    this.uniforms.saltIndProbeMax.value.set(x1, y1, z1, 0);
    return this;
  }

  /** Weight of the bent normal in the irradiance lookup, 0 (plain normal) to 1. */
  get bent() { return this.uniforms.saltIndMix.value.y; }
  set bent(v) { this.uniforms.saltIndMix.value.y = unit(v); }

  /** Switch the source of every hooked material: a uniform write, never a recompile. */
  setSource(source) {
    if (!INDIRECT_SOURCES.includes(source)) throw RangeError(`IndirectLight source must be one of ${INDIRECT_SOURCES.join(', ')}`);
    if (source === 'lightmap') for (const m of this._materials.keys()) if (!m.lightMap) throw TypeError(`IndirectLight: material "${m.name}" has no lightMap`);
    this.source = source;
    this.uniforms.saltIndMix.value.x = INDIRECT_SOURCES.indexOf(source);
    return this;
  }

  /**
   * Hook a MeshStandardMaterial or MeshPhysicalMaterial. 0 texture units: SH9 and probe are uniforms, a
   * lightmap is the material's own lightMap. Returns a handle with remove().
   */
  apply(material) {
    if (this.disposed) throw Error('IndirectLight was disposed');
    if (!material?.isMeshStandardMaterial) throw TypeError('IndirectLight.apply expects a MeshStandardMaterial or MeshPhysicalMaterial');
    if (this.source === 'lightmap' && !material.lightMap) throw TypeError(`IndirectLight: source lightmap needs material.lightMap`);
    const known = this._materials.get(material);
    if (known) return known;
    const hook = hookMaterial(material, ID, patch => patch.uniforms(this.uniforms)
      .fragment('lights_physical_pars_fragment', PARS)
      .fragment('lights_fragment_end', MAIN, 'before'));
    const handle = {
      material, id: ID,
      get active() { return hook.active; },
      remove: () => {
        if (this._materials.get(material) !== handle) return false;
        this._materials.delete(material);
        return hook.remove();
      }
    };
    this._materials.set(material, handle);
    return handle;
  }
  get applied() { return [...this._materials.keys()]; }

  /**
   * Make this the only diffuse ambient of a scene: hemisphere lights, ambient lights and light probes go to
   * intensity 0 (restored by release() or dispose()). Returns the number of lights silenced.
   */
  exclusive(scene) {
    let n = 0;
    scene.traverse(o => {
      if (!(o.isHemisphereLight || o.isAmbientLight || o.isLightProbe) || o.intensity === 0) return;
      this._silenced.push([o, o.intensity]);
      o.intensity = 0;
      n++;
    });
    return n;
  }
  release() {
    for (const [light, value] of this._silenced) if (light.intensity === 0) light.intensity = value;
    this._silenced.length = 0;
    return this;
  }

  /** Diffuse ambient sources a scene would add on top of a hooked material, for audits. */
  static ambientSources(scene) {
    const out = { hemisphere: 0, ambient: 0, probes: 0, environment: !!scene?.environment };
    scene?.traverse?.(o => {
      if (o.isHemisphereLight && o.intensity > 0) out.hemisphere++;
      else if (o.isAmbientLight && o.intensity > 0) out.ambient++;
      else if (o.isLightProbe && o.intensity > 0) out.probes++;
    });
    return out;
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    for (const handle of [...this._materials.values()]) handle.remove();
    this.release();
    this._env = null;
  }
}

/** Build the single diffuse indirect path. renderer may be null (uniform-only module). */
export function createIndirectLight(renderer, options) {
  return new IndirectLight(renderer, options);
}
