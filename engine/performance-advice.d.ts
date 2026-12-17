import type {FrameAuditReport} from './frame-audit.js';
import type {StageReport} from './runtime.js';
import type {RenderMeterReport} from './render-meter.js';
import type {DeviceReport} from './device-budget.js';

export interface TimingSample {
  samples:number|null;
  p50:number|null;
  p95:number|null;
  max:number|null;
}
export interface Observation {
  intervals:number;durationMs:number|null;fps:number|null;minFps1s:number|null;
  rollingFloorMet:boolean|null;allIntervalsWithinBudget:boolean|null;
  medianMs:number|null;p95Ms:number|null;maxMs:number|null;
  cpu:TimingSample|null;gpu:TimingSample|null;readyMs:number|null;cap:number|null;
  width:number|null;height:number|null;scale:number|null;draws:number|null;
  triangles:number|null;programs:number|null;textures:number|null;geometries:number|null;
}
export interface PerformanceInputs {
  intervals?:number[]|Float32Array|Float64Array;
  phase?:'active'|'startup'|'idle';
  audit?:FrameAuditReport;
  render?:Partial<StageReport>|Partial<RenderMeterReport>;
  meter?:StageReport|RenderMeterReport;
  stage?:StageReport;
  report?:object;
  budget?:Partial<DeviceReport>;
  programsBefore?:number;
  readyMS?:number;
  readyMs?:number;
  cap?:number;
}
export interface Finding {
  kind:string;
  /** 3 indicates a high priority check. Each proposal still needs an A/B test. */
  priority:1|2|3;
  evidence:string;tryNext:string;check:string;modules:string[];
}
export interface Diagnosis {
  targetFps:number;targetMs:number;sampleScope:string;
  observed:Observation;
  estimates:{
    chargedBytes:number|null;limitBytes:number|null;peakBytes:number|null;
    sceneTreeBytes:number|null;breakdown:Record<string,number>;heapBytes:number|null
  };
  findings:Finding[];
}
export function diagnosePerformance(
  metrics:PerformanceInputs|FrameAuditReport|StageReport|RenderMeterReport|DeviceReport,
  options?:{minFps?:number}
):Diagnosis;
