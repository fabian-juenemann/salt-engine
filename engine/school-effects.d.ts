import type {Camera,Group,WebGLRenderer} from 'three';
import type {DiveField} from './dive-effects.js';
import type {FishSchool} from './flock.js';
import type {Lighting} from './lighting.js';
import type {ModelOptions} from './models.js';
import type {Stage} from './runtime.js';
import type {SchoolModelOptions} from './swim-school.js';
import type {Underwater} from './underwater.js';

/** Supply exclusively as FishSchool.cacheRenderer. The stage still owns its renderer. */
export function schoolPoseRenderer(stage:Pick<Stage,'renderer'|'own'>):WebGLRenderer;
/** Apply once before drawing a procedural school. */
export function shadeSchool(school:FishSchool,field:DiveField,
  options?:{reflectionLayer?:number|null;wakeDensity?:number}):FishSchool;
type Decoder=NonNullable<ModelOptions['meshopt']>;
export interface SchoolRequest extends Omit<SchoolModelOptions,'light'|'sea'|'indices'> {
  url:string|URL;
  indices:readonly number[];
  /** Requested mip reduction for the fish-kit atlas. Default 0 keeps the source. */
  bitmap?:0|1|2;
}
export interface SchoolLoadOptions {
  light:Lighting;
  sea?:Underwater|null;
  meshopt?:(signal:AbortSignal)=>Decoder|Promise<Decoder>;
  signal?:AbortSignal;
  reflectionLayer?:number|null;
  /** Hide procedural bodies on the first update and restore masks on dispose. Requires full coverage. */
  replace?:boolean;
  lowDetail?:number;
}
export interface SchoolActorStats {
  readonly ready:boolean;
  readonly error:string|null;
  readonly count:number;
  readonly visible:number;
  readonly submitted:number;
  readonly draws:number;
  readonly triangles:number;
  readonly bytes:number;
}
export interface SchoolActors {
  readonly root:Group;
  readonly stats:SchoolActorStats;
  /** False on cancellation or load failure. Check stats.error. */
  readonly ready:Promise<boolean>;
  update(camera:Camera,height:number,options?:{low?:boolean;reflect?:boolean}):SchoolActorStats;
  dispose():void;
}
export function loadSchoolModels(stage:Pick<Stage,'scene'|'camera'|'renderer'|'pass'|'lost'>,
  school:FishSchool,entries:readonly SchoolRequest[],options:SchoolLoadOptions):SchoolActors;
