export interface BufferEvent {
  /** A key into the supplied decoded buffer bank. */
  key:string;
  bus?:string;
  start?:number;
  /** Timeline seconds, defaulting to the remaining buffer at pitch. */
  duration?:number;
  /** AudioBufferSourceNode playback rate, independent of the timeline rate. */
  pitch?:number;
  /** Offset into the buffer in seconds. */
  offset?:number;
  gain?:number;
  loop?:boolean;
  pan?:number|readonly [from:number,to:number];
  /** End of attack and start of release, as fractions of the event. */
  shape?:readonly [attackEnd:number,releaseStart:number];
}
export type BufferBank<T> = Readonly<Record<string,T>>|ReadonlyMap<string,T>;
export interface BufferTrackTiming {
  clips:BufferBank<AudioBuffer>;
  duration?:number;
  interval?:number;
  lookahead?:number;
  timeout?:number;
  seekDelay?:number;
  fadeOut?:number;
  offlineRelease?:number;
  onTick?:(time:number,initial:boolean)=>void;
  onReset?:()=>void;
}
export type BufferTrackOptions=BufferTrackTiming & (
  {output?:AudioNode;routes?:never;gate?:never} |
  {output?:never;routes:BufferBank<AudioNode>;gate:AudioParam}
);
export interface BufferTrackFrame {
  rate?:number;
  paused?:boolean;
  muted?:boolean;
  spread?:number;
  force?:boolean;
}
export interface BufferTrackVoice {
  readonly source:AudioBufferSourceNode;
  readonly gain:GainNode;
  readonly pan:StereoPannerNode|null;
  readonly when:number;
  readonly until:number;
}
export interface BufferTrackReport {
  active:boolean;
  time:number;
  rate:number;
  still:boolean;
  voices:number;
  peakVoices:number;
  ticks:number;
  scheduled:number;
  seeks:number;
}
export class BufferTrack {
  constructor(context:AudioContext|OfflineAudioContext,events:readonly BufferEvent[],options:BufferTrackOptions);
  readonly active:boolean;
  readonly closed:boolean;
  readonly offline:boolean;
  readonly paused:boolean;
  readonly muted:boolean;
  readonly still:boolean;
  readonly rate:number;
  readonly spread:number;
  readonly duration:number;
  readonly time:number;
  readonly ticks:number;
  readonly scheduled:number;
  readonly seeks:number;
  readonly peakVoices:number;
  readonly voices:ReadonlySet<BufferTrackVoice>;
  update(time:number,frame?:BufferTrackFrame):this;
  seek(time:number):this;
  cut():void;
  report():BufferTrackReport;
  dispose():void;
}
