export class ScaleTrack {
  constructor(keys: readonly (readonly number[])[],options?:{log?: readonly number[],rest?:boolean});
  readonly size:number;
  readonly start:number;
  readonly end:number;
  /** Positive spacing opts into seven symmetric samples. Zero gives the raw track. */
  sample(t:number,out?:undefined,step?:number):Float64Array;
  sample<T extends number[]|Float32Array|Float64Array>(t:number,out:T,step?:number):T;
}
/** Capture six endpoint records once. Each must remain valid for the lifetime of the join. */
export function curveJoin(start:number,end:number,sample:(time:number)=>number,step?:number):
  (time:number)=>number;
export function curveJoin<T>(start:number,end:number,sample:(time:number)=>T,step?:number):{
  (time:number,project:(record:T)=>number):number;
  <P>(time:number,project:(record:T,param:P)=>number,param:P):number;
};
/** Subtract the returned displacement from the signed distance along the
 * sight line. Negative input approaches or passes the centre. Opposite
 * deltas retrace the same path. Radius must be finite and positive. */
export function scaleFlightStep(distance:number, radius:number, delta:number):number;
/** Return the signed remaining distance directly, including past the
 * centre. Prefer this form for travel along a fixed camera ray. */
export function scaleFlightDistance(distance:number, radius:number, delta:number, exitDistance?:number):number;
/** Reuse one instance per camera. Distances use scene units and times use seconds. */
export class ScaleFlight {
  /** Distance with a minimum working scale near the centre. */
  readonly reach:number;
  /** Blend between the immediate neighbourhood and long sight lines. */
  readonly outer:number;
  /** Long range blend after sustained directional input. */
  readonly cruise:number;
  /** Cap applied after velocity damping, in scene units per second. */
  readonly limit:number;
  /** Base speed during a sustained crossing or departure. */
  readonly floor:number;
  /** Upper bound on the unassisted base speed. */
  readonly coast:number;
  /** Each call replaces all fields. The optional core fraction is in (0, 1]. */
  sample(distance:number, radius:number, dt:number, held:number, leaving:boolean,
    multiplier?:number, core?:number):this;
}
export class ChapterClock {
  constructor(times:readonly number[],options?:{rate?:number,paused?:boolean,time?:number});
  readonly times:readonly number[];
  readonly duration:number;
  readonly done:boolean;
  readonly time:number;
  readonly progress:number;
  readonly index:number;
  rate:number;
  paused:boolean;
  seek(t:number):this;
  next(dt:number,hold?:boolean):number;
  tick(dt:number,hold?:boolean):this;
}
