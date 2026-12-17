import type {Lighting} from './lighting.js';
import type {LensPass} from './lens.js';
export interface LightSettings {
  keyEV:number;skyEV:number;groundEV:number;exposureEV:number;
  haze:number;warmth:number;saturation:number;contrast:number;
}
export type LightPatch=Partial<LightSettings>;
export const NEUTRAL_LIGHT:Readonly<LightSettings>;
export function lightSettings(patch?:LightPatch):LightSettings;
export class LightStudio {
  constructor(options:{light:Lighting;lens?:LensPass|null});
  readonly light:Lighting|null;readonly lens:LensPass|null;
  readonly disposed:boolean;
  capture():LightSettings;
  set(patch:LightPatch):this;
  reset():this;
  transition(patch:LightPatch,seconds:number):this;
  blend(a:LightPatch,b:LightPatch,t:number):this;
  beginFrame():this;
  apply(dt?:number):this;
  dispose():void;
}
