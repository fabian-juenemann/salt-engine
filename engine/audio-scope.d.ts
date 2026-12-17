export interface AudioFrame {
  /** All typed arrays are reused until the next read. */
  readonly wave:readonly Float32Array[];
  /** Peak held with elapsed-time decay, one value per channel. */
  readonly levels:readonly number[];
  /** Largest absolute sample across all channels, without hold. */
  readonly energy:number;
  readonly spectrum?:Uint8Array;
}
export class AudioScope {
  constructor(source:AudioNode, options?:{channels?:number;fftSize?:number;decay?:number});
  /** Borrow the analysers to drive Envelope. Keep their FFT size unchanged. */
  readonly analysers:readonly AnalyserNode[];
  readonly paused:boolean;
  /** Detach only the monitoring branch. Paused reads return silence. */
  pause(flag?:boolean):this;
  /** Request a zero-based spectrum channel. Elapsed seconds default to the source clock. */
  read(channel?:number,dt?:number):AudioFrame;
  dispose():void;
}
export class LevelMeter {
  constructor(element:Pick<HTMLElement,'style'>,options?:{
    floor?:number;ceiling?:number;steps?:number;warning?:number;
    colors?:readonly [normal:string,warning:string,clip:string];
  });
  /** Linear amplitude in. Returns the unquantized display fraction in [0,1]. */
  update(amplitude:number):number;
}
export type WaveformSource = AudioBuffer | {channels:readonly Float32Array[];sampleRate:number};
export function waveformPeaks(buffer:WaveformSource,size:number):Uint8Array;
export function sineWindow(size:number,edge?:number):Float64Array;
export class WaveTrace {
  constructor(options?:{gain?:number;edge?:number});
  /** Begin a path in the current transform. The caller chooses style and stroke. */
  path(ctx:CanvasRenderingContext2D|OffscreenCanvasRenderingContext2D,samples:Float32Array,
    x:number,baseline:number,width:number,radius:number):void;
}
export interface WaveformBars {
  sourceSeconds:number;
  seconds?:number;
  level?:number|((localSeconds:number)=>number);
  gain?:number;
  step?:number;
  barWidth?:number;
  minimum?:number;
  maximum?:number;
  offsetPixels?:number;
}
export function waveformBars(ctx:CanvasRenderingContext2D|OffscreenCanvasRenderingContext2D,
  peaks:Uint8Array,options:WaveformBars):void;
export interface WaveformKey {id:string;sha256?:string}
export class WaveformCache {
  constructor(options?:{bytes?:number;capacity?:number});
  readonly bytes:number;
  readonly size:number;
  readonly captured:number;
  hasPCM(row:WaveformKey):boolean;
  get(row:WaveformKey,preview?:readonly [digestPrefix:string,base64:string]):Uint8Array|undefined;
  capture(row:WaveformKey,buffer:WaveformSource,size?:number):Uint8Array;
  clear():void;
}
