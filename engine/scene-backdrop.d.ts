import type {ColorRepresentation,DataTexture,Group,Vector3,OrthographicCamera,PerspectiveCamera,Scene,ShaderMaterial,Points,BufferGeometry,WebGLRenderer} from 'three';
import type {RippleMirror,RippleMirrorOptions} from './ripple-mirror.js';
export function backdropRandom(seed?:number):()=>number;
export interface StripOptions {width?:number;strips?:number;rotation?:number}
export function stripEnvironment(options?:StripOptions):DataTexture;
export function glowStamp(size?:number):DataTexture;
export interface DistantTerrainOptions {
  seed?:number;radius?:number;height?:number;color?:ColorRepresentation;
  /** Tree candidates per near section. Zero skips the canopy canvas. */
  trees?:number;
}
export function distantTerrain(options?:DistantTerrainOptions):Group;
export interface SkyPointsOptions {
  seed?:number;kind?:'stars'|'dust'|'burst';count?:number;color?:ColorRepresentation;
}
export function skyPoints(options?:SkyPointsOptions):Points<BufferGeometry,ShaderMaterial>;
export interface SceneBackdropOptions {
  seed?:number;sky?:ColorRepresentation;horizon?:ColorRepresentation;
  fog?:ColorRepresentation|false;density?:number;
  moon?:{at?:readonly [number,number,number];color?:ColorRepresentation;radius?:number};
  stars?:number;dust?:number;aurora?:number;
  water?:Omit<RippleMirrorOptions,'grain'|'seed'>;islands?:DistantTerrainOptions;
  capacity?:number;burstSize?:number;
}
export class SceneBackdrop {
  constructor(scene:Scene,options?:SceneBackdropOptions);
  readonly group:Group;
  readonly scene:Scene;
  readonly water?:RippleMirror;
  readonly disposed:boolean;
  readonly capacity:number;
  readonly burstSize:number;
  burst(position:Vector3,tint?:ColorRepresentation,time?:number):boolean;
  /** Returns true only if the optional reflected image was captured. */
  pass(renderer:WebGLRenderer,camera:PerspectiveCamera|OrthographicCamera,seconds:number,animated?:boolean):boolean;
  invalidate():void;
  reset():void;
  dispose():void;
}
