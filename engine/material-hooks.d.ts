import type { ColorRepresentation, IUniform, Material, MeshStandardMaterial, Object3D, Texture, Vector2, WebGLRenderer } from 'three';

export type HookPosition = 'after' | 'before' | 'replace';

export interface PatchedShader {
  uniforms: Record<string, IUniform>;
  vertexShader: string;
  fragmentShader: string;
}

export interface ShaderPatch {
  readonly shader: PatchedShader;
  readonly renderer: WebGLRenderer | null;
  readonly material: Material;
  readonly id: string;
  /** Share uniform objects with the program. Throws when another hook owns the same name. */
  uniforms(values: Record<string, IUniform>): this;
  /** A bare word such as 'begin_vertex' means `#include <begin_vertex>`. Other text is matched literally. */
  vertex(anchor: string, code: string, where?: HookPosition): this;
  fragment(anchor: string, code: string, where?: HookPosition): this;
  /** Test an optional anchor first. Missing anchors passed to vertex() or fragment() throw. */
  has(stage: 'vertex' | 'fragment', anchor: string): boolean;
}

export interface MaterialHook {
  readonly material: Material;
  readonly id: string;
  readonly active: boolean;
  /** Complete program cache key of the material, including every other hook. */
  readonly key: string;
  remove(): boolean;
}

/**
 * Register one shader effect on a built-in material. The id is part of the program cache key.
 * Effects compose with each other and with a user-written onBeforeCompile, before or after this call.
 * Registering an id again replaces that effect.
 * fn runs once at once as a check, with patch.renderer null, so a missing anchor throws here. It then runs for every
 * compiled program. On a material with a creator callback the check happens at the first compile.
 */
export function hookMaterial(material: Material, id: string, fn: (patch: ShaderPatch) => void): MaterialHook;

/**
 * Ids of the effects registered on a material, in the order they run.
 * Canonical Salt hook order (consumers must register in this order for deterministic composition):
 *   world-mask -> surfaceDetail -> tracks -> lightMaterials -> salt-skin -> photoreal core
 * Any registration order is valid (no throws, no dropped hooks), but the canonical order above
 * guarantees that world-mask reads geometry before surface detail modifies normals, tracks sample
 * before light materials claim their units, and skin runs last before the photoreal core pass.
 */
export function materialHooks(material: Material): string[];

/** Run all hooks against Three's shader source without a GPU. Throws on a missing anchor. */
export function previewMaterial(material: Material, renderer?: WebGLRenderer | null): PatchedShader;

/**
 * Record that a hook adds `count` fragment samplers to a material (material.userData.saltUnits[key] = count).
 * Keys that start with "shared:" name one sampler several effects declare under the same uniform name; it is counted
 * once and kept until its last user calls removeTextureUnits.
 */
export function addTextureUnits(material: Material, key: string, count: number): void;

export interface ClaimUnitsOptions {
  /** Unit cap. Default 16, or 14 in strict mode. A cap above 16 throws. */
  cap?: number;
  /** true applies the strict 14-unit cap. false cannot lift strict mode (setStrictUnits, photoreal30). */
  strict?: boolean;
  scene?: Object3D | null;
  renderer?: WebGLRenderer | null;
}

/**
 * Reserve `count` fragment texture units for `who` on a material.
 * Throws when the total would exceed `cap` (default 16, photoreal30 and strict mode use 14) and leaves the unit
 * record exactly as before (other keys, the prior count of `who`, the user count of a shared key).
 * A cap above the hardware limit of 16 throws at once. Returns the new total.
 */
export function claimUnits(material: Material, count: number, who: string, cap?: number | ClaimUnitsOptions): number;
/**
 * Remember the unit record of one key; the returned function restores it exactly. For an effect that claims
 * first and must give the claim back when its hook cannot be installed.
 */
