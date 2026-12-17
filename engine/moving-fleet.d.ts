import type {ColorRepresentation,IUniform,Mesh,MeshBasicMaterial,MeshLambertMaterial,PlaneGeometry,ShaderMaterial,Vector3} from 'three';
import type {Lighting} from './lighting.js';
export interface FleetOptions {sun?:Vector3;wind?:number;originX?:number;level?:number}
export class MovingFleet {
  constructor(options?:FleetOptions);
  readonly time:number;
  readonly uniforms:Record<string,IUniform>;
  /** An explicit absolute time takes priority over elapsed seconds. */
  update(dt?:number,time?:number):number;
  /** UV rectangle for a PackedFaces batch with floating-point UVs. */
  pivot(x:number,z:number,fabric?:boolean):[number,number,number,number];
  bodies<M extends MeshLambertMaterial>(material:M):M;
  ribbons<M extends MeshBasicMaterial>(material:M):M;
}
export function createBeacon(point:readonly number[],options?:{
  diameter?:number;depth?:number;color?:ColorRepresentation;name?:string
}):Mesh<PlaneGeometry,MeshBasicMaterial>;
export function coastalWater(light:Lighting,options?:{sea?:ColorRepresentation;deep?:ColorRepresentation}):ShaderMaterial;
