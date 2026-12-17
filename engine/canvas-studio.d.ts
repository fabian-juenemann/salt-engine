import type {CanvasRendererOptions,CanvasReport} from './fallback.js';
import {CanvasRenderer} from './fallback.js';
import type {Mesh} from 'three';

/** Fill width * height opaque RGBA pixels in display order. The renderer owns the array. */
export type BackdropPainter=(data:Uint8ClampedArray,width:number,height:number)=>void;
type Surface=HTMLCanvasElement|OffscreenCanvas;
export interface StudioCanvasOptions<C extends Surface=HTMLCanvasElement> extends CanvasRendererOptions<C> {
  /** Optional static background, repainted after a drawing buffer resize. */
  backdrop?:BackdropPainter|null;
  /** Fixed ground decal behind all moving objects. Must also belong to a cacheStatic root. */
  floor?:Mesh|null;
  /** Smooth high contrast steps from the CPU buffer before presentation. */
  smoothEdges?:boolean;
}
export interface StudioCanvasReport extends CanvasReport {
  /** Included in the total byte count. */
  backdropBytes:number;
  /** Filtered output buffer, included in total byte count. */
  edgeBytes:number;
}
export class StudioCanvasRenderer<C extends Surface=HTMLCanvasElement> extends CanvasRenderer<C> {
  constructor(options?:StudioCanvasOptions<C>);
  readonly floor:Mesh|null;
  readonly smoothEdges:boolean;
  setBackdrop(paint:BackdropPainter|null):this;
  report():StudioCanvasReport;
}
export {};
