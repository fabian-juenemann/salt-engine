import {ComfortTraffic} from './traffic-comfort.js';
import type {ComfortOptions} from './traffic-comfort.js';
import type {LanePose,TrafficId,TrafficVehicle} from './traffic.js';

export interface LaneAssistOptions extends ComfortOptions{
  /** Distance travelled during a lane change. Default 22.4 metres. */
  span?:number;
  /** Maximum lateral offset before a gap opens. Default 0.312 metres. */
  trim?:number;
  /** Minimum speed required to start a merge, in m/s. Default 8 km/h. */
  minMergeSpeed?:number;
  /** Use the original Traffic solver to replay older commands. */
  legacy?:boolean;
}
export interface LanePairOptions{
  /** Closed intervals along the common route where a merge can start. */
  sections?:readonly (readonly [start:number,end:number])[];
  /** Steering fades in and out at these longitudinal coordinates. */
  fade?:readonly [number,number,number,number];
}
export interface CrossingOptions{
  /** Centre of the crossing on every participating lane. */
  at:number;
  width?:number;
  stop?:number;
  clear?:number;
  /** Time to wait after all approaches are secured, in seconds. */
  amber?:number;
}
export interface LaneChange{
  readonly id:TrafficId;
  readonly to:TrafficId;
  readonly begin:number;
  readonly span:number;
  readonly shift:number;
  readonly side:number;
}
export interface AssistedVehicle extends TrafficVehicle{
  merge:LaneChange|null;
  lateral?:Readonly<{offset:number,slope:number}>;
}
export type AssistedPose=LanePose & Pick<TrafficVehicle,'id'|'speed'|'braking'|'travelled'|'length'> & {
  indicator:number;
};
export function lanePose(vehicle:TrafficVehicle & Partial<Pick<AssistedVehicle,'merge'|'lateral'>>,
  lag?:number,out?:Partial<AssistedPose>):AssistedPose;
export class LaneAssist extends ComfortTraffic{
  constructor(options?:LaneAssistOptions);
  readonly hz:number;
  readonly hasCrossing:boolean;
  readonly merge:LaneChange|null;
  readonly signal:'green'|'amber'|'red';
  pair(from:TrafficId,to:TrafficId,options?:LanePairOptions):this;
  crossing(lanes:readonly TrafficId[],options:CrossingOptions):this;
  request(red?:boolean):this;
  /** Hold controls until replaced. Null pedal delegates speed to traffic. */
  drive(id?:TrafficId|null,pedal?:number|null,steer?:number):this;
  sample(id:TrafficId,out?:Partial<AssistedVehicle>):AssistedVehicle|null;
  at(index:number):Readonly<AssistedVehicle>|null;
}
