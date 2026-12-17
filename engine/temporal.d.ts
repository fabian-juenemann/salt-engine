import type {Camera,Object3D,Vector2,Vector4,WebGLRenderer} from 'three';
import type {ObjectMotion} from './velocity.js';

export interface TemporalOptions {
  /** Maximum history fraction, from 0 inclusive to 1 exclusive. Default .94. */
  history?:number;
  /** Scale of subpixel camera sampling, from 0 to 1. Default 1. */
  jitter?:number;
  /** Paired R11G11B10F and R16F buffers for HDR. Defaults to LensPass.packed. */
  compact?:boolean;
  /** Optional borrowed object tracker. Omit for camera-only motion. */
  motion?:ObjectMotion|null;
  /** YCoCg variance clip for tighter neighbourhood clamping. Default false. */
  ycocgClip?:boolean;
}

/** Managed by LensPass. Pass temporal settings to its constructor. */
export class TemporalResolve {
  private constructor();
  /** Disabling releases the two history targets. Re-enabling starts centered. */
  enabled:boolean;
  readonly history:number;
  readonly jitter:number;
  readonly compact:boolean;
  readonly motion:ObjectMotion|null;
  readonly frames:number;
  /** Pixel units. This borrowed vector changes each frame. */
  readonly offset:Readonly<Vector2>;
  readonly bytes:number;
  reset():void;
}

export interface ExposureOptions {
  /** Middle gray in linear light. Default .18. */
  key?:number;
  /** Lower and upper bounds in stops. Must lie between -15 and 15. */
  minEV?:number;
  maxEV?:number;
  /** Positive rates in reciprocal seconds. Up raises exposure in the dark. */
  speedUp?:number;
  speedDown?:number;
  /** Weight of the subject in the log average, 0 (default, the plain scene meter) to 1. */
  subjectWeight?:number;
  /** Subject rect [x0, y0, x1, y1] in view uv. A projected subject (setSubject) wins over it. */
  subjectRect?:readonly [number,number,number,number]|null;
  /** Fraction of the scene the subject shift may push beyond clip or crush, default .02. */
  tolerance?:number;
  /** Largest subject shift away from the scene target in stops, default 1.5. */
  subjectRange?:number;
  /** Exposed linear luminance that counts as clipped, default 21 (just under the curve's white). */
  clip?:number;
  /** Largest photographic dodge of the subject region in stops, 0 (default) off. */
  subjectLift?:number;
  /** Wanted display separation of the subject over its surround, default .35. */
  separation?:number;
}

export interface MeterTargetOptions {
  key?:number;minEV?:number;maxEV?:number;subjectWeight?:number;
  /** Centre and half size [cx, cy, hx, hy] in view uv; default the centre region. */
  subject?:readonly [number,number,number,number]|null;
  tolerance?:number;subjectRange?:number;clip?:number;subjectLift?:number;separation?:number;
  /** Lens exposure the luminance is multiplied by before the clamp, like the shader. Default 1. */
  timeExposure?:number;
}
export interface MeterTarget {
  /** The exposure target in stops. */
  target:number;
  /** The scene-only target in stops. */
  scene:number;
  sceneMean:number;
  /** Log2 mean of the subject region; null while the subject weight is 0. */
  subjectMean:number|null;
  /** The subject dodge in stops (0 without subjectLift). */
  lift:number;
}
/** CPU mirror of the meter shader's target without smoothing. lumaAt(u, v) returns linear luminance at view uv. */
export function meterTargetEV(lumaAt:(u:number,v:number)=>number,options?:MeterTargetOptions):MeterTarget;

/** Managed by LensPass. Pass autoExposure settings to its constructor. */
export class ExposureMeter {
  private constructor();
  enabled:boolean;
  readonly bytes:number;
  readonly speedUp:number;
  readonly speedDown:number;
  readonly valid:boolean;
  subjectWeight:number;
  subjectRect:[number,number,number,number]|null;
  /** The followed subject, or null. */
  readonly subject:Object3D|{x:number;y:number;z:number}|null;
  /** Subject region of the last frame (centre and half size in view uv), or null while metering the scene only. */
  readonly subjectRegion:Vector4|null;
  /** Largest subject lift in stops, 0 off. */
  readonly subjectLift:number;
  /** True while the final pass applies the lift. */
  readonly lifting:boolean;
  /**
   * Meter on an Object3D or a world point with a world radius; its projection becomes the subject
   * region each frame. weight sets subjectWeight (default .6 when it was 0). null stops following.
   */
  setSubject(target:Object3D|{x:number;y:number;z:number}|null,options?:{radius?:number;weight?:number}):this;
  setProtection(options?:{tolerance?:number;subjectRange?:number;clip?:number}):this;
  /**
   * Photographic dodge: the final pass brightens a soft region around the subject until it stands
   * separation over its surround, by at most lift stops. A nonzero lift widens the meter to 2 x 1 texels.
   */
  setLift(lift:number,separation?:number):this;
  /** LensPass.render calls this with the view camera before update. */
  aim(camera:Camera|null):this;
  reset():void;
  /** Optional asynchronous snapshot. The render loop never calls this. */
  sample(renderer:WebGLRenderer):Promise<{ev:number;targetEV:number}>;
}
