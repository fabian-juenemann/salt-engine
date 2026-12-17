import type {RippleField} from './ripples.js';
export interface HullWakeOptions {beam?:number;length?:number;power?:number;spacing?:number;maxSamples?:number}
export class HullWake {
  constructor(field:RippleField,options?:HullWakeOptions);
  reset():this;
  move(x:number,z:number,dt:number):number;
}
