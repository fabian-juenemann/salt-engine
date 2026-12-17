import type {Bone,SkinnedMesh,Vector2,Vector3} from 'three';
import type {Fibres,FibreOptions} from './fibres.js';
import type {PortraitLight} from './dermis.js';

export interface FibreSample {
  /** Reused scratch values in the mesh's local bind frame. Do not retain or modify. */
  readonly position:Vector3;
  readonly normal:Vector3;
  readonly uv:Vector2;
}
export interface FibreGuide extends FibreSample {
  /** Position relative to the root is t * guide + t^2 * bow before curl. */
  readonly guide:Vector3;
  readonly bow:Vector3;
  width:number;
  inset:number;
  curl:number;
  turn:number;
  tone:number;
  spread:number;
  separation:number;
}
export interface BoundFibreOptions extends Omit<FibreOptions,'count'> {
  guides:number;
  followers?:number;
  /** Enables CPU tracking of local position or blend shape changes. */
  dynamic?:boolean;
  /** Use standard alpha blending. Recommended when compositing over a transparent canvas. */
  blend?:boolean;
  /** Wind the curl around the growth axis of the strand. */
  coil?:boolean;
  seed?:number;
  padding?:number;
  /** Scalar coverage from zero to one. Sampled at vertices, triangle centres and proposed roots. */
  mask(sample:FibreSample):number;
  /** Write the guide and curve parameters into the supplied record. */
  style(sample:FibreGuide,random:()=>number):void;
}
export interface FibreLight {
  uniforms:Pick<PortraitLight['uniforms'],'mainDir'|'edgeDir'|'mainLux'|'edgeLux'|'skyLux'|'groundLux'>;
}
export class BoundFibres {
  constructor(body:SkinnedMesh,bone:Bone,light:FibreLight,options:BoundFibreOptions);
  readonly mesh:Fibres;
  readonly guides:number;
  readonly count:number;
  /** Geometry buffers and optional typed surface tracking data, in bytes. */
  readonly bufferBytes:number;
  readonly disposed:boolean;
  /** Normalized drawing fraction. Follower layers are removed before guide curves. */
  detail:number;
  /** Returns true when dynamic roots have moved. Call after applying the pose. */
  follow():boolean;
  dispose():void;
}
