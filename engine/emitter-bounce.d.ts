import type {IUniform} from 'three';
import type {SurfaceLamp} from './lighting.js';
import type {RayReflections} from './ray-reflections.js';
export interface EmitterBounceOptions {
  /** Chain behind an existing area reflector or use source for diffuse light only. */
  lamp?:SurfaceLamp|null;source?:RayReflections|null;count?:number;
  /** Range in metres. Zero removes the range cutoff. */
  range?:number;weight?:number;occlusion?:string|null;
}
export class EmitterBounce implements SurfaceLamp {
  constructor(options:EmitterBounceOptions);
  readonly count:number;readonly capacity:number;readonly bytes:number;
  weight:number;range:number;
  readonly header:string;readonly apply:string;readonly uniforms:Record<string,IUniform>;
  dispose():void;
}
