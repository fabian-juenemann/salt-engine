import type {SnowBed} from './snow-bed.js';
import type {SnowDrift} from './snow-drift.js';
export interface SnowClockOptions {drift?:SnowDrift|null;period?:number;maxCatchup?:number}
export interface SnowWeather {windX?:number;windZ?:number;snowfall?:number;melt?:number;freeze?:number}
export class SnowClock {
  constructor(bed:SnowBed,options?:SnowClockOptions);
  clear():void;
  step(dt:number,weather?:SnowWeather):boolean;
}
