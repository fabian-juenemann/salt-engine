import type {Box3,Mesh,Object3D} from 'three';

export interface MotionOptions {
  /** Number of tracked meshes and volumes combined. Integer from 1 to 32. Default 12. */
  capacity?:number;
}

export interface TrackOptions {
  /** Reject history on this mesh. Required and selected automatically for skins, morphs and instances. */
  reactive?:boolean;
}

/** Optional motion data for a single LensPass. The caller owns its lifetime. */
export class ObjectMotion {
  constructor(options?:MotionOptions);
  readonly capacity:number;
  readonly size:number;
  /** Estimated image storage for both masks, excluding alignment and driver allocations. */
  readonly bytes:number;
  /** Number of visible registrations submitted for the last mask. */
  readonly draws:number;
  readonly disposed:boolean;
  /** Borrow an opaque depth-writing mesh. Its world transform includes the parent hierarchy. */
  track(mesh:Mesh,options?:TrackOptions):this;
  /** Reject history for all visible surfaces inside a copied box in the anchor's local space. */
  cover(anchor:Object3D,box:Box3):this;
  remove(source:Object3D):boolean;
  clear():this;
  /** Clear poses and temporal color history. Use LensPass.cut() for a hard cut. */
  reset():this;
  /** Materials that warmup() should compile for the motion mask pass. */
  readonly _warmupMaterials:readonly import('three').ShaderMaterial[];
  /** Release the tracking targets and markers. Tracked objects remain owned by the caller. */
  dispose():void;
}
