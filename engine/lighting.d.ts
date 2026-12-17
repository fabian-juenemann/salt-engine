import type {BoxGeometry,Color,ColorRepresentation,DataTexture,IUniform,Mesh,ShaderMaterial,Side,Texture,Vector3,WebGLRenderer} from 'three';
import type {ProbeField,ProbeTrack} from './probes.js';
import type {SunCache} from './sun.js';

type Slots=Record<string,IUniform>;
type Pair=readonly [number,number];
type Direction=readonly [number,number,number];
export interface SunFilter{
  /** GLSL defining a linear transmission function vec3 tintAt(vec3 worldPosition). */
  header:string;uniforms?:Slots;
}
export interface SurfaceLamp{header:string;apply:string;uniforms?:Slots}
export interface SurfaceReflector{header:string;sample:string;uniforms?:Slots}
export interface LightingOptions{
  direction?:Direction;energy?:Direction;haze?:number;environment?:Texture|null;noise?:Texture;
  shadow?:SunCache|null;lamp?:SurfaceLamp|null;probes?:ProbeField|ProbeTrack|null;
  exposure?:number;reflection?:number;filter?:SunFilter|null;probeOcclusion?:number;
}
export interface SurfaceOptions{
  color?:ColorRepresentation;emission?:ColorRepresentation;intensity?:number;opacity?:number;
  name?:string;roughness?:number;metalness?:number;ao?:number;reflection?:number;bounce?:number;
  map?:Texture|null;normalMap?:Texture|null;normalScale?:number;side?:Side;vertexColors?:boolean;
  tile?:Pair;offset?:Pair;grain?:number;packed?:boolean;wet?:boolean;wetLayer?:boolean;
  probes?:boolean;environment?:boolean;shadow?:boolean;soft?:boolean|'pcf';alphaTest?:number;
  lamp?:SurfaceLamp|false|null;reflector?:SurfaceReflector|null;
  filter?:SunFilter|false|null;probeOcclusion?:number;
  transparent?:boolean;depthTest?:boolean;depthWrite?:boolean;toneMapped?:boolean;
  uniforms?:Slots;vertexHeader?:string;deform?:string;world?:string;fragmentHeader?:string;
  coat?:string;paint?:string;shade?:string;medium?:string;
}
export interface GlassOptions extends SurfaceOptions{
  tint?:ColorRepresentation;edge?:number;ior?:number
}
export type SkyMesh=Mesh<BoxGeometry,ShaderMaterial>&{dispose():void};
export class Lighting{
  constructor(options?:LightingOptions);
  readonly noise:Texture;readonly ownsNoise:boolean;readonly environment:Texture|null;
  readonly shadow:SunCache|null;readonly materials:Set<ShaderMaterial>;
  reflection:number;lamp:SurfaceLamp|null;filter:SunFilter|null;probeOcclusion:number;
  readonly probes:ProbeField|ProbeTrack|null;
  readonly uniforms:Slots & {
    saltSun:IUniform<Vector3>;saltWind:IUniform<Vector3>;saltEnergy:IUniform<Color>;
    saltZenith:IUniform<Color>;saltHorizon:IUniform<Color>;saltAir:IUniform<Color>;
    saltAbyss:IUniform<Color>;saltGround:IUniform<Color>;saltNoise:IUniform<Texture>;
    saltTime:IUniform<number>;saltWet:IUniform<number>;saltDeep:IUniform<number>;
    saltHaze:IUniform<number>;saltRain:IUniform<number>;saltCloud:IUniform<number>;
    saltDay:IUniform<number>;saltExposure:IUniform<number>;
  };
  setTime(seconds:number):this;
  surface(options?:SurfaceOptions):ShaderMaterial;
  glass(options?:GlassOptions):ShaderMaterial;
  sky(options?:{clouds?:boolean,stars?:boolean}):SkyMesh;
  dispose():void;
}
export function noiseMap(size?:number,seed?:number):DataTexture;
export function picture(url:string,options?:{color?:boolean,repeat?:boolean,anisotropy?:number,renderer?:WebGLRenderer}):Promise<Texture>;
export function combineSun(...filters:(SunFilter|false|null|undefined)[]):SunFilter|null;
/** GLSL helper shared by the sky and probes. Requires lightGLSL. */
export function skyModel(clouds?:boolean,stars?:boolean,reflected?:boolean):string;
export const lightGLSL:string;
export const outputGLSL:string;
export {};
