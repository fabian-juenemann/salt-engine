import type {Sprite,Vector3} from 'three';
import type {CanvasRendererOptions,CanvasReport} from './fallback.js';
import {CanvasRenderer} from './fallback.js';
type Surface=HTMLCanvasElement|OffscreenCanvas;
export interface CanvasBackdropOptions {
  sky?:string;horizon?:string;stars?:number;seed?:number;
  moon?:{at?:readonly [number,number,number];radius?:number;color?:string};
  water?:{level?:number};islands?:{color?:string};
}
export interface BackdropCanvasOptions<C extends Surface=HTMLCanvasElement> extends Omit<CanvasRendererOptions<C>,'partial'> {
  environment?:CanvasBackdropOptions;
}
export class BackdropCanvasRenderer<C extends Surface=HTMLCanvasElement> extends CanvasRenderer<C> {
  constructor(options:BackdropCanvasOptions<C>);
  time:number;
  readonly glows:Set<Sprite>;
  readonly effects:{burst(at:Vector3,tint?:string,time?:number):void;reset():void;readonly bytes:number};
  report():CanvasReport&{backdropBytes:number};
  dispose():void;
}
