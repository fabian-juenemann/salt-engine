import type {FocusLightControl} from './focus-light.js';
import type {Stage} from './runtime.js';
import type {LightIntent} from './light-direction.js';
import type {LightSettings} from './light-studio.js';
import type {LightMetrics,LightRect} from './light-review.js';
export interface DirectionOptions {
  focus?:FocusLightControl|null;intent?:LightIntent;subject?:LightRect|null;exclude?:readonly LightRect[]|null;
  width?:number;height?:number;steps?:0|1|2|3;signal?:AbortSignal;
  beforeDraw?:(state:{stage:Stage;intent:LightIntent;kind:'seed'|'correction'|'focus'|'baseline'|'restore';focusEV:number;step:number;settings:LightSettings})=>void;
}
export interface DirectionState {focusEV:number;loss:number;accepted:boolean;clipped:boolean;issues:string[];metrics:LightMetrics}
export interface DirectionAttempt extends Omit<DirectionState,'metrics'|'focusEV'> {
  focusEV?:number;step:number;kind:'seed'|'correction'|'focus';settings:LightSettings;kept:boolean;reason:string;
}
export interface DirectionReport {
  intent:LightIntent;focusEV:number;settings:LightSettings;before:DirectionState;after:DirectionState;
  attempts:DirectionAttempt[];accepted:boolean;reason:string;
}
/** Calibration during loading or on cuts only. Uses at most 5 draws, with no simulation step. */
export function directScene(stage:Stage,options?:DirectionOptions):DirectionReport;
