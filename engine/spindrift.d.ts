import type {Mesh} from 'three';
export interface SpindriftOptions {radius?:number;count?:number;seed?:number}
export interface SpindriftFrame {windX?:number;windZ?:number;intensity?:number;ground?:number;pixels?:number}
export class Spindrift {
  constructor(options?:SpindriftOptions);
  readonly mesh:Mesh;readonly radius:number;readonly count:number;
  update(seconds:number,frame?:SpindriftFrame):this;
  dispose():void;
}
