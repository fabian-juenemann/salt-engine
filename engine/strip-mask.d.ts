import type {DataTexture,WebGLRenderer} from 'three';

export interface StripMaskOptions {
  width:number;
  height:number;
  /** Device MAX_TEXTURE_SIZE. Each axis is clamped separately. Default 2048. */
  maxTexture?:number;
  channels?:1|2|4;
  /** Chart extents. Default to the allocated width and height in texels. */
  spanX?:number;
  spanY?:number;
  wrapY?:boolean;
  mipmaps?:boolean;
  /** Opt into at most four rectangular uploads via flush(renderer). */
  partial?:boolean;
  name?:string;
}
/** A strength in [0,1] or a function returning a byte for each covered sample. */
export type StripInk=number|((coverage:number,along:number)=>number);

export class StripMask {
  constructor(options:StripMaskOptions);
  readonly texture:DataTexture;
  readonly data:Uint8Array;
  readonly width:number;
  readonly height:number;
  readonly channels:1|2|4;
  readonly wrapY:boolean;
  readonly disposed:boolean;
  /** A line from (x,y) to (x+dx,y+dy) with round ends. */
  capsule(x:number,y:number,dx:number,dy:number,radius:number,ink?:StripInk,minLengthSquared?:number):void;
  ellipse(x:number,y:number,rx:number,ry:number,ink?:StripInk):void;
  /** A narrow impression covering up to three by three texels. */
  dab(x:number,y:number,strength?:number):void;
  /** Submit any pending partial rectangles, returning their total byte count. */
  flush(renderer:Pick<WebGLRenderer,'copyTextureToTexture'>):number;
  /** Request a full upload after editing data directly or restoring a context. */
  invalidate():void;
  /** Clear all channels, or only the specified zero-based channel. */
  clear(channel?:number):void;
  dispose():void;
}
