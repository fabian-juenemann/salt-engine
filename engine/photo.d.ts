import type {
  Camera, Scene, WebGLRenderer, WebGLRenderTarget, PerspectiveCamera, OrthographicCamera,
  ToneMapping, CustomToneMapping
} from 'three';

export interface PhotoStage {
  readonly renderer: WebGLRenderer;
  readonly scene: Scene;
  readonly camera: Camera;
  readonly width?: number;
  readonly height?: number;
  readonly running?: boolean;
  readonly paused?: boolean;
  readonly lost?: boolean;
  readonly disposed?: boolean;
  readonly drawing?: boolean;
  readonly time?: number;
  /** Live render size. A lens photo gives the lens back at this size. */
  readonly dimensions?: { readonly x: number; readonly y: number };
  /** Reserve the frame loop independently of a user's pause state. */
  hold?(): () => void;
  pause?(flag?: boolean): unknown;
}

export type PhotoToneMapping = Exclude<ToneMapping, typeof CustomToneMapping>;
export interface PhotoSettings {
  width?: number;
  height?: number;
  /** Number of views per tile, from 1 to 1024. */
  samples?: number;
  /** Positive axial distance in world units. */
  focus?: number;
  /** Entrance pupil radius in world units. Zero selects a pinhole. */
  aperture?: number;
  /** Budget for planned buffers and storage, in bytes. */
  bytes?: number;
  /** Maximum target edge, including the optional border. */
  tileSize?: number;
  /** Additional device limit, useful when budgeting custom passes. */
  maxTextureSize?: number;
  /** Overlap on each edge in output pixels, discarded before export. */
  padding?: number;
  precision?: 'auto' | 'half' | 'float';
  type?: 'image/png' | 'image/jpeg';
  quality?: number;
  /** Absolute multiplier. Defaults to 1 without tone mapping and renderer.toneMappingExposure otherwise. */
  exposure?: number;
  toneMapping?: PhotoToneMapping;
  /** Upper bound on sample submissions between GPU fences. */
  batch?: number;
}
export interface PhotoPlanOptions extends PhotoSettings {
  mode?: 'blob' | 'stream' | 'tiles';
}
export interface PhotoPlan extends Readonly<Required<Pick<PhotoPlanOptions,
  'width' | 'height' | 'samples' | 'focus' | 'aperture' | 'padding' | 'type' |
  'quality' | 'mode' | 'batch' | 'exposure' | 'toneMapping'>>> {
  readonly precision: 'half' | 'float';
  readonly budgetBytes: number;
  /** Reserved file storage included in cpuBytes, zero for streams and tile callbacks. */
  readonly outputBytes: number;
  readonly canvasBytes: number;
  readonly gpuBytes: number;
  readonly cpuBytes: number;
  readonly bytes: number;
  readonly columns: number;
  readonly rows: number;
  readonly tiles: number;
  /** Number of scanlines held for PNG filtering, zero for JPEG and tile callbacks. */
  readonly bandRows: number;
  readonly tileWidth: number;
  readonly tileHeight: number;
  readonly renderWidth: number;
  readonly renderHeight: number;
  readonly renders: number;
}

