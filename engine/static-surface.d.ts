import type {BufferGeometry,Color} from 'three';

export interface SurfacePart {
  /** Indexed triangles in a shared frame with Float32 position, normal and optional uv. */
  readonly geometry:BufferGeometry;
  /** A byte constant for this part or one byte per vertex. Default 0. */
  readonly finish?:number|Uint8Array;
  /** Larger values appear earlier in the index stream. Default 0. */
  readonly front?:number;
}

/** One group-free geometry. Set dispose to release unique sources after a successful merge. */
export function mergeSurfaceParts(parts:readonly SurfacePart[],options?:{dispose?:boolean}):BufferGeometry;

/** Mutates a private geometry for an unlit proxy. Fill all linear RGB channels in the reusable Color. */
export function bakeVertexColor<G extends BufferGeometry>(geometry:G,
  paint:(color:Color,nx:number,ny:number,nz:number,index:number)=>void):G;

/** WebGL 2 fragment function saltTriplanar(sampler2D imageMap, vec3 point, vec3 normal, float density). */
export const triplanarGLSL:string;
