import type {
  Color, ColorRepresentation, Material, Matrix4, MeshPhysicalMaterial, MeshPhysicalMaterialParameters, MeshStandardMaterial,
  Object3D, Quaternion, Texture, Vector3, Vector4, WebGLRenderer
} from 'three';

/** Hook id prefix of the photoreal core (the full id adds the variant after a colon). */
export const PHOTOREAL_CORE_ID: 'salt-photoreal-core';
/** claimUnits key of the one ARM sampler. */
export const ARM_UNIT_KEY: 'salt-arm';
/** claimUnits key of the shared decal atlas sampler. */
export const DECAL_UNIT_KEY: 'shared:saltDecalAtlas';
/** Largest parallax scale (UV units per unit of height). */
export const POM_MAX_SCALE: 0.12;
/** Largest parallax fade distance in metres; the search is skipped beyond it. */
export const POM_MAX_DISTANCE: 14;
export const POM_MIN_STEPS: 8;
export const POM_MAX_STEPS: 12;
export const POM_REFINE_STEPS: 2;
/** Range every LOD bias is clamped to. */
export const LOD_BIAS_RANGE: readonly [-2, 2];
export const DECAL_MIN_CAPACITY: 8;
export const DECAL_MAX_CAPACITY: 16;
/** Width of the decal normal-angle cutoff ramp, in cosine units. */
export const DECAL_CUTOFF_RAMP: 0.1;

export interface C1Stage {
  readonly stage: 'world-mask' | 'surfaceDetail' | 'tracks' | 'lightMaterials' | 'salt-skin' | 'photoreal core';
  /** Hook id prefixes of the stage. */
  readonly ids: readonly string[];
}
/** Canonical hook order: world-mask -> surfaceDetail -> tracks -> lightMaterials -> salt-skin -> photoreal core. */
export const C1_HOOK_ORDER: readonly C1Stage[];

export interface HookOrderCheck {
  ok: boolean;
  /** The hooks of the six stages, in the order they run. */
  order: { id: string; stage: C1Stage['stage'] }[];
  violations: string[];
}
/**
 * Check the hooks of a material against the C1 order (other hooks are ignored, and so are the weather grafts
 * 'salt-detail-rainfilm-*' and 'salt-detail-snow-*', which anchor after every chunk the core touches).
 */
export function checkHookOrder(material: Material): HookOrderCheck;

/** log2(internal / output), clamped to LOD_BIAS_RANGE: about -0.27 at a render scale of 0.83. */
export function lodBiasFor(internal: number, output: number): number;
/** Set the bias of every 'auto' material. Returns the clamped value. */
export function setAutoLodBias(value: number): number;
export function autoLodBias(): number;

/**
 * CPU mirror of the parallax search (tests and tools). height(u, v) returns the height in [0, 1] (1 = top) at an
 * absolute UV, view the tangent-space direction from the surface to the eye. Writes the UV offset into out.
 */
export function pomOffset(height: (u: number, v: number) => number, uv: readonly [number, number] | number[],
  view: readonly [number, number, number] | number[], scale: number, distance: number, maxDistance?: number,
  out?: number[]): number[];

export interface DecalWeightOptions { edge?: number; cutoff?: number; opacity?: number }
/** CPU mirror of the decal weight: local in the unit box ([-0.5, 0.5]), facing = cos(surface normal, box axis). */
export function decalWeight(local: readonly number[], facing: number, options?: DecalWeightOptions): number;

