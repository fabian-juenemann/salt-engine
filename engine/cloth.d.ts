import type {BufferGeometry,Vector3} from 'three';

export type ClothVector = {x:number; y:number; z:number} | readonly [number,number,number];
export type ClothInput = ClothVector | ((seconds:number,out:Vector3)=>ClothVector | void);
export type ClothQuality = 'low' | 'medium' | 'high' | number;
export interface ClothSphere {
  center:ClothInput;
  radius:number;
}

export interface ClothOptions {
  /** Vertex counts, including the boundary. */
  cols?:number;
  rows?:number;
  width?:number;
  height?:number;
  /** Top center, in mesh-local coordinates. */
  origin?:ClothVector;
  pins?:'top' | 'corners' | 'none' | Iterable<number>;
  quality?:ClothQuality;
  stiffness?:number;
  shear?:number;
  bend?:number;
  gravity?:ClothInput;
  wind?:ClothInput;
  drag?:number;
  damping?:number;
  maxSpeed?:number;
  spheres?:readonly ClothSphere[];
  ground?:number|null;
  thickness?:number;
  friction?:number;
  sleep?:boolean;
  sleepSpeed?:number;
  sleepAfter?:number;
  maxSteps?:number;
  maxSpheres?:number;
  maxBytes?:number;
}

export interface ClothReport {
  vertices:number;
  triangles:number;
  bytes:number;
  ticks:number;
  substeps:number;
  dropped:number;
  asleep:boolean;
  /** Largest positive relative extension of a horizontal or vertical edge. */
  stretch:number;
  /** Largest particle overlap with a contact surface, excluding fixed anchors. */
  penetration:number;
}

export class Cloth {
  constructor(options?:ClothOptions);
  readonly geometry:BufferGeometry;
  readonly positions:Float32Array;
  readonly normals:Float32Array;
  readonly inverseMass:Float32Array;
  readonly cols:number;
  readonly rows:number;
  readonly width:number;
  readonly height:number;
  readonly dx:number;
  readonly dy:number;
  readonly thickness:number;
  readonly bytes:number;
  readonly ticks:number;
  readonly substeps:number;
  readonly asleep:boolean;
  readonly closed:boolean;
  wind:ClothInput;
  gravity:ClothInput;
  ground:number|null;
  spheres:readonly ClothSphere[];
  setQuality(quality:ClothQuality):this;
  index(col:number,row:number):number;
  uvIndex(u:number,v:number):number;
  point(index:number,target?:Vector3):Vector3;
  pin(index:number,target?:ClothInput):this;
  unpin(index:number):this;
  grab(index:number,target?:ClothInput):this;
  release(index:number):this;
  wake():this;
  sleep():this;
  /** Consume elapsed seconds and return the fractional fixed-tick remainder. */
  advance(seconds:number):number;
  report():ClothReport;
  dispose():void;
}
