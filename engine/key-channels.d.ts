export type ChannelPoint=readonly [number,number,number];
export type ChannelValue=number|ChannelPoint;
export type ChannelKey={readonly time:number;readonly [property:string]:ChannelValue};
export interface ChannelTrack {
  target:string;
  loop?:boolean;
  ease?:'linear'|'smooth';
  keys:readonly ChannelKey[];
}
export type ChannelValues=Record<string,Record<string,ChannelValue>>;
export function blendChannel(from:number,to:number,fraction:number):number;
export function blendChannel(from:ChannelValue,to:ChannelValue,fraction:number,out?:[number,number,number]):ChannelValue;
export class KeyChannels{
  constructor(tracks?:readonly ChannelTrack[]);
  readonly duration:number;
  readonly looping:boolean;
  /** Borrowed values, overwritten at the next sample. Pass a dictionary to merge into existing targets. */
  sample(seconds:number,values?:ChannelValues):ChannelValues;
}
