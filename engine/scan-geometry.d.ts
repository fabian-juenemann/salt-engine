import type {BufferGeometry,IUniform,Points,ShaderMaterial} from 'three';
import type {ReliefOptions} from './relief.js';

export interface ScanOptions{
  /** Strength per original vertex, in [0,1]. Omitting a mask leaves positions untouched. */
  mask?:(x:number,y:number,z:number,index:number)=>number;
  passes?:number;
  strength?:number;
  maxStep?:number;
  relief?:false|Omit<ReliefOptions,'remap'>;
}
export interface ScanGeometry{
  geometry:BufferGeometry;
  /** Welded object-space positions, before UV duplication. */
  positions:Float32Array;
}
export function decodeScan(buffer:ArrayBuffer|ArrayBufferView,options?:ScanOptions):ScanGeometry;
export function decodeScanGzip(stream:ReadableStream<Uint8Array>,options?:ScanOptions):Promise<ScanGeometry>;
export const scanGradientGLSL:string;
export function scanPoints(positions:Float32Array,options?:{
  axis?:readonly [number,number,number];plane?:IUniform<number>;power?:IUniform<number>;scale?:IUniform<number>;
}):Points<BufferGeometry,ShaderMaterial>&{dispose():void};
