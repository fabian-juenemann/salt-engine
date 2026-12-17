import type {IUniform,Mesh,PlaneGeometry,ShaderMaterial,Vector4} from 'three';
import type {Lighting} from './lighting.js';
import type {ProbeTrack} from './probes.js';
import type {Stage} from './runtime.js';

type Triple=readonly [number,number,number];
export interface StudioBackdropOptions{
  name?:string;
  segments?:readonly [number,number];
  /** Default vertex shader supplies varying vec2 coord in [-1,1]. Write clip Z equal to W. */
  vertexShader?:string;
  fragmentShader?:string;
  uniforms?:Record<string,IUniform>;
  /** Linear RGB of the built-in cove and its two gradients. */
  wall?:Triple;
  key?:Triple;
  fill?:Triple;
}
export function studioBackdrop(stage:Pick<Stage,'own'>,options?:StudioBackdropOptions):Mesh<PlaneGeometry,ShaderMaterial>;

export interface LightTrackOptions{
  directions:readonly Triple[];
  energy:readonly Triple[];
  zenith:readonly Triple[];
  horizon:readonly Triple[];
  ground:readonly Triple[];
  /** Scale the interpolated horizon colour into atmospheric light. Default 0.82. */
  air?:number;
  /** Daylight fraction, clamped to 0..1. Defaults to full daylight. */
  day?:(at:number)=>number;
  /** Matching GI volumes. Defaults to light.probes if it is a track. */
  probes?:ProbeTrack|null;
}
export class LightTrack{
  constructor(light:Lighting,options:LightTrackOptions);
  /** Fractional key index. Replaces the light's current daylight uniforms. */
  sample(at:number):this;
}

export interface HighlightGate{
  axis:Triple;low:number;high:number;base?:number;
}
export interface HighlightStrip{
  axis:Triple;
  offset?:number;
  width:number;
  softness?:number;
  color:Triple;
  gradient?:HighlightGate;
}
export interface HighlightSettings{
  mask?:HighlightGate;strength?:number;fade?:number;
}
/** GLSL shade block for an opt-in product-lighting treatment. */
export function stripHighlights(strips:readonly HighlightStrip[],options?:HighlightSettings):string;
/** Fragment header defining float saltRingHit(p, ray, center, normal, radius, width, cone). */
export const ringReflectionGLSL:string;

export interface SphereReflectionOptions{
  /** False keeps only analytic contact shading. */
  reflect?:boolean;
  color?:Triple;
  accent?:Triple;
  /** Sphere indices using the accent colour. */
  indices?:readonly number[];
}
export function sphereReflections(spheres:readonly Vector4[],options?:SphereReflectionOptions):{
  uniforms:{saltSpheres:IUniform<readonly Vector4[]>};fragmentHeader:string;shade:string;
};
export {};
