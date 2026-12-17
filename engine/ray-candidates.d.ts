import type {PerspectiveCamera,Color} from 'three';
import type {RayReflections} from './ray-reflections.js';
type Point=readonly [number,number,number];
export interface RayEmitter {
  center:Point;halfU:Point;halfV:Point;color:Point|Color;
  normal?:Point;power?:number;roughness?:number;
}
export class RayCandidates {
  constructor(options?:{items?:readonly RayEmitter[];capacity?:number;fade?:number;
    maxDistance?:number;planeY?:number;roughness?:number;hysteresis?:number});
  readonly capacity:number;
  reset():void;
  update(dt:number,camera:PerspectiveCamera,level:number,reflector:RayReflections,cut?:boolean):void;
}
