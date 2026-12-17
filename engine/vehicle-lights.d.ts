import type {Vector3,Matrix4} from 'three';
import type {StreetShadows} from './street-shadows.js';
type Point = Vector3 | readonly [number,number,number] | Float32Array;
export interface VehicleLightOptions {
  target?:StreetShadows;capacity?:number;halfExtents?:Point;centerY?:number;
  fadeIn?:number;fadeOut?:number;hysteresis?:number;maxDistance?:number;
  snapDistance?:number;snapSpeed?:number;
}
/** Select important vehicles without allocating or rebuilding geometry per frame. Local +Z is forward. */
export class VehicleLights {
  constructor(target?:StreetShadows|VehicleLightOptions|null,options?:VehicleLightOptions);
  readonly capacity:number;
  target:StreetShadows|null;
  begin(eye:Point):this;
  offer(id:number|string,transform:Matrix4|ArrayLike<number>,visible?:boolean,halfExtents?:Point|null):this;
  end(dt?:number,weight?:number,target?:StreetShadows|null):this;
  reset(target?:StreetShadows|null):this;
}
