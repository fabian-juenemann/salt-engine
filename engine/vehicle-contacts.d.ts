import type {Vehicle} from './vehicle.js';

/** World XZ centre in metres. Obstacle heights are absolute world Y. */
export interface VehicleObstacleBase {
  x:number;
  z:number;
  /** Side contacts only. Omitted limits extend indefinitely. */
  minY?:number;
  maxY?:number;
  /** Normal closing speed in m/s needed to disable this obstacle. Omit for a solid object. */
  breakSpeed?:number;
  /** Fraction of normal speed lost when the object breaks. Default .15. */
  damping?:number;
}
export type VehicleObstacle = VehicleObstacleBase & (
  | {radius:number;width?:never;length?:never;yaw?:number}
  /** Full local X and Z dimensions. Yaw about +Y in radians. */
  | {width:number;length:number;yaw?:number;radius?:never}
);

/** Borrowed for the duration of onHit. Copy all values needed by later frames. */
export interface VehicleHit {
  readonly id:number;
  /** World contact in metres. */
  readonly x:number;readonly y:number;readonly z:number;
  /** Horizontal world normal pointing from the obstacle into the vehicle. */
  readonly nx:number;readonly nz:number;
  /** Local body point and inward unit vector for Dents. Local CG is (0,car.cg,0). */
  readonly point:Float64Array;
  readonly inward:Float64Array;
  /** Incoming normal speed in m/s and applied normal impulse in N s. */
  readonly speed:number;
  readonly impulse:number;
  /** 0 through 1. Reduced by damping on a breakthrough. */
  readonly severity:number;
  readonly broken:boolean;
  /** Simulation time in seconds and fraction of the current fixed step. */
  readonly time:number;
  readonly fraction:number;
}
export interface VehicleContactOptions {
  /** Complete vehicle footprint centred under the CG. Defaults 1.88 by 4.44 m. */
  width?:number;
  length?:number;
  /** Vertical span measured above the local road origin. Defaults .16 through 1.66 m. */
  bottom?:number;
  top?:number;
  /** Sparse index cell side in metres. Default 8. */
  cellSize?:number;
  /** Hard limits on static shape count and cell references. Defaults 32768 and 131072. */
  maxObstacles?:number;
  maxLinks?:number;
  /** Maximum contacts in one fixed step, 1 through 16. Default 4. */
  maxContacts?:number;
  /** Per vehicle and obstacle event delay in seconds. Default .15. */
  cooldown?:number;
  /** Event threshold and full-severity normal speeds in m/s. Defaults .45 and 16. */
  minSpeed?:number;
  fullSpeed?:number;
  /** Solid contact bounce and sliding friction, both 0 through 1. Defaults .08 and .25. */
  restitution?:number;
  friction?:number;
  onHit?:(hit:VehicleHit,car:Vehicle)=>void;
}
export class VehicleContacts {
  constructor(options?:VehicleContactOptions);
  readonly bottom:number;readonly top:number;readonly cellSize:number;
  readonly maxObstacles:number;readonly maxLinks:number;readonly maxContacts:number;
  readonly cooldown:number;readonly minSpeed:number;readonly fullSpeed:number;
  readonly restitution:number;readonly friction:number;
  onHit?:VehicleContactOptions['onHit'];
  /** Registered shapes including inactive ones, occupied cells, links and typed-array bytes. */
  readonly count:number;readonly cells:number;readonly links:number;readonly bytes:number;
  /** Active broad-phase candidates and actual sweep tests in the last resolve call. */
  readonly candidates:number;readonly tested:number;
  /** True when a contact or sweep limit clamped remaining horizontal travel. */
  readonly limited:boolean;
  /** Append a static circle or oriented box. Returns a stable zero-based id. */
  add(shape:VehicleObstacle):number;
  active(id:number):boolean;
  setActive(id:number,enabled:boolean):this;
  /** Reactivate every registered shape and clear event cooldowns. */
  reset():this;
  /** Release index arrays, forget all obstacles and invalidate their ids. */
  clear():this;
  /** Run first in Vehicle.afterStep. Returns the number of resolved contacts. */
  resolve(car:Vehicle,h:number,time?:number):number;
  /** Bound resolve callback for Vehicle construction. */
  readonly afterStep:(car:Vehicle,h:number,time:number)=>number;
}
