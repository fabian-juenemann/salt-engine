import type {Camera, Object3D, WebGLRenderer} from 'three';
import type {Stage} from './runtime.js';
import type {DeviceBudget} from './device-budget.js';
import type {WarmResourcesOptions, WarmResourcesReport} from './lifetime.js';

export interface DeviceTransferOptions extends WarmResourcesOptions {
  /** Upper bound per slice. The first map may be larger. Default 8 MiB. */
  maxBytes?: number;
  /** Extra animation frames per slice while busy. Integer 0..8, default 2. */
  maxDeferrals?: number;
  /** Pause optional submissions under load. Reject on inactive stage. */
  background?: boolean;
  /** Allow delayed WebGL 2 completion checks on large slices. Default true. */
  fences?: boolean;
  /** Compile with the incoming scene's shadow variant, without changing active draws. */
  shadows?: boolean;
  /** When supplied, retain PCF depth variants in this resource scope until disposal. */
  own?: (resource:{count:number;dispose():void})=>unknown;
  /** Prepare linked uniform and attribute locations. Default true. */
  reflect?: boolean;
}
export interface DeviceTransferReport extends WarmResourcesReport {
  /** Previously submitted, unchanged maps still live on this renderer. */
  programs: number;
  depthVariants: number;
  reflectionMs: number;
  reused: number;
  /** Estimated texture bytes requested this time, including mipmaps. */
  bytes: number;
  slices: number;
  peakBytes: number;
  /** Largest sum of CPU submission durations in a slice. */
  peakMs: number;
  deferrals: number;
  fences: number;
  fenceChecks: number;
  fenceStalls: number;
  fenceFailures: number;
}
/** Prepare one root before Stage.start or during a live transition.
 * Resolves on submission. All resources remain caller owned. */
export function warmDevice<C extends Camera>(stage:Stage<WebGLRenderer,C>,root:Object3D,
  budget:DeviceBudget,options?:DeviceTransferOptions):Promise<DeviceTransferReport>;
