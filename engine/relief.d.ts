import type {BufferAttribute,BufferGeometry} from 'three';
export interface ReliefOptions {
  passes?:number;
  blend?:number;
  gain?:number;
  remap?:Uint16Array | Uint32Array;
}
/** RGB encodes the smooth object normal. Byte 128 marks a flat neighbourhood. */
export function surfaceRelief(geometry:BufferGeometry,options?:ReliefOptions):BufferAttribute;
