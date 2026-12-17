import type {DataTexture} from 'three';
import type {RunoffField,WaterBalance} from './runoff.js';
import type {TrailField} from './trails.js';
import type {SurfaceOptions} from './lighting.js';

export function pourRunoff(field:RunoffField,x:number,z:number,volume:number,radius?:number,profile?:'soft'|'disk'):void;
export interface RunoffFilmOptions {
  trails?:TrailField|null;
  interval?:number;
  rainRate?:number;
  dryRate?:number;
  infiltration?:number;
  maxDepth?:number;
  flowScale?:number;
  level?:number;
  maxTexture?:number;
  name?:string;
}
export interface RunoffFilmReport {
  active:boolean;
  uploads:number;
  changes:number;
  held:number;
  peak:number;
  flowing:number;
  bytes:number;
  seconds:number;
  balance:WaterBalance;
}
export class RunoffFilm {
  constructor(field:RunoffField,options?:RunoffFilmOptions);
  readonly texture:DataTexture;
  readonly field:RunoffField;
  readonly active:boolean;
  surface(options?:SurfaceOptions):SurfaceOptions;
  activate():void;
  pour(x:number,z:number,volume:number):void;
  update(dt:number,state?:{rain?:number;cover?:number}):void;
  report():RunoffFilmReport;
  dispose():void;
}
