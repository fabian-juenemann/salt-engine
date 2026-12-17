import type {RoadMaterial,RoadSample} from './road-surface.js';

export type StripKnot=readonly [x:number,z:number,height:number,material:RoadMaterial];
export interface StripPath {readonly path:readonly StripKnot[]}
export interface StripStation {
  x:number;y:number;
  /** Centerline dx/dz and heading about +Y in radians. */
  dx:number;yaw:number;material:RoadMaterial;
}
/** Sample a shape-preserving Hermite curve through strictly increasing Z coordinates. */
export function routeAt<T extends object={}>(route:StripPath,z:number,out?:T):T & StripStation;
export function stripOffset(line:Pick<StripStation,'x'|'dx'>,x:number):number;
export function stripX(line:Pick<StripStation,'x'|'dx'>,offset:number):number;
export interface StripProfile {
  height?:(line:StripStation,offset:number,z:number,halfWidth:number)=>number;
  material?:(line:StripStation,offset:number,z:number,halfWidth:number)=>RoadMaterial;
  water?:(x:number,z:number,wetness:number)=>number;
  /** Distance on either side of the contact used for slope differences. Default 0.085. */
  step?:number;
}
export class StripGround implements StripPath {
  constructor(route:StripPath & {width:number;wetness?:number},profile?:StripProfile);
  readonly path:readonly StripKnot[];
  wetness:number;
  sample<T extends object={}>(x:number,z:number,out?:T):T & RoadSample;
}

export interface StripTrailOptions<Tag=unknown> {
  lanes?:number;
  /** Ignore samples closer than this distance to the previous accepted point. Default 0.54. */
  spacing?:number;
  /** Gaps of this length or more break the stroke. Default 6. */
  gap?:number;
  /** Maximum spacing between interpolated stamps. Default 0.25. */
  step?:number;
  stamp:(x:number,z:number,strength:number,lane:number,tag:Tag|undefined)=>void;
  segment?:(x:number,z:number,toX:number,toZ:number,strength:number,lane:number,tag:Tag|undefined)=>void;
}
export class StripTrail<Tag=unknown> {
  constructor(options:StripTrailOptions<Tag>);
  /** Returns the number of stamps. Strength zero moves a lane silently. */
  move(lane:number,x:number,z:number,strength?:number,tag?:Tag):number;
  /** Lift one lane or all lanes. Existing marks remain. */
  reset(lane?:number):void;
}
