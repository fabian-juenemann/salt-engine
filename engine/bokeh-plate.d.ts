import type {CanvasTexture} from 'three';
type RGB=readonly [red:number,green:number,blue:number];

export interface PlatePainter {
  readonly context:CanvasRenderingContext2D|OffscreenCanvasRenderingContext2D;
  readonly aspect:number;
  /** Coordinates are in canvas heights. Both radii are positive. */
  soft(x:number,y:number,rx:number,ry:number,rgb:RGB,gain?:number,disc?:boolean):void;
  /** Add a glow, an optical disc and optionally a reflected streak. */
  lamp(x:number,y:number,radius:number,rgb:RGB,gain?:number):void;
}
export interface BokehPlateOptions {
  height?:number;
  aspect?:number;
  /** Return the vertical coordinate of a streak, or skip it with null or undefined. */
  reflect?:(x:number,y:number,radius:number)=>number|null|undefined;
  /** Resized and cleared on entry. Keep it dedicated to the texture. */
  canvas?:HTMLCanvasElement|OffscreenCanvas;
  name?:string;
}
export function bokehPlate(paint:(brush:PlatePainter)=>void,options?:BokehPlateOptions):CanvasTexture;
