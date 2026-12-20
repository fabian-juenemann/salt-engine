import type { BoxGeometry, BufferGeometry, Group, Mesh, Points, ShaderMaterial, Vector3Like } from 'three';

export interface StellarDiscOptions {
  /**
   * Square RGBA8 atlas in the local XY plane. The channels store square roots of
   * old and young stellar light, linear extinction and linear emission in that order.
   * The texture uses the supplied array directly.
   */
  pixels: Uint8Array;
  /** Atlas side in texels, an integer from 4 to 4096. */
  size: number;
  /** Safe integer used to place the stellar associations. Defaults to 1. */
  seed?: number;
  /** Disc height in local radii, from 0.005 to 0.3. */
  height?: number;
  /** Signed warp coefficient with a maximum magnitude of 0.25. */
  bend?: number;
  /** Central light multiplier from 0 to 4. */
  bulge?: number;
  /** Linear RGB multipliers for the older population. Each channel ranges from 0 to 3. */
  tint?: readonly [number, number, number] | Float32Array | Float64Array;
  /** Number of synthetic points, an integer from 0 to 250000. */
  count?: number;
  /**
   * Optional knots in one star-forming region. Each reuses available faint
   * samples within 0.08 disc radii of its centre, in the supplied order.
   * The first populated knot defines the angular scale for the transition
   * between the diffuse stellar field and resolved points.
   * Coordinates and lengths use the disc's local frame and unit radius.
   */
  clusters?: readonly {
    /** Local XYZ, each component between -1 and 1. */
    centre: Vector3Like;
    /** Radius of the synthetic population, greater than 0 and at most 1. */
    radius: number;
    /** Maximum samples to reassign, an integer from 1 to 250000. */
    count: number;
    /** Brightness coefficient of the leading sample, greater than 0 and at most 1. */
    peak: number;
    /** Optional local offset along which the group extends. */
    extension?: Vector3Like;
  }[];
  /** Maximum integration budget, an integer from 12 to 42. */
  samples?: number;
}

export interface StellarDisc {
  /** Unit radius in the XY plane with thickness along Z. */
  readonly root: Group;
  readonly volume: Mesh<BoxGeometry, ShaderMaterial>;
  readonly stars: Points<BufferGeometry, ShaderMaterial>;
  /** Base atlas storage excluding mip levels. */
  readonly atlasBytes: number;
  /** Storage for the packed point attributes. */
  readonly pointBytes: number;
  /** Supply a world position and a positive focal length in pixels. Opacity is clamped to [0, 1]. */
  sample(cameraPosition: Vector3Like, focalPixels: number, opacity?: number): void;
  dispose(): void;
}

export function buildStellarDisc(options: StellarDiscOptions): StellarDisc;
