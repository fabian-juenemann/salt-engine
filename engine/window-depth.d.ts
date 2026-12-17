import type {CubeTexture} from 'three';
import type {RoomPlan,WallSide,PlanPoint} from './room-plan.js';
import type {Lighting,SurfaceOptions} from './lighting.js';
import {InteriorRooms,type InteriorRoomOptions} from './interiors.js';

/** Axis-aligned furniture proxy with sRGB colour and optional linear emission. */
export interface WindowBox{
  readonly at:PlanPoint;
  readonly size:PlanPoint;
  /** A 24-bit sRGB integer or a six-digit CSS hex colour beginning with #. */
  readonly color?:number|string;
  readonly emission?:number;
}

/** One XY pane with +Z facing outdoors. Use one unit of UV across its opening. */
export interface WindowDepthOptions extends Omit<InteriorRoomOptions,'atlas'|'grid'|'backScale'|'side'>{
  /** Three face culling, or a placement wall direction associated with the mesh yaw. */
  side?:SurfaceOptions['side']|WallSide;
  /** A furnished home or a shop with a sales counter. Default home. */
  preset?:'home'|'shop';
  /** Normalized rectangle on the front wall. Origin is the lower left. */
  aperture?:readonly [left:number,bottom:number,width:number,height:number];
  /** Distance interval in metres. Only use with an actual room behind the glass. */
  clear?:readonly [near:number,far:number]|null;
  /** Caller-owned colour cube captured from the centre of the room. Replaces furniture. */
  cube?:CubeTexture|null;
  /** Up to 16 normalized boxes in [0,1] room coordinates. Replaces preset furniture. */
  furniture?:readonly WindowBox[]|null;
  /** Fraction of rooms with drapes. Boolean enables or disables them everywhere. */
  curtains?:number|boolean;
  /** Fraction of rooms with lowered slats. Boolean enables or disables them everywhere. */
  blinds?:number|boolean;
  /** Skip small shelf and wall details and fade to average light earlier. */
  lean?:boolean;
}

export class WindowDepth extends InteriorRooms{
  constructor(lighting:Lighting,options?:WindowDepthOptions);
}

/** Produce composable Lighting.surface options and uniforms without creating a material. */
export function windowSurface(options?:WindowDepthOptions):SurfaceOptions &
  Required<Pick<SurfaceOptions,'vertexHeader'|'world'|'fragmentHeader'|'shade'|'uniforms'>>;

export interface WindowPlacement{
  readonly room:string;
  /** Index in plan.portals. */
  readonly portal:number;
  readonly side:WallSide;
  /** Glass centre in world coordinates. */
  readonly at:PlanPoint;
  /** Y rotation in radians. */
  readonly yaw:number;
  /** Unscaled PlaneGeometry dimensions in metres. */
  readonly size:readonly [width:number,height:number];
  readonly depth:number;
  readonly aperture:readonly [left:number,bottom:number,width:number,height:number];
}
/** One outward-facing pane per exterior window opening in a compiled room plan. */
export function windowPlacements(plan:Pick<RoomPlan,'boxes'|'portals'>):WindowPlacement[];
/** Convert world-space box bounds in metres to unit-room furniture for one opening. */
export function windowFurniture(placement:WindowPlacement,boxes:readonly WindowBox[]):WindowBox[];
