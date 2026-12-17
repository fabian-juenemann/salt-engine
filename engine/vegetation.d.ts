import type {Camera,ColorRepresentation,Group,Vector3} from 'three';
import type {Lighting,SunFilter} from './lighting.js';
import type {InstanceFieldReport} from './visibility.js';
import type {TrailField} from './trails.js';

export type VegetationKind='sedge'|'rosette';
export interface VegetationOptions{
  lighting:Lighting;
  kind?:VegetationKind;
  capacity?:number;
  /** Number of blades or leaves in each plant. */
  count?:number;
  seed?:number;
  base?:ColorRepresentation;
  tip?:ColorRepresentation;
  bend?:number;
  thinness?:number;
  trails?:TrailField|null;
  castShadow?:boolean;
  receiveShadow?:boolean;
  fade?:number;
  minPixels?:number;
  pixels?:readonly [number,number,number];
  hysteresis?:number;
  reserve?:number;
  spatial?:boolean;
  filter?:SunFilter|false|null;
}
export interface VegetationFrame{
  time?:number;
  wind?:Pick<Vector3,'x'|'z'>;
  cover?:number;
  lodTime?:number;
  cut?:boolean;
}
export interface VegetationReport extends InstanceFieldReport{
  shadowCount:number;
  triangles:number;
}
export class Vegetation{
  constructor(options:VegetationOptions);
  readonly kind:VegetationKind;
  readonly capacity:number;
  readonly size:number;
  readonly count:number;
  readonly group:Group;
  readonly closed:boolean;
  add(x:number,y:number,z:number,scale?:number,yaw?:number):number;
  set(id:number,x:number,y:number,z:number,scale?:number,yaw?:number):this;
  clear():this;
  disturb(x:number,z:number,radius?:number,power?:number):this;
  update(camera:Camera,height:number,options?:VegetationFrame):boolean;
  /** Across is -1 at the left edge, 0 at the midrib and 1 at the right edge. */
  leafPoint(id:number,leaf?:number,t?:number,target?:Vector3,across?:number):Vector3;
  report():VegetationReport;
  dispose():void;
}
