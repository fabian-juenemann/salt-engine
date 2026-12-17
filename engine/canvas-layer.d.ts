export type LayerContext = CanvasRenderingContext2D|OffscreenCanvasRenderingContext2D;
export class CanvasLayer<Key=unknown>{
  constructor(paint:(ctx:LayerContext,key:Key)=>void,options?:{bytes?:number;alpha?:boolean});
  /** Estimated RGBA8 bytes of the extra backing bitmap only. */
  readonly bytes:number;
  /** False means the painter ran directly, or the backing size was zero. */
  draw(target:LayerContext,key:Key,cache?:boolean):boolean;
  invalidate(release?:boolean):this;
  dispose():void;
}
