export interface ResolutionOptions {
  /** Minimum desired frame rate for the pixel budget. Independent of pacing. Default 30. */
  target?: number;
  /** Axis scale bounds within [0.25, 2]. The default range is [0.62, 1]. */
  minScale?: number;
  maxScale?: number;
  /** Initial axis scale, default maxScale. */
  scale?: number;
}
export class ResolutionBudget {
  constructor(options?: ResolutionOptions);
  scale: number;
  /** Time for one frame in milliseconds. Call clear() after a change. */
  ms: number;
  /** Bounds of the axis scale. Call clear(true) after a change. */
  min: number;
  max: number;
  /** Samples in the current measurement window. */
  readonly samples: number;
  /** Temporary upper bound after a failed increase. */
  readonly ceiling: number;
  /** Recovery delay multiplier. */
  readonly recovery: number;
  /** Forget partial samples. Pass true on a scene or quality change to clear remembered limits. */
  clear(reset?: boolean): void;
  /** Use actual intervals in milliseconds. Use 0 for absent or invalid GPU timings.
   * Returns the current axis scale. No waiting, polling or scheduling. */
  sample(frameMs: number, gpuMs?: number, cpuMs?: number, refreshMs?: number): number;
}

/** Fragment texture units of the strict photoreal30 policy. */
export const STRICT_UNIT_CAP: 14;
/** Fragment texture units of the hardware (WebGL 2 minimum, Radeon 740M). */
export const HARD_UNIT_LIMIT: 16;
/** Video memory cap of the photoreal30 frame contract, MiB. */
export const VRAM_CAP_MIB: 1024;

/** Image storage of a texture in bytes. Compressed textures and stored mip levels count their data, cube textures six faces. */
export function textureBytes(texture: import('three').Texture | null | undefined): number;
/**
 * Storage of a render target: color attachments, owned depth (six faces on a cube), MSAA copies.
 * Only 2D targets count multisampled renderbuffers. A renderer clamps samples to its maxSamples
 * and counts none with WEBGL_multisampled_render_to_texture.
 */
export function targetBytes(target: import('three').RenderTarget | null | undefined, renderer?: import('three').WebGLRenderer | null): number;
/** Buffer storage of a geometry: attributes, morph attributes and the index. */
export function geometryBytes(geometry: import('three').BufferGeometry | null | undefined): number;

export interface VramPart { count: number; MiB: number }
export interface VramReport {
  totalMiB: number;
  capMiB: number;
  headroomMiB: number;
  over: boolean;
  targets: VramPart;
  geometries: VramPart;
  textures: { compressed: VramPart; uncompressed: VramPart };
  other: VramPart;
}

/** A video memory ledger: render targets, geometries, KTX2 and uncompressed textures against a cap. */
export class VramLedger {
  constructor(options?: { capMiB?: number });
  readonly capMiB: number;
  addTarget(target: import('three').RenderTarget, label?: string): this;
  addGeometry(geometry: import('three').BufferGeometry, label?: string): this;
  /** Compressed textures (KTX2) and uncompressed ones are reported apart. */
  addTexture(texture: import('three').Texture, label?: string): this;
  addBytes(key: object, bytes: number, label?: string, kind?: string): this;
  remove(item: object): boolean;
  clear(): this;
  /** Add every geometry and material texture under a root, plus background and environment. */
  scan(root: import('three').Object3D): this;
  readonly totalBytes: number;
  readonly totalMiB: number;
  readonly over: boolean;
  report(): VramReport;
  /** Throws when the total exceeds the cap. */
  assert(): this;
}
