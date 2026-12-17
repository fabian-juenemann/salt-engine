import type {IUniform} from 'three';
export type SeaTrailPose={x?:number;z?:number;yaw?:number;speed?:number;slam?:number;port?:number;starboard?:number};
export class SeaTrail {
  constructor(options?:{length?:number;beam?:number});
  readonly uniforms:Record<string,IUniform>;
  readonly header:string;readonly apply:string;
  update(seconds:number,state?:SeaTrailPose):this;
}
