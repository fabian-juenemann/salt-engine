import type {Mesh,Vector3,ColorRepresentation} from 'three';
export interface HaloVolumeOptions {position?:Vector3;color?:ColorRepresentation;radius?:number;power?:number;seed?:number}
export class HaloVolume {
  constructor(options?:HaloVolumeOptions);
  readonly mesh:Mesh;
  update(seconds:number,frame?:{windX?:number;windZ?:number;intensity?:number;power?:number}):this;
  dispose():void;
}
