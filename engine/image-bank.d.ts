import type {Texture} from 'three';
import type {AssetPool} from './lifetime.js';
export function mipBytes(width:number,height:number):number;
export interface ImageView {
 width:number;
 height?:number;
 srgb?:boolean;
 wrapX?:boolean;
 wrapY?:boolean;
 /** Cancel this lease during loading. Call release() after a successful load. */
 signal?:AbortSignal;
}
export class ImageBank{
 constructor(options?:{bytes?:number,idleBytes?:number,base?:string|URL,
  /** Reusable dedicated bitmap workers. Disabled by default. */
  workers?:0|1|2;
  /** Read before starting a load, clamped to 1..3. Enables queueing without workers too. */
  parallel?:()=>number;
  /** Worker deadline in milliseconds. Defaults to 12000. */
  timeoutMs?:number;
  /** Main-thread decoder. Acts as fallback if workers are enabled. */
  decodeImage?:(blob:Blob,width:number,height:number,signal:AbortSignal)=>Promise<ImageBitmap|HTMLCanvasElement>});
 readonly pool:AssetPool;
 acquire(file:string|URL,view:ImageView):{readonly loaded:boolean;readonly value?:Texture;readonly ready:Promise<Texture>;release():void};
 decodeReport():{active:number;waiting:number;workers:number;completed:number;fallbacks:number;failures:number}|null;
 report():ReturnType<AssetPool['report']>;
 dispose():void;
}
