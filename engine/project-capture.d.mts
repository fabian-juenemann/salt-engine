export type CaptureJSON = string | number | boolean | null | CaptureJSON[] | {[key:string]:CaptureJSON};
export interface CaptureFocus {x:number;y:number}
export type CaptureRenderer = 'software' | 'cpu' | 'hardware';
export type CaptureFormat = 'jpeg' | 'png';

export interface CaptureOptions {
  /** Direct subdirectory name. The entry is page/index.html in the build. */
  page:string;
  /** Requested simulation time in seconds. Defaults to zero. */
  at?:number;
  /** Object or event ID. The kit applies this action after seek and before frame. */
  trigger?:string;
  /** Seconds of simulated time to advance after triggering, from 0 to 10. */
  after?:number;
  /** Defaults to 800 by 450. Each dimension is bounded by 2048 and the image by 2073600 pixels. */
  width?:number;
  height?:number;
  /** Default JPEG at quality 85. */
  mode?:CaptureFormat;
  /** Normalized viewport coordinates from the top left. */
  focus?:CaptureFocus | readonly [number,number];
  signal?:AbortSignal;
  /** Overall time limit in milliseconds, default 15000. */
  timeout?:number;
  /** Host selection. Software uses SwiftShader and cpu disables WebGL. */
  renderer?:CaptureRenderer;
  /** Trusted host setting only. Never take this from a scene or tool input. */
  executablePath?:string;
}

type Awaitable<T> = T | PromiseLike<T>;
/** A kit may expose these methods on window.saltKit before document load. */
export interface CaptureHooks {
  ready?:PromiseLike<unknown> | (()=>Awaitable<unknown>);
  seek?:(seconds:number)=>Awaitable<unknown>;
  /** Throw, return false or {ok:false} if the action is unavailable. */
  trigger?:(id:string,after:number)=>Awaitable<CaptureJSON | void>;
  frame?:()=>Awaitable<unknown>;
  report?:()=>Awaitable<CaptureJSON>;
  hit?:(x:number,y:number)=>Awaitable<CaptureJSON>;
}

export interface CaptureReport {
  page:string;
  width:number;
  height:number;
  /** Requested time. A kit can expose the actual time in scene. */
  at:number;
  trigger?:string;
  after?:number;
  /** Compact return value from a requested trigger. */
  interaction?:CaptureJSON;
  mode:CaptureFormat;
  renderer:CaptureRenderer;
  focus?:CaptureFocus;
  scene:CaptureJSON;
  hit:CaptureJSON;
  /** Successfully invoked hooks in execution order. */
  hooks:Array<keyof CaptureHooks>;
  diagnostics:Array<{kind:string;message:string;count:number}>;
  /** File requests and body bytes scheduled for delivery by the temporary server. */
  network:{requests:number;bytes:number};
}

export interface ProjectCapture {
  image:Uint8Array;
  mimeType:'image/jpeg' | 'image/png';
  report:CaptureReport;
}

export class CaptureError extends Error {
  constructor(code:string,message:string,path?:string);
  readonly code:string;
  /** Optional input field pointer. */
  readonly path:string;
}

/** Reject an invalid action or delay with a CaptureError before building. */
export function checkCaptureAction(trigger?:string,after?:number):void;

/** Node only. The host supplies a private, trusted, immutable standalone build. */
export function captureBuild(dir:string,options:CaptureOptions):Promise<ProjectCapture>;
