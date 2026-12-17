import type { Color, ColorRepresentation, IUniform, Material, Object3D, Vector4 } from 'three';

export interface FoliageLightOptions {
  /** Leaf translucency 0..1. Default 0.4. */
  translucency?: number;
  /** Subsurface colour for light transmitted through foliage. Default greenish (0x9bc23a). */
  subsurface?: ColorRepresentation;
  /** Enable procedural wind animation on hooked materials. Default false (strength 0, the code stays compiled). */
  wind?: boolean;
  /** Wind displacement strength in world units at windHeight. Default 1. */
  windStrength?: number;
  /** Wind oscillation frequency in Hz. Default 0.8. */
  windFrequency?: number;
  /** Wind direction in radians around +Y, 0 = +X. Default 0. */
  windDirection?: number;
  /** Height in object units where the bend reaches full strength (anchor 'height'). Default 4. */
  windHeight?: number;
  /** Leaf flutter 0..1 on top of the sway. Default 0.15. */
  flutter?: number;
  /** Exponent of the forward transmission lobe 0.5..64. Default 6. */
  power?: number;
  /** Bend of the transmission lobe along the normal -1..1. Default 0.3. */
  distortion?: number;
  /** Diffuse wrap 0..1 (energy conserving). Default 0.5. */
  wrap?: number;
  /** Set side = DoubleSide on apply (restored on remove). Default true. */
  doubleSided?: boolean;
  /** Root anchor of the wind: object height or uv.y. Default 'height'. */
  anchor?: 'height' | 'uv';
}

export interface FoliageLightHandle {
  readonly material: Material;
  readonly id: string;
  readonly active: boolean;
  remove(): boolean;
}

export interface FoliageLightUniforms {
  saltFoliageA: IUniform<Vector4>;
  saltFoliageTint: IUniform<Color>;
  saltFoliageWind: IUniform<Vector4>;
  saltFoliageShape: IUniform<Vector4>;
  saltFoliageTime: IUniform<number>;
  [name: string]: IUniform;
}

export interface FoliageLight {
  /** Hook foliage lighting onto a material (translucency, wrap, double-sided, wind). */
  apply(material: Material, options?: { anchor?: 'height' | 'uv'; doubleSided?: boolean }): FoliageLightHandle;
  /** Number of materials currently hooked. */
  readonly activeCount: number;
  /** Update wind parameters on all hooked materials without recompiling. */
  setWind(strength: number, frequency?: number): this;
  /** Remove all hooks and free resources. */
  dispose(): void;
}

/** Foliage light: one set of shared uniforms for every hooked material. 0 texture units. */
export class FoliageLight {
  constructor(options?: FoliageLightOptions);
  readonly options: Required<FoliageLightOptions>;
  readonly uniforms: FoliageLightUniforms;
  readonly time: number;
  readonly disposed: boolean;
  readonly materials: Material[];
  setOptions(partial: FoliageLightOptions): this;
  /** Advance the wind clock (dt clamped to [0, 0.25] s). No allocation. */
  update(dt: number): this;
  remove(material: Material): boolean;
}

/** Hook id ('salt-skin' C1 stage, before the photoreal core). */
export const FOLIAGE_LIGHT_ID: string;
export const DITHER_LOD_ID: string;
export const FOLIAGE_ANCHOR_DEFINE: string;
export const FOLIAGE_LIGHT_DEFAULTS: Readonly<Required<Omit<FoliageLightOptions, 'subsurface'>> & { subsurface: number }>;
export const FOLIAGE_WIND_VERTEX: string;
export const FOLIAGE_WIND_PARS: string;
export const FOLIAGE_LIGHT_PARS: string;
/** GLSL of the dithered LOD crossfade: uniform saltLodFade and saltLodDither(). */
export const DITHER_LOD_GLSL: string;

/** Create a foliage lighting system that hooks translucency, subsurface scattering and wind onto materials. */
export function createFoliageLight(options?: FoliageLightOptions): FoliageLight;

/** Whether the pipeline treats a material as foliage (userData.saltFoliage, saltClass 'foliage' or a leaf name). */
export function isFoliageMaterial(material: Material, object?: Object3D | null): boolean;

export interface DitheredLodHandle {
  readonly material: Material;
  readonly id: string;
  readonly uniforms: { saltLodFade: IUniform<number> };
  readonly active: boolean;
  setFade(fade: number): boolean;
  remove(): boolean;
}

/** Dithered LOD crossfade: fade in [-1, 1], 0 opaque; +f on the incoming LOD, -f on the outgoing one. */
export function applyDitheredLod(material: Material, options?: { fade?: number }): DitheredLodHandle;
/** Uniform write; false when the material has no dithered LOD hook. */
export function setLodFade(material: Material, fade: number): boolean;
/** CPU mirror of the dither decision for pixel (x, y). */
export function lodDitherKeepsCPU(x: number, y: number, fade: number): boolean;

export interface FoliageLightSample {
  reflected: [number, number, number];
  transmitted: [number, number, number];
  total: [number, number, number];
  wrapped: number;
  lobe: number;
  diffuseTransmit: number;
  keep: number;
}

/** CPU mirror of the direct light terms (radiance per unit light colour). */
export function foliageLightCPU(input?: {
  normal?: number[]; view?: number[]; light?: number[]; lightColor?: number[]; albedo?: number[]; vis?: number;
  translucency?: number; subsurface?: ColorRepresentation; power?: number; distortion?: number; wrap?: number;
}): FoliageLightSample;
