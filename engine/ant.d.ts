import type {Group,Vector3} from 'three';

/** Position in millimetres, heading in radians about Y, arc length in millimetres. */
export interface AntPathPoint {
  x:number;
  z:number;
  yaw:number;
  distance:number;
}

export interface AntOptions {
  /** Millimetres per second on the built-in path. Default 5.5. Zero holds position. */
  speed?:number;
  /** Pure function of absolute seconds. Distance must be nondecreasing. Overrides speed. */
  path?:(seconds:number)=>AntPathPoint;
  /** Ground height, in the same millimetre space as the path. Default is flat at zero. */
  yAt?:(x:number,z:number)=>number;
}

/** Offload the deterministic mesh and map build to a dedicated module worker. */
export interface AntCreateOptions extends AntOptions {
  /** URL of the bundled ant-worker.js entry. Leave unset for the synchronous builder. */
  workerURL?:string|URL;
  /** Cancelling rejects with the signal reason, without starting a local fallback. */
  signal?:AbortSignal;
  /** Milliseconds to wait before falling back to the local builder. Default 12000. */
  timeoutMs?:number;
}

/** One articulated black garden ant worker. All public positions are in root-parent space. */
export class Ant {
  constructor(options?:AntOptions);
  /** Uses a one-shot worker when configured and supported. Attaches the rig locally. */
  static create(options?:AntCreateOptions):Promise<Ant>;
  /** True when a transferred mesh and maps are in use. */
  readonly workerBuilt:boolean;
  /** Add to a Three.js scene or a millimetre container. Forward is local +Z, up is +Y. */
  readonly root:Group;
  /** Quiet camera target near the centre of the head, without gait bob. */
  readonly head:Vector3;
  /** Toe targets in order L1, L2, L3, R1, R2, R3 from front to back. Updated in place. */
  readonly feet:readonly Vector3[];
  /** True while each toe is in its stance phase. */
  readonly planted:readonly boolean[];
  /** False when a requested stance exceeds normal limb reach. */
  readonly reachable:readonly boolean[];
  /** Left and right antenna tips. Updated in place. */
  readonly tips:readonly Vector3[];
  /** Absolute seconds. May seek in either direction. */
  sample(seconds:number):this;
  /** Detach the root and release mesh, skeleton, textures and material. */
  dispose():void;
}
