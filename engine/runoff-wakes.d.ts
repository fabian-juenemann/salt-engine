import type {Rain,RainImpacts} from './rain.js';
import type {RunoffLayer} from './runoff-layer.js';
import type {RunoffField} from './runoff.js';

export interface RunoffWakesOptions {
  /** Minimum displayed water depth in metres. Default 0.0015. */
  minDepth?:number;
  /** Positive nominal downward impulse in metres. Default 0.0017. */
  amplitude?:number;
  /** Radius in metres. Defaults to 1.35 ripple cells. */
  radius?:number;
}
export class RunoffWakes {
  constructor(rain:Rain,layer:RunoffLayer,waves:RainImpacts,options?:RunoffWakesOptions);
  readonly rain:Rain;
  readonly layer:RunoffLayer;
  readonly waves:RainImpacts;
  readonly minDepth:number;
  readonly amplitude:number;
  readonly radius:number;
  /** Total accepted impacts since construction. */
  readonly contacts:number;
  /** Advances the Rain volume once. The caller advances the ripple field separately. */
  update(dt:number,intensity:number,pixels?:number):number;
}
export interface RunoffVelocity {x:number;z:number;depth:number}
/** The last solver substep in seconds converts edge transfers to m/s. Writes to out. */
export function runoffVelocity<T extends RunoffVelocity>(field:RunoffField,x:number,z:number,step:number,out:T):T;
