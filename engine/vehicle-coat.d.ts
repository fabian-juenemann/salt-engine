import type {DataTexture,IUniform,Vector4} from 'three';
export type CoatMapSource=Uint8Array|((x:number,y:number)=>readonly number[]);
export function coatMap(width:number,height:number,source:CoatMapSource,options?:{repeat?:boolean;name?:string}):DataTexture;
export function carbonWeave():DataTexture;
export function coatBeads(options?:{size?:number;count?:number;seed?:number;name?:string}):DataTexture;
export interface CoatBands {
  layer(start:number,rows:number,span:number,height:number):void;
  rect(x:number,y:number,width:number,height:number,color:readonly number[]):void;
  bar(x:number,y:number,x2:number,y2:number,width:number,color:readonly number[]):void;
  finish(name?:string):DataTexture;
}
export function coatBands(width:number,height:number):CoatBands;
export const coatFilmGLSL:string;
export const polishGLSL:string;
export const reflectedBankGLSL:string;
export interface VehicleCoatFields {
  /** GLSL vec4 expressions for local XYZ + shelter and roughness + metalness + kind + spare. */
  local?:string; trim?:string;
  /** GLSL float expressions. */
  seed?:string; wet?:string; evening?:string;
}
export interface VehicleCoatOptions {
  lighting?:{uniforms:Record<string,IUniform>};
  lean?:boolean;
  /** Trusted GLSL defining vec3 qcScene(vec3 P, vec3 R, float cover, float spread, float detail). */
  projection?:string;
  fields?:VehicleCoatFields;
  uniforms?:Record<string,IUniform>;
}
export interface VehicleCoat {
  readonly key:string;
  readonly uniforms:Record<string,IUniform> & {
    qcWeather:IUniform<Vector4>; qcWater:IUniform<DataTexture|null>;
  };
  patch(shader:{vertexShader:string;fragmentShader:string;uniforms:Record<string,IUniform>}):void;
  update(time?:number,weather?:{rain?:number;day?:number;cloud?:number}):void;
  dispose():void;
}
export function createVehicleCoat(options?:VehicleCoatOptions):VehicleCoat;
