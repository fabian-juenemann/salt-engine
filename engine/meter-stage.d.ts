import type {Camera,PerspectiveCamera,WebGLRenderer} from 'three';
import type {Stage,StageOptions} from './runtime.js';
import type {LiveMeter, MeterResolution} from './live-meter.js';

export interface MeterStageOptions {
  /** Optional project controller or F2 panel. Its current preference wins. */
  meter?: Pick<LiveMeter,'custom'|'preference'> | null;
  /** Initial policy without a controller. Defaults to auto. */
  resolution?: MeterResolution;
  /** Override an explicit Stage fps ceiling. By default respect the caller's choice. */
  uncapped?: boolean;
  /** False observes existing Stage timers without starting extra measurement. */
  timer?: boolean;
}
export interface MeteredStage<R=WebGLRenderer,C extends Camera=PerspectiveCamera> extends Stage<R,C> {
  readonly resolution: MeterResolution;
  /** Actual pixel density per axis, including budget and buffer rounding. */
  readonly resolutionScale: number;
  setResolution(mode: MeterResolution): void;
}
export function meterStage(Core: typeof Stage, settings?: MeterStageOptions):
  new <R=WebGLRenderer,C extends Camera=PerspectiveCamera>(options?: StageOptions<R,C>) => MeteredStage<R,C>;
