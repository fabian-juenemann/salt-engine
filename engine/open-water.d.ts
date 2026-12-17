import type {ColorRepresentation,IUniform,Mesh,Object3D,PlaneGeometry,ShaderMaterial} from 'three';
import type {CloudLayer} from './cloud-layer.js';
export interface OceanDepth {
  /** GLSL defining float landHeight(vec2 xz) in world metres. Pass explicit LOD to texture reads. */
  header:string;uniforms:Record<string,IUniform>;
}
export interface OpenWaterOptions {
  /** Absolute surface height. Terrain, if present, must return absolute elevation. */
  level?:number;depth?:OceanDepth|null;waves?:number;lean?:boolean;seed?:number;
  deep?:ColorRepresentation;shelf?:ColorRepresentation;shore?:ColorRepresentation;
}
export interface OpenWater {
  readonly mesh:Mesh<PlaneGeometry,ShaderMaterial>;
  /** Wave mipmaps and geometry. Borrowed sky and terrain are counted by the owner. */
  readonly bytes:number;
  update(time:number):void;
  dispose():void;
}
/** Camera-centred water surface for above-water perspective views. */
export function createOpenWater(scene:Object3D,weather:Pick<CloudLayer,'seed'|'uniforms'|'header'>,options?:OpenWaterOptions):OpenWater;
