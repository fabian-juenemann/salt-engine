import type {Group,IUniform,Object3D,Vector3} from 'three';
/** Pivot X, start and end radii in metres, sweep limit in radians from -X toward +Y. */
export type WiperMount=readonly [number,number,number,number];
export interface WindscreenOptions {
  root?:Object3D; lighting?:{uniforms:Record<string,IUniform>}; lean?:boolean;
  width?:number; height?:number; base?:number; park?:number;
  /** Mutate out in local metres. Signed U runs -1..1 and V runs 0..1 with a 0.6% UV border. */
  pane?:(style:number,u:number,v:number,out:Vector3)=>void;
  /** Move p out from the pane by h metres. X,Y are local chart coordinates in metres. */
  lift?:(p:Vector3,h:number,x:number,y:number,style:number)=>void;
  wipers?:readonly [WiperMount,WiperMount];
  count?:number; seed?:number; style?:number;
}
export interface WindscreenFrame {
  time?:number; dt?:number; speed?:number; rain?:number; evening?:number; style?:number;
}
export interface Windscreen {
  readonly group:Group; readonly wet:boolean;
  /** 1 outward, -1 returning, 0 parked. Duration covers one half-stroke in seconds. */
  readonly stroke:1|-1|0; readonly strokeDuration:number;
  update(frame?:WindscreenFrame):void;
  clear():void;
  dispose():void;
}
export function createWindscreen(options?:WindscreenOptions):Windscreen;
