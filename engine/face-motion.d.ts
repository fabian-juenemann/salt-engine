import type {BufferGeometry,Color,Mesh,Object3D,ShaderMaterial,Vector3,Vector3Like,Vector4} from 'three';
import type {PortraitLight} from './dermis.js';
import type {SparseMorphs} from './morph.js';

/** Attenuate a private neutral morph table in place. The point is borrowed. */
export function maskMorphs(morph:SparseMorphs,mask:(point:Vector3,vertex:number)=>number):SparseMorphs;
export class ExpressionMixer {
  constructor(count:number,options?:{rate?:number;rates?:Readonly<Record<number,number>>;snap?:number});
  readonly weights:Float32Array;
  /** Returns true while a later frame is still needed. Apply weights even on the last step. */
  step(dt:number,goals:ArrayLike<number>):boolean;
}
export function blinkPulse(time:number,start?:number):number;
type WetSurface=Mesh<BufferGeometry,ShaderMaterial>;
export interface EyeAimOptions {
  yaw?:number;
  pitch?:readonly [minimum:number,maximum:number];
  toe?:number;
  lens?:Vector4;
  tearline?:WetSurface;
  corner?:WetSurface;
}
export class EyeAim {
  constructor(head:Object3D,eyes:readonly Object3D[],options?:EyeAimOptions);
  aim(target:Vector3Like,local?:boolean):this;
  /** Supply a pupil fraction whenever a lens was provided. */
  respond(dt:number,blink:number,pupil?:number,snap?:boolean):this;
}
export class OrbitArc {
  constructor(options?:{arc?:number;speed?:number;ramp?:number});
  readonly elapsed:number;
  step(dt:number,yaw:number,enabled?:boolean):number;
}
type Triple=readonly [number,number,number];
export type StudioPreset=readonly [key:Triple,intensity:Triple,rim:Triple,edge:Triple,sky:Triple,ground:Triple];
export class StudioBlend {
  constructor(key:PortraitLight['uniforms'],presets:readonly StudioPreset[],
    options?:{plate?:Vector3;duration?:number;boost?:number});
  readonly plate?:Vector3;
  readonly channels:readonly (Vector3|Color)[];
  readonly count:number;
  readonly mode:number;
  readonly glow:number;
  readonly weight:Float32Array;
  select(index:number,snap?:boolean):this;
  /** Returns true on a write to the light rig. */
  step(dt:number,glow?:number):boolean;
}
