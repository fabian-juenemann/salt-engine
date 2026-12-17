import type {SurfaceOptions} from './lighting.js';
export const iceGLSL:string;
/** Thickness in metres, either fixed or shared through a mutable uniform. */
export function iceSurface(options?:SurfaceOptions,thickness?:number|{value:number}):SurfaceOptions;
