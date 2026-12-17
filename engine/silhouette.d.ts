import type {Matrix4,Object3D,OrthographicCamera,Scene,Texture,Vector3,WebGLRenderer,WebGLRenderTarget} from 'three';

export const SILHOUETTE_LAYER:number;

export interface BacklitSilhouetteOptions{
  width?:number;
  height?:number;
  /** Orthographic frustum [left, right, top, bottom] in metres around center. */
  bounds?:readonly [number,number,number,number];
  near?:number;
  far?:number;
  distance?:number;
  layer?:number;
  alphaTest?:number;
}

export class BacklitSilhouette{
  readonly width:number;
  readonly height:number;
  distance:number;
  readonly layer:number;
  alphaTest:number;
  readonly raw:WebGLRenderTarget;
  readonly ping:WebGLRenderTarget;
  readonly pong:WebGLRenderTarget;
  readonly cam:OrthographicCamera;
  readonly vp:Matrix4;
  readonly texture:Texture;
  constructor(options?:BacklitSilhouetteOptions);
  render(renderer:WebGLRenderer,scene:Scene,roots:readonly (Object3D|null|undefined)[],sunDir:Vector3,center:Vector3,blurPx?:number):void;
  warmup(renderer:WebGLRenderer,scene:Scene,roots:readonly (Object3D|null|undefined)[],sunDir:Vector3,center:Vector3):void;
  dispose():void;
}

export function createBacklitSilhouette(options?:BacklitSilhouetteOptions):BacklitSilhouette;
