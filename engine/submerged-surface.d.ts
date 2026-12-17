import type {
  Color,DataTexture,IUniform,Mesh,PerspectiveCamera,PlaneGeometry,Scene,ShaderMaterial,WebGLRenderer
} from 'three';
import type {Caustics} from './caustics.js';
import type {DiveField} from './dive-effects.js';
import type {SunFilter} from './lighting.js';
import type {PlanarReflection} from './planar.js';

type ShaderInputs={readonly header:string;readonly uniforms:Record<string,IUniform>};
export class SurfaceWind implements SunFilter {
  constructor(options?:{seed?:number});
  readonly map:DataTexture;
  readonly uniforms:Record<string,IUniform>;
  readonly header:string;
  readonly bytes:number;
  readonly closed:boolean;
  seek(seconds:number):this;
  dispose():void;
}
export interface SubmergedSurfaceOptions {
  /** Borrow this instance. Inferred if it is the field filter. */
  wind?:SurfaceWind|null;
  /** Square mesh cells per side, 4 to 512. */
  grid?:number;
  /** Color and depth target dimensions for the reflected scene. */
  width?:number;height?:number;reflectionLayer?:number;
  /** Linear and outer half-span of the cubic grid in metres. */
  inner?:number;extent?:number;
  /** Minimum seconds between ordinary economy caustic updates. */
  interval?:number;
}
export class SubmergedSurface {
  constructor(field:DiveField,options?:SubmergedSurfaceOptions);
  readonly field:DiveField;
  readonly focus:Caustics;
  readonly mirror:PlanarReflection;
  readonly mesh:Mesh<PlaneGeometry,ShaderMaterial>;
  readonly wind:SurfaceWind;
  readonly ownsWind:boolean;
  readonly sky:Color;
  readonly haze:Color;
  readonly disc:Color;
  readonly header:string;
  readonly uniforms:Record<string,IUniform>;
  /** Fragment-only finite-grid direct light and eye attenuation. */
  readonly receiver:ShaderInputs;
  readonly bytes:number;
  readonly gridBytes:number;
  readonly closed:boolean;
  /** Signed slope margin at the farthest visible surface. */
  readonly coverage:number;
  /** Use current camera matrices. Economy drops the mirror and enables a three-sample beam. */
  update(camera:PerspectiveCamera,time:number,economy?:boolean):this;
  /** Replaces focus.update for this frame. */
  project(renderer:WebGLRenderer):boolean;
  /** Change epoch with dynamic objects. Defaults to the caustic capture count. */
  capture(renderer:WebGLRenderer,scene:Scene,camera:PerspectiveCamera,epoch?:number):boolean;
  dispose():void;
}
