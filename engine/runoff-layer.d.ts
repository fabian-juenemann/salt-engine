import type {DataTexture,Mesh,BufferGeometry,ShaderMaterial} from 'three';
import type {RunoffField} from './runoff.js';
import type {Lighting,SurfaceOptions} from './lighting.js';

export interface RunoffLayerOptions extends SurfaceOptions{
  /** Display range only. Simulation data is never clamped by the renderer. */
  maxDepth?:number;
  /** Height transferred in a substep mapping to full flow intensity. */
  flowScale?:number
}
export class RunoffLayer {
  constructor(field:RunoffField,lighting:Lighting,options?:RunoffLayerOptions);
  readonly texture:DataTexture;readonly field:RunoffField;
  readonly mesh:Mesh<BufferGeometry,ShaderMaterial>;
  readonly uploads:number;readonly bytes:number;readonly maxDepth:number;readonly flowScale:number;
  /** Displayed triangle height in local XZ metres, clamped to edges. Includes water by default. */
  heightAt(x:number,z:number,water?:boolean):number;
  syncGround():this;
  update(rain?:number|ArrayLike<number>):boolean;
  dispose():void
}
