import type {LightPatch,LightSettings} from './light-studio.js';
import type {LightReport} from './light-control.js';
import type {LightMetrics} from './light-review.js';
export type LightIntent='natural'|'desert'|'moonlit'|'moonless'|'blue-hour'|'practical'|'golden'|'storm'|'product'|'silhouette';
export const INTENTS:readonly LightIntent[];
export const INTENT_ALIASES:Readonly<Record<string,LightIntent>>;
export const INTENT_ALSO_TRY:Readonly<Record<string,readonly LightIntent[]>>;
export interface ResolvedIntent {
  intent:LightIntent;
  alias:{asked:string;used:LightIntent;alsoTry?:readonly LightIntent[]}|null;
}
export function resolveIntent(name:string):ResolvedIntent|null;
export interface LightDirectionOptions {
  intent?:LightIntent|string;scene?:Partial<LightReport>|null;metrics?:LightMetrics|null;prior?:LightPatch|null;
}
export interface LightDirection {
  intent:LightIntent;
  alias?:{asked:string;used:LightIntent;alsoTry?:readonly LightIntent[]};
  settings:LightSettings;
  goals:Record<'p10'|'p50'|'p90'|'p99'|'black'|'white'|'contrastEV'|'saturation',[number,number]>;
  issues:string[];loss:number|null;accepted:boolean;
}
/** With metrics the loss describes the observed frame. Settings suggest the next attempt. */
export function directLight(options?:LightDirectionOptions):LightDirection;
