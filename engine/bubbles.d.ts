import type {InstancedBufferGeometry,IUniform,Mesh,ShaderMaterial,Vector3,Vector3Like} from 'three';
export interface BubbleOptions {
  groups?:number;particles?:number;radius?:readonly [number,number];spread?:number;
  delay?:number;level?:number;distance?:number;life?:number;
  absorption?:readonly [number,number,number];seed?:number;
}
export class BubbleWake{
  constructor(options?:BubbleOptions);
  readonly source:Vector3;
  readonly mesh:Mesh<InstancedBufferGeometry,ShaderMaterial>;
  readonly uniforms:Record<string,IUniform>;
  readonly life:number;readonly active:number;readonly closed:boolean;readonly bytes:number;
  /** A world-space source below the still water level. A full pool returns false. */
  emit(point:Vector3Like):boolean;
  /** Seconds, internal buffer height in pixels, linear illumination factor. */
  update(dt:number,pixelHeight?:number,gain?:number):this;
  clear():this;
  dispose():void;
}
export {};
