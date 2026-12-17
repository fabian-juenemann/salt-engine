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
