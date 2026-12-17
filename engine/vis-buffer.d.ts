import type { Camera, Material, ShaderMaterial, Texture, Vector3, Vector4, WebGLRenderer, WebGLRenderTarget } from 'three';
import type { ClaimUnitsOptions } from './material-hooks.js';
import type { Prepass } from './prepass.js';
import type { DepthPyramid } from './depth-pyramid.js';
import type { SunShadows } from './sun-shadows.js';

export interface VisBufferOptions {
  /** Prepass with its normal image (required). */
  prepass: Prepass;
  /** Depth pyramid of that prepass (required). Built with the normal image, its level 0 normal is used. */
  pyramid: DepthPyramid;
  /** Sun shadows sampled into G. null: G holds contact, capsule-free, cloud terms only. */
  shadows?: SunShadows | null;
  /** LensPass whose pyramidActive is set while attached. */
  lens?: { pyramidActive: boolean } | null;
  /** GTAO radius in metres. Default 1. */
  radius?: number;
  /** Share of the radius over which samples fade out. Default 0.6. */
  falloff?: number;
  /** GTAO slices, 1 or 2. Default 2. */
  slices?: number;
  /** GTAO steps per side, 1 to 8. Default 3. */
  steps?: number;
  /** Strength of AO on indirect diffuse, 0 to 1. Default 1. */
  aoStrength?: number;
  /** Contact shadow ray length in metres. Default 0.35. */
  contactLength?: number;
  /** Assumed thickness of a contact occluder in metres. Default 0.25. */
  contactThickness?: number;
  /** Contact shadow steps, 1 to 8. Default 3. */
  contactSteps?: number;
  /** Contact shadow strength, 0 to 1. Default 1. */
  contactStrength?: number;
  /** Strength of specular occlusion, 0 to 1. Default 1. */
  specularStrength?: number;
  /** Strength of G on the sun's direct light, 0 to 1. Default 1. */
  shadowStrength?: number;
  /** Bilateral resolve to full resolution. Default true. */
  resolve?: boolean;
}

export type VisQuality = 'high' | 'medium' | 'low';

export const VIS_DEFAULTS: Readonly<Required<Omit<VisBufferOptions, 'prepass' | 'pyramid' | 'shadows' | 'lens'>>>;
export const VIS_QUALITY: Readonly<Record<VisQuality, Readonly<{
  slices: number; steps: number; contactSteps: number; blocker: number; filter: number; resolve: boolean;
}>>>;
/** Reader helpers: saltVisBentOf(texel), saltVisMultiBounce(ao, albedo), saltVisSpecular(NoV, ao, rough, bent, R). */
export const VIS_GLSL: string;

export interface VisMaterialHandle {
  readonly material: Material;
  readonly id: string;
  readonly active: boolean;
  remove(): boolean;
}

export interface VisCloudOptions {
  /** uv = world xz * scale + offset. Default 1 / 4000. */
  scale?: number;
  offset?: [number, number];
  /** Cloud deck altitude in metres. Default 1500. */
  altitude?: number;
  /** 0 to 1. Default 1. */
  strength?: number;
}

export interface VisBufferReport {
  enabled: boolean; quality: VisQuality; resolve: boolean; frames: number;
  width: number; height: number; viewWidth: number; viewHeight: number;
  half: [number, number]; materials: number; bytes: number; pyramidActive: boolean | null;
}

/**
 * Half-resolution RGBA8 visibility buffer. R: GTAO visibility, G: sun visibility (shadows, contact, capsules,
 * cloud), BA: hemi-octahedral bent normal (view space). Materials read it with 1 texture unit.
 */
export class VisBuffer {
  constructor(renderer: WebGLRenderer, options: VisBufferOptions);
  readonly renderer: WebGLRenderer;
  readonly prepass: Prepass;
  readonly pyramid: DepthPyramid;
  readonly shadows: SunShadows | null;
  /** Resolved options (defaults merged). */
  readonly options: Readonly<Omit<VisBufferOptions, 'prepass' | 'pyramid' | 'shadows' | 'lens'>>;
  enabled: boolean;
  readonly quality: VisQuality;
  readonly resolveEnabled: boolean;
  /** Raw half-resolution pass, blurred half-resolution buffer (separable: horizontal, then vertical), full-resolution resolve. */
  readonly raw: WebGLRenderTarget;
  readonly half: WebGLRenderTarget;
  readonly full: WebGLRenderTarget;
  /** The texture materials read: the resolve, or the half buffer while the resolve is off. */
  readonly texture: Texture;
  readonly halfTexture: Texture;
  readonly materials: readonly ShaderMaterial[];
  /** Unit direction towards the sun, world space. Follows shadows.direction until setSun() is called. */
  readonly sun: Vector3;
  /** (active / allocated x, y, active width, height) for SV_SIZE and SV_CLAMP. */
  readonly saltView: Vector4;
  readonly uniforms: Record<string, { value: unknown }>;
  readonly materialUniforms: Record<string, { value: unknown }>;
  readonly width: number;
  readonly height: number;
  readonly view: { readonly x: number; readonly y: number };
  readonly frames: number;
  readonly bytes: number;
  readonly applied: Material[];
  readonly disposed: boolean;
  attach(lens: { pyramidActive: boolean }): this;
  detach(): this;
  resize(width: number, height: number): this;
  /** Lower left subrect of the full-resolution frame. No allocation, no compile. */
  setView(width: number, height: number): this;
  /** Quality ladder rung. Uniform writes only. */
  setQuality(quality: VisQuality): this;
  /** Keep this sun direction; null follows shadows.direction again. */
  setSun(direction: Vector3 | null): this;
  setCloud(texture: Texture | null, options?: VisCloudOptions): this;
  setContact(on: boolean): this;
  /** Hook an opaque MeshStandardMaterial or MeshPhysicalMaterial (1 unit under the cap). */
  apply(material: Material, options?: ClaimUnitsOptions): VisMaterialHandle;
  /** Readers see visibility 1 (planar reflections, cube captures). */
  suspend(): this;
  resume(): this;
  /** Draw the buffer after the prepass and the pyramid update. False while disabled. */
  render(camera: Camera): boolean;
  report(): VisBufferReport;
  dispose(): void;
}

export function createVisBuffer(renderer: WebGLRenderer, options: VisBufferOptions): VisBuffer;
