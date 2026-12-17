import type {Color,IUniform,PerspectiveCamera,Scene,Texture,Vector3,WebGLRenderer} from 'three';
import type {Atmosphere} from './atmosphere.js';
import type {Caustics} from './caustics.js';
import type {SurfaceOptions} from './lighting.js';
import type {LensAtmosphere} from './lens.js';
import type {Waterline} from './waterline.js';
import type {WaterSurface} from './water.js';

type Triple=readonly [number,number,number];
interface Common {
  /** Optional dry pass, including its colored glass and spotlight. Borrowed. */
  air?:Atmosphere|null;
  /** Fractional near-plane coverage. Update for every camera frame. Borrowed. */
  line?:Waterline|null;
  /** Horizontal bounds in world metres. Inherited from focus or line, otherwise unbounded. */
  bounds?:readonly [minX:number,minZ:number,maxX:number,maxZ:number]|null;
  /** Undisturbed surface Y. Defaults to 0 or the attached volume's level. */
  level?:number;
  /** Distance in metres from the surface to the bed. Defaults to 16 or the attached volume's depth. */
  depth?:number;
  /** Equilibrium RGB for surface() and saltWaterMedium(). Defaults to [0.009,0.074,0.112]. */
  scatter?:Triple;
  /** Maximum sight distance in water in metres. Defaults to 21. */
  range?:number;
  /** Single-scattering coefficient per metre. Defaults to 0.052. */
  strength?:number;
  /** Phase asymmetry between -0.95 and 0.95. Defaults to 0.46. */
  forward?:number;
  /** Static sample budget per wet pixel, integer 1 through 64. Defaults to 10. */
  steps?:number;
  /** Stratification strength, 0 to 1. Defaults to 0.67. */
  jitter?:number;
}
export type UnderwaterOptions = Common & ({
  /** Projected caustic texture, Snell direction, light, tint and extinction. Borrowed. */
  focus:Caustics;
  /** Use the projected grid's optional underwater shadow cache. Defaults to true. */
  shadow?:boolean;
  pattern?:never; direction?:never; energy?:never; absorption?:never;
} | {
  focus?:null;
  /** Borrowed repeatable noise. Uses the red channel. Defaults to a seeded 64 x 64 field. */
  pattern?:Texture|null;
  /** Direction toward the light after refraction, normalized internally. Y must be positive. */
  direction?:Triple;
  /** Linear incident RGB after refraction. Defaults to [2.6,6.3,7.8]. */
  energy?:Triple;
  /** Total Beer extinction per metre, linear RGB. Defaults to [0.32,0.132,0.089]. */
  absorption?:Triple;
  shadow?:never;
});

/** Single-scattered light for LensPass. Existing objects retain their own eye-path attenuation. */
export class Underwater implements LensAtmosphere {
  constructor(options?:UnderwaterOptions);
  readonly shader:string;
  /** GLSL helpers saltWaterEntry(p), saltWaterGain(p,lod) and saltWaterLight(p,lod) plus saltWaterMedium(radiance,eye,p). */
  readonly header:string;
  readonly uniforms:Record<string,IUniform>;
  readonly defines:Record<string,number>;
  readonly active:boolean;
  readonly closed:boolean;
  readonly air:Atmosphere|null;
  readonly focus:Caustics|null;
  readonly line:Waterline|null;
  readonly pattern:Texture;
  readonly ownsPattern:boolean;
  readonly direction:Vector3;
  readonly energy:Color;
  readonly absorption:Vector3;
  readonly scatter:Vector3;
  readonly steps:number;
  /** Bytes of pattern texture payload allocated here, excluding borrowed resources and LensPass. */
  readonly bytes:number;
  strength:number;
  /** Light receivers for scenes without planar captures. Use in Lighting.surface(). */
  surface(options?:SurfaceOptions):SurfaceOptions;
  /** Set absolute pattern time in seconds. Borrowed atmosphere and grid have independent clocks. */
  seek(seconds:number):this;
  /** Only releases the internally generated pattern, if any. Safe to repeat. */
  dispose():void;
}

export interface WaterViewCacheOptions {
  /** Maximum anchor displacement in metres. Defaults to 0.1. */
  distance?:number;
  /** Maximum dry mirror rotation in radians. Defaults to 0.018. */
  turn?:number;
}

/** Bounded reuse of the dry capture for a moving eye. Borrows the surface. */
export class WaterViewCache {
  constructor(surface:WaterSurface,options?:WaterViewCacheOptions);
  readonly surface:WaterSurface;
  readonly distance:number;
  readonly turn:number;
  /** Number of displaced frames that reused the dry target. */
  readonly reused:number;
  /** Invalidate both capture targets and drop the previous source pose. */
  invalidate():this;
  /** Drop-in replacement for WaterSurface.capture(). */
  capture(renderer:WebGLRenderer,scene:Scene,camera:PerspectiveCamera,epoch?:number,wetEpoch?:number):boolean;
}
