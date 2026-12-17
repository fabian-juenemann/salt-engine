import type {ExperienceId,ExperienceOptions} from './experience-route.js';
export interface ExperienceControl {
  key:string;id:string;name:string;label:string;
  kind:'toggle'|'button'|'range'|'number'|'select';
  value?:string|number|boolean|null;min?:number;max?:number;step?:number;
  options?:Array<{value:string;label:string}>;
}
export interface ExperienceHandle {
  readonly frame:HTMLIFrameElement;
  readonly ready:Promise<void>;
  controls():ExperienceControl[];
  press(key:string):boolean;
  set(key:string,value:string|number|boolean):string|number|boolean;
  dispose():void;
}
export function mountExperience(container:HTMLElement,id:ExperienceId,
  options?:ExperienceOptions & {signal?:AbortSignal;title?:string;timeout?:number}):ExperienceHandle;
