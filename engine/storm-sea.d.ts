import type {SeaTrail} from './sea-trail.js';
import type {Mesh} from 'three';
import type {Swell} from './swell.js';
import type {Vortex} from './vortex.js';
import type {Lighting,SunFilter} from './lighting.js';
export interface StormSeaOptions {vortex?:Vortex|null;swell?:Swell|null;trail?:SeaTrail|null;lean?:boolean;level?:number;seed?:number;filter?:SunFilter|false|null}
export interface SeaSample {y:number;dx:number;dz:number}
export class StormSea {
  constructor(light:Lighting,options?:StormSeaOptions);
  readonly mesh:Mesh;
  update(seconds:number,frame?:{intensity?:number;seaIntensity?:number|null;flash?:number;windX?:number;windZ?:number}):this;
  sample(x:number,z:number,out?:Partial<SeaSample>):SeaSample;
  dispose():void;
}
