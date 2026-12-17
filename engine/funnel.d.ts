import type {Texture,Mesh,Data3DTexture} from 'three';
import type {Vortex} from './vortex.js';
export interface FunnelOptions {noise:Texture;vapor?:Data3DTexture|null;seed?:number;segments?:number;rings?:number}
export interface FunnelFrame {intensity?:number;sun?:{x:number;y:number;z:number};flash?:number;wet?:number}
export class Funnel {
  constructor(vortex:Vortex,options:FunnelOptions);
  readonly mesh:Mesh;readonly vortex:Vortex;
  update(seconds:number,frame?:FunnelFrame):this;
  dispose():void;
}
