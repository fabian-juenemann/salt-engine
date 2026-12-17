import type {BufferGeometry,ColorRepresentation,Euler,EulerOrder,Quaternion,Vector2,Vector3} from 'three';

export type BatchPoint=Vector3 | readonly [number,number,number];
export type BatchRotation=Quaternion | Euler | readonly [number,number,number,EulerOrder?] | null;
/** Transformed position and normal are borrowed until the next vertex. */
export type TransferVertex=(index:number,normal:Vector3,sourceIndex:number,position:Vector3)=>void;
export type BatchProjection=(out:Vector2,position:Vector3,normal:Vector3,source:BufferGeometry|undefined,
  sourceIndex:number,width:number,height:number,depth:number)=>void;
export interface GeometryBatchOptions{
  /** Default omits UVs. xz means (world X, negative world Z) within the batch. */
  uv?:'xz'|'source'|BatchProjection;
  /** Build weighted vertex normals once after merging. */
  recomputeNormals?:boolean;
}

/** Indexed inputs pass through. Nonindexed inputs return a new position + normal template only. */
export function indexTemplate(source:BufferGeometry):BufferGeometry;
export class GeometryTransfer{
  /** first and offset count vertices and index elements. Tuples use XYZ unless specified. */
  write(source:BufferGeometry,positions:Float32Array,indices:Uint16Array|Uint32Array,first:number,offset:number,
    x:number,y:number,z:number,width:number,height:number,depth:number,
    rotation:BatchRotation|undefined,emit?:TransferVertex):this;
}
export class GeometryBatch{
  constructor(options?:GeometryBatchOptions);
  readonly count:number;
  /** Numeric rotation uses YXZ radians. */
  add(g:BufferGeometry,color:ColorRepresentation,x:number,y:number,z:number,
    width?:number,height?:number,depth?:number,rx?:number|BatchRotation,ry?:number,rz?:number):this;
  /** Scale a centred unit-height Y template between two points. */
  link(g:BufferGeometry,color:ColorRepresentation,start:BatchPoint,end:BatchPoint,width:number,depth?:number):this;
  triangle(color:ColorRepresentation,a:BatchPoint,b:BatchPoint,c:BatchPoint):this;
  /** Supply coplanar corners or use two independent triangles. */
  quad(color:ColorRepresentation,a:BatchPoint,b:BatchPoint,c:BatchPoint,d:BatchPoint):this;
  /** Transfer buffers to a fresh geometry and reset the batch. The caller owns the result. */
  geometry():BufferGeometry;
}
