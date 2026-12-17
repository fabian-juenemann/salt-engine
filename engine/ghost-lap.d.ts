export interface GhostPose {
  x:number;y:number;z:number;yaw:number;pitch:number;roll:number;speed:number;
}
export interface GhostRecord {time:number;splits:number[];samples:number[]}
export interface GhostLimits {capacity?:number;splitCount?:number;maxSpeed?:number;maxTime?:number;maxPose?:number}
export class GhostLap {
  constructor(options?:{capacity?:number;hz?:number});
  readonly capacity:number;readonly full:boolean;readonly buffer:Float32Array;
  reset():this;
  /** Monotone seconds and metres. Set finish for the exact final sample. */
  take(pose:GhostPose,time:number,progress:number,finish?:boolean):boolean;
  save(time:number,splits?:number[]):GhostRecord;
}
export function validGhost(value:unknown,length:number,limits?:GhostLimits):value is GhostRecord;
export function sampleGhost(record:GhostRecord|null|undefined,time:number,out:Partial<GhostPose>):out is GhostPose;
export function ghostTime(record:GhostRecord|null|undefined,progress:number):number|null;
