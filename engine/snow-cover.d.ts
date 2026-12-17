import type {Lighting,SurfaceOptions} from './lighting.js';
import type {SnowBed} from './snow-bed.js';
import type {Mesh,BufferGeometry,ShaderMaterial} from 'three';
export class SnowCover {
  constructor(bed:SnowBed,light:Lighting,options?:{surface?:SurfaceOptions;skirt?:number});
  readonly bed:SnowBed;readonly mesh:Mesh;readonly geometry:BufferGeometry;readonly material:ShaderMaterial;
  readonly bytes:number;readonly revision:number;
  /** Return number of vertices visited. Update once after all edits in a frame. */
  sync(force?:boolean):number;
  dispose():void;
}
