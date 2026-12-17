import type {BufferGeometry,ColorRepresentation} from 'three';
export type ShellFinish=readonly [number,number,number,number];
export type ShellXYZ=readonly [number,number,number];
export type ShellVertex=readonly [number,number,number,number?,number?,number?];
export type ShellStation=readonly [z:number,x:number,y:number,width:number,height:number,exponent?:number];
export type ShellPaint=ShellFinish|((u:number,v:number,i:number,j:number)=>ShellFinish);
export function shellPower(value:number,exponent:number):number;
/** Missing shape exponents interpolate from the default .8. */
export function shellProfile(stations:readonly ShellStation[],t:number):ShellStation;
export function shellProfile(stations:ReadonlyArray<readonly number[]>,t:number):number[];
export function shellOval(station:ShellStation,angle:number,pad?:number):[number,number,number];
export function shellFinish(hex:number|string,type?:number,ao?:number):ShellFinish;
/** Vertex attribute finish plus saltFinishID(), saltShellAO() and saltShellColor(). */
export const shellGLSL:string;
export class PackedShell {
  constructor(options?:{surface?:boolean});
  /** Multiply X by 1 or -1 before storing future vertices. */
  side:1|-1;
  grid(paint:ShellPaint,xs:number,ys:number,fn:(u:number,v:number,i:number,j:number)=>ShellVertex,wrap?:boolean,uScale?:number,vScale?:number):void;
  panel(paint:ShellFinish,a:ShellVertex,b:ShellVertex,c:ShellVertex,d?:ShellVertex,us?:number,vs?:number):void;
  plate(paint:ShellFinish,path:ReadonlyArray<readonly [number,number]>,map:(x:number,y:number,depth:number)=>ShellVertex,depth?:number,side?:ShellFinish):void;
  box(paint:ShellFinish,center:ShellXYZ,size:ShellXYZ):void;
  loft(paint:ShellPaint,stations:readonly ShellStation[],sides?:number,steps?:number,start?:number,end?:number,pad?:number):void;
  sphere(paint:ShellPaint,center:ShellXYZ,radii:ShellXYZ,around?:number,along?:number):void;
  lathe(paint:ShellPaint,center:ShellXYZ,axis:0|1|2,rows:ReadonlyArray<readonly [offset:number,radius:number,ao?:number]>,sides?:number):void;
  rod(paint:ShellFinish,a:ShellXYZ,b:ShellXYZ,radius:number,end?:number,sides?:number,cap?:boolean):void;
  tube(paint:ShellPaint,path:readonly ShellXYZ[],radius:number|((v:number)=>number),sides?:number,steps?:number):void;
  build(name?:string):BufferGeometry;
}
export type CoachFinish=readonly [number,number,number,number,number,number];
export function coachFinish(color:ColorRepresentation,roughness:number,metalness?:number,kind?:number):CoachFinish;
export interface CoachSkin {
  /** Mark upcoming patches with the rotating or fixed carrier joint. */
  pivot(fixed?:boolean):void;
  body():void;
  patch(paint:CoachFinish,cols:number,rows:number,point:(u:number,v:number,i:number,j:number)=>readonly [number,number,number,number?],facing?:boolean|ShellXYZ):void;
  ellipsoid(paint:CoachFinish,center:ShellXYZ,radii:ShellXYZ,n?:number,m?:number,low?:number,high?:number):void;
  geometry():BufferGeometry;
}
export function coachSkin(options?:{rotor?:number;carrier?:number;padding?:number}):CoachSkin;
/** Vertex attribute coach plus vec3 saltCoachNormal(vec2 oct). */
export const coachGLSL:string;
