import type {IUniform} from 'three';
import type {SunFilter} from './lighting.js';
export interface SkyShadeFrame {strength?:number;windX?:number;windZ?:number;flash?:number}
export interface SkyShadeOptions extends SkyShadeFrame {scale?:number;height?:number}
export const skyShadeGLSL:string;
/** World-space cloud shadows. Pass as Lighting.filter. Reuses Lighting.noise. */
export class SkyShade implements SunFilter {
  constructor(options?:SkyShadeOptions);
  readonly header:string;
  readonly uniforms:Record<string,IUniform>;
  /** Absolute scene time in seconds. Wind is in metres per second. */
  update(seconds:number,state?:SkyShadeFrame):this;
}
