import type {DeviceFeatures, ProfileName, RenderProfile} from './capabilities.js';
import type {FrameAudit} from './frame-audit.js';
import type {FrameStats} from './runtime.js';

export type DeviceResource = 'texture' | 'geometry' | 'audio' | 'stream';
export type DeviceCharges = Record<DeviceResource, number>;
export type DeviceLoad = {preload?: boolean; tempBytes?: number};
export interface DeviceBudgetOptions {
  /** Internal render dimensions in pixels. Defaults to 1280 by 720. */
  width?: number;
  height?: number;
  /** Desired floor for feedback only. Never imposes a frame ceiling. */
  targetFps?: number;
  mode?: ProfileName | 'auto';
  /** Shared byte ceiling for resident, reserved, scratch and target bytes. */
  maxBytes?: number;
  /** Fixed reservations such as shadow maps and worker heaps. */
  extraBytes?: number;
  /** Browser surfaces only. Default 12 for WebGL and 8 for canvas. */
  bytesPerPixel?: number;
  /** Additional pass attachments. frame(stage) uses stage.pass.bytes when present. */
  passBytes?: number;
  /** Optional caller-owned trace. Reset between continuous runs. */
  audit?: Pick<FrameAudit, 'add'>;
  /** Opt into browser CPU pressure hints for preloads and background compiles. Default false. */
  pressure?: boolean;
}
export interface DeviceLimits {
  /** Sum of browser surfaces, extraBytes and passBytes. */
  readonly targetBytes: number;
  /** Combined assets and temporary work after reserving targets. */
  readonly assetBytes: number;
  /** Suggested allocations for new work. Preloads respect the individual shares. */
  readonly textureBytes: number;
  readonly geometryBytes: number;
  readonly audioBytes: number;
  readonly streamBytes: number;
  readonly freeBytes: number;
  /** Recommended auto ceiling, zero with no room for browser surfaces. */
  readonly maxPixels: number;
  /** Largest suggested side length of new PBR material textures. */
  readonly maxTexture: number;
  /** Maximum concurrent loads and speculative subset respectively. */
  readonly streams: number;
  readonly preloads: number;
  /** Background compile starts, upload bytes and CPU slice per frame. */
  readonly compiles: number;
  readonly uploadBytes: number;
  readonly workMS: number;
  /** Continuous distant detail weight in [0.7,1]. */
  readonly detail: number;
  readonly bottleneck: 'unknown' | 'none' | 'cadence' | 'cpu' | 'gpu' | 'mixed' | 'memory';
}
export interface DeviceLease {
  /** Settle once. On overrun returns false and keeps the charge until release. */
  commit(actualBytes?: number): boolean;
  /** Cancel or release. Idempotent. Assets remain caller-owned. */
  release(): void;
}
export interface DeviceReport {
  pressure: DeviceBudget['pressure'];
  active: boolean;
  disposed: boolean;
  profile: ProfileName;
  targetMS: number;
  width: number;
  height: number;
  extraBytes: number;
  passBytes: number;
  /** Bytes currently charged beyond the configured ceiling. */
  overBytes: number;
  maxBytes: number;
  chargedBytes: number;
  peakBytes: number;
  pending: number;
  preloading: number;
  blocked: number;
  leased: DeviceCharges;
  external: DeviceCharges;
  limits: DeviceLimits;
  /** Recent peak-trimmed costs in milliseconds, null without measurements. */
  cpuMS: number | null;
  gpuMS: number | null;
  frameMS: number | null;
  samples: number;
  /** Approximate submitted texture bytes per CPU millisecond. */
  submitBytesPerMS: number | null;
}
export interface DeviceStage {
  readonly stats: Pick<FrameStats, 'i'|'j'|'epoch'|'capacity'|'frame'|'cpu'|'lastGpu'> & Partial<Pick<FrameStats,'gpu'>>;
  readonly pacer?: {readonly refresh: number};
  readonly dimensions: {x:number; y:number};
  readonly pass?: {readonly bytes?: number; readonly main?: unknown} | null;
  readonly disposed?: boolean;
  readonly lost?: boolean;
  readonly paused?: boolean;
  readonly hidden?: boolean;
  readonly outside?: boolean;
  readonly holds?: number;
}
export class DeviceBudget {
  constructor(caps?: Partial<DeviceFeatures>, options?: DeviceBudgetOptions);
  readonly active: boolean;
  /** Latest browser CPU pressure hint. Null when absent, suspended or disabled. */
  readonly pressure: 'nominal' | 'fair' | 'serious' | 'critical' | null;
  readonly disposed: boolean;
  readonly profile: RenderProfile;
  readonly targetMS: number;
  readonly bytesPerPixel: number;
  readonly maxBytes: number;
  readonly chargedBytes: number;
  /** Live values. Use report() for a detached snapshot. */
  readonly limits: DeviceLimits;
  resize(width:number, height:number, passBytes?:number): this;
  /** Set absolute externally managed counts. Omitted kinds keep their prior values. */
  usage(charges: Partial<DeviceCharges>): this;
  /** Reevaluate sustained performance after a scene change, preserving current detail and charges. */
  reset(): this;
  setActive(value:boolean): this;
  /** Update once per completed Stage draw using its existing timers. */
  frame(stage: DeviceStage, buffer?: Pick<WebGLRenderingContext,'drawingBufferWidth'|'drawingBufferHeight'>): DeviceLimits;
  /** Feed CPU submission duration. Zero bytes records a compile stall without affecting texture rates. */
  submitted(bytes:number, cpuMS:number): void;
  /** Custom loops. Omit unavailable costs, and report a GPU result at most once. */
  sample(frameMS:number, cpuMS?:number|null, gpuMS?:number|null): DeviceLimits;
  /** Quantized height for StreamWorld or InstanceField. Defaults to internal height. */
  lodHeight(height?:number): number;
  canWork(costMS:number, spentMS?:number): boolean;
  canLoad(kind: DeviceResource, bytes:number, options?:DeviceLoad): boolean;
  reserve(kind: DeviceResource, bytes:number, options?:DeviceLoad): DeviceLease | null;
  report(): DeviceReport;
  dispose(): void;
}
