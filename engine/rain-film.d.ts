import type {SurfaceOptions} from './lighting.js';
type Scalar=number|{value:number};
export const rainFilmGLSL:string;
export interface RainFilmOptions {uv?:boolean;space?:'uv'|'world';time?:Scalar;rain?:Scalar;wet?:Scalar;wetness?:Scalar;strength?:Scalar;scale?:Scalar;speed?:Scalar;cutoff?:Scalar}
export function rainFilm(surface?:SurfaceOptions,options?:RainFilmOptions):SurfaceOptions;
