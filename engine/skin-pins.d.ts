import type {BufferAttribute,BufferGeometry,Vector3} from 'three';

/** Density multiplier at a triangle centroid. */
export type SurfaceWeight = (i:number,j:number,k:number,x:number,y:number,z:number) => number;
export function weightedSurface(geometry:BufferGeometry,weight?:SurfaceWeight):
  (position:Vector3,normal:Vector3,next?:()=>number)=>void;

export interface SurfacePinOptions {
  guide?:BufferAttribute;
  /** Skip root scans when position.version is unchanged. Set position.needsUpdate after each edit. */
  trackVersion?:boolean;
  /** Enables projection in the local XY rectangle. */
  area?:readonly [minX:number,minY:number,maxX:number,maxY:number];
  columns?:number;
  rows?:number;
  accept?:(i:number,j:number,k:number)=>boolean;
  minDepth?:number;
  /** Root displacement along local +Z, in geometry units. */
  lift?:number;
}
export class SurfacePins {
  constructor(geometry:BufferGeometry,roots:BufferAttribute,options?:SurfacePinOptions);
  readonly count:number;
  /** On success append a pin and write its initial point to out. */
  project(x:number,y:number,out:Vector3):boolean;
  edge(i:number,j:number,t:number,out:Vector3):this;
  /** Associate a rest Y and Z guide with the most recently added pin. */
  hinge(y:number,z:number):this;
  seal():this;
  /** Auto-seal and queue changed ranges only. Angle in radians around local X. */
  update(angle?:number):boolean;
}
