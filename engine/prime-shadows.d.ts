import type {Camera, Object3D, Scene, WebGLRenderer, WebGLRenderTarget} from 'three';
export interface PrimeShadowOptions {
  camera?: Camera;
  scene?: Scene;
  target?: WebGLRenderTarget | null;
  signal?: AbortSignal;
}
export interface ShadowPrograms {count:number;dispose():void}
export function primeShadows(renderer:WebGLRenderer,root:Object3D,options?:PrimeShadowOptions):Promise<ShadowPrograms>;
