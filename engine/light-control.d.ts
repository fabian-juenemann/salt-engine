import type {ShadowToe,ShadowToeConfig} from './shadow-toe.js';
import type {LightPatch,LightSettings} from './light-studio.js';
import type {Lighting} from './lighting.js';
import type {LensPass} from './lens.js';
import type {Stage} from './runtime.js';
import type {FocusLightControl} from './focus-light.js';
declare module './runtime.js'{interface Stage{lightControl?:LightControl}}
import type {NightLight} from './night-light.js';

export interface LightRayReport {
  rays:number;bytes:number;updates:number;cached:boolean;dirty:boolean;
}
export interface LightControlOptions {
  light:Lighting;stage?:Stage|null;lens?:LensPass|null;night?:NightLight|null;
  focus?:FocusLightControl|null;ray?:{report():LightRayReport}|null;
  toe?:boolean|ShadowToeConfig;protect?:boolean;maxExposure?:number;maxEV?:number;
}
export interface LightReport {
  day:number;moon:number|null;city:number|null;
  key:number;sky:number;ground:number;air:number;horizon:number;
  exposure:number;surfaceGain:number;maxEV:number|null;requested:number|null;
  limited:boolean;ray:LightRayReport|null;warnings:string[];
}
export interface LightControls {
  set(patch:LightPatch):this;
  transition(patch:LightPatch,seconds:number):this;
  reset():this;
  blend(a:LightPatch,b:LightPatch,t:number):this;
  capture():LightSettings;
}
export class LightControl {
  constructor(settings:LightControlOptions);
  readonly light:Lighting;readonly lens:LensPass|null;readonly night:NightLight|null;
  focus:FocusLightControl|null;ray:{report():LightRayReport}|null;
  readonly maxExposure:number;readonly maxEV:number;
  protect:boolean;
  readonly disposed:boolean;
  readonly studio:LightControls;
  readonly toe:ShadowToe|null;
  /**
   * The meter ceiling of a preset owner: baseEV by day, nightMaxEV at night. update() blends both
   * every frame, so a direct write to the meter settings is lost. Returns the previous values.
   */
  setMaxEV(baseEV:number,nightMaxEV?:number):{baseEV:number|undefined;maxEV:number};
  /** Call before overwriting weather or camera parameters. */
  beginFrame():this;
  /** Call after authoring weather and manual gain, immediately before drawing. */
  update(frame?:{day:number},dt?:number):this;
  /** Relative linear light values. Does not read back pixels from the GPU. */
  report():LightReport;
  dispose():void;
}
