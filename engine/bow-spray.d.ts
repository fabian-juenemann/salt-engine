import type {Mesh} from 'three';
export interface SprayFrame {x?:number;y?:number;z?:number;yaw?:number;speed?:number;slam?:number;windX?:number;windZ?:number;intensity?:number}
export class BowSpray {
  constructor(options?:{length?:number;beam?:number;count?:number;seed?:number});
  readonly mesh:Mesh;readonly count:number;
  update(seconds:number,frame?:SprayFrame):this;
  dispose():void;
}
