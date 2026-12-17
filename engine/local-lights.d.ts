import type {ColorRepresentation,Vector3,Vector4} from 'three';
type LocalLightPosition=Vector3 | readonly [number,number,number];

/** Fixed, shared shader slots. Local illumination has no shadow atlas. */
export class LocalLights {
  constructor(count?:number,options?:{spot?:boolean});
  readonly positions:Vector4[];
  readonly colors:Vector4[];
  readonly cones?:Vector4[];
  readonly uniforms:Record<string,{value:Vector4[]}>;
  readonly header:string;
  readonly apply:string;
  /** Update position, color and falloff. Retains the current cone. */
  set(i:number,position:LocalLightPosition,color:ColorRepresentation,power?:number,range?:number,radius?:number):this;
  /** Requires spot:true. Direction points outwards. Half angles in radians. */
  cone(i:number,direction:LocalLightPosition,outer:number,inner?:number):this;
  /** Remove a cone. Requires spot:true. */
  point(i:number):this;
  off(i:number):this;
}
export {};
