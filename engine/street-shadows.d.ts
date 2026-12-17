import type {Vector3,IUniform} from 'three';
type Point=Vector3|readonly [number,number,number];
export class StreetShadows {
  constructor(options?:{capacity?:number});
  readonly capacity:number;readonly header:string;readonly uniforms:Record<string,IUniform>;
  /** The occluder is a horizontal cross section at center.y. The second half extent is unused. */
  set(slot:number,center:Point,halfExtents:Point,heading?:number,weight?:number):this;
  off(slot:number):this;
  visibility(point:Point,lampVector:Point):number;
  dispose():void;
}
