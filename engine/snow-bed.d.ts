export type SnowSource=number|((x:number,z:number)=>number);
export interface SnowBedOptions {
  size?:number;cells?:number;x?:number;z?:number;base?:SnowSource;depth?:SnowSource;ice?:SnowSource;seed?:number;
}
export interface SnowBrush {radius?:number;depth?:number;dx?:number;dz?:number;compact?:number}
export interface SnowBounds {x0:number;z0:number;x1:number;z1:number}
export class SnowBed {
  constructor(options?:SnowBedOptions);
  readonly step:number;readonly cells:number;readonly x:number;readonly z:number;
  readonly size:number;readonly revision:number;readonly seed:number;readonly bytes:number;
  readonly bed:Float32Array;readonly snow:Float32Array;readonly ice:Float32Array;readonly pack:Float32Array;
  /** Height in metres, clamped to the patch and bilinearly interpolated. */
  height(x:number,z:number):number;
  /** Loose plus compressed snow volume in cubic metres. Ice excluded. */
  volume():number;
  dirty():SnowBounds|null;
  clearDirty():void;
  mark(x0:number,z0:number,x1:number,z1:number):void;
  /** Returns displaced cubic metres before depositing the uncompacted fraction. */
  stamp(x:number,z:number,options?:SnowBrush):number;
  weather(dt:number,options?:{snowfall?:number;melt?:number;freeze?:number}):void;
}
