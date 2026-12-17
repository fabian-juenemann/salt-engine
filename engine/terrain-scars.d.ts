import type {BufferGeometry} from 'three';
import type {RoadSample} from './road-surface.js';

export interface ScarGround{
  readonly wetness?:number;
  sample(x:number,z:number,out?:object):RoadSample;
}
export interface TerrainScarOptions{
  /** Side length of a spatial index cell in metres. Default 4. */
  cellSize?:number;
  /** Persistent marks, default 8192. No automatic eviction. */
  maxScars?:number;
  /** Total references from covered cells to marks. Default 65536. */
  maxLinks?:number;
  /** Largest accepted depression and raised lip in metres. Defaults .6 and .2. */
  maxDepth?:number;
  maxRim?:number;
}
export interface ScarBounds{
  readonly minX:number;readonly minZ:number;readonly maxX:number;readonly maxZ:number;
}
export interface TerrainScarBrush{
  /** Starting point or stamp centre in world metres. */
  x:number;z:number;
  /** Outer support of the effect in metres, including its lip. */
  radius:number;
  /** Nonnegative centre depth in metres. Zero supports stain-only marks. */
  depth:number;
  /** Maximum raised lip in metres. Defaults to zero. */
  rim?:number;
  /** Maximum material mask, independent of geometry, in [0,1]. Default 1. */
  strength?:number;
}
export interface TerrainStamp extends TerrainScarBrush{
  /** Organic edge distortion in [0,1]. Zero is round. Default .5. */
  edge?:number;
  /** Unsigned 32-bit pattern key. Default zero derives an angle from the centre. */
  seed?:number;
}
export interface TerrainTrack extends TerrainScarBrush{
  toX:number;toZ:number;
  /** Optional slot 0 to 15. Merge touching, collinear, matching segments in this slot. */
  lane?:number;
}
export interface TerrainScarSample extends RoadSample{
  /** Exposed soil mask in [0,1]. */
  scar:number;
  /** Signed change to the original height, in metres. */
  offset:number;
}
export interface TerrainScarSave{
  v:1;
  /** Compact, ordered numeric records. Keep the source road separately. */
  marks:number[][];
}
export class TerrainScars<G extends ScarGround=ScarGround>{
  constructor(ground:G,options?:TerrainScarOptions);
  readonly ground:G;
  /** Optional global weather signal from the base sampler, used by resting vehicles. */
  readonly wetness:number|undefined;
  readonly cellSize:number;readonly maxScars:number;readonly maxLinks:number;
  readonly maxDepth:number;readonly maxRim:number;
  readonly count:number;readonly links:number;readonly cells:number;readonly revision:number;
  /** Current typed-array payload, excluding the ground and geometry. */
  readonly bytes:number;
  /** Union of edited world bounds since consumeDirty(). */
  readonly dirty:ScarBounds|null;
  consumeDirty():ScarBounds|null;
  /** False for a no-op or insufficient space. Invalid parameters throw. */
  stamp(brush:TerrainStamp):boolean;
  track(brush:TerrainTrack):boolean;
  sample<T extends object={}>(x:number,z:number,out?:T):T & TerrainScarSample;
  reset():this;
  toJSON():TerrainScarSave;
  /** Atomic replacement from a parsed snapshot. Invalid or oversized data throws. */
  restore(data:TerrainScarSave):this;
}
export interface TerrainScarGrid{
  /** Vertex counts. X index varies fastest. */
  columns:number;rows:number;
  /** World XZ at vertex zero. y is the world translation of the mesh. */
  x?:number;z?:number;y?:number;
  /** Signed spacings. Defaults 1 and stepX. */
  stepX?:number;stepZ?:number;
  /** Join nearby writes across this many unchanged bytes per gap. Default 0. */
  mergeGapBytes?:number;
}
/** Write changed positions, optional normals and optional scar mask. Returns
 *  changed vertex count. Defaults to land.dirty without consuming the bounds. */
export function updateScarGrid(geometry:BufferGeometry,land:TerrainScars,layout:TerrainScarGrid,
  bounds?:ScarBounds|'all'|null):number;
