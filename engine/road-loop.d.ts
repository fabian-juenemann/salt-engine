import type {RoadSample,RoadSurface} from './road-surface.js';
export type RoadKnot=readonly [x:number,y:number,z:number,bankDegrees?:number];
export interface RoadLoopOptions {spacing?:number;precision?:number;margin?:number;cellSize?:number}
export interface RoadStation {
  x:number;y:number;z:number;tx:number;tz:number;s:number;bank:number;grade:number;change:number;curve:number;
}
export interface RoadProjection extends RoadStation {u:number}
export class RoadLoop {
  constructor(knots:readonly RoadKnot[],options?:RoadLoopOptions);
  readonly count:number;readonly ds:number;readonly length:number;readonly indexBytes:number;
  readonly nodes:readonly RoadStation[];
  at<T extends object={}>(distance:number,offset?:number,out?:T):T & RoadProjection;
  /** Return the nearest centreline point with lateral offset in u. */
  project<T extends object={}>(x:number,z:number,out?:T):T & RoadProjection;
  coarse<T extends object={}>(x:number,z:number,out?:T,stride?:number,reach?:number):T & RoadProjection;
  /** Sample a RoadSurface authored in lateral and longitudinal coordinates. */
  surface<T extends object={}>(bed:Pick<RoadSurface,'sample'>,x:number,z:number,out?:T,halfWidth?:number,curb?:number):T & RoadSample;
}
export function wrap(distance:number,length:number):number;
export function deltaAlong(to:number,from:number,length:number):number;
export interface SpeedEnvelopeOptions {maxSpeed?:number;lateral?:number;braking?:number;acceleration?:number;window?:number}
export function speedEnvelope(track:Pick<RoadLoop,'count'|'ds'|'nodes'>,options?:SpeedEnvelopeOptions):Float32Array;
export interface SteeringSetup {wheelbase:number;steering:number;steerFalloff:number}
export interface GuidePose {
  x:number;z:number;yaw:number;speed:number;wheels?:readonly {wetness?:number}[]
}
export interface GuideControl {steer:number;throttle:number;brake:number;reverse:boolean;handbrake:number}
export interface GuidePoint {x:number;yaw:number}
export interface ForwardGuideOptions extends Partial<SteeringSetup> {cruise?:number;boost?:number}
export function pursuitSteering(pose:Pick<GuidePose,'yaw'|'speed'>,dx:number,dz:number,car:SteeringSetup,speed?:number):number;
export class ForwardGuide<W=unknown> implements SteeringSetup {
  constructor(sample:(world:W,z:number,out:GuidePoint)=>void,options?:ForwardGuideOptions);
  readonly wheelbase:number;readonly steering:number;readonly steerFalloff:number;
  update<T extends object={}>(pose:GuidePose,world:W,stopZ:number,out?:T):T & GuideControl;
}
