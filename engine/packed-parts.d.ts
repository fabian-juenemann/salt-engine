import type {Material,Mesh,Object3D} from 'three';
export {packFinish as finish} from './packed-surface.js';

export type Point=readonly number[];
export type Finish=readonly number[];
export type Frame=(x:number,y:number,z?:number)=>number[];
export type Radius=number|((t:number)=>number);
export const X:Point,Y:Point,Z:Point;
export function add(origin:Point,x?:number,y?:number,z?:number):number[];
export function sub(a:Point,b:Point):number[];
export function unit(axis:Point):number[];
export function plane(origin:Point,x:Point,y:Point,z?:Point):Frame;

export interface PartSkin {
  readonly lean:boolean;
  /** Return [x,y,z,ambientOcclusion?,u?,v?] in the selected local frame. */
  grid(finish:Finish,columns:number,rows:number,point:(u:number,v:number,i:number,j:number)=>Point,
    loop?:boolean,weld?:boolean):void;
  face(finish:Finish,perimeter:readonly Point[]):void;
  bulb(finish:Finish,origin:Point,rx:number,ry:number,rz:number,sides?:number,rows?:number):void;
  lathe(finish:Finish,origin:Point,axis:Point,profile:readonly Point[],sides?:number):void;
  /** Each row is [radius,height,finish,u?,v?]. The last finish is unused. */
  profile(origin:Point,rows:readonly (readonly [number,number,(Finish|null)?,number?,number?])[],
    sides?:number,stretch?:number,yaw?:number):void;
  rod(finish:Finish,a:Point,b:Point,radius:number,endRadius?:number,sides?:number):void;
  tube(finish:Finish,points:readonly Point[],radius:Radius,sides?:number):void;
  trim(finish:Finish,steps:number,curve:(t:number)=>Point,radius:Radius,sides?:number):void;
  pad(frame:Frame,finish:Finish,x:number,y:number,z:number,width:number,height:number,
    radius?:number,depth?:number,bevel?:number,steps?:number):void;
  /** Attach one indexed mesh. Caller owns the geometry and supplies the material. */
  mesh(parent:Object3D,material:Material,name?:string,pivot?:Point):Mesh;
}
export function skin(lean?:boolean,textured?:boolean):PartSkin;
