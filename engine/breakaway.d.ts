import type {InstancedMesh} from 'three';
export interface BreakawayOptions {
  bounce?:number;drag?:number;lift?:number;gravity?:number;
}
export interface BreakawayHit {
  id:string|number;broken:boolean;speed:number;nx:number;nz:number;
}
export interface PartGround {
  sample(x:number,z:number,out:object):{height:number};
}
export class BreakawayParts {
  constructor(mesh:InstancedMesh,ground:PartGround,options?:BreakawayOptions);
  readonly mesh:InstancedMesh;
  readonly moving:readonly {readonly i:number;readonly age:number}[];
  readonly hits:number;readonly broken:number;
  /** Bytes of registered rest matrices. */
  readonly bytes:number;
  bind(id:number|string,indices:Iterable<number>):this;
  hit(event:BreakawayHit):boolean;
  step(seconds:number):boolean;
  reset():this;
  dispose():void;
}
