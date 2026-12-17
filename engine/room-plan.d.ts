import type {Frustum} from 'three';
import type {WalkWorld} from './walk.js';

export type PlanPoint = readonly [number,number,number];
export type PlanEye = PlanPoint | Readonly<{x:number;y:number;z:number}>;
export type WallSide = '-x'|'+x'|'-z'|'+z';
export type RoomSurface = 'floor'|'ceiling'|'wall'|'frame'|'glass'|'trim';
export interface PlanOpening {
  side: WallSide;
  kind: 'window'|'door';
  /** Metres from wall centre, increasing towards +X for a Z wall, +Z for an X wall. */
  offset?: number;
  /** Width between jambs, including any optional mullions. */
  width?: number;
  /** Clear height from sill to upper frame. */
  height?: number;
  /** Height above finished floor. A door always starts at zero. */
  sill?: number;
  /** Jamb and head width in metres. Zero omits the frame. */
  frame?: number;
  /** Number of glass panes across a window, 1 to 16. */
  panes?: number;
}
export interface PlanRoom {
  id: string;
  /** Floor centre, in metres. Defaults to [0,0,0]. */
  at?: PlanPoint;
  /** X wall centreline span, floor-to-floor height, Z wall centreline span. */
  size: PlanPoint;
  /** Declare an opening on one side of a shared wall only. */
  openings?: readonly PlanOpening[];
}
export interface RoomPlanInput {
  rooms: readonly PlanRoom[];
  /** Shared wall thickness in metres. Default 0.18. */
  wall?: number;
  /** Floor to lower room ceiling in metres. Default 0.16. */
  slab?: number;
  /** Default width of jambs, heads and mullions in metres. Default 0.055. */
  frame?: number;
}
export type RoomBox = {
  readonly room: string;
  readonly side: WallSide|'-y'|'+y';
  readonly at: PlanPoint;
  readonly size: PlanPoint;
} & (
  | {readonly surface:'glass';readonly portal:number}
  | {readonly surface:Exclude<RoomSurface,'glass'>;readonly portal?:never}
);
export interface RoomPortal {
  readonly room: string;
  readonly to: string|null;
  readonly side: WallSide;
  readonly kind: 'window'|'door';
  /** Centre of the clear opening on the wall centreline. */
  readonly at: PlanPoint;
  /** World-aligned dimensions of the aperture through the wall. */
  readonly size: PlanPoint;
}
export interface RoomCollider {
  readonly room: string;
  readonly surface: 'floor'|'ceiling'|'wall';
  readonly min: PlanPoint;
  readonly max: PlanPoint;
}
export interface RoomVisibility {
  /** Optional world-space perspective frustum for this eye. */
  frustum?: Pick<Frustum,'planes'>;
  /** Optional reusable destination. Cleared on each valid query. */
  into?: Set<string>;
}
export interface RoomPlan {
  readonly boxes: readonly RoomBox[];
  readonly colliders: readonly RoomCollider[];
  readonly portals: readonly RoomPortal[];
  /** Register collision volumes and return an idempotent detach function. */
  install(world: Pick<WalkWorld,'block'|'remove'>, prefix?:string): ()=>void;
  /** Logical room at a point or null in the exterior. */
  roomAt(point: PlanEye): string|null;
  /** Conservatively select room-local props for a perspective eye. */
  visibleFrom(eye: PlanEye, options?: RoomVisibility): Set<string>;
}
/** Compile a static rectangular floor plan once. Uses right-handed Y-up metres. */
export function compileRooms(input: RoomPlanInput): RoomPlan;

