import type {IUniform,Mesh,Object3D} from 'three';
import type {Lighting} from './lighting.js';

export type StreetTree=readonly [x:number,z:number,height:number,species:0|1|2,radius:number];
export interface StreetTreeOptions{
  root:Object3D;
  lighting:Lighting;
  trees?:readonly StreetTree[];
  seed?:number;
  /** Fewer shoots and smaller maps. */
  lean?:boolean;
  dusk?:number|IUniform<number>;
  /** Equal keys share a pair of visible meshes. */
  cell?:(x:number,z:number)=>number|string;
  /** Width of the default XZ grid, in metres. */
  cellSize?:number;
  /** Root elevation above the parent origin. */
  elevation?:number;
  /** Include a metal grille and grass tufts. */
  grates?:boolean;
  /** Trusted Lighting.surface shade snippet applied to both meshes. */
  shade?:string;
  /** Let the caller own meshes and materials. The stand retains its maps. */
  externalMeshes?:boolean;
}
export interface StreetTreeStand{
  readonly count:number;
  readonly cells:number;
  readonly meshes:readonly Mesh[];
  update(time:number,weather?:{flow?:{x:number,z:number},rain?:number}):void;
  dispose():void;
}
export function plantTrees(options:StreetTreeOptions):StreetTreeStand;
