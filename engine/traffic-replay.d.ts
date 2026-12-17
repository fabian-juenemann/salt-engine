import type {LaneAssist} from './lane-assist.js';
import type {TrafficId} from './traffic.js';
import type {FixedStep} from './time.js';

export interface TrafficReplayOptions{
  /** Slots in the compact replay. Defaults to numeric vehicle IDs 0 through size-1. */
  ids?:readonly TrafficId[];
  /** A positive integer identifying the application fleet, layout and solver. */
  version?:number;
  /** Outer simulation step budget. Defaults to 8. */
  maxSteps?:number;
}
export interface TrafficReplayBudget{
  /** Refuse longer recordings before starting work. */
  maxTicks?:number;
}
export interface TrafficReplayCheck extends TrafficReplayBudget{
  vehicles:number;
  /** The LaneAssist tick rate. Defaults to 30. */
  hz?:number;
}
export type TrafficOrder=readonly [tick:number,slot:number,eighths:number|null,steer:number];
export interface TrafficRecording{
  readonly version?:number;
  readonly ticks:number;
  readonly changes:readonly number[];
  readonly drive?:readonly TrafficOrder[];
  readonly lag:number;
  readonly hash:number;
}
export interface TrafficReplayReport{
  readonly ticks:number;
  readonly vehicles:number;
  readonly stopped:number;
  readonly braking:number;
  /** Fleet mean in km/h. */
  readonly speed:number;
  readonly transfers:number;
  readonly hardBrakes:number;
  readonly dropped:number;
  readonly hash:number;
}
export function validTrafficReplay(value:unknown,options:TrafficReplayCheck):value is TrafficRecording;
export class TrafficReplay{
  /** Takes ownership of a populated, unstarted LaneAssist. */
  constructor(traffic:LaneAssist,options?:TrafficReplayOptions);
  readonly traffic:LaneAssist;
  readonly version:number;
  readonly clock:FixedStep;
  readonly orders:readonly TrafficOrder[];
  readonly toggles:readonly number[];
  readonly signal:LaneAssist['signal'];
  readonly wanted:boolean;
  readonly ticks:number;
  readonly transfers:number;
  readonly hardBrakes:number;
  drive(vehicle?:TrafficId|null,pedal?:number|null,steer?:number):boolean;
  request(red?:boolean):boolean;
  /** Advance the fleet and return residual seconds for lanePose. */
  advance(dt:number):number;
  read():TrafficReplayReport;
  snapshot():TrafficRecording;
  /** Only on a fresh instance. Abort rejects. Bad data or divergent output returns false. */
  replay(data:unknown,signal?:AbortSignal,options?:TrafficReplayBudget):Promise<boolean>;
  dispose():void;
}
