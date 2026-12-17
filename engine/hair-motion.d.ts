import type {Object3D} from 'three';
import type {CubicLocks} from './locks.js';

export class HairMotion {
  constructor(first:CubicLocks,...others:CubicLocks[]);
  enabled:boolean;
  breeze:number;
  gust(power?:number):this;
  reset():this;
  /** Pass seconds and a posed parent in metres. Returns whether to request another frame. */
  step(dt:number,pivot:Pick<Object3D,'position'|'quaternion'>):boolean;
  /** Remove motion and restore the original lock materials. */
  dispose():void;
}
