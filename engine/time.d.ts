/** All times and durations are in seconds. Scales are nonnegative. */
export interface TimeState {
  readonly time:number;
  readonly scale:number;
  readonly delta:number;
}

export class TimeChannel implements TimeState {
  constructor(scale?:number);
  readonly base:number;
  readonly time:number;
  readonly scale:number;
  readonly target:number;
  readonly delta:number;
  reset(time?:number,scale?:number):this;
  to(scale:number,seconds?:number):this;
  pulse(scale:number,hold?:number,attack?:number,release?:number,back?:number):this;
  /** Integrated change in channel seconds during this interval. */
  advance(seconds:number):number;
}

export interface TimeScales {
  world?:number;
  camera?:number;
  environment?:number;
  sound?:number;
}
export interface BulletOptions {
  scale?:number;
  hold?:number;
  attack?:number;
  release?:number;
  sound?:number;
  /** Apply the same pulse to the environment. Defaults to true. */
  weather?:boolean;
}
export interface TimeFrame {
  readonly real:number;
  readonly dt:number;
  readonly world:TimeState;
  readonly camera:TimeState;
  readonly environment:TimeState;
  readonly sound:TimeState;
}
export class TimeDomains implements TimeFrame {
  constructor(options?:TimeScales);
  readonly real:number;
  readonly dt:number;
  readonly world:TimeChannel;
  readonly camera:TimeChannel;
  readonly environment:TimeChannel;
  readonly sound:TimeChannel;
  paused:boolean;
  bullet(options?:BulletOptions):this;
  lapse(scale?:number,hold?:number,ramp?:number):this;
  advance(dt:number):this;
  reset():this;
}
export interface TimeKey extends TimeScales {
  at:number;
  /** Duration of the smooth transition starting at this key. Defaults to zero. */
  ramp?:number;
}
export class TimeTrack {
  constructor(keys?:readonly TimeKey[],initial?:TimeScales);
  /** Borrowed until the next sample. Omit previous when seeking for zero deltas. */
  sample(seconds:number,previous?:number):TimeFrame;
}
export class FixedStep {
  constructor(options?:{hz?:number;maxSteps?:number});
  readonly step:number;
  readonly limit:number;
  readonly alpha:number;
  readonly time:number;
  readonly lag:number;
  /** Cumulative seconds lost to the substep cap. */
  readonly dropped:number;
  readonly count:number;
  readonly ticks:number;
  reset():this;
  /** Run at most limit fixed steps, returning the interpolation fraction. */
  advance(dt:number,step:(seconds:number,time:number,tick:number)=>void):number;
}
