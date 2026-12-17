import type {RayChart} from './ray-mask.js';
export interface RayMaskLimit {maxBytes?:number}
export function encodeRayMask(chart:RayChart,options?:RayMaskLimit):Uint8Array;
export function decodeRayMask(source:Uint8Array|ArrayBuffer,options?:RayMaskLimit):RayChart;
