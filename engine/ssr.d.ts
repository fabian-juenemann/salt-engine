import type { Camera, Material, Matrix4, ShaderMaterial, Texture, Vector4, WebGLRenderer, WebGLRenderTarget } from 'three';
import type { ClaimUnitsOptions } from './material-hooks.js';
import type { Prepass } from './prepass.js';
import type { DepthPyramid } from './depth-pyramid.js';

export type SSRQualityName = 'high' | 'medium' | 'off';

export interface SSRQualityRung {
  /** Surfaces rougher than this read probes only (confidence 0). */
  readonly roughnessCutoff: number;
  /** Hi-Z march steps per ray (at most SSR_MAX_STEPS). */
  readonly maxSteps: number;
  /** false: no draws, materials read confidence 0. */
  readonly enabled: boolean;
}

export interface SSRTuning {
  /** Minimum thickness of a depth sample in metres. Default 0.1. */
  thickness?: number;
  /** Maximum thickness in metres. Default 0.3. */
  thicknessMax?: number;
  /** Thickness added per metre of depth. Default 0.004. */
  thicknessScale?: number;
  /** Longest ray in metres (view space). Default 60. */
  maxDistance?: number;
  /** Screen-edge fade width, share of the screen. Default 0.1. */
  fade?: number;
  /** History weight of the temporal accumulation. Default 0.9. */
  history?: number;
  /** Variance clip width in standard deviations. Default 1.25. */
  gamma?: number;
  /** History loss per half texel of motion. Default 0.05. */
  motion?: number;
  /** Scale from the color texture to material radiance (1 / HDR_ENCODE of the scene target). Default 1. */
  colorScale?: number;
  /** Material mix, 0 to 1. Default 1. */
  strength?: number;
}

export interface SSROptions extends SSRTuning {
  /** Prepass with its normal image and depth (required). Its velocity image is used when it has one. */
  prepass: Prepass;
  /** Depth pyramid of that prepass (required). Built with the normal image, its level 0 normal is used. */
  pyramid: DepthPyramid;
  /** Ladder rung. Default 'high'. */
  quality?: SSRQualityName;
  /** Register a capture guard (capture-scope.js) that suspends material reads during captures. Default true. */
  guard?: boolean;
}

/** Per-frame inputs of render(). Caller-owned; render() keeps no reference after it returns except the color texture uniform. */
export interface SSRFrame {
  /** The previous frame's HDR scene color, full resolution, its content in the lower left subrect. null: confidence 0. */
  color: Texture | null;
  /** The previous frame's projection x view matrix. null: the current one. */
  prevViewProj?: Matrix4 | null;
  /**
   * Active full-resolution size of `color` (its lower left subrect). Default: the view of the previous
   * render(), so a DRS step between two frames samples the old layout.
   */
  colorView?: { readonly x: number; readonly y: number } | null;
}

export const SSR_DEFAULTS: Readonly<Required<SSRTuning>>;
export const SSR_QUALITY: Readonly<Record<SSRQualityName, SSRQualityRung>>;
/** Loop bound of the Hi-Z march. */
export const SSR_MAX_STEPS: number;
/** Depth (metres) from which SSR treats a pixel or a hit as sky: min(far x 0.997, 65000), below the pyramid's FP16 sky. */
export function ssrSkyDepth(far: number): number;

export interface SSRMaterialHandle {
  readonly material: Material;
  readonly id: string;
  readonly active: boolean;
  remove(): boolean;
}

export interface SSRReport {
  enabled: boolean; quality: SSRQualityName; reason: string | null; frames: number;
  width: number; height: number; viewWidth: number; viewHeight: number;
  half: [number, number]; materials: number; bytes: number; draws: number; suspended: boolean; mix: number;
}

/**
 * Half-resolution temporal Hi-Z screen-space reflections. RGBA16F: rgb reflected radiance, a confidence.
 * Materials read it with 1 texture unit before lights_fragment_end:
 * radiance = mix(radiance, ssr.rgb, ssr.a * saltSsrMix).
 */
export class SSR {
  constructor(renderer: WebGLRenderer, options: SSROptions);
  readonly renderer: WebGLRenderer;
  readonly prepass: Prepass;
  readonly pyramid: DepthPyramid;
  /** Resolved tuning (defaults merged). */
  readonly options: Readonly<Required<SSRTuning>>;
  enabled: boolean;
  /** Why the passes cannot run (no EXT_color_buffer_float), or null. */
  readonly reason: string | null;
  readonly quality: SSRQualityName;
  /** Half-resolution trace target (nearest) and the two history targets (linear), all RGBA16F. */
  readonly trace: WebGLRenderTarget;
  readonly history: readonly [WebGLRenderTarget, WebGLRenderTarget];
  /** The prepass velocity image the resolve reads, or null (depth reprojection only). */
  readonly velocity: Texture | null;
  /** The resolved buffer materials read this frame. */
  readonly texture: Texture;
  readonly traceTexture: Texture;
  /** Materials of the two draws, for warmup. */
  readonly materials: readonly ShaderMaterial[];
  /** (active / allocated x, y, active width, height) for SV_SIZE and SV_CLAMP. */
  readonly saltView: Vector4;
  readonly uniforms: Record<string, { value: unknown }>;
  readonly resolveUniforms: Record<string, { value: unknown }>;
  readonly materialUniforms: Record<string, { value: unknown }>;
  readonly width: number;
  readonly height: number;
  readonly view: { readonly x: number; readonly y: number };
  readonly frames: number;
  /** Video memory of the three RGBA16F half-resolution targets. */
  readonly bytes: number;
  /** Draws per render() on the current rung (2, or 0 when off). */
  readonly draws: number;
  readonly applied: Material[];
  readonly disposed: boolean;
  /** Allocate for a full-resolution size (the ceiling). Resets the view and the history. */
  resize(width: number, height: number): this;
  /** Lower left subrect of the full-resolution frame. No allocation, no compile. */
  setView(width: number, height: number): this;
  /** Quality ladder rung. Uniform writes only. */
  setQuality(quality: SSRQualityName): this;
  setColorScale(scale: number): this;
  /** Drop the history on the next render (camera cut). */
  reset(): this;
  /** Hook an opaque MeshStandardMaterial or MeshPhysicalMaterial (1 unit under the cap). */
  apply(material: Material, options?: ClaimUnitsOptions): SSRMaterialHandle;
  /** Materials read confidence 0 (captures). The capture guard calls these. */
  suspend(): this;
  resume(): this;
  /** Trace and resolve after the prepass and the pyramid update, before the main draw. False when nothing was drawn. */
  render(camera: Camera, frame?: SSRFrame | null): boolean;
  report(): SSRReport;
  dispose(): void;
}

export function createSSR(renderer: WebGLRenderer, options: SSROptions): SSR;
