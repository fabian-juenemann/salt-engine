import type {Texture,WebGLRenderer} from 'three';
import type {AssetPool} from './lifetime.js';
export function mipBytes(width:number,height:number):number;
/** Check once whether the native bitmap decoder honours vertical flipping. */
export function probeBitmapFlipY():Promise<boolean>;
/** Temporarily decode HTML images for an upload. Returns false if a direct upload is needed or the request is stale. */
export function uploadViaImageBitmap(stage:{renderer:WebGLRenderer;disposed:boolean;lost:boolean},texture:Texture,
 options?:{
   /** Set only after verifying that the browser honours imageOrientation. */
   allowFlipY?:boolean;
   /** Checked before decoding and before transferring the pixels. */
   cancelled?:()=>boolean;
   /** Interrupt a pending decode and release temporary bitmaps as they arrive. */
   signal?:AbortSignal;
 }):Promise<boolean>;
export interface ImageView {
 width:number;
 height?:number;
 srgb?:boolean;
 /** Use a single 8-bit red channel for linear masks. Ignored for sRGB images. The budget counts GPU mip levels. */
 redOnly?:boolean;
 /** Store red and green at 8 bits per channel on the GPU. Ignored for sRGB images and redOnly views. */
 rgOnly?:boolean;
 /** Keep compressed bytes fetched for this preview until release, subject to the source budget. */
 retainSource?:boolean;
 wrapX?:boolean;
 wrapY?:boolean;
 /** Cancel this lease during loading. Call release() after a successful load. */
 signal?:AbortSignal;
}
export class ImageBank{
 constructor(options?:{bytes?:number,idleBytes?:number,base?:string|URL,
  /** Separate limit for compressed preview sources. Defaults to 2 MiB. Zero disables retention. */
  sourceBytes?:number;
  /** Reusable dedicated bitmap workers. Disabled by default. */
  workers?:0|1|2;
  /** Read before starting a load, clamped to 1..3. Enables queueing without workers too. */
  parallel?:()=>number;
  /** Worker deadline in milliseconds. Defaults to 12000. */
  timeoutMs?:number;
  /** Main-thread decoder. Acts as fallback if workers are enabled. */
  decodeImage?:(blob:Blob,width:number,height:number,signal:AbortSignal)=>Promise<ImageBitmap|HTMLCanvasElement>});
 readonly pool:AssetPool;
 /** Compressed sources held by active preview leases, separate from the texture budget. */
 readonly retainedSourceBytes:number;
 acquire(file:string|URL,view:ImageView):{
   readonly loaded:boolean;readonly value?:Texture;readonly ready:Promise<Texture>;
   /** End this preview's source retention while keeping its texture. */
   releaseSource?():void;
   release():void;
 };
 decodeReport():{active:number;waiting:number;workers:number;completed:number;fallbacks:number;failures:number}|null;
 report():ReturnType<AssetPool['report']>;
 dispose():void;
}
