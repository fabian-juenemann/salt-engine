import type {CatmullRomCurve3} from 'three';
export type SeaRouteState={x:number;z:number;yaw:number;speed:number;distance:number;turnRate:number};
export interface SeaRouteOptions {
  points?:Array<[number,number]|{x:number;z:number}>;speed?:number;closed?:boolean;distance?:number;offset?:number;
  curve?:CatmullRomCurve3;curveType?:'centripetal'|'catmullrom'|'chordal';tension?:number
}
export class SeaRoute {
  constructor(options?:SeaRouteOptions);
  readonly length:number;readonly state:SeaRouteState;speed:number;readonly closed:boolean;
  step(dt?:number,speed?:number):SeaRouteState;
  reset(distance?:number):SeaRouteState;
  dispose():void;
}
