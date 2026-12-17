import type {BufferGeometry,Camera,Matrix4} from 'three';

type Coordinates=ArrayLike<number>;
type Height=(x:number,z:number)=>number;
export function terrainAxis(edges:Coordinates,steps:Coordinates,density?:number):number[];
export function terrainIndex(axis:Coordinates,x:number):number;
export function gridBilerp(a:Coordinates,x:number,y:number,width:number):number;
export function terrainGrid(xs:Coordinates,zs:Coordinates,height:Coordinates|Height,options?:{uv?:boolean;normals?:boolean}):BufferGeometry;

export interface TerrainSampleOptions {
  outside?:number;
  shade?:string;
  vertical?:number;
  floor?:number;
}
export interface ShadedTerrain extends Height {
  shade(x:number,y:number,z:number,radius:number,power?:number):void;
}
export function terrainSample(xs:Coordinates,zs:Coordinates,geometry:BufferGeometry,options:TerrainSampleOptions & {shade:string}):ShadedTerrain;
export function terrainSample(xs:Coordinates,zs:Coordinates,geometry:BufferGeometry,options?:TerrainSampleOptions):Height;
export function trimSubmerged<G extends BufferGeometry>(geometry:G,level:number,bounds:readonly [number,number,number,number]):G;
export function terrainSpan(grid:BufferGeometry,width:number,options?:{rows?:number;columns?:number;down?:number;up?:number;padding?:number}):
  ((camera:Camera,size:{x:number;y:number},model?:Matrix4)=>void) & {reset():void};
