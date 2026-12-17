import type {Color,ColorRepresentation,Matrix4,Mesh,OrthographicCamera,PerspectiveCamera,PlaneGeometry,Scene,ShaderMaterial,Texture,WebGLRenderer} from 'three';
import type {CaptureClock} from './capture-cache.js';
import type {PlanarReflection} from './planar.js';
export interface RippleMirrorOptions {
  level?:number;extent?:number;edge?:number;hz?:number;
  waves?:number;reflection?:number;color?:ColorRepresentation;
  /** Borrowed repeating noise. The red channel is sampled. */
  grain?:Texture;seed?:number;
}
type Cell<T>={value:T};
export class RippleMirror {
  constructor(options?:RippleMirrorOptions);
  readonly mesh:Mesh<PlaneGeometry,ShaderMaterial>;
  readonly clock:CaptureClock;
  readonly mirror:PlanarReflection|null;
  readonly bytes:number;
  readonly disposed:boolean;
  readonly uniforms:{time:Cell<number>;waves:Cell<number>;deep:Cell<Color>;grain:Cell<Texture>;
    mirror:Cell<Matrix4>;picture:Cell<Texture|null>;reflection:Cell<number>};
  /** Force the next visible capture after a cut, context restore or a static scene edit. */
  invalidate():void;
  update(renderer:WebGLRenderer,scene:Scene,camera:PerspectiveCamera|OrthographicCamera,seconds:number,animated?:boolean):boolean;
  dispose():void;
}
