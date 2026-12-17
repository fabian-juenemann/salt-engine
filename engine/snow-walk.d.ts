import type {SnowBed} from './snow-bed.js';
export interface BootOptions {
  /** Radians measured from positive X towards positive Z. */
  angle?:number;left?:boolean;length?:number;width?:number;depth?:number;compact?:number;
}
export interface SnowStep {x:number;z:number;angle:number;left:boolean;removed:number}
export interface WalkOptions extends Omit<BootOptions,'angle'> {
  scale?:number;stride?:number;stance?:number;toeOut?:number;
  /** Payload is reused for every step. Copy it before storing. */
  onStep?:(step:SnowStep)=>void;
}
export function bootPrint(bed:SnowBed,x:number,z:number,options?:BootOptions):number;
export class SnowWalk {
  constructor(bed:SnowBed,options?:WalkOptions);
  scale:number;callback:((step:SnowStep)=>void)|null;
  reset():void;
  /** Walk along a segment and place at most the last 512 steps in the field. */
  move(x:number,z:number):number;
}
