import type {
  ColorRepresentation, Frustum, IUniform, Mesh, Object3D, OrthographicCamera, PerspectiveCamera,
  PlaneGeometry, Scene, ShaderMaterial, Texture, Vector2, Vector3, Vector4, WebGLRenderer, WebGLRenderTarget
} from 'three';

export type RearCamera = PerspectiveCamera | OrthographicCamera;
export type RearRect = readonly [u:number, v:number, width:number, height:number];
export type RearCrop = 'full' | 'left' | 'center' | 'right' | RearRect;

/** A Stage or a caller-owned description of the current main view. */
export interface RearViewFrame {
  readonly renderer: WebGLRenderer;
  readonly scene: Scene;
  readonly camera: RearCamera;
  /** Monotonic simulation seconds. A rewind forces a fresh draw. */
  readonly time: number;
  readonly frame?: number;
  readonly hidden?: boolean;
  readonly outside?: boolean;
  readonly lost?: boolean;
  readonly disposed?: boolean;
}
export interface RearViewOptions {
  /** Borrowed camera. The default is a 15.2 degree perspective camera looking down local -Z. */
  camera?: RearCamera;
  /** Separate source scene. Defaults to the frame's scene. */
  scene?: Scene;
  /** Requested dimensions before renderer and memory limits. Defaults to 416 by 84. */
  width?: number;
  height?: number;
  /** Logical color and depth budget. Default 524288 bytes. */
  maxBytes?: number;
  /** Secondary camera cadence. Default 20. Zero captures once per reveal or invalidation. */
  hz?: number;
  /** Minimum clipped area per panel in physical square pixels. Default 16. */
  minPixels?: number;
  /** Request half-float color. Drivers without support fall back to ordinary color. */
  hdr?: boolean;
  /** Bit mask for the capture camera. Defaults to the source camera's layers. */
  layers?: number;
  /** Additional subtrees to hide while rendering the feed. */
  exclude?: Iterable<Object3D>;
}
export interface RearPanelOptions {
  /** The parent receives a new XY plane facing local +Z. */
  parent?: Object3D;
  /** Local aperture size, ignoring object scale. Defaults to the crop aspect by one. */
  size?: readonly [width:number,height:number];
  /** Texture UV rectangle from the bottom left, or a built-in crop. */
  crop?: RearCrop;
  /** Defaults to true for left, center and right. */
  flipX?: boolean;
  flipY?: boolean;
  doubleSided?: boolean;
  tint?: ColorRepresentation;
  fallback?: ColorRepresentation;
}
/** Model-space aperture for an existing batched display. Setters update the host material. */
export interface RearReceiver {
  readonly center:Vector3; readonly normal:Vector3; readonly up:Vector3;
  readonly width:number; readonly height:number;
  setViewport(u:number,v:number,width:number,height:number):void;
  setTexture(texture:Texture|null,flipX:boolean):void;
}
export interface RearPanel<T extends Object3D = Object3D> {
  readonly object: T;
  readonly width: number;
  readonly height: number;
  readonly crop: RearRect;
  readonly flipX: boolean;
  readonly flipY: boolean;
  /** Borrowed uniform slots for a custom material. The sampler is null while unavailable. */
  readonly source: IUniform<Texture | null>;
  readonly live: IUniform<number>;
  /** UV offset in xy and signed scale in zw. */
  readonly transform: Vector4;
  readonly enabled: boolean;
  readonly visible: boolean;
  readonly pixels: number;
  readonly ready: boolean;
  enable(flag?: boolean): this;
  setCrop(crop: RearCrop, flipX?: boolean, flipY?: boolean): this;
  mapUV(u: number, v: number, out?: Vector2): Vector2;
}
export interface RearViewReport {
  enabled:boolean; ready:boolean; pending:boolean; busy:boolean;
  panels:number; visible:number; pixels:number;
  count:number; warmups:number;
  width:number; height:number; hdr:boolean; bytes:number; maxBytes:number; hz:number;
  last:number | null; lost:boolean; disposed:boolean;
}
export class RearView {
  constructor(options?: RearViewOptions);
  readonly camera: RearCamera;
  readonly scene?: Scene | null;
  /** Snapshot returned by the most recent preparation. Do not retain it across frames. */
  readonly captureCamera: RearCamera | null;
  readonly frustum: Frustum;
  readonly target: WebGLRenderTarget;
  readonly texture: Texture;
  /** Requested width and height. Actual dimensions are on target and report(). */
  readonly width: number;
  readonly height: number;
  /** Active color precision after the first renderer check. */
  readonly hdr: boolean;
  readonly maxBytes: number;
  readonly bytes: number;
  readonly hz: number;
  readonly minPixels: number;
  readonly enabled: boolean;
  readonly pending: boolean;
  readonly busy: boolean;
  readonly ready: boolean;
  readonly lost: boolean;
  readonly disposed: boolean;
  /** Number of visible panels and their summed projected area. */
  readonly visible: number;
  readonly pixels: number;
  /** Completed live captures. Warm-up draws are counted separately. */
  readonly count: number;
  readonly warmups: number;
  /** Register a centered XY aperture in the main scene. The object and material remain yours. */
  add<T extends Object3D>(options: Omit<RearPanelOptions,'parent'|'tint'|'fallback'> & {
    object:T; size:readonly [width:number,height:number]
  }): RearPanel<T>;
  /** Create and own a rectangular display. Attach its object before capturing. */
  add(options?: RearPanelOptions): RearPanel<Mesh<PlaneGeometry,ShaderMaterial>>;
  /** Register a geometry-free aperture for an existing display. The receiver is borrowed. */
  bindPanel(parent:Object3D,receiver:RearReceiver,options?:Pick<RearPanelOptions,'crop'|'flipX'|'flipY'|'doubleSided'>):RearPanel;
  remove(panel: RearPanel): boolean;
  exclude(...objects: Object3D[]): this;
  /** Release explicit exclusions. Registered receivers stay excluded to prevent feedback. */
  include(...objects: Object3D[]): this;
  setRate(hz: number): this;
  setSize(width: number, height: number, maxBytes?: number): this;
  /** Release inactive storage. The next visible capture restores the budgeted dimensions. */
  trim(): boolean;
  enable(flag?: boolean): this;
  invalidate(): this;
  /** Check visibility and cadence before filling the rear-visible instance list. */
  prepare(stage: RearViewFrame): RearCamera | null;
  /** Consume at most one pending preparation in the same frame. */
  render(): boolean;
  /** Prepare and render immediately before the main draw. True means a fresh capture. */
  capture(stage: RearViewFrame): boolean;
  /** Explicit loading-time precompile and offscreen draw even if the displays are hidden. */
  warmup(stage: RearViewFrame, options?: {signal?: AbortSignal}): Promise<boolean>;
  report(): RearViewReport;
  dispose(): void;
}
