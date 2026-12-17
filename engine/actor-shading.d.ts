import type { Material, Object3D, Vector4 } from 'three';

/** Hook id of the actor shading (C1 stage salt-skin, before the photoreal core). */
export const ACTOR_SHADING_ID: 'salt-skin-actor-v1';
/** material.defines key carrying the variant into the program cache key (0..4 a class, 5 auto); removed on remove. */
export const ACTOR_VARIANT_DEFINE: 'SALT_ACTOR_VARIANT';
/** Per-vertex class values of aSaltActorClass. */
export const ACTOR_CLASS_ID: Readonly<{ skin: 0; eye: 1; tongue: 2; cloth: 3; hair: 4 }>;
/** Name of the per-vertex class attribute (Uint8, itemSize 1). */
export const ACTOR_CLASS_ATTRIBUTE: 'aSaltActorClass';
export const ACTOR_CLASSES: readonly ActorClass[];
export const ACTOR_SHADING_DEFAULTS: Readonly<Required<ActorShadingOptions>>;
/** Kajiya-Kay lobe exponents and tangent shifts of the hair class. */
export const ACTOR_HAIR_LOBES: Readonly<{ primary: number; secondary: number; primaryShift: number; secondaryShift: number }>;
/** Lens and glass material names: never classified as hair, never alpha-hashed. */
export const GLASS_NAME: RegExp;
/** GLSL of the hook (fragment pars, surface edits before emissivemap_fragment, F0 after lights_physical_fragment). */
export const ACTOR_SHADING_PARS: string;
export const ACTOR_SHADING_SURFACE: string;
export const ACTOR_SHADING_F0: string;

/**
 * 'skin' | 'eye' | 'tongue' (tongue and teeth) | 'cloth' | 'hair' shade one class; 'auto' selects the class per
 * fragment from aSaltActorClass (one program); 'generic' means no actor shading.
 */
export type ActorClass = 'skin' | 'hair' | 'eye' | 'tongue' | 'cloth' | 'generic' | 'auto';
export type ActorShadedClass = 'skin' | 'hair' | 'eye' | 'tongue' | 'cloth' | 'auto';

export interface ActorShadingOptions {
  /** Skin terminator bleed (pre-integrated wrap), 0..1. Default 1. */
  skinScatter?: number;
  /** Grazing-angle iris darkening of the wet cornea. Default true. */
  eyeRefraction?: boolean;
  /** Kajiya-Kay hair highlight strength, 0..4. Default 1. */
  hairAnisotropy?: number;
  /** Charlie sheen strength on cloth, 0..1. Default 0.6. */
  clothSheen?: number;
  /** Weight of the broad skin oil lobe, 0..1. Default 0.15. */
  oilWeight?: number;
  /** Roughness scale of the oil lobe, 1..4. Default 1.6. */
  oilRoughness?: number;
  /** Mouth cavity darkening, 0..1. Default 0.35. */
  cavity?: number;
  /** Upper-lid occlusion of the eye, 0..1. Default 0.3. */
  lidOcclusion?: number;
  /** Convert BLEND hair to alpha hash on apply. Default true. */
  hairAlphaHash?: boolean;
  /** 'auto' uses the per-vertex aSaltActorClass attribute (else the name rules). Default true. */
  classAttribute?: boolean;
}

export class ActorShading {
  constructor(options?: ActorShadingOptions);
  readonly options: Required<ActorShadingOptions>;
  readonly uniforms: { saltActorA: { value: Vector4 }; saltActorB: { value: Vector4 } };
  readonly disposed: boolean;
  /**
   * Hook a MeshStandardMaterial or MeshPhysicalMaterial as one class. Returns true when hooked; 'generic' (or 'auto'
   * without attribute and without a name match) returns false. Idempotent per (material, class); another class
   * re-hooks in place. Throws when a later C1 stage (the photoreal core) is already on the material.
   */
  apply(material: Material, actorClass?: ActorClass, object?: Object3D | null): boolean;
  /** Remove the hook and restore converted hair flags. */
  remove(material: Material): boolean;
  /** Live option change (uniform writes, no allocation). */
  setOptions(partial: ActorShadingOptions): this;
  variantOf(material: Material): ActorShadedClass | null;
  /** Number of materials with active shading hooks. */
  readonly activeCount: number;
  readonly materials: Material[];
  dispose(): void;
}

export function createActorShading(options?: ActorShadingOptions): ActorShading;
/** True for hair drawn with BLEND (transparent and not alpha-hashed). Glass and eyes never count. */
export function isBlendHair(material: Material, object?: Object3D | null): boolean;
/**
 * userData.saltActorClass first, then 'auto' for a mesh with aSaltActorClass, then 'hair' for BLEND hair on a
 * static mesh (isBlendHair), else name rules on SkinnedMesh only, else null.
 */
export function actorClassOf(material: Material | null | undefined, object?: Object3D | null): ActorClass | null;
/** transparent and not alpha-hashed: becomes alphaHash, depthWrite, alphaTest 0. Returns true when changed. */
export function convertBlendHair(material: Material): boolean;
export function setHairAlphaHash(material: Material, on: boolean): boolean;
export interface ApplyActorResult {
  shading: ActorShading;
  materials: number;
  hair: number;
  classes: { skin: number; eye: number; tongue: number; cloth: number; hair: number; auto: number };
}
export function applyActor(root: Object3D, optionsOrShading?: ActorShadingOptions | ActorShading): ApplyActorResult;

/** "rle1:<base64>" of (class byte, LEB128 run length) pairs. */
export function encodeActorClasses(classes: Uint8Array): string;
export function decodeActorClasses(text: string): Uint8Array;
export interface ActorClassPrimitive { mesh: string | number; primitive: number; material: string; vertices: number; classes: string }
export interface ActorClassEntry {
  file?: string;
  hasEyes?: boolean;
  hasTongue?: boolean;
  totals?: Record<string, number>;
  meshes: ActorClassPrimitive[];
}
export interface ActorClassManifest { version: 1; generator?: string; classes: Record<string, number>; actors: Record<string, ActorClassEntry> }
/** Attach manifest classes to the meshes under root. Returns the number of meshes attached. */
export function attachActorClasses(root: Object3D, actorEntry: ActorClassEntry): number;

export interface ActorShadingCPUInput {
  actorClass?: Exclude<ActorShadedClass, 'auto'>;
  normal: number[];
  view: number[];
  light: number[];
  tangent?: number[];
  lightColor?: number[];
  albedo?: number[];
  roughness?: number;
  lightVisibility?: number;
  ao?: number;
  nv?: number | null;
  up?: number[];
  options?: ActorShadingOptions;
}
/** CPU mirror of one direct light on one class. */
export function actorShadingCPU(input: ActorShadingCPUInput): { diffuse: number[]; specular: number[] };
