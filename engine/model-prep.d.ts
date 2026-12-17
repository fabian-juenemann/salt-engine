import type {Object3D} from 'three';
import type {ModelAsset} from './models.js';
export interface ModelResizeReport{
  /** Number of distinct replaced bitmaps. */
  resized:number;
  /** Estimated reduction across unique Sources, including generated mips. */
  savedImageBytes:number;
}
/** For an exclusively owned, fresh model before its first upload. Keeps completed resizes if aborted. */
export function reduceModelImages(model:ModelAsset,maxEdge:number,options?:{
  signal?:AbortSignal;
}):Promise<ModelResizeReport>;
type Triple=readonly [number,number,number];
/** Position by a local upright bounding box. Does not instantiate or take ownership. */
export function groundModel<T extends Object3D>(root:T,bounds:readonly [Triple,Triple],
  at:Triple,height:number,yaw?:number):T;
