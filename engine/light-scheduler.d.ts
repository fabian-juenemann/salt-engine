import type {Stage} from './runtime.js';
declare module './runtime.js'{interface Stage{lightScheduler?:LightScheduler}}
import type {LightBudget,LightBudgetOptions,LightBudgetReport} from './lighting-budget.js';
export interface LightSchedulerOptions extends LightBudgetOptions {
  budget?:LightBudget;windowMs?:number;warmupMs?:number;rampUpRate?:number;rampDownRate?:number;
  onWeight?:(weight:number,scheduler:LightScheduler)=>void;
}
export interface ScheduledLightReport extends LightBudgetReport {targetWeight:number;warm:boolean;active:boolean}
export class LightScheduler {
  constructor(stage:Stage,options?:LightSchedulerOptions);
  readonly disposed:boolean;readonly stage:Stage;readonly budget:LightBudget;
  readonly weight:number;readonly targetWeight:number;readonly budgetMS:number;
  start():this;
  stop():this;
  reset():this;
  tick():number;
  report():ScheduledLightReport;
  dispose():void;
}
export function scheduleLight(stage:Stage,options?:LightSchedulerOptions):LightScheduler;
