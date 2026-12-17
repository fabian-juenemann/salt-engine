import type {Vector3} from 'three';
import type {Lighting} from './lighting.js';
import {GlassVolume} from './refract.js';
import type {GlassPath,GlassVolumeOptions} from './refract.js';

export interface GlassBowlOptions extends Omit<GlassVolumeOptions,'shape'|'contents'|'contentSize'> {
  /** Outer radius in local units, default 1. */
  radius?:number;
  /** Radial wall thickness, default 7.5 percent of the radius. */
  thickness?:number;
  /** Local rim Y relative to the center. Zero produces a hemisphere. */
  cut?:number;
  /** Circumferential subdivisions, from 24 to 256. Defaults to 96. */
  segments?:number;
  /** Optional flat local fill height. Null leaves the cavity empty. */
  fillHeight?:number|null;
  /** Refractive index of the fill relative to air. Defaults to 1.333. */
  fillIor?:number;
  /** Liquid absorption per world unit. */
  fillAbsorption?:readonly [number,number,number];
}

export type BowlMedium='air'|'glass'|'liquid';
export interface BowlInterface {
  point:Vector3;
  face:'outer'|'inner'|'rim'|'surface';
  from:BowlMedium;
  neighbor:BowlMedium;
  reflected:boolean;
}

export interface GlassBowlPath extends GlassPath {
  /** World distance in liquid, in addition to the inherited glass distance. */
  liquidDistance:number;
  interfaces:BowlInterface[];
}

/** An open spherical vessel with independently refracting walls and optional liquid. */
export class GlassBowl extends GlassVolume {
  constructor(light:Lighting,options?:GlassBowlOptions);
  readonly shape:'bowl';
  readonly radius:number;
  readonly thickness:number;
  readonly cut:number;
  readonly segments:number;
  readonly fillHeight:number|null;
  readonly fillIor:number;
  readonly fillAbsorption:Vector3;
  /** Update the level in mesh-local Y units, or pass null to empty the vessel. */
  setFill(height:number|null,index?:number):this;
  trace(origin:Vector3,direction:Vector3):GlassBowlPath|null;
  /** Detach and release the owned mesh, shaders, fallback material and targets. */
  dispose():void;
}

export function createGlassBowl(light:Lighting,options?:GlassBowlOptions):GlassBowl;
