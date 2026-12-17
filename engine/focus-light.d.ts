export interface FocusGoals {contrastEV?:readonly [number,number]|number;maxBoostEV?:number;white?:readonly [number,number]|number}
export const FOCUS_LIMITS:Readonly<{contrastEV:readonly [number,number];maxBoostEV:number;stepEV:number;marginEV:number}>;
export interface FocusLightControl {
  readonly ev:number;readonly disposed:boolean;
  apply(ev:number):this;
  restore():this;
  dispose():void;
}
export function FocusLight(options:{uniforms:{value:number}|readonly {value:number}[];maxBoostEV?:number}):FocusLightControl;
export function improveFocus(measured:{contrastEV?:number|null;frame?:{white?:number};white?:number;issues?:string[];clipped?:boolean},goals?:FocusGoals,priorEV?:number):number;
