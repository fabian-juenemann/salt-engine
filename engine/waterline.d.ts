import type {IUniform,OrthographicCamera,PerspectiveCamera} from 'three';
import type {WaterWaves} from './caustics.js';

export interface WaterlineOptions {
  /** Borrowed surface. No waves means a flat water surface. */
  waves?: WaterWaves | null;
  /** Undisturbed surface height in world metres. Default 0. */
  level?: number;
  /** Closed horizontal footprint. Defaults to [-4.25,-7.5,4.25,7.5]. */
  bounds?: readonly [minX:number,minZ:number,maxX:number,maxZ:number];
  /** Distance in metres from the undisturbed level to the bed. Default 2.35. */
  depth?: number;
}

/** Near-plane water coverage for a finite, axis-aligned pool with Y up. */
export class Waterline {
  constructor(options?:WaterlineOptions);
  readonly waves:WaterWaves|null;
  readonly level:number;
  readonly bounds:readonly [number,number,number,number];
  readonly depth:number;
  /** Signed vertical distance from the local free surface. Positive in air. */
  readonly eye:number;
  /** True when the eye is inside the volume and below the moving surface. */
  readonly underwater:boolean;
  /** Estimated fraction of the near plane in water, including the exposure interval. */
  readonly fraction:number;
  /** Fragment shader defining float saltUnder(vec2 uv) with UV origin at bottom left. */
  readonly header:string;
  /** Reuse these uniform objects, including the borrowed wave inputs. */
  readonly uniforms:Record<string,IUniform>;
  /** Call after finalizing the camera matrices and waves. Pass seconds and flag camera cuts. */
  update(camera:PerspectiveCamera|OrthographicCamera,dt?:number,cut?:boolean):this;
  /** CPU point query on [0,1]^2, before the fragment shader's spatial filter. */
  sample(u:number,v:number):number;
}
