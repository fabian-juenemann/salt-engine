import type {InstancedBufferGeometry,Mesh,ShaderMaterial,Vector4} from 'three';
import type {Lighting} from './lighting.js';

type Pair=readonly [number,number];
/** Four random floats per instance or three plus a group index for grouped counts. */
export function dropGeometry(count:number|readonly number[],options?:{
  seed?:number;segments?:Pair;attribute?:string;
}):InstancedBufferGeometry;
export interface RainChainOptions{
  /** First outlet in local XYZ. The last stream ends at the height passed to update. */
  origin?:readonly [number,number,number];
  links?:number;spacing?:number;gap?:number;radius?:number;
  segments?:Pair;response?:number;renderOrder?:number;
  /** Trusted Lighting.surface fragment shading to match a local sky. */
  shade?:string;
}
export class RainChain{
  constructor(light:Lighting,options?:RainChainOptions);
  readonly mesh:Mesh<InstancedBufferGeometry,ShaderMaterial>;
  /** Smoothed flow and spray in XY, current landing height in Z. */
  readonly flow:Vector4;
  readonly response:number;
  update(dt:number,rate:number,landing:number,spray?:number):this;
  dispose():void;
}
