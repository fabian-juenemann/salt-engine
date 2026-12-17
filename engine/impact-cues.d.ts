import type {Camera,Vector4} from 'three';
import type {Physics} from './physics.js';
import type {PoseTrack} from './replay.js';
import type {TimeTrack} from './time.js';

export interface BakedHit{
  at:number;speed:number;position:readonly [number,number,number];
}
export interface ImpactBakeOptions{
  seconds?:number;maxBytes?:number;interval?:number;maxHits?:number;
}
/** Advances the borrowed world. The caller owns the returned PoseTrack. */
export function bakeImpacts(world:Physics,bodies:readonly ReturnType<Physics['add']>[],options?:ImpactBakeOptions):{
  poses:PoseTrack;hits:BakedHit[];dropped:number;omitted:number
};
/** Crossing times relative to start, over the world-time interval (start, end]. */
export function impactTimes<T extends {at:number}>(track:TimeTrack,hits:readonly T[],start:number,end:number):{
  hit:T;at:number;soundScale:number
}[];
export class ImpactRings{
  constructor(hits:readonly BakedHit[],options?:{count?:number;duration?:number;speed?:number});
  /** Reused XZ centre, radius and strength vectors for a surface shader. */
  readonly rings:Vector4[];
  seek(time:number,still?:boolean):Vector4[];
}
export class ImpactCamera{
  constructor(camera:Camera);
  readonly active:boolean;
  /** Negative time or zero strength cancels. Apply after an orbit or shot update. */
  seek(elapsed:number,strength?:number,distance?:number):this;
}
