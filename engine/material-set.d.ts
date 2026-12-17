import type {Texture} from 'three';
import type {ImageBank} from './image-bank.js';
import type {MaterialLibrary,MaterialMapName} from './material-library.js';

export interface MaterialRequest {
  key:string;file:string|URL;width:number;height?:number;
  /** Color data defaults to sRGB. Use false for normal and ARM. */
  srgb?:boolean;
  /** Repeat on both axes. Default false. */
  repeat?:boolean;
  anisotropy?:number;
}
export interface MaterialSet {
  readonly maps:Record<string,Texture>;
  /** Unique RGBA8-equivalent payload including mipmaps. */
  readonly bytes:number;
  /** Releases leases. The caller retains ownership of the bank. */
  dispose():void;
}
export function materialChannel(library:MaterialLibrary,id:string,channel?:MaterialMapName,limit?:number,key?:string):MaterialRequest;
export function loadMaterialSet(bank:ImageBank,requests:Iterable<MaterialRequest>,options?:{
  signal?:AbortSignal;parallel?:number
}):Promise<MaterialSet>;
