import type {DataTexture} from 'three';
interface ContactBounds {
  min:readonly [number,number];
  max:readonly [number,number];
}
export interface SurfaceContactOptions extends ContactBounds {
  width:number;
  height:number;
  maxTexture?:number;
  mipmaps?:boolean;
  name?:string;
  exposure?:(x:number,z:number)=>number;
}
export class SurfaceContacts {
  constructor(options:SurfaceContactOptions);
  readonly texture:DataTexture;
  readonly data:Uint8Array;
  readonly width:number;
  readonly height:number;
  invalidate():void;
  sample(x:number,z:number):number;
  top(x:number,z:number,base?:number):number;
  dark(x:number,z:number,width:number,depth:number,strength?:number,round?:boolean,spread?:number):void;
  stamp(x:number,y:number,z:number,rx:number,ry:number,rz:number,power?:number):void;
  dispose():void;
}
export function rainContact(ground:(x:number,z:number)=>number,options:ContactBounds & {bottom?:number;iterations?:number}):
  (x:number,z:number,tx?:number,tz?:number)=>number;
