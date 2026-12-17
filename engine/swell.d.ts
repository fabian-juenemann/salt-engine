import type {IUniform} from 'three';
export const swellGLSL:string;
export interface SwellOptions {x?:number;z?:number;bearing?:number;width?:number;reach?:number;height?:number;speed?:number;steepness?:number}
export interface SwellSample {height:number;dx:number;dz:number;foam:number;pushX:number;pushZ:number}
export class Swell {
  constructor(options?:SwellOptions);
  readonly uniforms:Record<string,IUniform>;
  launch(options?:SwellOptions,startTime?:number):this;
  step(seconds:number):this;
  sample(x:number,z:number,out?:Partial<SwellSample>):SwellSample;
}
