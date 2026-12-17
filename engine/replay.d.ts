import type {Quaternion,Vector3} from 'three';
import type {Structure} from './structure.js';

export interface ReplayOptions {
  /** Requested history window in seconds. Default 6. */
  seconds?:number;
  /** Requested capacity per second. StructureReplay samples at most once per advance. */
  hz?:number;
  /** Hard limit on replay-owned typed array payloads. Default 4 MiB. */
  maxBytes?:number;
}
export class PoseTrack {
  constructor(items:number,options?:ReplayOptions);
  readonly items:number;
  readonly seconds:number;
  readonly hz:number;
  readonly capacity:number;
  readonly bytes:number;
  readonly count:number;
  readonly start:number;
  readonly end:number;
  readonly time:number;
  /** Stage a pose. Unchanged items carry over from the previous capture. */
  write(i:number,p:{x:number;y:number;z:number},q:{x:number;y:number;z:number;w:number},state?:number):this;
  /** Append a monotone timestamp or replace the latest sample at the same time. */
  capture(t:number):this;
  sample(t:number):this;
  /** Read into Three.js outputs and return the state byte at the sampled time. */
  read(i:number,p:Vector3,q:Quaternion):number;
  clear():this;
  dispose():void;
}
export class StructureReplay {
  constructor(wall:Structure,options?:ReplayOptions);
  /** One pose channel per permitted moving body, capped at the block count. */
  readonly channels:number;
  readonly bytes:number;
  readonly capacity:number;
  readonly count:number;
  readonly start:number;
  readonly end:number;
  readonly time:number;
  readonly rate:number;
  /** Increments on each new recording. */
  readonly take:number;
  /** Subtract from a solver timestamp during a step for take-relative time. */
  readonly timeOrigin:number;
  /** Last displayed interval. Rate is zero for a seek. Read after each replay advance. */
  readonly span:Readonly<{id:number;from:number;to:number;rate:number}>;
  readonly recording:boolean;
  readonly replaying:boolean;
  /** Start a new take with the current mesh as the initial frame. */
  record():this;
  seek(seconds:number):this;
  play(rate?:number):this;
  /** Advance the live solver or replay, flush the mesh, and report visual changes. */
  advance(dt:number):boolean;
  /** Return to the exact live mesh. The solver was paused while replaying. */
  resume():this;
  clear():this;
  dispose():void;
}
