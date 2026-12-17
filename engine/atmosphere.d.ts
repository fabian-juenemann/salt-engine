import type {Color,Data3DTexture,Vector3,Vector4} from 'three';
import type {Lighting,SunFilter} from './lighting.js';
import type {SunCache} from './sun.js';
import type {LocalLights} from './local-lights.js';
type AtmosphereTriple=readonly [number,number,number];

export interface Skylights {
  /** Elevation of the horizontal openings in world space. */
  height:number;
  /** One to eight nonoverlapping rectangles in [minX,minZ,maxX,maxZ] order. */
  panes:readonly (readonly [number,number,number,number])[];
}
export interface AtmosphereOptions {
  shadow?:SunCache|null;
  lighting?:Lighting|null;
  /** Samples through the local plume, 1..128. */
  steps?:number;
  /** Sun samples per active interval, 1..64. */
  lightSteps?:number;
  /** Optional borrowed, periodically repeating RGBA volume. */
  noise?:Data3DTexture|null;
  size?:number;
  seed?:number;
  position?:AtmosphereTriple;
  scale?:number;
  flame?:number;
  smoke?:number;
  glow?:number;
  density?:number;
  shafts?:number;
  forward?:number;
  range?:number;
  haze?:AtmosphereTriple;
  wind?:AtmosphereTriple;
  diffuse?:number;
  /** Inherits lighting.filter. Set false to disable colored sun transmission. */
  filter?:SunFilter|false|null;
  skylights?:Skylights|null;
  /** A shared local light with spot:true. */
  spot?:LocalLights|null;
  spotIndex?:number;
  spotPower?:number;
  spotSteps?:number;
  /** Closed-form lamp airlight in the same veil pass (createLampAirlight). Shares its uniforms. */
  lamps?:LampAirlight|null;
}
export class Atmosphere {
  constructor(options?:AtmosphereOptions);
  readonly shader:string;
  readonly defines:Record<string,number>;
  readonly uniforms:Record<string,{value:unknown}>&{
    localTime:{value:number};
    emitterScale:{value:number};
    hazeColor:{value:Color};
    airDiffuse:{value:number};
    spotPower?:{value:number};
    skyWindows?:{value:Vector4[]};
    roofHeight?:{value:number};
  };
  readonly active:boolean;
  readonly noise:Data3DTexture;
  readonly ownsNoise:boolean;
  readonly shadow?:SunCache|null;
  /** Lamps from options.lamps or LampAirlight.install. */
  lamps:LampAirlight|null;
  readonly position:Vector3;
  readonly wind:Vector3;
  /** Density, shaft power, forward scattering, range. */
  readonly fog:Vector4;
  /** Flame, smoke, burst age (-1 while inactive), emission gain. */
  readonly effects:Vector4;
  /** Begin a single visual event at a simulation time in seconds. */
  trigger(time?:number):this;
  /** End the event immediately and clear its timeline anchor. */
  cancel():this;
  /** Absolute simulation time in seconds. */
  seek(time:number):this;
  dispose():void;
}
type LampTriple=readonly [number,number,number]|{x:number;y:number;z:number};
/** Linear [r, g, b], an {r, g, b} object, or a hex colour 0..0xffffff (sRGB, like Three's Color). */
type LampColor=readonly [number,number,number]|{r:number;g:number;b:number}|number;
export interface LampAirlightOptions {
  /** Lamps, 1..8 (default 8). */
  capacity?:number;
  /** Scattering per metre; null (default) follows the atmosphere density (fog.x). */
  density?:number|null;
  /** Henyey-Greenstein g of the lamp glow, |g| < 1 (default 0, isotropic). */
  anisotropy?:number;
  /** Width of the soft spot edge as a share of the cone, 0..1 (default .25; 0 is a hard edge). */
  softness?:number;
  /** Smallest lamp to ray distance in metres; keeps a ray through the bulb finite (default .05). */
  core?:number;
}
/** One lamp of setLamps: `range` in metres, or `radius` as its alias (at least one of the two). */
export type LampSpec = {
  position:LampTriple;color:LampColor;intensity?:number;
  direction?:LampTriple|null;cosOuter?:number;
} & ({range:number;radius?:number}|{range?:number;radius:number});
/**
 * Closed-form single scattering of up to 8 point or spot lamps: I/d*(atan(t1/d)-atan(t0/d)) with a range window,
 * 0 raymarch steps, clipped to the scene depth so no lamp glows through a wall. Renders in the LensPass veil at
 * 1/3 resolution with the atmosphere: 0 texture units, 0 extra passes, 0 allocations per frame.
 */
export class LampAirlight {
  constructor(options?:LampAirlightOptions);
  readonly capacity:number;
  readonly core:number;
  readonly disposed:boolean;
  /** Scattering, anisotropy, softness, unused. */
  readonly params:Vector4;
  readonly uniforms:{saltLampPos:{value:Vector4[]};saltLampColor:{value:Vector4[]};saltLampDir:{value:Vector4[]};saltLampParams:{value:Vector4}};
  readonly defines:{AIR_LAMPS:number};
  /** Lamps with light. */
  readonly count:number;
  litIn(atmosphere:Atmosphere|null):boolean;
  /** Linear colour, intensity in candela, range in metres; a direction and cosOuter in (0, 1) make a spot. */
  setLamp(index:number,position:LampTriple,color:LampColor,intensity:number,range:number,direction?:LampTriple|null,cosOuter?:number):this;
  setLamps(list:readonly (LampSpec|null)[]):this;
  clear(index:number):this;
  /** Add the lamps to an existing LensPass atmosphere; returns the undo function. */
  install(lens:{air:Atmosphere|null;volumes?:unknown}):()=>boolean;
  dispose():void;
}
export function createLampAirlight(options?:LampAirlightOptions):LampAirlight;
/** GLSL ES 3.00 chunk under #ifdef AIR_LAMPS (the lamp count): saltLampAirlight(eye, rd, tScene, sigma, ext). */
export const LAMP_AIRLIGHT_GLSL:string;
/** CPU mirror of saltLampAirlight; writes and returns out ([r, g, b]). */
export function lampAirlightCPU(lamps:LampAirlight,eye:LampTriple,rd:LampTriple,tScene:number,sigma:number,ext?:number,out?:number[]):number[];
export {};
