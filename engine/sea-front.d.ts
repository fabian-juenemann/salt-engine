import type {StormSea} from './storm-sea.js';
import type {Vortex} from './vortex.js';
import type {Swell,SwellOptions} from './swell.js';
import type {FunnelFrame} from './funnel.js';
export interface SeaFrame extends FunnelFrame {
  windX?:number;windZ?:number;
  /** Independent wave strength. Set null to follow intensity again. */
  seaIntensity?:number|null;
}
export interface SeaEffect {update(seconds:number,state:SeaFrame):void}
export interface SeaFrontOptions extends SeaFrame {
  vortex?:Vortex;sea?:StormSea;swell?:Swell;effects?:SeaEffect[]
}
export class SeaFront {
  constructor(options?:SeaFrontOptions);
  readonly time:number;readonly state:Readonly<SeaFrame>;readonly canLaunch:boolean;
  set(patch:SeaFrame,smoothSec?:number):this;
  add(effect:SeaEffect):this;
  remove(effect:SeaEffect):this;
  launch(opts?:SwellOptions):boolean;
  step(dt:number):this;
}
