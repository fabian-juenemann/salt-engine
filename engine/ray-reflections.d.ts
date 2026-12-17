import type {Color,Vector3,IUniform} from 'three';
import type {SurfaceLamp} from './lighting.js';
type Point=Vector3|readonly [number,number,number];
export interface RayHit {
  index:number;distance:number;u:number;v:number;point:Vector3;normal:Vector3;radiance:Color;
}
export class RayReflections implements SurfaceLamp {
  /** wetOnly expects WetGround.surface. Use max with an existing reflection to avoid counting the same emitter twice. */
  constructor(options?:{capacity?:number;weight?:number;lamp?:SurfaceLamp|null;wetOnly?:boolean;composite?:'add'|'max'});
  readonly capacity:number;readonly bytes:number;weight:number;
  readonly header:string;readonly apply:string;readonly uniforms:Record<string,IUniform>;
  /** Cross of world-space half axes U and V is the emitting side. Colors are linear. */
  set(index:number,center:Point,axisU:Point,axisV:Point,color:Color|readonly [number,number,number],power?:number):this;
  setPower(index:number,power:number):this;
  off(index:number):this;
  trace(origin:Point,direction:Point):RayHit|null;
  dispose():void;
}
