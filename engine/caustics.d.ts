import type {IUniform,Texture,Vector3,Vector4,WebGLRenderer,WebGLRenderTarget} from 'three';
import type {Lighting,SurfaceOptions} from './lighting.js';
import type {RippleField} from './ripples.js';
import type {SunCache} from './sun.js';

export interface WaterWavesOptions {
  /** Rounded short-crested pool waves or a more directional wind spectrum. Defaults to pool. */
  spectrum?: 'pool'|'wind';
  /** Horizontal direction. Only its orientation affects the wave spectrum. */
  wind?: readonly [x:number,z:number];
  /** Upper bound on the sum of the eight harmonic heights, default 0.034 m. */
  amplitude?: number;
  /** Reference wavelength in metres, default 0.75. */
  wavelength?: number;
  /** Multiplier of the gravity wave frequencies, default 1. */
  speed?: number;
  /** Borrowed packed texture. Call ripples.update(dt) before rendering. */
  ripples?: RippleField | null;
}
export class WaterWaves {
  constructor(options?: WaterWavesOptions);
  readonly time:number;
  readonly spectrum:'pool'|'wind';
  readonly amplitude:number;
  readonly wavelength:number;
  readonly speed:number;
  readonly ripples:RippleField|null;
  /** vec4 saltWave(vec2 worldXZ), vec3 saltWaveNormal(vec4 wave). */
  readonly header:string;
  readonly uniforms:Record<string,IUniform>;
  setWind(x:number,z:number):this;
  setTime(seconds:number):this;
  /** Negative height gradients X and Z, height relative to the water level and ripple curvature. */
  sample(x:number,z:number,out?:Vector4):Vector4;
}

export interface CausticsOptions {
  waves?: WaterWaves;
  /** Water level in world Y, default 0. */
  level?: number;
  /** Surface opening. Axis order is minX, minZ, maxX, maxZ. */
  bounds?: readonly [number,number,number,number];
  /** Distance from level to deepest projected slice, default 2. */
  depth?: number;
  /** Texture longest side or exact dimensions. Default 384, range 8 to 4096. */
  size?: number | readonly [number,number];
  /** Surface grid cells along longest side or exact grid. Default 128, range 4 to 512. */
  grid?: number | readonly [number,number];
  /** Simultaneous depth slices, default 2. */
  layers?: 1|2|3|4;
  /** Water to air ratio, default 1.333. */
  ior?: number;
  /** Beer-Lambert absorption coefficients per world unit in linear RGB. */
  absorption?: readonly [number,number,number];
  /** Submerged direct intensity multiplier, default 1. */
  strength?: number;
  /** Minimum seconds between ordinary updates. Default 0. */
  interval?: number;
  enabled?: boolean;
  /** Above-water shadow cache. Defaults to lighting.shadow. */
  shadow?: SunCache|null|false;
  /** Optional separate cache for submerged occluders, rendered toward direction. */
  underwaterShadow?: SunCache|null;
  /** Match the dry and wet shading boundary to the moving surface. Default false. */
  waterline?: boolean;
  mipmaps?: boolean;
  /** Optional four-sample coverage. Falls back to zero if the target format lacks support. */
  samples?: 0|4;
  /** Approximate concentration at saturation. Larger values reduce per-channel precision. */
  range?: 4|8|16|32;
  /** Texture and index payload, default 16 MiB. */
  maxBytes?: number;
}
export class Caustics {
  constructor(lighting:Lighting,options?:CausticsOptions);
  readonly lighting:Lighting;
  readonly waves:WaterWaves;
  readonly level:number;
  readonly depth:number;
  readonly ior:number;
  readonly layers:1|2|3|4;
  readonly grid:readonly [number,number];
  readonly shadow:SunCache|null;
  readonly underwaterShadow:SunCache|null;
  readonly waterline:boolean;
  readonly direction:Vector3;
  readonly absorption:Vector3;
  readonly target:WebGLRenderTarget;
  readonly texture:Texture;
  readonly indexBytes:number;
  readonly textureBytes:number;
  readonly range:4|8|16|32;
  readonly samples:0|4;
  /** Upper bound for the extra multisample renderbuffer. */
  readonly sampleBytes:number;
  readonly bytes:number;
  readonly lastTime:number;
  readonly count:number;
  readonly ready:boolean;
  readonly dirty:boolean;
  /** Functions saltCausticWet, saltCausticCoverage, saltCausticEntry and saltCaustic. */
  readonly header:string;
  readonly uniforms:Record<string,IUniform>;
  enabled:boolean;
  strength:number;
  interval:number;
  invalidate():this;
  /** Synchronizes wave time even when skipped. True when the projected texture was rendered. */
  update(renderer:WebGLRenderer,seconds?:number,force?:boolean):boolean;
  /** Flat-water entry UV and optical path length. Null for points outside the opening. */
  project(point:Vector3,out?:Vector3):Vector3|null;
  /** Replace the submerged direct term in a Salt surface. */
  surface<T extends SurfaceOptions=SurfaceOptions>(options?:T):Omit<T,'fragmentHeader'|'shade'> & {
    fragmentHeader:string; shade:string; uniforms:Record<string,IUniform>
  };
  dispose():void;
}

/** Interpolated curvature corrects the grid's triangle-wise focusing near bright folds. */
export class SmoothCaustics extends Caustics {}
