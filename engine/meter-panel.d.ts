import type {ScheduledLightReport} from './light-scheduler.js';
import type {LightReport} from './light-control.js';
import type {LiveMeter,LiveMeterReport,MeterResolution} from './live-meter.js';

export interface MeterPanelOptions {
  open?: boolean;
  resolution?: MeterResolution;
  /** Persist resolution in sessionStorage. Defaults to false. */
  remember?: boolean;
  /** Enable F2, Escape and Alt+Enter. Defaults to true. */
  hotkeys?: boolean;
  /** Allow /live/measure only on a tagged loopback server. Off by default. */
  system?: boolean;
}
export interface SystemGPU {
  gpuPct:number|null;
  gpu3DPct:number|null;
  gpuSharedBytes:number|null;
  gpuDedicatedBytes:number|null;
}
export interface SystemSample extends SystemGPU {
  timeMs:number;
  cpuPct:number|null;
  ramUsedBytes:number|null;
  ramTotalBytes:number|null;
  commitBytes:number|null;
  commitLimitBytes:number|null;
  adapters:(SystemGPU & {index:number})[];
}
export interface MeterPanelReport extends LiveMeterReport {
  cinema:boolean;
  system:SystemSample|null;
  light:LightReport|null;
  lightBudget:ScheduledLightReport|null;
}
export interface MeterPanel extends Pick<LiveMeter,'custom'|'preference'|'active'|'open'|'close'|'setResolution'|'dispose'> {
  readonly connected:boolean;
  read():MeterPanelReport;
  fit(width:number,height:number):[number,number];
}
/** Mount a single opt-in panel in the current document after the body exists. */
export function mountMeter(options?:MeterPanelOptions):MeterPanel;
