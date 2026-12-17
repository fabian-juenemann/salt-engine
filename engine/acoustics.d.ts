import type {Box3,Mesh,Vector3} from 'three';

export interface AcousticOptions {
  maxMeshes?:number;
  maxTriangles?:number;
  maxBlockers?:number;
  maxDoors?:number;
  maxSegments?:number;
  maxDistance?:number;
  maxDetour?:number;
  epsilon?:number;
  through?:number;
  indirect?:boolean;
}

export interface AcousticTrace {
  kind:'clear'|'blocked'|'door'|'culled';
  obstruction:number;
  door:string|null;
  /** Snapshot of the selected open door center in world space. */
  via:Vector3|null;
  distance:number;
  path:number;
  segments:number;
  rays:number;
  reused:boolean;
  limited:boolean;
}

export interface AcousticReport {
  triangles:number;
  blockers:number;
  doors:number;
  queries:number;
  culled:number;
  boxTests:number;
  rays:number;
  reused:number;
  limited:number;
}

export class AcousticScene {
  constructor(options?:AcousticOptions);
  readonly closed:boolean;
  indirect:boolean;
  readonly obstruction:(listener:Vector3,source:Vector3,key?:object)=>number;
  bake(meshes:Iterable<Mesh>):this;
  setBlocker(id:string,box:Box3):this;
  setDoor(id:string,box:Box3,open?:boolean):this;
  setOpen(id:string,open?:boolean):this;
  remove(id:string):this;
  trace(from:Vector3,to:Vector3,options?:{key?:object; indirect?:boolean}):AcousticTrace;
  report():AcousticReport;
  dispose():void;
}
