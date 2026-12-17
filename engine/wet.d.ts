import type { DataTexture, IUniform, Vector3, Vector4 } from 'three';
import type { RippleField } from './ripples.js';
import type { SurfaceOptions } from './lighting.js';

export interface CatchmentOptions {
  size?: number;
  span?: number;
  center?: readonly [x: number, z: number];
  seed?: number;
  /** Normalized basin threshold and sky exposure, sampled on creation. */
  height?: (x: number, z: number) => number;
  exposure?: (x: number, z: number) => number;
}
export interface Catchment {
  readonly texture: DataTexture;
  readonly map: Vector4;
}
/** The caller owns the returned texture. */
export function catchment(options?: CatchmentOptions): Catchment;
export interface WetGroundOptions extends CatchmentOptions {
  waves?: RippleField | null;
  soak?: number;
  fill?: number;
  dry?: number;
  drain?: number;
}
export class WetGround implements Catchment {
  constructor(options?: WetGroundOptions);
  readonly texture: DataTexture;
  readonly map: Vector4;
  readonly waves: RippleField | null;
  readonly state: Vector3;
  readonly uniforms: {
    wetBasin: IUniform<DataTexture>;
    wetMap: IUniform<Vector4>;
    wetState: IUniform<Vector3>;
    wetWaves?: IUniform<DataTexture>;
    waveMap?: IUniform<Vector4>;
  };
  soak: number;
  fill: number;
  dry: number;
  drain: number;
  readonly film: number;
  readonly water: number;
  set(film: number, water?: number): this;
  /** Advance both reservoirs by seconds with normalized rain intensity. */
  update(dt: number, rain?: number): this;
  /** Compose with existing material hooks. Pass the result to Lighting.surface. */
  surface(options?: SurfaceOptions): SurfaceOptions & { wet: false; wetLayer: true; paint: string; fragmentHeader: string };
  /**
   * Rain film graft (rain.js applyRainFilm) whose wetness follows film and whose puddles follow water on every
   * set() and update(). 0 texture units. Allocation free per update.
   */
  applyFilm(material: import('three').MeshStandardMaterial, options?: import('./rain.js').RainFilmValues): import('./rain.js').RainFilmHandle;
  /** Disposes the catchment texture and the rain films made by applyFilm. The supplied wave field remains caller-owned. */
  dispose(): void;
}
