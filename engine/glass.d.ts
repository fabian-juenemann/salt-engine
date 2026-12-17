import type {IUniform,Texture,Vector2,Vector3,Vector3Like,Vector4} from 'three';
import type {Lighting,SunFilter} from './lighting.js';
type PaneAxis=Vector3|readonly [number,number,number];
export interface SunWindowOptions{
 origin?:PaneAxis;u?:PaneAxis;v?:PaneAxis;
 /** Linear transmission RGB after texture decoding, alpha = amount of glass. Borrowed. */
 map:Texture;strength?:number;feather?:number;lod?:number;
 /** Supply distinct indices for several windows on the same material. */
 index?:number;
}
export class SunWindow implements SunFilter{
 constructor(lighting:Lighting,options:SunWindowOptions);
 readonly lighting:Lighting;readonly origin:Vector3;readonly normal:Vector3;readonly du:Vector3;readonly dv:Vector3;
 readonly params:Vector4;readonly header:string;readonly uniforms:Record<string,IUniform>;
 map:Texture;strength:number;
 place(origin:PaneAxis,u:PaneAxis,v:PaneAxis):this;
 project(point:Vector3Like,out?:Vector2):Vector2|null;
}
export {};
