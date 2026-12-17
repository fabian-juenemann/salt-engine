import type {WebGLRenderer} from 'three';
import type {RenderMeter,RenderMeterSource,RenderMeterOptions,RenderMeterReport,RenderDistribution} from './render-meter.js';

export type MeterResolution='auto'|'fhd';
export interface LiveMeterSource extends RenderMeterSource {
  /** Suppress misleading FPS while a scene is preparing its first live image. */
  readonly loading?: boolean;
  setResolution?(mode:MeterResolution):void;
}
export interface LiveMeterOptions extends RenderMeterOptions {
  resolution?: MeterResolution;
  /** Called on a state change, never for individual rendered frames. */
  onChange?(reason:'open'|'close'|'activity'|'source'|'release'|'reset'):void;
}
export interface MeterInput {
  event: string;
  ms: number;
  delayMS: number;
  handlerMS: number;
  thresholdMS: 16;
}
export interface LiveMeterReport {
  version: 1;
  observed: string;
  resolution: MeterResolution | null;
  render: RenderMeterReport | null;
  input: MeterInput | null;
}
export class LiveMeter {
  constructor(options?: LiveMeterOptions);
  readonly preference: MeterResolution;
  /** Requested by the user. May be suspended while the page is hidden. */
  readonly enabled: boolean;
  /** A source is attached and recording. */
  readonly active: boolean;
  readonly meter: (RenderMeter & {readonly source:LiveMeterSource}) | null;
  readonly canvas: Pick<HTMLCanvasElement,'width'|'height'> | null;
  readonly lost: boolean;
  readonly disposed: boolean;
  /** Replaces any prior source. The controller owns the returned meter. */
  custom(source?:LiveMeterSource): RenderMeter;
  setResolution(mode:MeterResolution):void;
  open():void;
  close():void;
  reset():void;
  recentInput():MeterInput|null;
  measured():RenderMeterReport|null;
  read():LiveMeterReport;
  dispose():void;
}
export interface GPUDetails {
  label:string|null;
  maxTextureSize:number|null;
  timer:boolean|null;
}
export function webglRenderer(source?:LiveMeterSource|null): WebGLRenderer|null;
/** Explicit local inspection. Does not create a context or start a query. */
export function inspectGPU(source?:LiveMeterSource|null):GPUDetails|null;
export function gpuBudget(report?:{targetMS?:number|null;gpu?: Pick<RenderDistribution,'samples'|'p95'>|null}|null):
  {budget:number;p95:number|null;percent:number|null};