export interface PhotorealCoreOptions {
  /** The ARM texture (.r occlusion, .g roughness, .b metalness or height). Default userData.saltArmMap, else a map shared by aoMap/roughnessMap/metalnessMap. false: no ARM (decals and LOD bias only). */
  arm?: Texture | null | false;
  /** A number, or 'auto' to follow setAutoLodBias. Default userData.saltLodBias ?? 'auto'. */
  lodBias?: number | 'auto';
  /** Parallax occlusion mapping on a dielectric ARM material. Default userData.saltParallax === true. */
  parallax?: boolean;
  /** Clamped to [0, 0.12]. Default userData.saltParallaxScale ?? 0.04. */
  parallaxScale?: number;
  /** Fade-out distance in metres, clamped to [0.5, 14]. Default userData.saltParallaxMaxDistance ?? 14. */
  parallaxMaxDistance?: number;
  decals?: DecalSystem | null;
  /** 'uastc-ra' reads the normal from .r and .a. Default userData.saltNormalEncoding. */
  normalEncoding?: string;
  /** Throw when the material's existing hooks break the C1 order. Default true. */
  strictOrder?: boolean;
  /** Unit cap passed to claimUnits (above 16 throws a RangeError; the strict cap of 14 always holds in photoreal30). */
  cap?: number;
  scene?: Object3D | null;
  renderer?: WebGLRenderer | null;
}

export interface PhotorealCoreReport {
  arm: boolean;
  savedUnits: number;
  parallax: boolean;
  heightInB: boolean;
  zeroMetal: boolean;
  normalEncoding: 'uastc-ra' | 'rgb';
  lodBias: number;
  autoLodBias: boolean;
  decals: number;
  units: number;
  order: HookOrderCheck;
}

export interface PhotorealCore {
  readonly material: MeshStandardMaterial;
  /**
   * 'salt-photoreal-core:' plus the compiled variant, a{arm}p{parallax}h{height in .b}m{metal from .b}z{zero metal}
   * r{UASTC-RA}d{decal capacity}, for example 'salt-photoreal-core:a1p1h1m0z0r0d0'.
   */
  readonly id: string;
  readonly uniforms: Record<string, { value: unknown }>;
  readonly arm: Texture | null;
  /** True when parallax occlusion mapping is compiled in. */
  readonly parallax: boolean;
  readonly decals: DecalSystem | null;
  /** Maps the ARM detached minus its one sampler (2 on a metal ARM material, 1 on a zero-metal one). */
  readonly savedUnits: number;
  /** Predicted fragment texture units of the material now. */
  readonly units: number;
  readonly lodBias: number;
  readonly active: boolean;
  setLodBias(value: number | 'auto'): this;
  setParallax(options?: { scale?: number; maxDistance?: number }): this;
  /**
   * Reinstall with another decal system (null removes it). Returns the new handle. When the reinstall throws
   * (a refused unit claim, for example) this handle stays installed and live.
   */
  setDecals(system: DecalSystem | null): PhotorealCore;
  /** Move the core hook last again. */
  reorder(): this;
  report(): PhotorealCoreReport;
  /** Remove the hook, give the units back and restore aoMap, roughnessMap and metalnessMap. */
  dispose(): void;
}

/**
 * Install the photoreal core (ARM, normals, LOD bias, parallax, decals) as the last hook of a material. A
 * second call replaces the first; when it throws (bad option, C1 order, unit headroom), the prior core stays.
 */
export function applyPhotorealMaterial(material: MeshStandardMaterial, options?: PhotorealCoreOptions): PhotorealCore;
/** The ARM hook alone (parallax off unless asked). */
export function applyArmHook(material: MeshStandardMaterial, options?: PhotorealCoreOptions): PhotorealCore;
/** The core handle of a material, or null. */
export function photorealCore(material: Material): PhotorealCore | null;

export interface DecalSystemOptions {
  /** Slots, 8 to 16. Default 16. */
  capacity?: number;
  /** Shared atlas (sRGB colour, alpha = coverage). Default a 1x1 white texture. */
  atlas?: Texture | null;
  /** Edge fade width in box units, 0 to 0.5. Default 0.08. */
  edge?: number;
  /** Normal-angle cutoff as a cosine, -1 to 1. Default 0.3. */
  cutoff?: number;
}

