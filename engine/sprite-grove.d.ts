import type {DataTexture,Mesh,Texture,Vector4} from 'three';
import type {Lighting} from './lighting.js';
/** vec3 canopyRight(vec3 eye), with a stable fallback above the anchor. */
export const canopyVertexGLSL:string;
/** vec4 canopyPair(sampler2D atlas,vec2 uv,float top), uv in the lower half. */
export const canopyFragmentGLSL:string;
export interface CanopyBounds {
  left:number;back:number;width:number;length:number;maxWidth?:number;maxHeight?:number;
}
export interface CanopyMask {
  readonly map:DataTexture;readonly offset:Vector4;
  shade(x:number,z:number,height:number,span:number):void;
  dispose():void;
}
export interface GroveCard {
  x:number;y:number;z:number;width:number;height:number;tile:number;gain?:number;flip?:boolean;
}
export interface SpriteGrove {
  readonly meshes:readonly Mesh[];readonly bytes:number;readonly count:number;
  dispose():void;
}
export function canopyMask(sun:{x:number;y:number;z:number},bounds:CanopyBounds):CanopyMask;
export function spriteGrove(light:Lighting,atlas:Texture,crops:readonly (readonly number[])[],plants:readonly GroveCard[],options?:{
  chunk?:number;cutoff?:number;pad?:number;name?:string
}):SpriteGrove;
