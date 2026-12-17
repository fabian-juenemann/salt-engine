import type {InstancedMesh,Matrix4,Object3D,Quaternion,Vector3,Vector4} from 'three';
import type {VehiclePose,VehicleWheel} from './vehicle.js';

/** Stable ID, filtered spoke fraction and brake amount encoded in one float32. */
export function packWheelSignal(id:number,brake:number,speed:number,radius:number,spokes:number,dt:number):number;
export const trafficRigGLSL:string;
export const wheelRigGLSL:string;
export interface WheelSkinOptions {
  track:number; wheelbase:number; radius:number; front?:number;
  minDepth?:number; freeDepth?:number; load?:number; camber?:number;
}
export class WheelSkin {
  constructor(options:WheelSkinOptions);
  readonly matrices:Matrix4[];
  readonly spin:Vector4[];
  readonly road:Vector4[];
  readonly dirt:number;
  readonly grounded:number;
  /** Pass null to skip hidden geometry while still tracking water and dirt. */
  update(pose:VehiclePose,world:Matrix4|null,wet?:number,rain?:number,time?:number):this;
}
/** Position a unit link along local Y, from a to b. Zero separation collapses it at a. */
export function linkMatrix(matrix:Matrix4,a:Vector3,b:Vector3,radius:number):Matrix4;
export interface LinkAnchor {a:Vector3;b:Vector3;r:number}
export interface LinkWheel {
  pivot:Object3D; scale:Vector3; origin:Vector3; anchors?:readonly LinkAnchor[];
}
export interface WheelLinkOptions {
  tyres:InstancedMesh; brakes:InstancedMesh; rods?:InstancedMesh;
  wheels:readonly LinkWheel[]; radius:number;
  camber?:readonly [front:number,rear:number]; rate?:number;
}
export interface WheelLinkPose {
  steer?:number; distance?:number;
  wheels?:ReadonlyArray<Partial<Pick<VehicleWheel,'x'|'y'|'z'|'steer'|'compression'|'spin'>>>;
}
export class WheelLinks {
  constructor(options:WheelLinkOptions);
  readonly tyres:InstancedMesh; readonly brakes:InstancedMesh; readonly rods?:InstancedMesh;
  readonly wheels:readonly LinkWheel[];
  sync(pose:WheelLinkPose,inverse:Quaternion,origin:Vector3):void;
}
export interface WheelFinishPose {
  speed?:number; brake?:number;
  wheels?:ReadonlyArray<Partial<Pick<VehicleWheel,'wetness'|'omega'|'abs'|'traction'>>>;
}
export interface WheelFinish {
  heat:number; wet:number; motion:number; warning:boolean;
}
export function wheelFinish<T extends object>(out:T,pose:WheelFinishPose,radius:number,dt:number):T & WheelFinish;
