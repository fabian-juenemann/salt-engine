import type {WeatherFrame} from './weather.js';
import type {Lighting} from './lighting.js';
export interface NightOptions {
  /** Relative lunar appearance from moonless (0) to full (1). Default .72. */
  moon?:number;
  /** Artificial skyglow from rural (0) to dense city (1). */
  city?:number;
  /** Perceptual visibility floor, 0 to 1. */
  adaptation?:number;
}
export class NightLight {
  constructor(options?:NightOptions);
  moon:number;city:number;adaptation:number;
  /** Apply once to a fresh weather sample. WeatherCycle already does this by default. */
  apply(frame:WeatherFrame,light?:Lighting|null):WeatherFrame;
}
