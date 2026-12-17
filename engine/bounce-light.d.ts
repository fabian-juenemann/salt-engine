import type {Camera,Color,DirectionalLight,IUniform,Material,Object3D,Vector3,Vector4} from 'three';
import type {SurfaceLamp} from './lighting.js';
type Triple=readonly [number,number,number]|Float32Array;
export interface BounceOptions { lamp?:SurfaceLamp|null; capacity?:1|2|3|4 }
/** Local diffuse illumination from an unoccluded disk or spherical source. */
export class BounceLight implements SurfaceLamp {
  constructor(options?:BounceOptions);
  readonly capacity:number;
  readonly header:string;readonly apply:string;
  readonly uniforms:Record<string,IUniform>;
  /** World position in metres. A null or zero normal selects a sphere. Use linear RGB. */
  set(index:number,position:Triple|Vector3,normal:Triple|Vector3|null,linearRGB:Triple|Color,power:number,radius:number,range:number):this;
  clear(index:number):this;
  dispose():void;
}

export interface AutoColorBounceOptions {
  /** Sources written each frame, 1..4 (default 4). */
  capacity?:1|2|3|4;
  /** Sources farther than this from the camera (metres, minus their radius) are skipped; default 8. */
  range?:number;
  /** Gain of every bounce (default .8). */
  power?:number;
  /** Write into this BounceLight (it needs at least capacity slots); default a new one. */
  bounce?:BounceLight|null;
}
export interface BounceSourceOptions {
  /** Linear [r, g, b], a Color or a hex value. Default: the material colour, read every update. */
  albedo?:Triple|Color|number|string|null;
  /** Default: material emissive * emissiveIntensity, read every update. */
  emissive?:Triple|Color|number|string|null;
  /** Metres; default the geometry bounding sphere radius (or .5). */
  radius?:number;
  /** Object space normal of a flat source; null (default) is a sphere. */
  normal?:Triple|Vector3|null;
  /** How far the bounce reaches in metres; default 6 radii, at least 1. */
  reach?:number;
  /** Per-source gain (default 1). */
  power?:number;
}
export interface AutoColorBounceHandle { readonly material:Material; readonly id:string; readonly active:boolean; remove():boolean }
export interface AutoColorBounceReport {
  capacity:number;range:number;power:number;sources:number;active:number;materials:number;units:0;
  ms:number;updates:number;slots:{object:Object3D;score:number;color:[number,number,number]}[];disposed:boolean;
}
/**
 * Colour bleeding from sunlit or glowing objects. A zero-allocation CPU tracker picks the 1..4 sources that matter
 * near the camera and writes M = albedo * E_sun * max(0, n.l) + PI * emissive (linear; a sphere uses n.l = 1/4) into
 * the BounceLight slots. apply() adds it to Three's indirect irradiance: 0 texture units, darkened by the VisBuffer
 * AO and the aoMap.
 */
export class AutoColorBounce {
  constructor(options?:AutoColorBounceOptions);
  readonly bounce:BounceLight;
  readonly capacity:number;
  range:number;
  power:number;
  /** Sources written by the last update. */
  readonly active:number;
  readonly sources:number;
  /** CPU time of the last update in milliseconds. */
  readonly lastMs:number;
  readonly updates:number;
  readonly disposed:boolean;
  /** Flat vec4 slots (4 floats per source), uploaded as is. */
  readonly materialUniforms:{saltBouncePos:IUniform<Float32Array>;saltBounceDir:IUniform<Float32Array>;saltBounceCol:IUniform<Float32Array>};
  add(object:Object3D,options?:BounceSourceOptions):this;
  remove(object:Object3D):boolean;
  update(camera:Camera|null,sunLight?:DirectionalLight|null):this;
  /** The object in slot k after the last update, or null. */
  slot(k:number):Object3D|null;
  apply(material:Material):AutoColorBounceHandle;
  unapply(material:Material):boolean;
  report():AutoColorBounceReport;
  dispose():void;
}
export function createAutoColorBounce(options?:AutoColorBounceOptions):AutoColorBounce;
export const AUTO_BOUNCE_ID:string;
