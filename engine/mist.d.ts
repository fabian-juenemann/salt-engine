import type {Texture,Vector2,Vector4} from 'three';
import type {Lighting} from './lighting.js';
import type {LensAtmosphere} from './lens.js';

export interface MistOptions {
  lighting:Lighting;
  /** Borrowed repeat-wrapped RGB noise. Defaults to a private 128 px cloudMap. */
  map?:Texture|null;
  /** Samples per intersecting ray, 2 to 48. */
  steps?:number;
  /** World Y of the lower boundary in metres. */
  floor?:number;
  /** Vertical thickness in metres. */
  height?:number;
  start?:number;
  range?:number;
  /** Extinction per metre. Zero bypasses the veil. */
  density?:number;
  /** Directional contrast, 0 to 1. */
  shafts?:number;
  /** World metres per repeated noise tile. */
  tile?:number;
  ambient?:number;
  /** Borrow the lighting's existing sun map when present. */
  shadow?:boolean;
}

export class MistLayer implements LensAtmosphere {
  constructor(options:MistOptions);
  readonly shader:string;
  readonly defines:Record<string,number>;
  readonly uniforms:Record<string,{value:unknown}>;
  /** Floor, thickness, near and far distance. */
  readonly box:Vector4;
  /** Density, directional contrast, inverse tile size and ambient gain. */
  readonly optics:Vector4;
  readonly map:Texture;
  readonly ownsMap:boolean;
  readonly offset:Vector2;
  readonly active:boolean;
  readonly disposed:boolean;
  enabled:boolean;
  /** Elapsed seconds and wind in metres per second. */
  update(dt:number,wind?:Readonly<{x:number;z:number}>):this;
  dispose():void;
}
