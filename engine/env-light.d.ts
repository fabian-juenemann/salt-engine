import type { Color, DataTexture, Texture, Vector3, WebGLRenderer } from 'three';

/** Order-2 (l=0..2) spherical harmonic radiance projections, 9 x RGB = 27 floats, Three's SphericalHarmonics3 order. */
export type SH9 = Float32Array;

/** Decoded Radiance image: linear RGBA floats, rows top-first. */
export interface DecodedHDR {
  data: Float32Array;
  width: number;
  height: number;
}

/**
 * The brightest compact emitter of an equirectangular image and whether it is a sun. Directions
 * follow Three's equirectUv convention (y up, u = atan(z, x) / 2pi + 0.5).
 */
export interface SunInfo {
  /** Unit vector toward the emitter (excess-weighted centroid of the disc cap). */
  direction: [number, number, number];
  /** Irradiance divided by its luminance: color * intensity is the RGB normal irradiance. */
  color: [number, number, number];
  /** Luminance of the normal irradiance of the disc excess over the background. */
  intensity: number;
  /** RGB normal irradiance of the disc excess. */
  irradiance: [number, number, number];
  /** Per-channel median radiance of the background annulus. */
  background: [number, number, number];
  /** True when the emitter is a sun (compact, dominant, a real share of the flux, not below -1 degree). */
  visible: boolean;
  /** Peak pixel luminance. */
  peak: number;
  /** Peak luminance over background luminance. */
  dominance: number;
  /** Disc luminous irradiance over the luminous flux of the whole sphere. */
  share: number;
  /** Solid angle (sr) of disc pixels at or above half the peak luminance. */
  coreSolidAngle: number;
  /** Elevation of direction in degrees. */
  elevation: number;
  /** Disc cap radius in degrees. */
  radius: number;
  /** Fixed-point passes used (at most 8). */
  iterations: number;
}

export interface ExtractSunOptions {
  /** Disc cap radius in degrees. Default 2.5. */
  sunRadius?: number;
  /** Background annulus [inner, outer] in degrees. Default [4, 8]. */
  background?: [number, number];
  /** Floats per pixel. Default 4. */
  stride?: number;
  /** Smallest half-maximum core of a sun in sr. Default 2e-5. */
  coreMin?: number;
  /** Largest half-maximum core of a sun in sr. Default 4e-4. */
  coreMax?: number;
  /** Smallest peak over background ratio of a sun. Default 600. */
  minDominance?: number;
  /** Smallest share of the sphere's luminous flux of a sun. Default 0.012. */
  minShare?: number;
}

export interface HorizonRingOptions {
  /** Azimuth bins (8 to 16 for O-02). Default 16. */
  bins?: number;
  /** Lower elevation in degrees. Default 0. */
  minElevation?: number;
  /** Upper elevation in degrees. Default 12. */
  maxElevation?: number;
  stride?: number;
}

/** Everything the CPU stages produce for one HDR file. */
export interface HDRAnalysis {
  width: number;
  height: number;
  /** Sun-free RGBA half floats, rows bottom-first (upload with flipY false). */
  half: Uint16Array;
  /** SH9 of the sun-free image. */
  sh9: SH9;
  /** Horizon ring of the sun-free image, bins * 3 floats of mean linear radiance. */
  horizon: Float32Array;
  sun: SunInfo;
  /** Pixels clamped by removeSun (0 when no sun is visible). */
  removed: number;
  /** Stage times in ms and the thread they ran on. */
  timing: { decode: number; sun: number; sh9: number; pack: number; total: number; thread?: 'worker' | 'main' };
}

/** Decode a Radiance RGBE file into linear RGBA floats, rows top-first. */
export function decodeRGBE(buffer: ArrayBuffer | Uint8Array): DecodedHDR;

/** SH9 radiance projections of equirectangular float data (rows top-first). */
export function computeSH9(data: ArrayLike<number>, width: number, height: number, options?: { stride?: number }): SH9;

/** Find the brightest compact emitter and decide whether it is a sun. */
export function extractSun(data: ArrayLike<number>, width: number, height: number, options?: ExtractSunOptions): SunInfo;

/** Clamp the disc cap of an extracted emitter to its background in place. Returns the changed pixel count. */
export function removeSun(data: Float32Array, width: number, height: number, sun: SunInfo, options?: { stride?: number }): number;

/** Mean radiance per azimuth bin between two elevations (O-02 horizon matching). */
export function horizonRing(data: ArrayLike<number>, width: number, height: number, options?: HorizonRingOptions): Float32Array;

/** Top-first RGBA floats to bottom-first RGBA half floats, clamped to [0, 65504]. */
export function toHalfRGBA(data: ArrayLike<number>, width: number, height: number, options?: { stride?: number }): Uint16Array;

/** All CPU stages on the calling thread. */
export function analyzeHDR(buffer: ArrayBuffer | Uint8Array, options?: { sun?: ExtractSunOptions; horizon?: HorizonRingOptions }): HDRAnalysis;

/**
 * All CPU stages on an inline Blob worker (the buffer and the result arrays are transferred), or
 * on the calling thread when Worker is missing or worker is false.
 */
export function analyzeEnvironment(
  buffer: ArrayBuffer | Uint8Array,
  options?: { worker?: boolean; sun?: ExtractSunOptions; horizon?: HorizonRingOptions; signal?: AbortSignal | null }
): Promise<HDRAnalysis>;

/** Source text of the inline worker. */
export function envWorkerSource(): string;

/**
 * HDR environment light: off-main-thread analysis, a sun-free half-float equirect and its PMREM,
 * SH9, the horizon ring and the extracted sun. A visible sun is removed from the PMREM, sh9 and
 * horizon so it is lit once, by the directional light.
 */
export class EnvLight {
  constructor(options: { renderer: WebGLRenderer });

  /** PMREM of the sun-free environment, or null before load(). */
  readonly texture: Texture | null;
  /** Sun-free half-float equirect (draw the solar disc analytically), or null before load(). */
  readonly equirect: DataTexture | null;
  /** SH9 of the sun-free environment, or null before load(). */
  readonly sh9: SH9 | null;
  /** Horizon ring (16 bins * RGB by default), or null before load(). */
  readonly horizon: Float32Array | null;
  /** Full extraction result, or null before load(). */
  readonly sun: SunInfo | null;
  /** Direction of the brightest emitter (the sun when sunVisible). */
  readonly sunDirection: Vector3;
  /** Luminance-normalised sun colour (color * intensity is the RGB irradiance). */
  readonly sunColor: Color;
  /** Luminous normal irradiance of a visible sun in environment units; 0 without a sun. */
  readonly sunIntensity: number;
  /** True when the brightest emitter is a sun. */
  readonly sunVisible: boolean;
  /** Stage times of the last load. */
  readonly timing: HDRAnalysis['timing'] | null;
  /** True after dispose(). */
  readonly disposed: boolean;

  /**
   * Fetch (or take) a Radiance .hdr and analyse it off the main thread (worker defaults to true).
   * A newer load() or dispose() aborts the fetch, terminates the worker and drops the stale result.
   * Returns this instance.
   */
  load(
    source: string | URL | ArrayBuffer | Uint8Array,
    options?: { worker?: boolean; sun?: ExtractSunOptions; horizon?: HorizonRingOptions; mipmaps?: boolean; keepEquirect?: boolean }
  ): Promise<EnvLight>;

  /** Release the PMREM render target, the equirect and the PMREM generator; abort a running load. */
  dispose(): void;
}
