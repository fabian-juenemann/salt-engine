import type {LensPass} from './lens.js';
import type {Lighting} from './lighting.js';
import type {Color} from 'three';
export const SHADOW_TOE_PIVOT:0.18;
export const SHADOW_TOE_UNIFORM:'shadowToeWeight';
export interface ShadowToeConfig {lift?:number;knee?:number;nightEnd?:number;dayStart?:number}
export interface ShadowToeOptions extends ShadowToeConfig {light?:Lighting|null;weight?:number}
export const SHADOW_TOE_DEFAULTS:Readonly<Required<ShadowToeConfig>>;
export function duskWeight(day:number,nightEnd?:number,dayStart?:number):number;
export function shadowToeScale(y:number,contrast?:number,options?:ShadowToeConfig):number;
export function shadowToeLuma(y:number,contrast?:number,options?:ShadowToeConfig):number;
type RGB=Pick<Color,'r'|'g'|'b'>|readonly number[]|Float32Array|Float64Array;
export function shadowToeRGB(c:RGB,contrast?:number,weight?:number,options?:ShadowToeConfig,out?:RGB):RGB;
export function patchShadowToeGLSL(fragmentShader:string,options?:ShadowToeConfig):string;
export class ShadowToe {
  constructor(lens:LensPass,options?:ShadowToeOptions);
  constructor(options:ShadowToeOptions&{lens:LensPass});
  readonly disposed:boolean;weight:number;
  setWeight(v:number):this;
  update(day?:number|{day:number}|Lighting):this;
  transfer(c:RGB,contrast?:number,weight?:number,out?:RGB):RGB;
  dispose():void;
}
export function installShadowToe(lens:LensPass,options?:ShadowToeOptions):ShadowToe;
