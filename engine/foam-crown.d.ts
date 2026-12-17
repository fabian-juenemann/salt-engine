import type {Mesh,Texture} from 'three';
import type {Vortex} from './vortex.js';
import type {FunnelFrame} from './funnel.js';
export class FoamCrown {
  constructor(vortex:Vortex,options:{noise:Texture;seed?:number});
  readonly mesh:Mesh;
  update(seconds:number,state?:FunnelFrame):this;
  dispose():void;
}
