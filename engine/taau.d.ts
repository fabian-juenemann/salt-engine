import type {
  Camera, Matrix4, Mesh, ShaderMaterial, Texture, Vector2, Vector4, WebGLRenderer, WebGLRenderTarget, IUniform
} from 'three';

/** Radical inverse of index in base (Halton sequence); index >= 1 gives values in (0, 1). */
export function halton(index: number, base: number): number;

/** 16 Halton(2, 3) jitter phases (indices 1..16) centered at 0: x0, y0, x1, y1, ... in internal pixels. */
export const TAAU_JITTER: readonly number[];

export interface TAAUSettings {
  /** Upper bound of the history weight. Default 0.94. */
  historyMax: number;
  /** k of the velocity decay 1 / (1 + k * |motion in output pixels|). Default 0.02. */
  velocityDecay: number;
  /**
   * Scale of the auto-reactive mask saturate(max(luma(|tone(final) - tone(snapshot)|) - 0.01, 0) * scale),
   * tone(x) = x / (1 + max(r, g, b)). Default 2.
   */
  reactiveScale: number;
  /** Sharpening, 0..4: RCAS strength = clamp(sharpness * (0.18 + 0.6 * (1 - scale)), 0, 1). Default 1. */
  sharpness: number;
  /** Variance clip box width in sigma for pixels with a velocity. Default 1. */
  gammaMover: number;
  /** Variance clip box width in sigma for static pixels. Default 1.25. */
  gammaStatic: number;
  /** Jitter amplitude, 0..1 of the Halton pattern. Default 1. */
  jitterScale: number;
}

export const TAAU_DEFAULTS: Readonly<TAAUSettings>;

export interface TAAUInputs {
  /** Internal image (the jittered main colour target), allocated at internalSize. */
  color?: Texture | null;
  /** Hardware depth of the internal image (prepass depthTexture). */
  depth?: Texture | null;
  /** Prepass velocity (RG16F uv motion, current minus previous; 0 means reproject with depth), or null. */
  velocity?: Texture | null;
}

export interface TAAUOptions extends Partial<TAAUSettings>, TAAUInputs {
  /** Output size [width, height] in pixels. */
  outputSize: [number, number];
  /** Allocated internal size [width, height] (the subrect ceiling). Default outputSize. */
  internalSize?: [number, number];
}

export interface TAAUUniforms {
  taauColor: IUniform<Texture | null>;
  taauDepth: IUniform<Texture | null>;
  taauVelocity: IUniform<Texture | null>;
  taauHistory: IUniform<Texture | null>;
  taauSnapshot: IUniform<Texture | null>;
  saltView: IUniform<Vector4>;
  taauOut: IUniform<Vector4>;
  taauJitter: IUniform<Vector2>;
  taauReproject: IUniform<Matrix4>;
  /** Row 3 of inverse(viewProj): the w of the unprojected point (a Float32Array, written without boxing). */
  taauInvW: IUniform<Float32Array>;
  taauZRange: IUniform<Vector4>;
  taauLastRange: IUniform<Vector4>;
  taauBlend: IUniform<Vector4>;
  taauFlags: IUniform<Vector4>;
}

/**
 * Temporal anti-aliasing upscaler: one pass from the jittered internal subrect to output size, with
 * variance clipping, depth disocclusion, an auto-reactive mask and fused RCAS-style sharpening.
 * Per frame: jitter(camera) before the prepass and main draw, snapshot() after the opaques and before
 * the transparents, restore(camera) after the scene draw, resolve(camera) before the lens final.
 */
