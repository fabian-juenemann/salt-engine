import type {SnowBed} from './snow-bed.js';
export type BrushMode='push'|'deposit'|'sweep';
export interface SnowBrushOptions {mode?:BrushMode;radius?:number;depth?:number}
export class SnowBrush {
  constructor(bed:SnowBed,options?:SnowBrushOptions);
  radius:number;depth:number;mode:BrushMode;readonly bed:SnowBed;
  reset():void;
  /** Cursor samples in world meters. Returns cubic meters affected by this segment. */
  move(x:number,z:number):number;
}
