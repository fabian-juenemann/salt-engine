import type { DataTexture } from 'three';

/** Built-in profiles: 'open' (open-water.js), 'storm' (storm-sea.js) and 'ocean' (water-plane.js). */
export type SlopeProfile = 'open' | 'storm' | 'ocean';

export interface SlopeMapOptions {
  /** Default 'ocean'. */
  profile?: SlopeProfile;
  /** Texels per side, a power of two from 16 to 1024. Default 256. */
  size?: number;
  /** Generator seed. The fraction is dropped. Default 1. */
  seed?: number;
}

/** One plane wave of a slope map. kx and kz are whole cycles per tile, which makes the map tile. */
export interface SlopeWave {
  kx: number;
  kz: number;
  phase: number;
  slope: [number, number];
  height: number;
}

export interface SlopeMapBake {
  /** RGBA8 texels: R and G are 0.5 + 0.5 * slope, B the second slope moment, A the height. */
  data: Uint8Array;
  size: number;
  profile: SlopeProfile;
  seed: number;
  waves: SlopeWave[];
  /** CPU time of the bake in milliseconds. */
  ms: number;
}

export interface SlopeMapStats {
  count: number;
  /** Texture bytes with the mip chain. */
  bytes: number;
  maps: { key: string; refs: number; bytes: number }[];
}

/** Names of the built-in profiles. */
export const SLOPE_PROFILES: readonly SlopeProfile[];

/** Bake the texels on the CPU without caching. Deterministic for equal settings. */
export function bakeSlopeMap(options?: SlopeMapOptions): SlopeMapBake;

/**
 * The shared, tileable, mipmapped slope texture for these settings. Built once and reference counted:
 * call releaseSlopeMap(texture) once for every call.
 */
export function slopeMap(options?: SlopeMapOptions): DataTexture;

/** Give one reference back. Disposes the texture with the last reference. False for a texture this module did not make. */
export function releaseSlopeMap(texture: DataTexture): boolean;

/** Live shared slope maps and their reference counts. */
export function slopeMapStats(): SlopeMapStats;
