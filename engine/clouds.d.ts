import type {BoxGeometry,DataTexture,Mesh,ShaderMaterial,Texture,Vector3,Vector4,IUniform} from 'three';
import type {Lighting,SunFilter} from './lighting.js';
export function cloudMap(size?:number,seed?:number):DataTexture;
export interface CloudOptions{
 size?:number;seed?:number;map?:Texture|null;altitude?:number;tile?:number;speed?:number;
 shadows?:boolean;strength?:number;stars?:boolean;detail?:boolean;origin?:readonly [number,number,number];
}
export class CloudSky implements SunFilter{
 constructor(lighting:Lighting,options?:CloudOptions);
 readonly lighting:Lighting;readonly mesh:Mesh<BoxGeometry,ShaderMaterial>;readonly map:Texture;
 readonly header:string;readonly uniforms:Record<string,IUniform>;
 readonly shape:Vector4;readonly offset:Vector4;readonly origin:Vector3;
 readonly bytes:number;speed:number;
 update(dt:number,weather?:{flow:Pick<Vector3,'x'|'z'>}):this;
 dispose():void;
}
