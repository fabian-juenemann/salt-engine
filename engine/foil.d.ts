import type { DataTexture } from 'three';

export interface FoilMapOptions {
  /** Texels per side, a power of two from 32 to 1024. Default 512. */
  size?: number;
  /** Generator seed. The fraction is dropped. Default 1. */
  seed?: number;
}

export interface FoilMapBake {
  /** RGBA8 texels: R and G are 0.5 + 0.5 * slope, B the squared slope, A the height. */
  data: Uint8Array;
  size: number;
  seed: number;
  /** CPU time of the bake in milliseconds. */
  ms: number;
}

/** Root mean square of the slope that a foil map stores. Multiply it in the shader by the depth of the creases. */
export const FOIL_SLOPE: number;

/** Bake the texels on the CPU without caching. The same settings always give the same map. */
export function bakeFoilMap(options?: FoilMapOptions): FoilMapBake;

/** The shared, tileable, mipmapped foil texture. Call releaseFoilMap(texture) once for every call. */
export function foilMap(options?: FoilMapOptions): DataTexture;

/**
 * The same as a generator that stops after a millisecond or so of work, so that a page can keep drawing. The value of its
 * last step is the texture. One that is not run to its end holds nothing and needs no release.
 */
export function foilMapSteps(options?: FoilMapOptions): Generator<undefined, DataTexture, unknown>;

/** Give one reference back. The last one disposes the texture. False for a texture this module did not make. */
export function releaseFoilMap(texture: DataTexture): boolean;

/** Share of a footprint covered by lines of `width` on every multiple of `period`. All values in one unit. */
export function lineShare(x: number, period: number, width: number, footprint: number): number;

/** GLSL functions saltFoil() and saltLines() for a fragment shader. */
export const FOIL_GLSL: string;
