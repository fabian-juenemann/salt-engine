import type {DataTexture,IUniform,Vector3} from 'three';
import type {LocalLights} from './local-lights.js';
import type {SunFilter,SurfaceLamp} from './lighting.js';

export type RayVector=readonly [number,number,number]|Float32Array|Float64Array|Vector3;
export interface RayPlane {
  /** Corner in world metres. Cross(u, v) faces the lights. Each axis is a full edge. */
  origin:RayVector;u:RayVector;v:RayVector;
}
export interface RayChart extends RayPlane {
  width:number;height:number;channels:number;data:Uint8Array;
  stats?:{rays:number};
}
export interface RayMaskOptions {outside?:number;distance?:number}
/** Immutable visibility for stationary emitters. Re-bake if casters or light origins change. */
export class RayMask {
  constructor(chart:RayChart,options?:RayMaskOptions);
  readonly width:number;readonly height:number;readonly channels:number;readonly outside:number;
  readonly distance:number;readonly texture:DataTexture;readonly bytes:number;readonly rays:number;
  readonly header:string;readonly uniforms:Record<string,IUniform>;
  readonly disposed:boolean;
  filter(index?:number):SunFilter;
  lamp(source:LocalLights,channels?:readonly number[]):SurfaceLamp;
  visibility(index:number,point:RayVector):number;
  report():{rays:number;bytes:number;updates:number;dirty:boolean;cached:boolean};
  dispose():void;
}
