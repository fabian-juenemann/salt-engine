import type {
  BufferGeometry,Camera,InstancedBufferGeometry,IUniform,Mesh,OrthographicCamera,PerspectiveCamera,
  Points,ShaderMaterial,Vector3,Vector3Like,Vector4
} from 'three';
import type {BubbleWake} from './bubbles.js';
import type {Droplets} from './droplets.js';
import type {FishSchool} from './flock.js';
import type {LensDroplets,LensPass} from './lens.js';
import type {SunFilter} from './lighting.js';
import type {RippleField} from './ripples.js';
import type {Swim} from './swim.js';
import type {Underwater} from './underwater.js';
import type {Waterline} from './waterline.js';

type View=PerspectiveCamera|OrthographicCamera;
export interface DiveFieldOptions {
  /** Defaults to the projected light filter. Null for white light. */
  filter?:SunFilter|null|false;
  /** Number of simultaneous luminous pulses, 0 to 16. Default 0. */
  slots?:number;
}
export class DiveField {
  constructor(volume:Underwater,options?:DiveFieldOptions);
  readonly volume:Underwater;
  readonly filter:SunFilter|null;
  readonly bursts:readonly Vector4[];
  readonly header:string;
  readonly uniforms:Record<string,IUniform>;
  /** Reuses the oldest slot when full. False for no slots or an invalid point. */
  emit(point:Vector3Like):boolean;
  update(dt:number,night?:number):this;
  clear():this;
}
export interface DiveParticlesOptions {
  style?:'silt'|'plankton';
  /** World coordinates before drift. Order min XYZ then max XYZ. */
  bounds?:readonly [number,number,number,number,number,number];
  count?:number;
  seed?:number;
  layer?:number;
}
export class DiveParticles {
  constructor(field:DiveField,options?:DiveParticlesOptions);
  readonly field:DiveField;
  readonly count:number;
  readonly bytes:number;
  readonly closed:boolean;
  readonly mesh:Mesh<InstancedBufferGeometry,ShaderMaterial>|Points<BufferGeometry,ShaderMaterial>;
  /** Seconds, internal buffer height, wet coverage and optional visible count. */
  update(time:number,height:number,coverage?:number,count?:number):this;
  dispose():void;
}

/** Call exactly once just before wake.update(dt) with the same step. */
export function bubbleRings(wake:BubbleWake,field:RippleField,dt:number,
  options?:{radius?:number;strength?:number;speed?:number}):number;
export interface DiveBreathOptions {
  first?:number;period?:number;variation?:number;
  offset?:readonly [number,number,number];
  inset?:number;depth?:number;
}
export class DiveBreath {
  constructor(wake:BubbleWake,line:Waterline,options?:DiveBreathOptions);
  readonly wake:BubbleWake;
  readonly line:Waterline;
  readonly point:Vector3;
  /** Clears every plume of this wake. */
  reset():this;
  /** Call after updating line. True if a new plume was emitted at point. */
  update(camera:Camera,time:number,dt:number):boolean;
}
export function waterlineLayers(camera:Camera,line:Waterline,
  options?:{dry?:number;wet?:number;margin?:number}):boolean;
export function waterlineDroplets(drops:LensDroplets,line:Waterline):LensDroplets;
/** Updates the line. True on a crossing, excluding cuts. */
export function trackWaterline(camera:View,line:Waterline,dt:number,cut?:boolean,
  drops?:Droplets|null,lens?:Pick<LensPass,'temporal'>|null):boolean;
export class WaterPointer {
  /** Reused by at and splash. Clone it to retain a hit. */
  readonly point:Vector3;
  set(camera:View,ndc:Readonly<{x:number;y:number}>,lens?:Pick<LensPass,'sourceNDC'>|null):this;
  /** Point on the plane through target or target itself when the plane is missed. */
  at(target:Vector3,options?:{horizontal?:boolean;range?:number}):Vector3;
  /** Uses the latest world hit and a radius in school-local units. */
  disturb(school:FishSchool,radius?:number):boolean;
  splash(line:Waterline,ripples:RippleField,wake?:BubbleWake|null,
    options?:{distance?:number;radius?:number;height?:number;inset?:number}):'bubble'|'wave'|null;
}
export interface SwimmerWakeOptions {
  /** World Y at the bottom. */
  bed:number;
  interval?:number;radius?:number;strength?:number;depth?:number;
}
export class SwimmerWake {
  constructor(ripples:RippleField,options:SwimmerWakeOptions);
  readonly ripples:RippleField;
  readonly contact:boolean;
  readonly speed:number;
  reset(contact?:boolean):this;
  /** +1 on entry, -1 on exit, otherwise zero. */
  update(rig:Pick<Swim,'feet'|'velocity'|'immersion'>,time:number,dt:number):-1|0|1;
}
