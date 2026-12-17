import type {BufferAttribute} from 'three';

export interface LaneOptions {
  end?:number; centre?:number; side?:-1|1; r?:number; guide?:number; period?:number; stride?:number;
  height?:number; span?:number; slow?:number; delay?:number; beats?:number; amplitude?:number; offset?:number;
}
export interface WalkLane {
  end:number; centre:number; side:-1|1; r:number; length:number; cycles:number; height:number; width:number;
  period:number; stride:number; offset:number; station:number; span:number; lane:number; slow:number; delay:number;
  tempo:number; amplitude:number; x:number; z:number; sin:number; cos:number; speed:number; phase:number;
  d:number; turn:number; face:number; partner?:number;
}
export function walkLane(options?:LaneOptions):WalkLane;
export function advanceLane<T extends WalkLane>(row:T,seconds:number):T;
export function laneFoot(row:WalkLane,forward:number,out:BufferAttribute,i:number,phase:number,lead:number,lateral?:number):void;
export const laneFootGLSL:string;
export function contactClock(options?:{sample?:number;contact?:number;offset?:number}):{
  bakePhase(f:number):number;
  posePhase(t:number):number;
  glsl:string;
};
export function gesturePulse(t:number,a:number,b:number,c:number,d:number):number;
export type GestureEvent=readonly [attack:number,on:number,release:number,off:number,weight?:number];
export function gestureCues<K extends string>(channels:Record<K,readonly GestureEvent[]>):<T extends object>(row:T,t:number)=>T&Record<K,number>;

export interface EncounterRow {x:number;z:number;sin:number;side:number}
export class LaneSweep<T extends {x:number}=EncounterRow> {
  constructor(threshold?:number);
  readonly threshold:number;
  readonly rows:readonly T[];
  readonly start:number;
  readonly end:number;
  update(rows:readonly T[]):this;
  window(lo:number,hi:number):this;
}
export function passingGlance(row:EncounterRow&{partner?:number;offset:number;turn:number},
  others:readonly EncounterRow[]|LaneSweep<EncounterRow>):number;
