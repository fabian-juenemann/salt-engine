import type {Mesh,InstancedBufferGeometry,ShaderMaterial} from 'three';
export interface BlizzardOptions {count?:number;seed?:number;radius?:number}
export interface BlizzardFrame {windX?:number;windZ?:number;intensity?:number;pixels?:number;ground?:number}
export class Blizzard {
  constructor(options?:BlizzardOptions);
  readonly count:number; readonly radius:number; readonly mesh:Mesh<InstancedBufferGeometry,ShaderMaterial>;
  /** Vertex and index buffer bytes, excluding driver metadata. */
  readonly bytes:number;
  update(seconds:number,options?:BlizzardFrame):this;
  dispose():void;
}
