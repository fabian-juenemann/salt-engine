import type {Camera,Mesh,MeshBasicMaterial,PerspectiveCamera,Quaternion,SphereGeometry,Texture,Vector3Like} from 'three';

/** Aim in a shared world frame. Inputs are never retained. Roll is in radians. */
export function aimBetween<C extends Camera>(camera:C,target:Vector3Like,fromUp:Vector3Like,
  toUp:Vector3Like,weight:number,roll?:number):C;

export interface PanoramaOptions {
  /** Initial Euler angles in radians, applied in YXZ order. */
  pitch?:number;
  yaw?:number;
  roll?:number;
  /** Horizontal segments, 3 to 512. Default 72. */
  segments?:number;
  /** Vertical segments, 2 to 256. Default 48. */
  rows?:number;
}

/** Add root to an untransformed scene. The caller owns the equirectangular map. */
export class Panorama {
  constructor(map:Texture,options?:PanoramaOptions);
  readonly root:Mesh<SphereGeometry,MeshBasicMaterial>;
  readonly disposed:boolean;
  /** Linear gain. Zero hides the mesh. Optional world-frame rotation after the yaw offset. */
  set(gain:number,turn?:number,frame?:Quaternion|null):this;
  /** Call after positioning the camera and choosing its near and far planes. */
  update(camera:PerspectiveCamera):this;
  dispose():void;
}
