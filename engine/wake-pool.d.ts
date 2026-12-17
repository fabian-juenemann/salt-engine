import type {BufferGeometry,InterleavedBuffer,Material,Mesh,Object3D,Points} from 'three';

export type WakeMode='points'|'ribbon'|'quads';
export interface WakePoolOptions{
  /** Borrowed parent. Without it, attach pool.object yourself. */
  parent?:Object3D;
  /** Borrowed unless ownMaterial is true. */
  material:Material;
  ownMaterial?:boolean;
  /** Defaults to points. */
  mode?:WakeMode;
  /** Record count, 1 to 1000000. Default 256. */
  capacity?:number;
  /** Conservative lifetime in seconds for points and ribbons. Defaults to Infinity.
   * For mixed strips in quads mode this can supply their finite duration. */
  life?:number;
  /** Extra local radius for motion and width. Null disables culling (default). */
  padding?:number|null;
  /** Stable quad seed attributes. Default 197. */
  seed?:number;
}

/** Fixed storage for one material. Call flush before drawing and while aging.
 * Geometry, object and data references are only valid before disposal. */
export class WakePool{
  constructor(options:WakePoolOptions);
  readonly object:Points<BufferGeometry,Material>|Mesh<BufferGeometry,Material>;
  readonly buffer:InterleavedBuffer;
  readonly data:Float32Array;
  readonly disposed:boolean;
  readonly mode:WakeMode;
  readonly capacity:number;
  readonly life:number;
  readonly padding:number|null;
  /** Float components per complete record. */
  readonly stride:number;
  /** Next slot. Wraps to zero when full. */
  readonly head:number;
  /** Occupied slots at the last flush. Individual records can be visually expired. */
  readonly count:number;
  /** Flushed slots awaiting upload, including skipped frames. */
  readonly pending:number;
  /** Latest conservative expiry in simulation seconds. */
  readonly until:number;
  /** Total flushed records since reset, including overwrites. */
  readonly emitted:number;
  /** Total geometry payload, excluding the material. */
  readonly bytes:number;
  /** Logical newly written bytes summed across flushes, not driver traffic. */
  readonly uploadBytes:number;
  readonly lastUploadBytes:number;
  /** Write position plus up to four application-defined plume components. */
  point(x:number,y:number,z:number,a?:number,b?:number,c?:number,d?:number):void;
  /** Write two centres and two half-width vectors. For quads, use positive
   * strength, finite duration and optional initial phase in cycles. */
  segment(x:number,y:number,z:number,u:number,v:number,w:number,
    ax:number,ay:number,az:number,bx:number,by:number,bz:number,
    start:number,strength:number,duration?:number,phase?:number):void;
  /** Write an analytical billboard. Lifetime is in seconds, colour in linear RGB. */
  quad(x:number,y:number,z:number,start:number,vx:number,vy:number,vz:number,duration:number,
    r:number,g:number,b:number,alpha:number,kind:number,size:number,drag:number,stretch:number):void;
  /** Publish pending writes, advance expiry and return the resulting visibility.
   * For points only, prefix replaces the ring with the first prefix records in data. */
  flush(time?:number,prefix?:number):boolean;
  /** Discard records and hide the object, preserving cumulative counters. */
  clear():void;
  /** Also clear cumulative counters. */
  reset():void;
  /** Detach, free geometry and optionally dispose the material. Idempotent. */
  dispose():void;
}

/** Optional vertex declarations and functions for the quads layout.
 * Supplies wakeAlive(out float t,out float life), wakeRibbon(life,cycles,style,ink)
 * and wakeSprite(t,life,foggy,tumbling). Provide trailTime and main(). */
export const wakeVertexGLSL:string;
