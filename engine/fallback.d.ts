import type { Camera,ColorRepresentation,Object3D,PerspectiveCamera,Vector2,WebGLRenderer } from 'three';
import type { DeviceFeatures,ProfileOptions,RenderProfile } from './capabilities.js';
import type { Stage,StageOptions } from './runtime.js';

export interface CanvasBudgetOptions {
  /** Zero uses 30 FPS as the quality target without imposing a frame cap. */
  fps?:number;
  minScale?:number;
  maxScale?:number;
  scale?:number;
}
export class CanvasBudget {
  constructor(options?:CanvasBudgetOptions);
  readonly scale:number;
  readonly min:number;
  readonly max:number;
  readonly ms:number;
  reset(scale?:number):this;
  /** Feed elapsed CPU rendering time in milliseconds. Returns a dimension multiplier. */
  sample(ms:number):number;
}
type Surface=HTMLCanvasElement|OffscreenCanvas;
export interface CanvasRendererOptions<C extends Surface=HTMLCanvasElement> {
  canvas?:C;
  maxPixels?:number;
  maxTriangles?:number;
  maxNodes?:number;
  maxDraws?:number;
  /** Pixel attempts plus four work units per triangle scanline. */
  maxSamples?:number;
  maxTextureSize?:number;
  maxTextureBytes?:number;
  clearColor?:ColorRepresentation;
  /** Clear previous mesh coverage and present the union of old and new coverage. */
  partial?:boolean;
}
export interface CanvasFrame {
  frame:number;
  calls:number;
  nodes:number;
  candidates:number;
  triangles:number;
  vertices:number;
  clipped:number;
  rasterTriangles:number;
  culled:number;
  samples:number;
  shaded:number;
  work:number;
  uploads:number;
  uploadBytes:number;
  missingMaps:number;
  unsupported:number;
  clearedPixels:number;
  presentedPixels:number;
  restoredPixels:number;
  cache:'off'|'over-budget'|'waiting'|'stored'|'hit';
  reusedCalls:number;
  reusedTriangles:number;
  limit:'draws'|'nodes'|'triangles'|'samples'|null;
  ms:number;
}
export interface CanvasMemory {
  geometries:number;
  textures:number;
}
export interface CanvasReport extends CanvasFrame,CanvasMemory {
  width:number;
  height:number;
  bufferBytes:number;
  textureBytes:number;
  scratchBytes:number;
  cacheBytes:number;
  /** Retained typed array payloads only. Scene, browser and JavaScript object overhead are excluded. */
  bytes:number;
}
export class CanvasRenderer<C extends Surface=HTMLCanvasElement> {
  constructor(options?:CanvasRendererOptions<C>);
  readonly domElement:C;
  readonly isCanvasRenderer:true;
  readonly disposed:boolean;
  readonly width:number;
  readonly height:number;
  readonly maxPixels:number;
  readonly maxDraws:number;
  readonly maxTriangles:number;
  readonly maxNodes:number;
  readonly maxSamples:number;
  partial:boolean;
  /** Declare fixed objects. Use null to release the optional color and depth layer. */
  cacheStatic(roots:readonly Object3D[]|null,maxBytes?:number):this;
  /** Force a complete redraw after changing cached objects, lighting or external canvas content. */
  invalidate():void;
  readonly info:{readonly render:CanvasFrame;readonly memory:CanvasMemory;readonly autoReset:true;reset():void};
  getContext():C extends HTMLCanvasElement?CanvasRenderingContext2D:OffscreenCanvasRenderingContext2D;
  getPixelRatio():number;
  setPixelRatio(value:number):void;
  getSize(target:Vector2):Vector2;
  getDrawingBufferSize(target:Vector2):Vector2;
  setSize(width:number,height:number,updateStyle?:boolean):void;
  setClearColor(value:ColorRepresentation):this;
  render(scene:Object3D,camera:Camera):void;
  report():CanvasReport;
  compileAsync(scene?:Object3D,camera?:Camera):Promise<void>;
  dispose():void;
}
export type PortableStageOptions<C extends Camera=PerspectiveCamera,S extends Surface=HTMLCanvasElement>=
  Omit<StageOptions<WebGLRenderer,C>,'canvas'|'renderer'|'fps'> & ProfileOptions & {
    canvas:S;
    cpu?:Omit<CanvasRendererOptions<S>,'canvas'|'maxPixels'>;
  };
export type PortableStage<C extends Camera=PerspectiveCamera,S extends Surface=HTMLCanvasElement>=
 {caps:DeviceFeatures;profile:RenderProfile} & (
  | {backend:'webgl2';stage:Stage<WebGLRenderer,C>}
  | {backend:'canvas';stage:Stage<CanvasRenderer<S>,C>}
);
export function createPortableStage<C extends Camera=PerspectiveCamera,S extends Surface=HTMLCanvasElement>(
  options:PortableStageOptions<C,S>
):PortableStage<C,S>;
export {};
