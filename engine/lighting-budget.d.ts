import type {FrameDistribution} from './runtime.js';
type Sample=number|Partial<FrameDistribution>|null;
export interface LightTiming {fps?:number;frame?:Sample;cpu?:Sample;gpu?:Sample;scale?:number}
export interface LightBudgetOptions {
  loss?:number;floor?:number;windows?:number;upWindows?:number;smoothing?:number;
}
export interface LightWeights {
  shadows:1;indirect:number;gi:number;reflection:number;ray:number;
}
export interface LightBudgetReport {
  known:boolean;floorMet:boolean;heavyEnabled:boolean;vsyncLimited:boolean;
  scale:number;weight:number;target:number;weights:LightWeights;
  baseFps:number|null;targetFps:number|null;displayedFps:number|null;fpsLoss:number;
  referenceMs:number|null;allowedMs:number|null;deltaMs:number;budgetMS:number;
  gpuHeadroomMs:number|null;vsyncHeadroomMs:number|null;
  gpuCostMs:number|null;gpuCostP95Ms:number|null;resolutionRatio:number;
  worstOutlierMs:number|null;
  outliers:{frameMs:number|null;gpuMs:number|null;cpuMs:number|null;windowMs:number|null};
  windows:number;
}
export class LightBudget {
  constructor(options?:LightBudgetOptions);
  readonly known:boolean;readonly scale:number;readonly budgetMS:number;
  readonly weight:number;readonly weights:LightWeights;
  reset():this;
  baseline(report:LightTiming):LightBudgetReport;
  sample(report:LightTiming):LightBudgetReport;
  report():LightBudgetReport;
}