export function snapshotUnits(material: Material, key: string): () => void;
/** Turn the manual strict 14-unit cap on or off for later claims. Returns the previous manual state. */
export function setStrictUnits(on: boolean): boolean;
/**
 * Hold the strict 14-unit cap until the returned function runs (it returns false on a repeat call). Holds are
 * counted, so several photoreal30 Stages never lift each other's cap. RenderModes uses this.
 */
export function holdStrictUnits(): () => boolean;
/** True while the strict 14-unit cap applies: the manual flag or at least one hold. */
export function strictUnits(): boolean;

/** Undo addTextureUnits for one key. A shared key stays while another user still holds it. */
export function removeTextureUnits(material: Material, key: string): void;

/** Predicted fragment texture units of one material. */
export interface TextureUnits {
  /** Sum of all parts. */
  total: number;
  /** Units per source, for example map, envMap, shadowMaps, shared:saltNoise or salt-light-window. */
  parts: Record<string, number>;
  /**
   * The limit used: options.limit, else renderer.capabilities.maxTextures, else 16; never above 16 and never
   * above 14 while strict mode holds.
   */
  limit: number;
}

export interface TextureUnitsOptions {
  /** Scene for scene.environment and the shadow maps of its visible lights. */
  scene?: Object3D | null;
  /** Renderer for shadowMap.enabled and capabilities.maxTextures. */
  renderer?: WebGLRenderer | null;
  /** Override of the texture unit limit. */
  limit?: number;
}

/**
 * Predict the fragment texture units of a material: Three maps (physical maps only while their feature is on),
 * dfgLUT, environment, transmission, shadow maps and light maps of the scene's lights, and the units hooks
 * recorded in material.userData.saltUnits (keys starting with "shared:" are one texture shared by several hooks).
 * Also exported by light-materials.js.
 */
export function textureUnits(material: Material, options?: TextureUnitsOptions): TextureUnits;

/** Handle of one surface effect. Setters only change uniforms (or built-in values that keep the program). */
export interface SurfaceEffectHandle<M extends Material = MeshStandardMaterial> {
  readonly material: M;
  readonly id: string;
  /** True when MeshPhysicalMaterial's built-in feature does the work instead of a hook. */
  readonly delegated: boolean;
  readonly uniforms: Record<string, IUniform>;
  readonly active: boolean;
  /** Remove the effect and restore the built-in values it changed. */
  remove(): boolean;
}

export interface FabricSheenOptions {
  /** Sheen colour. Default white. */
  color?: ColorRepresentation;
  /** Sheen roughness 0.07..1. Default 0.6. */
  roughness?: number;
  /** Default 1. */
  intensity?: number;
  /** Colour of Filament's wrapped cloth diffuse; needs a hook on both material types. Default none. */
  subsurface?: ColorRepresentation | null;
}

export interface FabricSheenHandle extends SurfaceEffectHandle {
  setColor(color: ColorRepresentation): this;
  setRoughness(roughness: number): this;
  setIntensity(intensity: number): this;
  /** Only when the handle was made with subsurface; throws otherwise. */
  setSubsurface(color: ColorRepresentation): this;
}

/**
 * Cloth sheen (Charlie distribution and Neubelt visibility, after Filament). MeshPhysicalMaterial uses its built-in
 * sheen; MeshStandardMaterial gets the same lobe through a hook.
 */
export function applyFabricSheen(material: MeshStandardMaterial, options?: FabricSheenOptions): FabricSheenHandle;

export interface TranslucencyOptions {
  /** Colour of the light that passes through. Default 0xff7755. */
  color?: ColorRepresentation;
  /** Default 1. */
  intensity?: number;
  /** 0 (paper thin) .. 1. Default 0.4. */
  thickness?: number;
  /** Sharpness of the forward glow. Default 8. */
  power?: number;
  /** Bends the glow along the normal. Default 0.25. */
  distortion?: number;
  /** Light past the terminator, 0..1. Default 0.4. */
  wrap?: number;
}

