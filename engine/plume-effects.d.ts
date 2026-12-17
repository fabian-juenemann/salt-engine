import type {BufferGeometry,InstancedBufferGeometry,IUniform,Mesh,ShaderMaterial} from 'three';
import type {Atmosphere} from './atmosphere.js';

type Triple=readonly [number,number,number];
export interface FloorMistOptions{
  /** Samples per intersecting ray, 1..24. */
  steps?:number;
  /** World centre at floor level. Defaults to emitter XZ and Y zero. */
  center?:Triple;
  /** Square bank half-extent in local units. */
  radius?:number;
  /** Uniform world scaling of the mist field and burst front. */
  scale?:number;
  density?:number;
  color?:Triple;
  heat?:Triple;
}
/** Extend a fresh atmosphere before constructing its LensPass. */
export function floorMist<T extends Atmosphere>(air:T,options?:FloorMistOptions):T;

export interface StreakOptions{
  count:number;
  seed?:number;
  name?:string;
  uniforms?:Record<string,IUniform>;
  /** Extra GLSL declarations and shared pose functions. */
  header?:string;
  /** GLSL body assigning p, velocity, width, shutter and glow. Return false to suppress one particle. */
  motion:string;
  /** Optional per-instance vec4 perch, supplied as position.xyz and attribute.x. */
  source?:{geometry:BufferGeometry;attribute?:string;seed?:number};
  near?:number;
  minPixels?:number;
  /** Correct projected velocity for movement along the eye axis. */
  perspective?:boolean;
  /** Attenuate alpha when the minimum width raises a sub-pixel streak. */
  compensate?:boolean;
}
export class StreakBatch{
  constructor(options:StreakOptions);
  readonly mesh:Mesh<InstancedBufferGeometry,ShaderMaterial>;
  seek(time:number,height:number):this;
  dispose():void;
}
export interface VortexOptions{
  count?:number;
  seed?:number;
  name?:string;
  energy?:IUniform<number>;
  scale?:Triple;
  /** Linear HDR tint at birth and expiry. */
  start?:Triple;
  end?:Triple;
}
export function vortexStreaks(options?:VortexOptions):StreakBatch;
export {};
