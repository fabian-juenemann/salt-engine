import type { Color, DirectionalLight, Matrix4, ShaderMaterial, Texture, Vector3, WebGLRenderer } from 'three';
import type { AerialUniforms } from './aerial.js';

/** Texel sizes of the four images. */
export const SKY_LUT_SIZES: Readonly<{
  transmittance: readonly [256, 64];
  multiScattering: readonly [32, 33];
  skyView: readonly [192, 108];
  aerialPerspective: readonly [32, 64];
}>;

export interface SkyLUTOptions {
  /** Normalised sun direction. Default (0, 1, 0). */
  sunDirection?: Vector3 | readonly [number, number, number];
  /** Rayleigh scattering coefficient scale. Default 1. */
  rayleigh?: number;
  /** Mie scattering coefficient scale. Default 1. */
  mie?: number;
  /** Mie scattering directionality, -1..1. Default 0.8. */
  mieG?: number;
  /** Atmospheric turbidity. Default 2. */
  turbidity?: number;
  /** Ozone absorption scale. Default 1. */
  ozone?: number;
  /** Ground albedo for the multiple scattering bounce. Default 0.3. */
  groundAlbedo?: number;
  /** Viewer altitude in metres. Default 0. */
  altitude?: number;
  /** Sun illuminance scale of the radiance, SH9 and horizon ring. Default 10. */
  sunIntensity?: number;
  /** Angular radius of the solar disc in radians. Default 0.00465. */
  sunAngularRadius?: number;
  /** Solar disc strength, 0 hides it. Default 1. */
  sunDisc?: number;
  /** Largest solar disc radiance before exposure. Default 30000. */
  sunDiscCap?: number;
  /** Aerial perspective strength, 0 off. Default 1. */
  aerial?: number;
  /** Farthest aerial distance in kilometres. Default 32. */
  aerialDistance?: number;
  /** Metres per world unit. Default 1. */
  metersPerUnit?: number;
  /** Extra scale of world distances for the aerial lookup. Default 1. */
  distanceScale?: number;
  /** Sun turn in radians that redraws the images. Default 0.0005. */
  sunTolerance?: number;
  /** Sun turn in radians that recomputes SH9 and the horizon ring on the CPU (about 3 to 8 ms for a sun move; about 23 ms after an atmosphere change, see docs/sky-lut.md). Default 0.0087. */
  shTolerance?: number;
}

/** Defaults of createSkyLUT(). */
export const SKY_DEFAULTS: Readonly<Required<Omit<SkyLUTOptions, 'sunDirection'>>>;

export interface SkyLUTStats {
  transmittance: number; multiScattering: number; skyView: number; aerial: number;
  /** CPU model recomputations. */
  cpu: number; updates: number; skipped: number;
}

export interface SkyLUTReport {
  low: boolean;
  formats: Record<'transmittance' | 'multiScattering' | 'skyView' | 'aerialPerspective', 'R11G11B10F' | 'RGBA16F' | 'RGBA8'> | null;
  sizes: typeof SKY_LUT_SIZES;
  stats: SkyLUTStats;
  version: number;
  bytes: number;
  sunElevation: number;
}

/**
 * Physically based sky after Hillaire 2020 (own code): transmittance, multiple scattering, sky view and
 * aerial perspective images, dirty-flagged; a sky pass with a crisp solar disc; SH9 and the 16-bin
 * horizon ring of a CPU model of the same physics. R11G11B10F images use RGBFormat (ANGLE D3D11).
 */
export class SkyLUT {
  constructor(renderer?: WebGLRenderer | null, options?: SkyLUTOptions);
  readonly renderer: WebGLRenderer | null;
  /** Unit vector towards the sun, world space. Write it (or call setSun) and update(). */
  sunDirection: Vector3;
  rayleigh: number; mie: number; mieG: number; turbidity: number; ozone: number; groundAlbedo: number;
  altitude: number; sunIntensity: number; sunAngularRadius: number; sunDisc: number; sunDiscCap: number;
  aerial: number; aerialDistance: number; metersPerUnit: number; distanceScale: number;
  sunTolerance: number; shTolerance: number;
  /** True without EXT_color_buffer_float: 8-bit images with the SKY_LOW encoding. */
  readonly low: boolean;
  /** { SKY_LOW: 1 } on the 8-bit fallback, else {}. */
  readonly defines: Record<string, number>;
  /** Shared uniform objects of aerial.js: every reader sees the same values. */
  readonly aerialUniforms: AerialUniforms;
  readonly uniforms: Record<string, { value: unknown }>;
  readonly stats: SkyLUTStats;
  readonly disposed: boolean;
  readonly transmittanceLUT: Texture | null;
  /** Mean of the scattered light that arrives at a point. Columns run over the root of the sun height, rows over the root of the altitude. */
  readonly multiScatteringLUT: Texture | null;
  readonly skyViewLUT: Texture | null;
  /** GLSL ES 3.00 chunk with vec3 skyRadiance(vec3 dir), per unit sun illuminance (times skyViewer.y). Needs uniforms and defines. */
  readonly lookupGLSL: string;
  readonly aerialPerspectiveLUT: Texture | null;
  /** The sky pass material (far plane, depth test LEQUAL, no depth writes). */
  readonly skyMaterial: ShaderMaterial | null;
  readonly materials: ShaderMaterial[];
  /** SH9 of the sky (27 numbers, EnvLight layout) times sunIntensity. IndirectLight.follow(sky) reads it. */
  readonly sh9: Float32Array;
  /** 16-bin horizon ring (48 numbers) times sunIntensity, for createCloudLayer({horizonRing}). */
  readonly horizon: Float32Array;
  /** Sun colour at the viewer per unit illuminance. */
  readonly sunColor: Color;
  readonly sunVisible: boolean;
  /** Increases whenever sh9 or horizon change. */
  readonly version: number;
  readonly bytes: number;
  /** A direction, three numbers, or a DirectionalLight (position minus target). */
  setSun(source: Vector3 | readonly [number, number, number] | DirectionalLight, intensity?: number): this;
  /** Copy the sun colour and illuminance at the viewer into a DirectionalLight. */
  syncLight(light: DirectionalLight): this;
  /** Redraw what changed; no allocation and no draw when nothing did. True when something was recomputed. */
  update(force?: boolean): boolean;
  /** Draw the sky into the bound target where nothing wrote depth. Set renderer.autoClear false first. */
  /** False when there is nothing to draw (CPU-only or disposed). */
  renderSky(renderer: WebGLRenderer, invViewProj: Matrix4, eye: Vector3): boolean;
  /** CPU sky radiance towards a unit world direction, times sunIntensity, without the disc. */
  sample(dir: Vector3, out?: Color): Color;
  /** CPU aerial perspective over distance world units towards dir, as on the GPU. */
  aerialAt(distance: number, dir: Vector3): { transmittance: [number, number, number]; inscatter: [number, number, number] };
  report(): SkyLUTReport;
  dispose(): void;
}

/** Build the sky images for a renderer (null: CPU model only, for SH9 and the horizon ring). */
export function createSkyLUT(renderer?: WebGLRenderer | null, options?: SkyLUTOptions): SkyLUT;
/** CPU only: SH9 and the horizon ring of the sky for one sun, times sunIntensity. */
export function computeSkySH9(options?: SkyLUTOptions): { sh9: Float32Array; horizon: Float32Array };
export { AERIAL_GLSL } from './aerial.js';