export interface TranslucencyHandle extends SurfaceEffectHandle {
  setColor(color: ColorRepresentation): this;
  setIntensity(intensity: number): this;
  setThickness(thickness: number): this;
  set(values: { power?: number; distortion?: number; wrap?: number }): this;
}

/** Translucency for thin or soft matter (leaves, wax, skin, paper): wrapped diffuse and back scatter per light. */
export function applyTranslucency(material: MeshStandardMaterial, options?: TranslucencyOptions): TranslucencyHandle;

export interface GlintOptions {
  color?: ColorRepresentation;
  /** Default 6. */
  intensity?: number;
  /** Grid cells per object unit. Default 300. */
  density?: number;
  /** Share of cells that hold a flake, 0..1. Default 0.2. */
  probability?: number;
  /** Spread of the flake slopes. Default 0.3. */
  roughness?: number;
  /** Width of one flake's highlight. Default 0.035. */
  sharpness?: number;
  /** Flake radius in cells, 0.02..0.3. Default 0.2. */
  size?: number;
}

export interface GlintHandle extends SurfaceEffectHandle {
  setColor(color: ColorRepresentation): this;
  setIntensity(intensity: number): this;
  set(values: { density?: number; probability?: number; roughness?: number; sharpness?: number; size?: number }): this;
}

/** Sparse mirror flakes (snow, sand, car paint, mica) that fade into their mean at a distance. */
export function applyGlint(material: MeshStandardMaterial, options?: GlintOptions): GlintHandle;

export interface IridescenceOptions {
  /** 0..1. Default 1. */
  intensity?: number;
  /** Index of refraction of the film. Default 1.3. */
  ior?: number;
  /** Film thickness in nanometres. Default 400. */
  thickness?: number;
}

export interface IridescenceHandle extends SurfaceEffectHandle {
  setIntensity(intensity: number): this;
  setIor(ior: number): this;
  setThickness(nanometres: number): this;
}

/**
 * Thin-film iridescence (Belcour and Barla 2017). MeshPhysicalMaterial uses its built-in iridescence;
 * MeshStandardMaterial gets the same model through a hook.
 */
export function applyIridescence(material: MeshStandardMaterial, options?: IridescenceOptions): IridescenceHandle;

/** The uniforms a lens shares for soft particles (lens.softUniforms). */
export interface SoftParticleUniforms {
  saltSoftDepth: IUniform<Texture | null>;
  saltSoftClip: IUniform<Vector2>;
  saltSoftPixel: IUniform<Vector2>;
}

export interface SoftParticleOptions {
  /** A lens with softUniforms; reading them turns on its late pass. */
  lens?: { readonly softUniforms: SoftParticleUniforms } | null;
  /** Your own scene depth instead of a lens. */
  depthTexture?: Texture | null;
  /** World units over which alpha fades in front of geometry. Default 0.5. */
  fadeDistance?: number;
  /** near and far for an own depthTexture. */
  camera?: { readonly near: number; readonly far: number } | null;
  width?: number;
  height?: number;
  /** An object to put on the soft layer now, like handle.attach(object). */
  object?: Object3D | null;
}

export interface SoftParticleHandle<M extends Material = Material> extends SurfaceEffectHandle<M> {
  /** The soft layer (30, lens.js SOFT_LAYER), drawn after the depth copy. */
  readonly layer: 30;
  setFadeDistance(distance: number): this;
  /**
   * Put an object, and each descendant that draws with this material, on the soft layer only.
   * remove() restores their layers.
   */
  attach(object: Object3D): this;
}

/**
 * Soft particles for any built-in material: alpha fades out where it meets opaque geometry. One texture unit.
 * Given a Mesh, Points or Sprite, the object also goes on the soft layer.
 */
export function applySoftParticle<M extends Material>(material: M, options?: SoftParticleOptions): SoftParticleHandle<M>;
export function applySoftParticle<M extends Material>(object: Object3D & { material: M }, options?: SoftParticleOptions): SoftParticleHandle<M>;
