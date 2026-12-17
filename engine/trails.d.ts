import type {DataTexture,Vector2,Vector4,WebGLRenderer} from 'three';
import type {SurfaceOptions} from './lighting.js';
import type {RunoffField} from './runoff.js';

export interface TrailOptions{
  /** Square grid, 8 to 2048 cells on each axis. */
  size?:number;
  /** Width in world units. XZ center defaults to [0,0]. */
  span?:number;
  center?:readonly [number,number];
  /** Seconds for a mark at full strength to vanish in each condition. */
  life?:number;
  rainLife?:number;
  snowLife?:number;
  /** Maximum vertical soil displacement, in world units. */
  depth?:number;
}
export interface TirePrint{width?:number;pitch?:number;offset?:number;strength?:number}
export interface TrailPrint{
  /** Radians, positive towards X, zero towards negative Z. */
  angle?:number;
  length?:number;
  width?:number;
  strength?:number;
}
export class TrailField{
  constructor(options?:TrailOptions);
  readonly size:number;
  readonly span:number;
  readonly cell:number;
  readonly rect:Vector4;
  readonly texture:DataTexture;
  readonly data:Uint8Array;
  readonly active:boolean;
  readonly bytes:number;
  /** Extra CPU samples reused while eroding the last runoff bed. At most 1 MiB. */
  readonly runoffBytes:number;
  readonly stamps:number;
  readonly rebases:number;
  /** Upper bound on requested texture bytes, before row merges. */
  readonly uploadBytes:number;
  readonly uniforms:{saltTrailMap:{value:DataTexture},saltTrailRect:{value:Vector4},saltErosion:{value:number},
    saltTrailDepth:{value:number},saltTrailCell:{value:number}};
  readonly header:string;
  invalidate():this;
  /** Optional startup upload to prepare both full and partial transfers. */
  prime(renderer:WebGLRenderer):this;
  clear():this;
  update(dt:number,rain?:number,snow?:number):this;
  stamp(x:number,z:number,options?:TrailPrint):boolean;
  stroke(x0:number,z0:number,x1:number,z1:number,radius?:number,strength?:number):boolean;
  tire(x0:number,z0:number,x1:number,z1:number,options?:TirePrint):boolean;
  /** Return current pressure and optionally fill the travel vector in XZ. */
  sample(x:number,z:number,direction?:Vector2):number;
  /** Signed height in world units on level ground. */
  displacement(x:number,z:number):number;
  /** Update overlapping runoff elevations and return the changed cell count.
   *  Use a separate rest terrain copy. Water column volumes stay unchanged. */
  applyToRunoff(field:RunoffField,rest:ArrayLike<number>):number;
  surface(options?:SurfaceOptions):SurfaceOptions;
  dispose():void;
}
