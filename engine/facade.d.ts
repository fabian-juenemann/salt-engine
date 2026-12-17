import type {ColorRepresentation,DataTexture,InstancedMesh,IUniform,Material,Mesh,Object3D,Vector4} from 'three';
import type {SurfaceOptions} from './lighting.js';

type Pair=readonly [number,number];
type Point=readonly [x:number,y:number,z:number];
type Hand=readonly [width:number,length:number,offset:number];
type Dusk=number|IUniform<number>;
type Composed=SurfaceOptions & {fragmentHeader:string,uniforms:Record<string,IUniform>};
export interface FacadeAtlasOptions{
  columns?:number;
  rows?:number;
  /** Width and height of a source tile, including the border. */
  tile?:number;
  padding?:number;
  /** Preserve painted border texels and use padding only in crop. */
  authoredEdges?:boolean;
  /** Average four source samples into one output texel. */
  lean?:boolean;
  name?:string;
  /** Fill a borrowed square RGBA8 tile, bottom row first. */
  paint:(id:number,rgba:Uint8Array,tile:number,padding:number)=>void;
}
export interface FacadeAtlas{
  readonly texture:DataTexture;
  readonly columns:number;
  readonly rows:number;
  crop(id:number):readonly [u0:number,v0:number,u1:number,v1:number];
  dispose():void;
}
export interface FacadeBatch{
  face(a:Point,b:Point,c:Point,d:Point|null,color:ColorRepresentation,tile?:number,flip?:boolean):void;
  panel(x:number,y:number,z:number,width:number,height:number,color:ColorRepresentation,tile?:number,axis?:number):void;
  box(x:number,y:number,z:number,width:number,height:number,depth:number,color:ColorRepresentation,tile?:number):void;
  round(x:number,y:number,z:number,radius:number,height:number,top:number,color:ColorRepresentation,
    steps?:number,cap?:boolean,tile?:number):void;
  bar(a:Point,b:Point,width:number,color:ColorRepresentation,depth?:number):void;
  finish(root:Object3D,material:Material,name?:string):Mesh;
}
/** Set fresh only when the current local sphere was just computed. */
export function fitStaticBounds(mesh:InstancedMesh,options?:{fresh?:boolean}):boolean;
export function facadeAtlas(options:FacadeAtlasOptions):FacadeAtlas;
export function facadeBatch(atlas:FacadeAtlas,options?:{flatTile?:number|null}):FacadeBatch;
export function facadeFinish(options:SurfaceOptions,config:{atlas:FacadeAtlas,dusk?:Dusk,edit?:string}):
  Composed & {paint:string,shade:string};
export function skyFade(options?:SurfaceOptions,near?:number,far?:number):Composed & {shade:string};
export function brickFinish(options?:SurfaceOptions,config?:{size?:Pair,joint?:Pair}):Composed & {coat:string};
export function windowRows(options?:SurfaceOptions,config?:{size?:Pair,dusk?:Dusk}):Composed & {shade:string};
export function dialHands(hour:number,out?:Vector4,short?:number,long?:number):Vector4;
export function dialInstances(mesh:InstancedMesh,options?:{hour?:Hand,minute?:Hand,depth?:number,gap?:number}):
  (hours:number)=>boolean;
export const coverageGLSL:string;
