import type {BufferGeometry,Object3D} from 'three';

export type StripAttributes=Record<string,1|2|3|4>;
export type StripWriter<A extends StripAttributes>=(column:number,row:number,index:number,
  arrays:Record<'position'|'uv'|keyof A,Float32Array>)=>void;
/** Write an indexed surface. Additional attributes map names to component counts.
 * The default normal attribute is generated unless the writer supplies normal:3. */
export function stripGeometry<A extends StripAttributes={}>(columns:number,rows:number,write:StripWriter<A>,attributes?:A):BufferGeometry;
/** Add saltStripOffset and return a draw range selector. Use 3 components for varying Z. */
export function stripLod(geometry:BufferGeometry,columns:number,step:number,components?:2|3):(far:boolean)=>void;

/** Multiple visibility ranges on one open axis or a closed loop. */
export class StripVisibility {
  constructor(period?:number);
  readonly period:number;
  add(object:Object3D,start:number,end:number,range:number):this;
  /** Remove all entries for one object. Returns the number removed. */
  remove(object:Object3D):number;
  /** Returns the number of visibility flags changed. Force a refresh after counts change. */
  update(position:number,force?:boolean):number;
  clear():void;
}
/** Defines saltStripLine(distance,halfWidth,aa). */
export const stripLineGLSL:string;
/** Defines saltStripSpecular(nv,nl,nh,lh,alpha,f0,dn). */
export const stripSpecularGLSL:string;
