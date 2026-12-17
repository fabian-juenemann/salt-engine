import type { Camera, ShaderMaterial, Texture, Vector2, Vector4, WebGLRenderer, WebGLRenderTarget } from 'three';

export interface DepthPyramidOptions {
  /** Source depth texture to build the hierarchy from. */
  source: Texture;
  /** Number of Hi-Z levels above level 0, 1 to PYRAMID_MAX_LEVEL. Default 6. */
  levels?: number;
  /** Prepass normal image: level 0 is then RGBA16F and also stores the octahedral normal of the closest texel (BA). Without it level 0 is RG16F. */
  normal?: Texture | null;
  /** Allocated full-resolution size of the source. Default: the source image size. */
  size?: { x: number; y: number } | { width: number; height: number } | null;
}

/** Highest Hi-Z level. Level k is 2^k times smaller than level 0 (half resolution). */
export const PYRAMID_MAX_LEVEL: 6;
/**
 * GLSL for readers. Declares saltPyrLevel0, saltPyrHiZ and saltPyrRect[7]; merge pyramid.uniforms.
 * saltPyrMinMax(level, p): closest and farthest linear depth of texel p of a level (0 to 6).
 * saltPyrOct(p): octahedral normal (0 to 1) of level 0 texel p.
 */
export const PYRAMID_GLSL: string;

export interface DepthPyramidReport {
  enabled: boolean; reason: string | null; levels: number; frames: number;
  width: number; height: number; viewWidth: number; viewHeight: number;
  level0: [number, number]; atlas: [number, number]; rects: [number, number, number, number][];
}

export interface DepthPyramid {
  /** The Hi-Z atlas (levels 1 to 6, R min, G max). Same as hiZTexture. */
  readonly texture: Texture;
  readonly levels: number;
  readonly hiZTexture: Texture;
  /** Half resolution RG16F: R closest, G farthest linear depth. RGBA16F with BA octahedral normal when built with options.normal. */
  readonly level0Texture: Texture;
  readonly level0: WebGLRenderTarget;
  readonly hiZ: WebGLRenderTarget;
  /** Level k at rects[k].xy of the atlas, active size rects[k].zw. Unused levels sit at x = 1e9. */
  readonly rects: readonly Vector4[];
  /** Linear depth ends (x, y, orthographic, 0): v = (1 - d) x + d y, linear depth 1 / v (perspective, x = 1 / near) or v (orthographic). */
  readonly clip: Vector4;
  readonly active: Vector2;
  readonly view: { readonly x: number; readonly y: number };
  readonly uniforms: {
    saltPyrLevel0: { value: Texture }; saltPyrHiZ: { value: Texture };
    saltPyrRect: { value: Vector4[] }; saltPyrClip: { value: Vector4 };
  };
  /** Why update() cannot run ('needs EXT_color_buffer_float', 'logarithmic depth'), or null. */
  readonly reason: string | null;
  enabled: boolean;
  readonly reversed: boolean;
  readonly width: number;
  readonly height: number;
  readonly frames: number;
  /** The three programs, for warmup. */
  readonly materials: readonly ShaderMaterial[];
  /** Allocate for a width x height depth source (the ceiling). Resets the view. */
  resize(width: number, height: number): this;
  /** Use the lower left width x height of the source. Sets viewports, scissors and scissorTest. No allocation, no compile. */
  setView(width: number, height: number): this;
  /** Rebuild the pyramid from the current source contents. Call after each depth pass with its camera. False while disabled. */
  update(camera?: Camera | null, options?: { hiZ?: boolean }): boolean;
  report(): DepthPyramidReport;
  dispose(): void;
}

export class DepthPyramid {
  constructor(renderer: WebGLRenderer, options: DepthPyramidOptions);
}

export function createDepthPyramid(renderer: WebGLRenderer, options: DepthPyramidOptions): DepthPyramid;
