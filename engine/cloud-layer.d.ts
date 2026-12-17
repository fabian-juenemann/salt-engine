import type {BoxGeometry,ColorRepresentation,Mesh,Object3D,PerspectiveCamera,ShaderMaterial,Vector3} from 'three';
import type {Lighting,SunFilter} from './lighting.js';
import type {LensAtmosphere} from './lens.js';
import type {GlareSource} from './glare.js';

export interface DaylightOptions {
  name?:string;
  /** Ground-to-sun direction with a positive Y component. */
  sun?:readonly [number,number,number];
  energy?:number;tint?:ColorRepresentation;
  sky?:ColorRepresentation;horizon?:ColorRepresentation;air?:ColorRepresentation;
  haze?:number;exposure?:number;
}
export interface CloudLayerOptions {
  /** World units are metres, cover is between 0 and 1. */
  clouds?:{base?:number;depth?:number;cover?:number;seed?:number};
  wind?:{x?:number;z?:number};
  lights?:readonly DaylightOptions[];startLight?:number;glare?:number;lean?:boolean;
  /**
   * false: only the horizon sky mesh, cloud shadows and subject shade; no 3D noise of the volumetric
   * deck (active is false). For a lens whose atmosphere slot holds something else. Default true.
   */
  volume?:boolean;
  /**
   * O-02 horizon-matched clouds: the horizon band takes the 16-bin ring (linear radiance, bin k
   * starting at atan(z,x) = -pi + 2 pi k / 16) of an EnvLight or a SkyLUT. Same as setHorizon(source).
   */
  horizonRing?:HorizonRingSource|null;
}
/** A Float32Array of 48 numbers, or an object whose horizon getter returns one (EnvLight, SkyLUT). */
export type HorizonRingSource=ArrayLike<number>|{readonly horizon:ArrayLike<number>|null;readonly version?:number};
export interface HorizonRingOptions{
  /** 0 keeps the preset horizon, 1 (default) uses the ring. */
  mix?:number;
  /** Multiplies the ring, default 1. */
  scale?:number;
}
export interface CloudLayer extends LensAtmosphere {
  readonly seed:number;readonly header:string;
  readonly bytes:number;readonly mesh:Mesh<BoxGeometry,ShaderMaterial>;
  readonly sources:GlareSource[];
  readonly filter:SunFilter;readonly subjectFilter:SunFilter;
  readonly index:number;readonly exposure:number;readonly shade:number;
  setLight(index:number,instant?:boolean):void;
  readonly horizonRing:{source:HorizonRingSource;mix:number;scale:number}|null;
  /** Tint the horizon band with a ring source, null removes it. update() follows its changes. */
  setHorizon(source:HorizonRingSource|null,options?:HorizonRingOptions):void;
  /** Update before rendering with elapsed time and delta in seconds. By default the observer is the subject. */
  update(time:number,dt:number,camera:PerspectiveCamera,subject?:Pick<Vector3,'x'|'y'|'z'>):void;
  /** Prevent the cloud layer from writing lighting uniforms. */
  lockLight:boolean;
  dispose():void;
}
export function createCloudLayer(scene:Object3D,lighting:Lighting,options?:CloudLayerOptions):CloudLayer;
