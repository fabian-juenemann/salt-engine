import type {Color,ColorRepresentation,Mesh,Vector3} from 'three';
import type {Lighting,SurfaceOptions} from './lighting.js';

export interface WeatherKey{
  /** Position in the loop [0,1). The first key is at 0. */
  at:number;
  /** Local hour in [0,24), interpolated forwards. */
  hour:number;
  cloud?:number;
  wind?:number;
  rain?:number;
  snow?:number;
  cover?:number;
  wet?:number;
}
export interface WeatherCycleOptions{
  duration?:number;
  keys?:readonly WeatherKey[];
  yaw?:number;
  bearing?:number;
  haze?:number;
}
export interface WeatherFrame extends Required<Omit<WeatherKey,'at'>>{
  phase:number;
  sun:Vector3;
  flow:Vector3;
  energy:Color;
  zenith:Color;
  horizon:Color;
  ground:Color;
  air:Color;
  day:number;
  shadow:number;
  haze:number;
  gust:number;
}
export class WeatherCycle{
  constructor(options?:WeatherCycleOptions);
  readonly duration:number;
  readonly keys:readonly WeatherKey[];
  readonly state:WeatherFrame;
  readonly uniforms:{saltCover:{value:number},saltSnow:{value:number}};
  /** The returned frame is reused. Copy vectors and colors for long-term storage. */
  sample(seconds:number,lighting?:Lighting,motionTime?:number):WeatherFrame;
  /** Alias for sample(), for API consistency with Director, Rhythm, ParticleCloud and Atmosphere. */
  seek(seconds:number,lighting?:Lighting,motionTime?:number):WeatherFrame;
  surface(options?:SurfaceOptions):SurfaceOptions;
}
export type SunSide = 'front'|'front-left'|'camera-left'|'front-right'|'camera-right'|'side-left'|'side-right'|'backlight'|'back'|'rim'|number;
export function yawForSun(options?:{cameraAzimuth?:number;side?:SunSide;hour?:number}):number;
export function sunVector(hour?:number,yaw?:number):[number,number,number];
export interface SnowOptions{
  count?:number;
  min?:readonly [number,number];
  max?:readonly [number,number];
  bottom?:number;
  height?:number;
  period?:number;
  seed?:number;
  color?:ColorRepresentation;
  radius?:number;
  ground?:(x:number,z:number)=>number;
}
export class Snow{
  constructor(options?:SnowOptions);
  readonly count:number;
  readonly period:number;
  readonly phase:number;
  readonly tint:Color;
  readonly mesh:Mesh;
  update(dt:number,intensity:number,wind?:Pick<Vector3,'x'|'z'>|null,pixels?:number):this;
  dispose():void;
}
