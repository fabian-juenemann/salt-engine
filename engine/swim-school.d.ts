import type {Camera,Group} from 'three';
import type {FishSchool} from './flock.js';
import type {Lighting} from './lighting.js';
import type {ModelAsset,ModelOptions} from './models.js';
import type {Underwater} from './underwater.js';

/** Decode just the 512 x 320 or 256 x 160 atlas when ImageBitmap is available. */
export function schoolBitmap(level?:1|2):NonNullable<ModelOptions['configure']>;

export interface SchoolModelOptions {
  light:Lighting;
  sea?:Underwater|null;
  /** Distinct FishSchool indices. Defaults to [0]. */
  indices?:readonly number[];
  /** Factor applied to the length returned by school.pose(). */
  scale?:number;
  /** Tail beat rate factor. */
  tempo?:number;
  /** Starting phase in radians. */
  phase?:number;
  /** Photographed iris ellipse in unscaled atlas pixels, rotation in radians. */
  eye?:readonly [u:number,v:number,rx:number,ry:number,angle?:number]|null;
  /** Close-range fill light, 0 to 2. */
  fill?:number;
}
export interface SchoolModelStats {
  readonly count:number;
  readonly visible:number;
  readonly submitted:number;
  readonly draws:number;
  readonly triangles:number;
  /** Model estimate and the additional buffers below. */
  readonly bytes:number;
  /** Instance transforms and motion uniforms. */
  readonly buffers:number;
}
export interface SchoolModelBinding {
  readonly root:Group;
  readonly stats:SchoolModelStats;
  /** Samples the current school clock. Disable culling for a shared reflection pass. */
  update(camera?:Camera,height?:number,options?:{cull?:boolean;detail?:number}):SchoolModelStats;
  dispose():void;
}
/** Bind a static fish-kit mesh to selected trajectories of a borrowed school. */
export function bindSchoolModels(school:FishSchool,model:ModelAsset,options:SchoolModelOptions):SchoolModelBinding;
