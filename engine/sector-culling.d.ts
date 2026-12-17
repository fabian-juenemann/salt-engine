import type {Matrix4,Mesh,Object3D,Plane,Scene,WebGLRenderTarget} from 'three';
export interface SectorOptions{
  /** Local X,Z centre of curvature. */
  origin?:readonly [number,number];
  /** Extra distance for vertex displacement in local coordinates. */
  margin?:number;
}
export interface SectorBounds{
  readonly mesh:Mesh;
  readonly ox:number;readonly oz:number;readonly margin:number;
  readonly c:number;readonly s:number;readonly bottom:number;readonly top:number;
  readonly left:number;readonly right:number;readonly near:number;readonly far:number;
  readonly il:number;readonly ir:number;
}
/** Returns null for a wide, empty or unsupported sector. */
export function sectorBounds(mesh:Mesh,options?:SectorOptions):SectorBounds|null;
/** Planes must be normalized in the same local space. Null bounds stay visible. */
export function seesSector(bounds:SectorBounds|null,planes:readonly Plane[]):boolean;
/** Crop a scratch clip transform in place to the current target scissor. */
export function cropScissor(clip:Matrix4,target:WebGLRenderTarget):boolean;
/** Attach to the direct children of root. Call the returned function to detach. */
export function installSectorCulling(scene:Scene,root:Object3D,options?:SectorOptions&{
  target?:WebGLRenderTarget|null;
}):()=>void;
