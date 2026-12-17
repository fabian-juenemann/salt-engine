import type {Mesh,Texture} from 'three';
import type {Vortex} from './vortex.js';
export class Supercell {
  constructor(vortex:Vortex,options?:{noise?:Texture});
  readonly mesh:Mesh;
  update(seconds:number,frame?:{intensity?:number;flash?:number;sun?:{x:number;y:number;z:number}}):this;
  dispose():void;
}
