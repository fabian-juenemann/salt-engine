import type {BufferGeometry,ColorRepresentation,Material,Mesh,MeshBasicMaterial,MeshLambertMaterial,MeshStandardMaterial} from 'three';
export type FaceVertex=readonly [x:number,y:number,z:number,gain?:number,opacity?:number];
export type FaceCrop=readonly [u0:number,v0:number,u1:number,v1:number];
export interface FaceFrame {x:number;y:number;z:number;tx:number;tz:number;bank:number;grade:number}
export function facePoint(frame:FaceFrame,x?:number,y?:number,z?:number):[number,number,number];
export function faceFrame(x:number,y:number,z:number,heading?:number):FaceFrame;
export class PackedFaces {
  readonly count:number;
  clear(release?:boolean):this;
  geometry():BufferGeometry;
  build<M extends Material>(material:M):Mesh<BufferGeometry,M>;
  constructor(name?:string,options?:{uv?:number;uv16?:boolean;alpha?:boolean});
  /** Default UV crop. A repeated point can encode a per-object pivot. */
  pivot:FaceCrop|null;
  face(color:ColorRepresentation,a:FaceVertex,b:FaceVertex,c:FaceVertex,d?:FaceVertex|null,crop?:FaceCrop|null,flip?:boolean):this;
}
export class PrelitBatch {
  readonly count:number;
  clear(release?:boolean):this;
  geometry():BufferGeometry;
  build<M extends Material>(material:M):Mesh<BufferGeometry,M>;
  constructor(sun?:{x:number;y:number;z:number});
  quad(a:FaceVertex,b:FaceVertex,c:FaceVertex,d:FaceVertex,paint?:ColorRepresentation,gain?:number,uv?:FaceCrop|null,flip?:boolean):this;
  tri(a:FaceVertex,b:FaceVertex,c:FaceVertex,paint:ColorRepresentation,gain?:number):this;
  box(frame:FaceFrame,x:number,y:number,z:number,width:number,height:number,depth:number,paint:ColorRepresentation,gain?:number):this;
  beam(a:FaceVertex,b:FaceVertex,halfWidth:number,paint:ColorRepresentation,gain?:number):this;
  send<M extends Material>(owner:{mesh(geometry:BufferGeometry,material:M,name:string):Mesh},material:M,name:string):Mesh|null;
}
/** A linear RGBA map combines tinted red, green, blue and alpha terms in diffuse colour. */
export function facePalette<M extends MeshBasicMaterial|MeshLambertMaterial|MeshStandardMaterial>(material:M,
  options?:{green?:ColorRepresentation;blue?:ColorRepresentation;alpha?:ColorRepresentation}):M;
