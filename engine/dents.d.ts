import type {Mesh} from 'three';

/** A rigid local sphere with a smooth transition to the surrounding panel. */
export interface DentGuard {
  center:ArrayLike<number>;
  /** Vertices inside this radius stay in place. */
  radius:number;
  /** Width of the transition outside the rigid sphere. */
  fade:number;
}

/** Rest-space bonnet spanning +Z from the hinge to the leading edge. */
export interface DentHood {
  start:number;
  end:number;
  height:number;
  halfWidth:number;
}

export interface DentOptions {
  /** Pure index filter. Excluded vertices keep their original positions and normals. */
  accept?:(vertex:number)=>boolean;
  /** Optional fold on hard frontal impacts. Dimensions in local metres. */
  hood?:DentHood;
  /** At most 16 fixed zones, useful around wheel wells and hinge mounts. */
  guards?:readonly DentGuard[];
  /** Add the normalized Uint8 vertex attribute dent on the first private copy. */
  damage?:boolean;
  /** Lateral reach of the strongest hit. Default 0.88 m. */
  radius?:number;
  /** Maximum accumulated travel per vertex. Default 0.32 m. */
  depth?:number;
  /** Ignore severities at or below this value. Default 0.04. */
  threshold?:number;
  /** Limit input vertices and allow up to twelve indices per budgeted vertex. Default 65536. */
  maxVertices?:number;
}

/** One event-driven controller per static, non-instanced mesh. */
export class Dents {
  constructor(mesh:Mesh,options?:DentOptions);
  /** A private geometry is currently attached. */
  readonly damaged:boolean;
  /** Number of hits that changed the mesh since reset. */
  readonly hits:number;
  /** Number of moved vertices in the last call, zero for an ignored contact. */
  readonly changed:number;
  /** Byte count of private geometry arrays and CPU work arrays, excluding the source mesh. */
  readonly bytes:number;
  /** Point and inward direction are in undeformed geometry space. A severity of 1 is a full impact. */
  impact(point:ArrayLike<number>,inward:ArrayLike<number>,severity:number):boolean;
  /** Release the private geometry and restore the original if still attached. */
  reset():boolean;
  /** Reset and permanently detach. Does not dispose the source geometry or material. */
  dispose():void;
}
