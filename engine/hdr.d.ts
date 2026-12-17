import type {WebGLRenderer} from 'three';
import type {LensOutput,LensStage} from './lens.js';

export interface HDROutputOptions {
  /** Dedicated overlay matching the WebGL canvas. Otherwise an overlay is created when needed. */
  canvas?:HTMLCanvasElement;
  /** False forces the normal SDR path and releases WebGPU resources. Default true. */
  enabled?:boolean;
  /** Skip HDR above this size, measured in actual drawing-buffer pixels. Default 3840 * 2160. */
  maxPixels?:number;
}

export type HDROutputReason =
  | 'starting' | 'ready' | 'extended' | 'disabled' | 'disposed'
  | 'display' | 'webgpu' | 'adapter' | 'device' | 'canvas' | 'configuration'
  | 'pipeline' | 'transfer' | 'webgl-lost' | 'device-lost' | 'gpu-error'
  | 'ldr' | 'color-space' | 'size' | 'fullscreen';

/** Optional output for a LensPass rendering into an opaque WebGL2 canvas. */
export class HDROutput implements LensOutput {
  constructor(renderer:WebGLRenderer,options?:HDROutputOptions);
  enabled:boolean;
  readonly canvas:HTMLCanvasElement|null;
  readonly maxPixels:number;
  /** CSS capability hint for the current browser and display. */
  readonly displayHigh:boolean;
  /** True when the current initialization attempt configured the extended pipeline. */
  readonly ready:Promise<boolean>;
  /** True after submitting an extended frame. Does not measure the display. */
  readonly active:boolean;
  /** Packed transfer precision after setup. Does not report the monitor's bit depth. */
  readonly transportBits:8|10;
  readonly reason:HDROutputReason;
  readonly error:unknown;
  /** Size of one transport texture plus one presentation texture. */
  readonly bytes:number;
  /** Retry capability checks and recreate the dedicated WebGPU device. */
  refresh():Promise<boolean>;
  dispose():void;
  /** LensPass integration. */
  readonly glsl:string;
  readonly usesSDRShader:true;
  readonly uniforms:{saltHDRFine:{value:boolean}};
  present(renderer:WebGLRenderer,draw:(extended?:boolean)=>void,hdr?:boolean,stage?:LensStage):void;
}
