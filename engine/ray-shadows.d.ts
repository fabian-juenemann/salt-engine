import type {Vector3,IUniform} from 'three';
import type {SunFilter} from './lighting.js';
type Point=Vector3|readonly [number,number,number];
export class RayShadows implements SunFilter {
  constructor(options?:{capacity?:number;softness?:number});
  readonly capacity:number;
  softness:number;
  readonly uniforms:Record<string,IUniform>;
  readonly header:string;
  /** A and B are world-space endpoints. Coincident endpoints create a sphere. */
  set(slot:number,a:Point,b:Point,radius:number):this;
  clear(slot?:number):this;
  visibility(x:number,y:number,z:number,sun:Point):number;
  dispose():void;
}
