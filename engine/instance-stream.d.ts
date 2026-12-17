import type {BufferGeometry,InstancedMesh,Material,Matrix4} from 'three';
export interface InstanceStreamOptions {
  capacity:number;
  /** Ordered vec4 columns, addressed by 1-based slot in write. */
  columns?:readonly string[];
  name?:string;
  order?:number;
}
export interface InstanceStreamStats {draws:number; triangles:number; uploadBytes:number}
export class InstanceStream {
  /** Takes ownership of geometry. Borrows the material. Attach mesh to a parent once. */
  constructor(geometry:BufferGeometry,material:Material,options:InstanceStreamOptions);
  readonly mesh:InstancedMesh;
  readonly capacity:number; readonly triangles:number;
  readonly staticBytes:number; readonly instanceBytes:number; readonly disposed:boolean;
  begin():this;
  place(matrix:Matrix4):this;
  write(slot:number,x:number,y:number,z:number,w:number):this;
  /** Add to the optional counters and return bytes newly marked this frame. */
  commit(stats?:InstanceStreamStats):number;
  dispose():void;
}
export interface LodQueueOptions {near?:number; mid?:number; limit?:number; cooldown?:number}
export interface LodEntry<T extends object> {
  readonly item:T; readonly lod:0|1|2;
  readonly priority:boolean; readonly range:number; readonly rank:number;
}
export class LodQueue<T extends object=object> {
  /** One [near, mid, far] triangle-count tuple for each model. */
  constructor(costs:ReadonlyArray<readonly [number,number,number]>, options?:LodQueueOptions);
  readonly frame:number; readonly secondary:number; readonly triangles:number;
  readonly entries:ReadonlyArray<LodEntry<T>>;
  begin():this;
  /** Return this model's minimum cost. Infinity range keeps it in the far tier. */
  add(item:T,model:number,range:number,priority?:boolean):number;
  /** secondary is already in this frame's cost. Pass null to reserve that share when skipping a secondary view. */
  resolve(extras?:number,secondary?:number|null):ReadonlyArray<LodEntry<T>>;
  resetSecondary():void;
}
