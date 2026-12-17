import type {Mixer} from './audio.js';

export interface CabinCueOptions{
  /** A dedicated voice group. Default cabin. */
  group?:string;
  /** Cache key for a dry relay click. */
  relay?:string;
  /** Cache key for a half-second rubber sweep. */
  sweep?:string;
  gain?:number;
  /** Blink cycles per second. */
  hz?:number;
}
export interface CabinStroke{
  readonly stroke:number;
  readonly strokeDuration:number;
}
export interface CabinCues{
  update(mixer:Mixer|null,pane?:CabinStroke|null,side?:number,time?:number):void;
  stop():void;
  report():{wipes:number,clicks:number};
  dispose():void;
}
export function indicatorPulse(side:number,time:number,hz?:number):number;
export function createCabinCues(options?:CabinCueOptions):CabinCues;
