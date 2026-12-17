import type {Bone,BufferAttribute,Camera,InterleavedBufferAttribute,Object3D,PerspectiveCamera,Skeleton,Texture,Vector3} from 'three';
import type {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';

export interface RigMeshJSON {
  extras?:{targetNames?:string[]};
  primitives:Array<{targets?:Array<{POSITION?:number}>}>;
  weights?:number[];
}
export function retainRigMorphs(mesh:RigMeshJSON,names:readonly string[]):boolean;
export function configureRigBake(loader:GLTFLoader,options?:{morphs?:readonly string[];baseOnly?:boolean}):GLTFLoader;
export function takeRigMaps(root:Object3D,into?:Set<Texture>):Set<Texture>;
export function resizeRigMap(map:Texture|null,limit?:number,signal?:AbortSignal):Promise<boolean>;
export function rigBakePause(signal?:AbortSignal,budgetMs?:number):()=>Promise<void>;
export function saveRig(root:Object3D,skin:Skeleton):()=>void;
type MorphAttribute=BufferAttribute|InterleavedBufferAttribute;
export function packRigMorph(vertices:ArrayLike<number>,source:MorphAttribute|((id:number)=>MorphAttribute),
  options?:{range?:number;count?:number;offsets?:Iterable<number>}):BufferAttribute;
export interface ProjectedJoint {
  readonly bone:Bone; readonly parent?:ProjectedJoint;
  readonly x:number; readonly y:number; readonly changed:boolean;
}
export function rigProjection(root:Object3D):{
  readonly nodes:readonly ProjectedJoint[];
  update(camera:Camera,width:number,height:number):number;
};
export class RigView {
  constructor(camera:PerspectiveCamera,options?:{speed?:number;turnResponse?:number;floor?:number});
  readonly camera:PerspectiveCamera;
  speed:number; turnResponse:number; floor:number; readonly height:number; readonly heading:number;
  fov:number; response:number; center:number; span:number; depth:number;
  yaw:number; pitch:number; bank:number; ignoreBank:boolean; ignoreDepth:boolean;
  destination:number; anchor:number;
  follow(dt:number,subject:{x:number;z:number}):number;
  gaze(x:number,y:number):Vector3;
}
export const pigmentGLSL:string;
