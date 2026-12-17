import type { WebGLRenderer } from 'three';
import type { CanvasRenderer } from './fallback.js';
import type { AssetPool, AssetPoolReport, TreeMemory } from './lifetime.js';
import type { Stage } from './runtime.js';

type Renderer = WebGLRenderer | CanvasRenderer;
type MeasuredStage = Pick<Stage<Renderer>, 'renderer' | 'stats' | 'budget' | 'adaptive' |
  'dimensions' | 'pacer' | 'measure' | 'disposed'> & { readonly frame?: number };
type Pool = Pick<AssetPool, 'reserved' | 'limit' | 'report'>;

export interface RenderMeterSource<M extends object = TreeMemory> {
  /** Supply a Stage to reuse its timer and call stageFrame() from afterDraw. */
  stage?: MeasuredStage;
  renderer?: Renderer;
  canvas?: Pick<HTMLCanvasElement, 'width' | 'height'>;
  /** Set false to avoid starting GPU timers. Existing Stage samples are still observed. */
  timer?: boolean;
  backend?: string;
  cap?: number;
  adaptive?: boolean;
  /** Override the policy scale, e.g. for a fixed-size drawing buffer. */
  scale?: number;
  pools?: Iterable<Pool | { pool: Pool }>;
  /** A synchronous, explicit inspection. Return null if no estimate is available. */
  measureMemory?: () => M | null;
}

export interface RenderMeterOptions {
  /** Completed frames to retain. Integer 60 through 65536, default 2048. */
  capacity?: number;
  /** Monotonic milliseconds in the same time domain as frame() and read(). */
  clock?: () => number;
  /** Defaults to false. */
  enabled?: boolean;
}

export interface RenderDistribution {
  samples: number;
  mean: number;
  p50: number;
  p95: number;
  p99: number;
  max: number;
}

export type RenderMemory<M extends object = TreeMemory> =
  Omit<M, 'measuredAt' | 'costMS'> & { measuredAt: number; costMS: number };

export interface RenderMeterReport<M extends object = TreeMemory> {
  backend: string | null;
  seconds: number;
  frames: number;
  active: boolean;
  idle: boolean;
  /** Completions in the last full second. Null during warmup or ring overflow. */
  fps: number | null;
  /** Retained completion intervals in milliseconds. */
  frame: RenderDistribution | null;
  slow: number;
  cpu: RenderDistribution | null;
  gpu: RenderDistribution | null;
  cap: number | null;
  adaptive: boolean | null;
  targetMS: number | null;
  scale: number | null;
  width: number | null;
  height: number | null;
  draws: number | null;
  triangles: number | null;
  points: number | null;
  programs: number | null;
  geometries: number | null;
  textures: number | null;
  heapBytes: number | null;
  pools: AssetPoolReport[];
  memory: RenderMemory<M> | null;
  drawScope: 'frame' | 'last pass';
}

export class RenderMeter<M extends object = TreeMemory> {
  constructor(source?: RenderMeterSource<M>, options?: RenderMeterOptions);
  readonly capacity: number;
  readonly enabled: boolean;
  readonly disposed: boolean;
  reset(): void;
  /** Mark a known suspension. Omit an interrupted draw and the next interval, keeping prior samples. */
  cut(): void;
  enable(active?: boolean): void;
  begin(): void;
  end(): void;
  /** Record a completed Stage draw. Repeated notifications of the same
   * Stage.frame are ignored. Delayed GPU batches have their own sample count. */
  stageFrame(): void;
  /** Supply completed frames directly. Missing timings still count as frames. */
  frame(cpuMS?: number | null, gpuMS?: number | null, time?: number): void;
  inspect(): RenderMemory<M> | null;
  read(time?: number): RenderMeterReport<M>;
  dispose(): void;
}
