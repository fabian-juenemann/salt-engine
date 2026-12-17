import type {BufferGeometry} from 'three';

type Pair=readonly [number,number];
type Point=readonly [number,number,number];

interface Common {
  /** Main segment count, scaled by detail. See the per-shape limits. */
  readonly segments?:number;
  /** Material, transform, name and other application data are left untouched. */
  readonly [key:string]:unknown;
}
type CapsuleSize =
  | {readonly height?:number; readonly length?:never}
  | {readonly length?:number; readonly height?:never};

/** Local dimensions are in metres, with Y up. Paths and profiles keep their input origin. */
export type GeometryPart = Common & (
  | {readonly shape:'box'|'wedge'; readonly size?:Point; readonly bevel?:number}
  | {readonly shape:'plane'; readonly size?:Pair}
  | {readonly shape:'sphere'|'disc'; readonly radius?:number}
  | {readonly shape:'ring'; readonly radius?:number; readonly inner?:number}
  | {readonly shape:'cylinder'; readonly radius?:number; readonly top?:number; readonly bottom?:number; readonly height?:number}
  | {readonly shape:'cone'; readonly radius?:number; readonly bottom?:number; readonly height?:number}
  | {readonly shape:'torus'; readonly radius?:number; readonly tube?:number; readonly radialSegments?:number}
  | ({readonly shape:'capsule'; readonly radius?:number} & CapsuleSize)
  | {readonly shape:'lathe'; readonly profile:readonly Pair[]}
  | {readonly shape:'tube'; readonly path:readonly Point[]; readonly radius?:number; readonly closed?:boolean; readonly radialSegments?:number}
  | {readonly shape:'extrude'; readonly outline:readonly Pair[]; readonly depth?:number; readonly bevel?:number}
  | {readonly shape:'beam'; readonly a:Point; readonly b:Point; readonly radius?:number}
);

export interface GeometryOptions {
  /** Resolution multiplier in [0.125, 4]. Defaults to 1. */
  readonly detail?:number;
}

/** Fresh indexed geometry with position, normal, uv and bounds. Dispose it after use. */
export function makeGeometry(part:GeometryPart,options?:GeometryOptions):BufferGeometry;

export {};
