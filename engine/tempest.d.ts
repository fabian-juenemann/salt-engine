export interface TempestOptions {seed?:number;bearing?:number;wind?:number;gust?:number;rate?:number;radius?:number;flashScale?:number;strikeBearing?:number;strikeSpread?:number;pulseSeconds?:number}
export interface StormFrame {
  intensity:number;windX:number;windZ:number;gust:number;flash:number;strike:number;strikeX:number;strikeZ:number;
  age:number;distance:number;thunderDelay:number;rumble:number;pressure:number;
}
export class Tempest {
  constructor(options?:TempestOptions);
  readonly seed:number;readonly bearing:number;readonly wind:number;readonly gust:number;readonly rate:number;
  readonly radius:number;readonly flashScale:number;readonly strikeBearing:number;readonly strikeSpread:number;readonly pulseSeconds:number;readonly state:StormFrame;
  /** Absolute nonnegative seconds. Copy the returned state before storing it. */
  sample(seconds:number,intensity?:number):StormFrame;
}
