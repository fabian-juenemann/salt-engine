import type { Material, Object3D, SphericalHarmonics3, Vector3, WebGLRenderer } from 'three';

export type IndirectSource = 'sh9' | 'probe' | 'lightmap';
export const INDIRECT_SOURCES: readonly IndirectSource[];

/** 27 numbers in Three's SphericalHarmonics3 order, 9 vectors, or a SphericalHarmonics3. */
export type SH9Input = ArrayLike<number> | readonly { x: number; y: number; z: number }[] | SphericalHarmonics3;

export interface IndirectProbe {
  sh9: SH9Input;
  min: [number, number, number] | Vector3;
  max: [number, number, number] | Vector3;
  /** Metres outside the box over which the probe fades into the sh9 source. Default 1. */
  blend?: number;
}

export interface IndirectOptions {
  /** Default 'sh9'. */
  source?: IndirectSource;
  /** SH9 of the sh9 source. */
  sh9?: SH9Input | null;
  /** Object with an sh9 getter to follow (EnvLight). */
  env?: { readonly sh9: SH9Input | null } | null;
  /** Irradiance scale. Default 1. */
  intensity?: number;
  /** Blend from the shading normal to the vis-buffer bent normal, 0 to 1. Default 1. */
  bent?: number;
  probe?: IndirectProbe | null;
}

export interface IndirectHandle {
  readonly material: Material;
  readonly id: string;
  readonly active: boolean;
  remove(): boolean;
}

/** One diffuse indirect source per hooked material: SH9, a box probe or the lightmap. 0 texture units. */
export class IndirectLight {
  constructor(renderer?: WebGLRenderer | null, options?: IndirectOptions);
  readonly renderer: WebGLRenderer | null;
  readonly source: IndirectSource;
  readonly sh9: readonly Vector3[];
  intensity: number;
  /** Bent-normal weight, clamped to 0..1. */
  bent: number;
  readonly uniforms: Record<string, { value: unknown }>;
  readonly applied: Material[];
  readonly disposed: boolean;
  /** null clears the coefficients (no sh9 irradiance). */
  setSH9(values: SH9Input | null): this;
  follow(env: { readonly sh9: SH9Input | null }): this;
  /** Copy the followed coefficients again. */
  update(): this;
  setProbe(probe: IndirectProbe): this;
  /** Uniform write, never a recompile. */
  setSource(source: IndirectSource): this;
  apply(material: Material): IndirectHandle;
  /** Hemisphere, ambient and light-probe intensities go to 0 until release() or dispose(). Returns how many. */
  exclusive(scene: Object3D): number;
  release(): this;
  static ambientSources(scene: Object3D | null): { hemisphere: number; ambient: number; probes: number; environment: boolean };
  dispose(): void;
}

export function createIndirectLight(renderer?: WebGLRenderer | null, options?: IndirectOptions): IndirectLight;
