import type {SnowBed} from './snow-bed.js';
export interface DriftSettings {
  fixedDt?:number;maxSubsteps?:number;threshold?:number;rate?:number;slopeGain?:number;
  packResist?:number;packRate?:number;maxFraction?:number;
}
export class SnowDrift {
  constructor(bed:SnowBed,options?:DriftSettings);
  /** Elapsed seconds and wind components in metres per second. */
  step(dt:number,windX:number,windZ:number):void;
}
