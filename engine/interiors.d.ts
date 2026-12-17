import type {ColorRepresentation,ShaderMaterial,Texture} from 'three';
import type {Lighting,SurfaceOptions} from './lighting.js';

export interface InteriorRoomOptions extends SurfaceOptions{
  /** Room depth behind the plane in world units. Default 2.7. */
  depth?:number;
  /** Width and height before mesh or instance transforms. Default 1 by 1. */
  size?:readonly [number,number];
  warm?:ColorRepresentation;
  cool?:ColorRepresentation;
  seed?:number;
  power?:number;
  /** Continuous lit fraction. Default 0.4. */
  lit?:number;
  /** Optional loaded perspective atlas, retained by its owner. */
  atlas?:Texture|null;
  grid?:readonly [columns:number,rows:number];
  /** Fraction occupied by the back wall in an atlas tile, strictly between 0 and 1. */
  backScale?:number;
}
export class InteriorRooms{
  constructor(lighting:Lighting,options?:InteriorRoomOptions);
  readonly material:ShaderMaterial;
  lit:number;
  dispose():void;
}

