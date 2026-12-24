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
  /** Number of points, an integer from 0 to 250000. Defaults to 16000. With a `catalogue` this is the most room its stars and the `clusters` may take. */
  count?: number;
  /**
   * Optional stars with known places, at least one and at most `count`. They are copied and replace the
   * synthetic points. `clusters` then add their points behind them, as far as `count` leaves room.
   */
  catalogue?: {
    /** Local XYZ for each star, scaled so that 32767 is one disc radius. */
    position: Int16Array;
    /** Brightness, then colour for each star. Colour runs from 0 to 97 for cool and from 158 to 255 for hot stars. The values between belong to `clusters` and are refused. */
    light: Uint8Array;
  };
  /**
   * Optional knots in one star-forming region. Without a `catalogue` each reuses
   * available faint samples within 0.08 disc radii of its centre, in the supplied order.
   * The first populated knot defines the angular scale for the transition
   * between the diffuse stellar field and resolved points.
   * Coordinates and lengths use the disc's local frame and unit radius.
   */
  clusters?: readonly {
    /** Local XYZ, each component between -1 and 1. */
    centre: Vector3Like;
    /** Radius of the synthetic population, greater than 0 and at most 1. */
    radius: number;
    /** Maximum samples to reassign, or to add behind a `catalogue`, an integer from 1 to 250000. */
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
  /**
   * Share of the integration steps, from 0.5 to 1. Defaults to 1. Lower it while the view moves and raise it over
   * some frames at rest. In between, some pixels take all steps and the others half, so each pixel changes once.
   * A disc that takes 13 steps or fewer keeps all of them. Changing it compiles nothing.
   */
  stepShare: number;
  /** Supply a world position and a positive focal length in pixels. Opacity is clamped to [0, 1]. */
  sample(cameraPosition: Vector3Like, focalPixels: number, opacity?: number): void;
  dispose(): void;
}

export function buildStellarDisc(options: StellarDiscOptions): StellarDisc;
