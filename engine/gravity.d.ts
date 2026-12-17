import type {Vector3} from 'three';
import type {Physics,PhysicsVector} from './physics.js';

export interface GravityZone {
  center?:PhysicsVector;
  radius?:number;
  /** Local target acceleration in world units per second squared. Defaults to zero. */
  gravity?:PhysicsVector;
  /** Positive pulls inward, negative pushes outward. Softened in the central 5%. */
  radial?:number;
  /** Width of the smooth transition inside the outer radius. */
  feather?:number;
  /** Bit mask matched against each dynamic body's collision group. */
  mask?:number;
}
export class LocalGravity {
  constructor(physics:Physics,options?:{maxZones?:number});
  readonly maxZones:number;
  readonly size:number;
  add(options?:GravityZone):number;
  update(id:number,changes:GravityZone):this;
  remove(id:number):boolean;
  sample(point:PhysicsVector,out?:Vector3,group?:number):Vector3;
  clear():this;
  dispose():void;
}
