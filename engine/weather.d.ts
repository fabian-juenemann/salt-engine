import type {WeatherCycle as Cycle,WeatherCycleOptions as BaseOptions} from './weather.base.js';
import type {NightLight,NightOptions} from './night-light.js';
export {Snow,yawForSun,sunVector} from './weather.base.js';
export type {WeatherKey,WeatherFrame,SnowOptions,SunSide} from './weather.base.js';
export interface WeatherCycleOptions extends BaseOptions {
  /** A shared sky control, settings, or false to retain the original bright sky. */
  night?:NightLight|NightOptions|false;
}
export class WeatherCycle extends Cycle {
  constructor(options?:WeatherCycleOptions);
  readonly night:NightLight|null;
}
