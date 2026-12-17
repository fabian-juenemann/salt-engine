import type {InstancedMesh,Quaternion,Vector3} from 'three';
import type {Body} from 'cannon-es';
import type {Physics,PhysicsVector} from './physics.js';

export type BlockVector = readonly [number,number,number];
export interface Block {
  size:BlockVector;
  position:BlockVector;
  mass?:number;
  anchor?:boolean;
  capacity?:number;
}
export interface WallGridOptions {
  cols?:number;
  rows?:number;
  size?:BlockVector;
  gap?:number;
  origin?:BlockVector;
  mass?:number;
  stagger?:boolean;
}
export function wallGrid(options?:WallGridOptions):Block[];
/** Standing, dynamic (including sleeping), settled static, removed. */
export type BlockState = 0|1|2|3;
export interface StructureBlock extends Required<Block> {
  readonly id:number;
  readonly below:readonly {block:StructureBlock;area:number}[];
  readonly above:readonly StructureBlock[];
}
export interface StructureOptions {
  mesh?:InstancedMesh;
  /** Position and rotation are temporary and reused on the next write. */
  write?:(id:number,position:Vector3,rotation:Quaternion,state:BlockState,block:StructureBlock)=>void;
  maxBodies?:number;
  chunk?:number;
  gap?:number;
  floor?:number;
  minSupport?:number;
  sleepSpeed?:number;
  sleepAfter?:number;
  onRelease?:(body:Body,ids:readonly number[])=>void;
}
export interface StructureEdit {
  remove?:readonly number[];
  release?:readonly number[];
  velocity?:PhysicsVector;
  /** [block id, new additional load]. Loads persist until changed or reset. */
  loads?:readonly (readonly [number,number])[];
}
export interface StructureStats {
  supportVisits:number;
  loadVisits:number;
  chunkEdits:number;
  chunkBuilds:number;
  boundsChunks:number;
  boundsBlocks:number;
  matrixWrites:number;
  flushes:number;
}
export class Structure {
  constructor(physics:Physics,blocks:readonly Block[],options?:StructureOptions);
  readonly physics:Physics;
  readonly mesh?:InstancedMesh;
  readonly blocks:readonly StructureBlock[];
  readonly max:number;
  readonly chunk:number;
  readonly state:Uint8Array;
  readonly load:Float64Array;
  readonly extra:Float64Array;
  readonly supported:Uint8Array;
  readonly fixed:readonly Body[];
  readonly live:ReadonlyMap<Body,readonly number[]>;
  readonly settled:readonly Body[];
  readonly pending:readonly number[];
  readonly stats:Readonly<StructureStats>;
  /** Number of newly unsupported or explicitly released blocks, including queued ones. */
  edit(changes?:StructureEdit):number;
  /** Queue updated ranges and refresh instance bounds. Returns true if matrices changed. */
  flush():boolean;
  reset():this;
  dispose():void;
}
