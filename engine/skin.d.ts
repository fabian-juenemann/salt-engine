import type {BufferAttribute,BufferGeometry,Mesh,MeshStandardMaterial,Vector3} from 'three';

/** Values in [0,1] in coverage, thinness, diffuse wrap, dielectric response order. */
export type SkinChannels = readonly [number,number,number,number];
/** The bind-space position object is reused between callback calls. */
export type SkinMask = Uint8Array | ((position: Vector3, index: number) => number | SkinChannels);
export interface SkinLightingOptions {
  /** Supply a mask here or first call setSkinMask on the shared geometry. */
  mask?: SkinMask;
  /** A value of zero switches to the original material. */
  amount?: number;
}
export interface SkinLighting {
  /** null until compilation. false when a prior shader hook removed a required anchor. */
  readonly applied: boolean | null;
  amount: number;
  dispose(): void;
}
/** Installs one geometry-owned normalized Uint8 RGBA attribute. */
export function setSkinMask(geometry: BufferGeometry, mask: SkinMask): BufferAttribute;
/** Returns null for incompatible material, shader revision, or missing mask. */
export function skinLighting(mesh: Mesh, options?: SkinLightingOptions): SkinLighting | null;

export interface SkinHookOptions {
  /** 0..1. Changing it later costs no shader compile. Default 1. */
  amount?: number;
  /**
   * GLSL vec4 expression for coverage, thinness, diffuse wrap and dielectric response, evaluated per fragment.
   * Default: the saltSkin vertex attribute of setSkinMask.
   */
  coverage?: string | null;
  /** GLSL that runs for every direct light. `directLight`, `geometryNormal`, `geometryViewDir` and `reflectedLight` are in scope. */
  direct?: string;
  /** GLSL declarations for `direct`. */
  pars?: string;
  /** Gate scatter and dielectric by per-vertex aSaltActorClass < 0.5 so non-skin parts get zero SSS. */
  classAttribute?: boolean;
}
export interface SkinHook {
  readonly active: boolean;
  amount: number;
  remove(): boolean;
}
/**
 * Shadow-respecting skin scattering as a material hook, for skinned, instanced and morphed meshes. Composes with every
 * other hookMaterial effect. Returns null when the Three.js revision has a different lighting chunk.
 */
export function hookSkin(material: MeshStandardMaterial, options?: SkinHookOptions): SkinHook | null;
