import type {SeaSample} from './storm-sea.js';
export interface HullState {
  x:number;y:number;z:number;yaw:number;pitch:number;roll:number;
  heave:number;vY:number;slam:number;port:number;starboard:number;
}
export interface SeaMotionOptions {length?:number;beam?:number;draft?:number;heave?:number;pitch?:number;roll?:number}
export interface SeaProvider {sample(x:number,z:number,out:Partial<SeaSample>):{y:number;dx?:number;dz?:number}|{height:number;dx?:number;dz?:number}}
export class SeaMotion {
  constructor(options?:SeaMotionOptions);
  readonly length:number;readonly beam:number;draft:number;
  reset():HullState;
  /** Metres, seconds and radians. Reuses one state. Bow +Z, rotation order YXZ. */
  step(dt:number,sea:SeaProvider,x?:number,z?:number,yaw?:number,speed?:number):HullState;
}