export interface DecalOptions {
  position?: Vector3 | readonly number[];
  quaternion?: Quaternion | readonly number[];
  /** Box size in metres (X, Y across the projection, Z its depth). */
  size?: Vector3 | readonly number[] | number;
  /** [u, v, width, height] in the atlas. Default the whole atlas. */
  rect?: readonly number[];
  opacity?: number;
  color?: Color | readonly number[];
  /** Albedo blend, 0 to 1. Default 1. */
  albedo?: number;
  /** Target roughness. Default 0.5. */
  roughness?: number;
  /** Roughness blend, 0 to 1. Default 0. */
  roughnessBlend?: number;
  /** Normal flattening toward the box axis, 0 to 1. Default 0. */
  normal?: number;
}

/** Forward OBB decals: uniform arrays plus one shared atlas sampler, no extra pass. */
export class DecalSystem {
  constructor(options?: DecalSystemOptions);
  readonly capacity: number;
  readonly uniforms: {
    saltDecalAtlas: { value: Texture };
    /** 3 rows (vec4) per slot: world to unit-box transform. */
    saltDecalBox: { value: Float32Array };
    /** Atlas rectangle [u, v, w, h] per slot. */
    saltDecalRect: { value: Float32Array };
    /** [opacity, roughness, roughness blend, normal flattening] per slot. */
    saltDecalLook: { value: Float32Array };
    /** [r, g, b, albedo blend] per slot. */
    saltDecalTint: { value: Float32Array };
    saltDecalSet: { value: Vector4 };
  };
  readonly atlas: Texture;
  /** Slots the shader walks (highest active slot + 1). */
  readonly count: number;
  /** Active decals. */
  readonly active: number;
  readonly materials: Material[];
  setAtlas(texture: Texture): this;
  setEdge(edge: number): this;
  setCutoff(cutoff: number): this;
  /** Returns the slot, or -1 when full. */
  add(options?: DecalOptions): number;
  set(index: number, options?: DecalOptions): this;
  /** Move a slot to a box at position, quaternion and size. */
  setTransform(index: number, position?: Vector3 | readonly number[], quaternion?: Quaternion | readonly number[],
    size?: Vector3 | readonly number[] | number): this;
  /** Per-frame path, zero allocation: the unit box transformed by an affine world matrix. */
  setMatrix(index: number, matrix: Matrix4): this;
  /** setMatrix(index, object.matrixWorld). */
  setFromObject(index: number, object: Object3D): this;
  setOpacity(index: number, opacity: number): this;
  remove(index: number): this;
  clear(): this;
  /** Install on a receiver (userData.saltDecalReceiver !== false); null for a non-receiver. */
  apply(material: MeshStandardMaterial, options?: PhotorealCoreOptions): PhotorealCore | null;
  detach(material: Material): this;
  dispose(): void;
}
export function createDecals(options?: DecalSystemOptions): DecalSystem;

export interface ThinFilmOptions {
  /** Index of refraction of the thin film. Default 1.3. */
  ior?: number;
  /** Film thickness in nanometres. Default 400. */
  thickness?: number;
}

export interface PhotorealMaterialOptions extends MeshPhysicalMaterialParameters {
  /** Enable skin scattering on this material. Default false. */
  skin?: boolean;
  /** Enable cloth sheen model. Default false. */
  cloth?: boolean;
  /** Enable anisotropic hair highlight model. Default false. */
  hair?: boolean;
  /** Subsurface scattering tint colour, or null to disable. Default null. */
  subsurface?: ColorRepresentation | null;
  /** Thin-film iridescence options, or null to disable. Default null. */
  thinFilm?: ThinFilmOptions | null;
  arm?: Texture | null | false;
  lodBias?: number | 'auto';
  parallax?: boolean;
  parallaxScale?: number;
  parallaxMaxDistance?: number;
  decals?: DecalSystem | null;
  normalEncoding?: string;
}

export interface PhotorealMaterial extends MeshPhysicalMaterial {
  /** Ids of the hooks currently active on this material, in hook order. */
  readonly hooks: string[];
  /** The live photoreal core (follows setDecals and later applyPhotorealMaterial calls); null once disposed. */
  readonly core: PhotorealCore | null;
  dispose(): void;
}

export function createPhotorealMaterial(options?: PhotorealMaterialOptions): PhotorealMaterial;
