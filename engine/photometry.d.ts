import type {Color,Group,Vector3} from 'three';
import type {Lighting} from './lighting.js';
import type {LocalLights} from './local-lights.js';

type XYZ=Vector3 | readonly [number,number,number];
type Power={lumens:number;candela?:never}|{candela:number;lumens?:never};

export interface PhotometricSunOptions{
  /** Degrees above the horizon. Direct sunlight is zero at and below zero degrees. */
  altitude:number;
  /** Degrees around Y, from -Z towards +X. */
  azimuth?:number;
  /** Cloud cover from zero to one. Explicit lux values override the estimate. */
  cloud?:number;
  /** Direct normal illuminance before projection onto the receiver. */
  lux?:number;
  /** Horizontal diffuse sky illuminance. */
  skyLux?:number;
  kelvin?:number;
}

export type PhotometricLightOptions=Power & {
  position:XYZ;
  kelvin?:number;
  /** Metres. Zero or absent means no cutoff. */
  range?:number;
  /** Optional Salt softening radius in metres. */
  radius?:number;
} & ({type:'point'}|{
  type:'spot';
  /** Outward axis from the emitter. Half angles in radians. */
  direction:XYZ;
  outer?:number;
  inner?:number;
});

export interface PhotometryOptions{
  sun?:PhotometricSunOptions;
  lights?:readonly PhotometricLightOptions[];
  /** World position of the upward-facing incident light meter. */
  meter?:XYZ;
  /** Omit for an automatic reading at the meter. */
  ev100?:number;
  /** Stops. Positive values brighten all generated sources. */
  compensation?:number;
}

type Emitter={readonly color:Color;readonly kelvin:number;readonly intensity:number};
export type PhotometricSun=Emitter & {
  readonly type:'sun';
  readonly direction:Vector3;
  readonly cloud:number;
  readonly lux:number;
  readonly skyLux:number;
  readonly horizontalLux:number;
  readonly skyColor:Color;
};
export type PhotometricLight=Emitter & {
  readonly position:Vector3;
  readonly range:number;
  readonly radius:number;
  readonly candela:number;
  readonly lumens:number;
} & ({readonly type:'point'}|{
  readonly type:'spot';
  readonly direction:Vector3;
  readonly inner:number;
  readonly outer:number;
});

/** Approximate blackbody colour in linear sRGB at unit luminance, 1667 to 25000 K. */
export function kelvinColor(kelvin:number):Color;
/** Aperture f-number, shutter duration in seconds and ISO sensitivity. */
export function cameraEV100(fNumber:number,seconds:number,iso?:number):number;
export class Photometry{
  constructor(options?:PhotometryOptions);
  readonly sun:PhotometricSun|null;
  readonly lights:readonly PhotometricLight[];
  readonly sky:Color;
  readonly ground:Color;
  readonly meterLux:number;
  readonly ev100:number;
  readonly scale:number;
  /** Unoccluded horizontal lux, before exposure and tone mapping. */
  luxAt(position:XYZ,mode?:'ideal'|'salt'|'three'):number;
  /** Replace the rig's sun and diffuse fill. The plan owns the entire slot bank. */
  apply(lighting:Lighting,locals?:LocalLights):this;
  /** New pre-exposed Three.js lights and targets, in an identity Group. */
  three():Group;
}
/** Typical EV100 of common scenes. */
export const EV100_PRESETS:Readonly<{
  sunny16:15;hazySun:14;cloudy:13;overcast:12;openShade:12;sunset:10;
  brightInterior:8;interior:7;dimInterior:5;nightStreet:4;moonlight:-2;
}>;
export type EV100Preset=keyof typeof EV100_PRESETS;
/** Linear exposure scale 2^compensation / (1.2 * 2^ev100), the sensor-saturation exposure. */
export function exposureFromEV100(ev100:number,compensation?:number):number;
/** Reflected-light meter, K 12.5: log2(L * 100 / 12.5). */
export function ev100FromLuminance(luminance:number):number;
export function luminanceFromEV100(ev100:number):number;
/** Incident-light meter, C 250: log2(E / 2.5). */
export function ev100FromIlluminance(lux:number):number;
export function illuminanceFromEV100(ev100:number):number;
export interface CameraSettings{fNumber:number;seconds:number;iso?:number}
/**
 * Sets lens.exposure to the photographic scale of one exposure. An ExposureMeter on the lens
 * still moves around this base.
 */
export function applyPhotometry(lens:{exposure:number},exposure:Photometry|EV100Preset|number|CameraSettings,
  options?:{compensation?:number}):{ev100:number;exposure:number};
export {};
