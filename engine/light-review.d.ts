/** Top-left origin in normalized screen coordinates, then width and height. */
export type LightRect=readonly [number,number,number,number];
export interface LightRegion {
  samples:number;mean:number;p05:number;p10:number;p50:number;p90:number;
  p95:number;p99:number;black:number;white:number;linearMean:number;saturation:number;
}
export interface LightMetrics {
  frame:LightRegion;subject:LightRegion|null;roi:LightRegion|null;background:LightRegion|null;contrastEV:number|null;
}
export interface LightReviewOptions {subject?:LightRect|null;roi?:LightRect|null;exclude?:readonly LightRect[];stride?:number}
export function analyzeLightFrame(rgba:Uint8Array|Uint8ClampedArray,width:number,height:number,options?:LightReviewOptions):LightMetrics;
