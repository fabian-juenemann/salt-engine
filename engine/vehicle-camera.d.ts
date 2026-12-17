import type {Object3D,PerspectiveCamera,Vector3} from 'three';
import type {GroundReceiver} from './vehicle-ground.js';
import type {VehiclePose} from './vehicle.js';
export type VehicleView='chase'|'cockpit'|'nose';
export interface VehicleMounts {
  root?:Object3D;cockpit?:Object3D;setCockpit?(inside:boolean):void;
}
export interface CameraRoute {
  project(x:number,z:number,out:object):{x:number;z:number;tx:number;tz:number;u:number};
}
export interface VehicleCameraOptions {
  model?:VehicleMounts|null;ground?:GroundReceiver|null;route?:CameraRoute|null;
  /** Distances in metres from the route centre. A finite wall requires a route. */
  halfWidth?:number;wall?:number;
  view?:VehicleView;cg?:number;follow?:number;eye?:number;aim?:number;
  fov?:number;cockpitFov?:number;shake?:number;noseHeight?:number;noseReach?:number;
  reducedMotion?:boolean;
}
export type VehicleCameraPose=Pick<VehiclePose,'x'|'y'|'z'|'yaw'>&
  Partial<Pick<VehiclePose,'speed'|'roll'|'time'|'yawRate'|'cornering'>>;
export interface VehicleCameraFrame {
  time?:number;impact?:number;
  /** Previously sampled lateral distance in metres. Avoids a second route lookup. */
  offset?:number;cut?:boolean;
}
export class VehicleCamera {
  constructor(camera:PerspectiveCamera,options?:VehicleCameraOptions);
  readonly camera:PerspectiveCamera;readonly model:VehicleMounts|null;
  readonly view:VehicleView;readonly reduced:boolean;
  readonly target:Vector3;
  mode:VehicleView;nextCut:boolean;
  cycle():VehicleView;
  /** Refresh lens and world matrices after a custom view. */
  finish(fov:number,near?:number):void;
  /** Returns true on a snap, teleport or view change. */
  update(pose:VehicleCameraPose,seconds:number,frame?:VehicleCameraFrame):boolean;
}
