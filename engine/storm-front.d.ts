import type {Tempest,TempestOptions,StormFrame} from './tempest.js';
export interface StormMix {wind:number;snow:number;rain:number;thunder:number;cloud:number;mist:number}
export type StormPreset='calm'|'flurry'|'blizzard'|'thunderstorm';
export type StormTarget=StormPreset|Partial<StormMix>;
export interface FrontFrame extends StormFrame,StormMix {speed:number}
export const stormPresets:Readonly<Record<StormPreset,Readonly<StormMix>>>;
export interface FrontOptions extends TempestOptions {initial?:StormTarget;windScale?:number;reducedMotion?:boolean}
export class StormFront {
  constructor(options?:FrontOptions);
  readonly time:number;readonly electric:number;readonly frame:FrontFrame;readonly tempest:Tempest;
  windScale:number;
  set(target:StormTarget,duration?:number):this;
  /** Time in seconds. Copy the frame if it must remain unchanged after the next update. */
  step(dt:number):FrontFrame;
}
