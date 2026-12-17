import type {Mixer} from './audio.js';

export interface ClipOptions {
  /** Wall-clock stop timer in seconds, up to 18. */
  seconds?:number;
  /** Requested capture rate. Maximum and default 30. Does not limit Stage rendering. */
  fps?:number;
  /** Encoded chunks held by the application. Maximum and default 20 MiB. */
  maxBytes?:number;
  /** Encoder hint, default 5 Mbit/s, maximum 8 Mbit/s. */
  videoBitsPerSecond?:number;
}
export interface ClipSupport {
  supported:boolean;
  /** Selected silent video MIME type, or the empty string. */
  video:string;
  /** Selected video + audio MIME type, or the empty string. */
  audio:string;
}
export interface ClipResult {
  blob:Blob;
  mimeType:string;
  extension:'mp4'|'webm';
  bytes:number;
  width:number;
  height:number;
  audio:boolean;
  /** Wall-clock time from start to stop request, not encoded duration. */
  duration:number;
}
/** Feature detection only. Never creates a stream. */
export function clipSupport(canvas:HTMLCanvasElement):ClipSupport;
export class CanvasClip {
  constructor(canvas:HTMLCanvasElement,options?:ClipOptions);
  readonly state:'idle'|'recording'|'stopping';
  readonly bytes:number;
  readonly options:Readonly<Required<ClipOptions>>;
  /** Call directly in a trusted UI event. One recording or pending stop per canvas.
   * Resolves to null on cancellation or page hiding. */
  start(event:Event,mixer?:Mixer):Promise<ClipResult|null>;
  /** Flush remaining encoder chunks. The result arrives via the start promise. */
  stop():boolean;
  /** End tracks and discard chunks immediately. Await the start promise before reuse. */
  cancel():boolean;
  dispose():void;
}
