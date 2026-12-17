import type {Vector3,IUniform} from 'three';
import type {SurfaceOptions} from './lighting.js';
export const stormWindGLSL:string;
export interface WindSettings {
  wind?:Vector3|IUniform<Vector3>;time?:number|IUniform<number>;ground?:number|IUniform<number>;
  height?:number|IUniform<number>;flex?:number|IUniform<number>;
}
export function bendInWind(options?:SurfaceOptions,settings?:WindSettings):SurfaceOptions;
