import type {Mesh} from 'three';
import type {Vortex} from './vortex.js';
export interface DebrisFrame {intensity?:number;wet?:number;flash?:number}
export class VortexDebris {
  constructor(vortex:Vortex,options?:{count?:number;seed?:number});
  readonly mesh:Mesh;
  update(seconds:number,frame?:DebrisFrame):this;
  dispose():void;
}