export class TAAU implements TAAUSettings {
  constructor(renderer: WebGLRenderer, options: TAAUOptions);
  readonly renderer: WebGLRenderer;
  historyMax: number;
  velocityDecay: number;
  reactiveScale: number;
  gammaMover: number;
  gammaStatic: number;
  jitterScale: number;
  /** True when EXT_color_buffer_float is present: RGBA16F history, R11G11B10F snapshot. */
  readonly float: boolean;
  readonly uniforms: TAAUUniforms;
  /** Fullscreen quad of the passes. dispose() does not dispose it: three shares its geometry across all quads. */
  readonly quad: { material: ShaderMaterial | null; render(renderer: WebGLRenderer): void; dispose(): void };
  /** History targets (output size); read holds the newest image after resolve(). */
  readonly read: WebGLRenderTarget;
  readonly write: WebGLRenderTarget;
  readonly snapshotTarget: WebGLRenderTarget;
  /** Resolved frames since the last reset. */
  readonly frames: number;
  readonly disposed: boolean;
  /** Newest resolved image at output size: RGBA16F (else RGBA8), rgb linear light, a log depth code. */
  readonly outputTexture: Texture;
  /** Opaque-only internal image: R11G11B10F (else RGBA8) at the allocated internal size, linear filter. */
  readonly snapshotTexture: Texture;
  /**
   * True from snapshot() of the current frame until the end of resolve(): only then does snapshotTexture hold
   * this frame's opaques. jitter() (frame start), resolve(), reset() (also on webglcontextrestored) and
   * dispose() set it false.
   */
  readonly hasSnapshot: boolean;
  /** Resolve and snapshot materials, for warmup. */
  readonly materials: ShaderMaterial[];
  readonly outputWidth: number;
  readonly outputHeight: number;
  /** Allocated internal size (= snapshotTexture size; compare with the lens main target size). */
  readonly internalWidth: number;
  readonly internalHeight: number;
  /** Active internal size (subrect corner). */
  readonly viewWidth: number;
  readonly viewHeight: number;
  /** Active internal width / output width. */
  readonly scale: number;
  /** log2(active internal width / output width): about -0.27 at scale 0.83. */
  readonly lodBias: number;
  /** Jitter of the current frame in internal pixels (shared per phase, read only). */
  readonly jitterOffset: Vector2;
  sharpness: number;
  /** clamp(sharpness * (0.18 + 0.6 * (1 - scale)), 0, 1). */
  readonly rcasStrength: number;
  readonly isContextLost: boolean;
  /** Two history targets at output size plus the snapshot at internal size. */
  readonly bytes: number;
  setInputs(inputs: TAAUInputs): this;
  /** Reallocates only on a real size change; returns true when something was resized. */
  resize(outputWidth: number, outputHeight: number, internalWidth?: number, internalHeight?: number): boolean;
  /** Active internal corner = allocated * k. 0 allocations; the history is kept. */
  setView(kx: number, ky?: number): this;
  /** Forget the history (camera cut, context restore) and the snapshot of this frame. */
  reset(): void;
  /** Apply Halton phase frameIndex & 15 to the projection (elements 8 and 9). Returns the offset. */
  jitter(camera: Camera, frameIndex?: number): Vector2;
  /** Put the unjittered projection back. A jitter() without restore() unshifts its own camera first. */
  restore(camera: Camera): void;
  /** Alias of restore. */
  clearJitter(camera: Camera): void;
  /**
   * Copy the active internal corner of source (default: bound target) into the snapshot. Keeps
   * renderer.info counting. false when nothing was copied (no source, lost context, multisampled target bound).
   */
  snapshot(source?: Texture | null): boolean;
  /** Marker mesh that calls snapshot() first among the transparents of the jittered camera. */
  createMarker(): Mesh;
  /**
   * Resolve into the history; returns outputTexture. Matrices are unjittered viewProj matrices. A camera with
   * near <= 0 or far <= near keeps the last good depth range.
   */
  resolve(camera: Camera & { near: number; far: number }, viewProj?: Matrix4 | null, previousViewProj?: Matrix4 | null, options?: { hasVelocity?: boolean }): Texture;
  dispose(): void;
}

export function createTAAU(renderer: WebGLRenderer, options: TAAUOptions): TAAU;
