import type {BufferGeometry,ColorRepresentation,Euler,EulerOrder,Material,Mesh,Object3D,Quaternion} from 'three';
import type {Stage} from './runtime.js';

export type FinishBytes=[number,number,number,number,number,number,number];
export type SurfaceFinish=readonly [color:ColorRepresentation,roughness?:number,metalness?:number,emit?:number,ao?:number];
type Point=readonly [number,number,number];
type Turn=Quaternion|Euler|readonly [number,number,number,EulerOrder?]|null;
/** Encode square-root linear RGB and four unit channels. Defaults to roughness .44 and metalness .12. */
export function packFinish(rgb:ColorRepresentation,rough?:number,metal?:number,emit?:number,ao?:number):FinishBytes;
export const packedSurfaceOptions:{readonly packed:true;readonly vertexColors:true;readonly deform:string};

export interface PackedSurfaceBatch{
  /** Borrow immutable geometry until geometry(), mesh() or clear(). Finish defaults to roughness .4 and metalness .8. */
  add(g:BufferGeometry,finish:SurfaceFinish,at?:Point,rotation?:Turn,w?:number,h?:number,d?:number):void;
  block(finish:SurfaceFinish,at:Point,w:number,h:number,d:number,angles?:Turn):void;
  spindle(finish:SurfaceFinish,a:Point,b:Point,radius:number,n?:number):void;
  sphere(finish:SurfaceFinish,at:Point,r:number,n?:number):void;
  ring(finish:SurfaceFinish,at:Point,r:number,w:number,angles?:Turn,n?:number,sides?:number):void;
  lathe(finish:SurfaceFinish,at:Point,profile:readonly (readonly [number,number])[],n?:number,angles?:Turn):void;
  /** Caller owns the finished geometry. */
  geometry():BufferGeometry;
  /** Attach one mesh and pass geometry ownership to stage. Material is borrowed. */
  mesh<M extends Material>(stage:Pick<Stage,'own'>,root:Object3D,material:M,position?:Point):Mesh<BufferGeometry,M>;
  clear():void;
}
export function packedSurfaceBatch():PackedSurfaceBatch;
export {};