export interface PhotoTile {
  readonly index: number;
  /** Output rectangle, with y increasing downwards from the top left. */
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly fullWidth: number;
  readonly fullHeight: number;
  /** Rectangle represented by the camera, including borders and edge overrun. */
  readonly renderX: number;
  readonly renderY: number;
  readonly renderWidth: number;
  readonly renderHeight: number;
}
export interface PhotoPixels extends PhotoTile {
  /** Borrowed top-down RGBA8 sRGB with straight alpha. Copy to retain. */
  readonly data: Uint8ClampedArray;
}
export interface PhotoSample {
  readonly renderer: WebGLRenderer;
  readonly scene: Scene;
  readonly camera: PerspectiveCamera | OrthographicCamera;
  readonly target: WebGLRenderTarget;
  readonly tile: PhotoTile;
  readonly sample: number;
  readonly time: number;
  readonly signal?: AbortSignal;
}
export interface PhotoProgress {
  readonly completed: number;
  readonly total: number;
  readonly progress: number;
  readonly tile: PhotoTile;
  readonly sample: number;
  readonly time: number;
}
/** What a lens photo hands to the lens for each view. */
export interface PhotoLensView {
  readonly renderer: WebGLRenderer;
  readonly scene: Scene;
  readonly camera: PerspectiveCamera;
  readonly time: number;
  /** Size of the photo view. The view has no output size, so the final image has this size. */
  readonly dimensions: { readonly x: number; readonly y: number };
}
/** The part of a LensPass that a photo uses. */
export interface PhotoLens {
  render(view: PhotoLensView): void;
  resize(width: number, height: number): void;
  focus: number;
  aperture: number;
  shutter: number;
  readonly temporal?: { enabled: boolean } | null;
  readonly dof?: { enabled: boolean } | null;
  readonly grain?: { enabled: boolean } | null;
  readonly output?: unknown;
  readonly standardFinal?: unknown;
  readonly main?: { readonly width: number; readonly height: number };
  /** Overlays of the lens draw into the photo while true. A photo with overlays: false clears it until it ends. */
  overlaysVisible?: boolean;
  cut?(): unknown;
}
/** The part of a LensPass that draws its overlays into a photo taken without it (eco mode). */
export interface PhotoOverlayLens {
  readonly overlayCount: number;
  overlaysVisible: boolean;
  renderOverlays(view: PhotoLensView): number;
}
export interface PhotoOptions extends PhotoSettings {
  signal?: AbortSignal;
  /** Render the given camera into the bound linear target. */
  render?: (view: PhotoSample) => void | Promise<void>;
  /**
   * Render every view through this LensPass, so bloom, exposure, grade, vignette and world grades
   * match the live picture. Needs one tile (default budget 640 MiB), a perspective camera and no
   * render callback. Shutter and temporal history are off during the photo; a photo aperture above
   * zero replaces the lens blur. Focus defaults to lens.focus. The lens depth of field and film
   * grain are off during the photo unless dof or grain is true. Everything is restored afterwards.
   */
  lens?: PhotoLens | null;
  /** With lens: keep lens.dof on in the photo. Default false; the photo aperture makes the blur. */
  dof?: boolean;
  /** With lens: keep lens.grain on in the photo. Default false. */
  grain?: boolean;
  /**
   * With lens: draw the lens overlays (lens.addOverlay) into the photo. They draw into the linear
   * photo target before the photo tone curve. Default true.
   */
  overlays?: boolean;
  /**
   * Without lens: a parked LensPass whose overlays still draw into the photo, at the same place as
   * through the lens. rig.photo() sets it in eco mode. With overlays the photo plans one tile.
   * Ignored with lens, with render and with overlays: false.
   */
  overlayLens?: PhotoOverlayLens | null;
  onProgress?: (progress: PhotoProgress) => void | Promise<void>;
}
export interface PhotoResult {
  readonly width: number;
  readonly height: number;
  readonly plan: PhotoPlan;
  readonly time: number;
  readonly elapsedMs: number;
  readonly draws: number;
  readonly triangles: number;
}
export interface PhotoFile extends PhotoResult {
  readonly encodedBytes: number;
}
export interface PhotoCapture extends PhotoFile {
  readonly blob: Blob;
}
export type PhotoSink = (tile: PhotoPixels) => void | Promise<void>;
export function photoPlan(options?: PhotoPlanOptions): PhotoPlan;
export function capturePhoto(stage: PhotoStage, options?: PhotoOptions): Promise<PhotoCapture>;
export function writePhoto(stage: PhotoStage, sink: PhotoSink,
  options?: PhotoOptions & { type?: 'image/png' }): Promise<PhotoResult>;
export function writePhoto(stage: PhotoStage, sink: WritableStream<Uint8Array>,
  options?: PhotoOptions & { type?: 'image/png' }): Promise<PhotoFile>;

/** The part of a LensPass that warmPhoto() uses. */
export interface PhotoWarmLens {
  warmup(stage: { readonly renderer: WebGLRenderer; readonly camera: Camera; readonly time?: number },
    options?: { offscreen?: boolean }): Promise<void>;
}
export interface WarmPhotoOptions {
  /** The LensPass the photos go through: its photo variant and its overlays are compiled too. */
  lens?: PhotoWarmLens | null;
  /** Sample counts to prepare. 1, 2 and more than 2 use different passes. Default [1, 2, 16]. */
  samples?: number | readonly number[];
  type?: 'image/png' | 'image/jpeg';
  precision?: 'auto' | 'half' | 'float';
  /** Default renderer.toneMapping, like a photo. */
  toneMapping?: PhotoToneMapping;
}
/**
 * Compile what a photo draws, so the first photo links no program: the photo passes, the scene for a
 * render target and, with lens, the lens photo variant and overlays. The pass materials stay with the
 * renderer, so later photos link nothing either. Resolves with the number of programs the renderer gained.
 */
export function warmPhoto(stage: PhotoStage, options?: WarmPhotoOptions): Promise<number>;
