import type {BufferAttribute,BufferGeometry,DataTexture,InstancedBufferAttribute,InstancedBufferGeometry,InterleavedBufferAttribute,Material,Mesh,SkinnedMesh} from 'three';

type SkinAttribute=BufferAttribute|InterleavedBufferAttribute;
export interface SkinPart {
  readonly mesh:SkinnedMesh;
  readonly vertices:Uint32Array|readonly number[];
  readonly tris:ArrayLike<number>&Iterable<number>;
  readonly far:ArrayLike<number>&Iterable<number>;
  readonly error:number;
}
export interface SkinSimplifier {
  simplifyWithAttributes(indices:Uint32Array,positions:Float32Array,positionStride:number,
    attrs:Float32Array,attrStride:number,weights:number[],locks:Uint8Array|null,targetIndices:number,
    targetError:number,flags?:('Permissive'|'Prune'|'ErrorAbsolute')[]):[Uint32Array,number];
}
export interface SkinReductionOptions {
  normalWeight?:number; uvWeight?:number; locks?:Uint8Array|null; farLocks?:Uint8Array|null;
  permissive?:boolean; farRatio?:number; farError?:number; farNormalWeight?:number; farUvWeight?:number;
}
export function skinPart(mesh:SkinnedMesh):SkinPart;
export function simplifySkin(mesh:SkinnedMesh,target:number,simplifier:SkinSimplifier,options?:SkinReductionOptions):SkinPart;
/** Output has six entries. The caller supplies palette-space input and a scratch vector. */
export function skinVertex<T extends Float64Array|Float32Array|number[]>(out:T,matrices:ArrayLike<number>,
  index:SkinAttribute,weights:SkinAttribute,i:number,x:number,y:number,z:number,nx:number,ny:number,nz:number):T;

export interface PoseAtlasOptions {
  positionW?:ArrayLike<number>; normalW?:ArrayLike<number>;
  variantMask?:ArrayLike<number>|null; variantAttribute?:string;
  maxSize?:number; maxBytes?:number;
}
export type PoseVisitor=(slot:number,x:number,y:number,z:number,posedX:number,posedY:number,posedZ:number)=>void;
export interface PoseAtlas {
  readonly geometry:InstancedBufferGeometry;
  readonly distant:InstancedBufferGeometry;
  readonly map:DataTexture;
  readonly steps:number;
  readonly columns:number;
  readonly bytes:number;
  readonly ready:boolean;
  encode(frame:number,alternate?:boolean,inspect?:PoseVisitor):void;
  finish():void;
  dispose():void;
}
export function createPoseAtlas(parts:readonly SkinPart[],steps:number,options?:PoseAtlasOptions):PoseAtlas;
export function poseAtlasGLSL(map:DataTexture,steps:number):string;
export function poseMesh<M extends Material>(atlas:PoseAtlas,material:M,columns:Record<string,InstancedBufferAttribute>,
  options?:{distant?:boolean;prefix?:string}):Mesh<InstancedBufferGeometry,M>;
export interface StaticPoseData {
  positions:ArrayLike<number>; normals:ArrayLike<number>; uv:ArrayLike<number>;
  pivots:ArrayLike<number>; motion:ArrayLike<number>; colors:ArrayLike<number>; rest:ArrayLike<number>;
  indices:number[]|Uint32Array|Uint16Array;
}
export function staticPoseGeometry(data:StaticPoseData,options?:{
  span?:number; padding?:number; pivotName?:string; cueName?:string; colorName?:string; restName?:string;
}):BufferGeometry;
export function samplePoseAtlas<T extends Float64Array|Float32Array|number[]>(atlas:PoseAtlas,vertex:number,phase:number,out:T):T;
