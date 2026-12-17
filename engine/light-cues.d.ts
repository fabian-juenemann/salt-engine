import type {LightPatch,LightSettings} from './light-studio.js';
export type LightCue=LightPatch&{at:number;cut?:boolean;ease?:'linear'|'smooth'|'cinema'|'hold'};
export class LightCues {
  constructor(keys?:readonly LightCue[]);
  readonly length:number;
  readonly duration:number;
  sample(seconds:number,out?:LightSettings):LightSettings;
  apply(studio:{set(settings:LightPatch):unknown},seconds:number):this;
}
