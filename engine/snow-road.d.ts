import type {SnowBed,SnowBrush} from './snow-bed.js';
import type {RoadSample} from './road-surface.js';
export interface SnowContact extends RoadSample {nx:number;ny:number;nz:number;snow:number;ice:number;pack:number}
export class SnowRoad {
  constructor(bed:SnowBed,ground?:{sample(x:number,z:number,out?:object):RoadSample}|null);
  readonly bed:SnowBed;
  sample<T extends object={}>(x:number,z:number,out?:T):T & SnowContact;
  contact(x:number,z:number,options?:SnowBrush):number;
}
