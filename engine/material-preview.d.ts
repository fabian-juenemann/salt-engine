import type {BufferGeometry,IUniform,Mesh,SphereGeometry,Vector3} from 'three';
import type {SurfaceOptions} from './lighting.js';
import type {MaterialEntry} from './material-library.js';
import type {Mixer,Voice} from './audio.js';
import type {Haptics} from './haptics.js';
import type {ContactRecipe} from './synthesis.js';

export interface TubeProxy{
  header:string;
  uniforms:{
    centers:IUniform<readonly Vector3[]>;tube:IUniform<number>;tubeEnabled:IUniform<boolean>
  }
}
export function tubeShadow(centers:readonly Vector3[],radius:number):TubeProxy;
export function materialForms(options?:{lean?:boolean}):{
  readonly forms:{readonly knot:BufferGeometry;readonly sphere:SphereGeometry;readonly plate:BufferGeometry};
  readonly proxy:TubeProxy;
  place(mesh:Mesh,name:'sphere'|'plate'|'knot',options?:{tilt?:number;yaw?:number}):void;
  dispose():void
};
/** 0 shaded, 1 color, 2 normal, 3 packed ARM, 4 AO, 5 roughness, 6 metalness. */
export function materialPreview(options?:{
  proxy?:TubeProxy;comparison?:IUniform<number>;channel?:IUniform<number>;reflector?:boolean;source?:'library'|'recipe'
}):SurfaceOptions & {uniforms:{channel:IUniform<number>;comparison:IUniform<number>}};

export class MaterialLight{
  constructor(direction:Vector3,initial?:{x?:number;y?:number});
  readonly direction:Vector3;
  readonly aim:{x:number;y:number};
  readonly current:{x:number;y:number};
  step(seconds:number,instant?:boolean):boolean
}
type Sample=Pick<MaterialEntry,'id'|'category'>;
export function contactMaterial(entry:Sample):NonNullable<ContactRecipe['material']>;
/** Stroke is travel in CSS pixels. Interval and time are in milliseconds. */
export function materialContact(mixer:Mixer,options?:{
  haptics?:Pick<Haptics,'impact'|'frame'>;interval?:number
}):(entry:Sample,position?:number,stroke?:number,time?:number)=>Voice|null;
