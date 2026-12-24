import type {Color, ShaderMaterial, WebGLRenderer} from 'three';
import type {LensPass} from './lens.js';
export type ToneMode = 'channel' | 'luminance' | 'hue' | 'neutral';
export const TONE_MODES: readonly ToneMode[];
export interface ToneOptions {
  /** hue by default. channel is the curve of three.js per channel. */
  mode?: ToneMode;
  /** 0 to 1: how much saturation bright light keeps in the mode hue. Default 0. */
  keep?: number;
}
export function toneGLSL(mode?: ToneMode, keep?: number): string;
/** GLSL of saltTone() in a camera material, '' without a ToneCurve: for a pass that applies the curve in a buffer. */
export function toneFunction(material: Pick<ShaderMaterial, 'fragmentShader'> | null | undefined): string;
export function toneMap(color: Color, options?: ToneOptions & {exposure?: number}): Color;
export function toneMap(color: ArrayLike<number>, options?: ToneOptions & {exposure?: number}): number[];
export class ToneCurve {
  constructor(lens: LensPass, options?: ToneOptions);
  mode: ToneMode;
  keep: number;
  add(material: ShaderMaterial): this;
  map(color: Color, exposure?: number): Color;
  map(color: ArrayLike<number>, exposure?: number): number[];
  dispose(): void;
}
export function matchesFilm(renderer: Pick<WebGLRenderer, 'toneMapping'> | null | undefined): boolean;
