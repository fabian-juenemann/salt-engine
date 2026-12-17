import type {BufferAttribute,BufferGeometry,DataTexture,Material,Mesh,Object3D,Quaternion,ShaderMaterial,Vector2,Vector3,Vector4} from 'three';
import type {VehiclePose,VehicleWheel} from './vehicle.js';
import type {RoadSample} from './road-surface.js';
/** A RoadSurface, TerrainScars, or a sampler returning or filling at least the height. */
export type GroundProbe=(x:number,z:number,out:RoadSample)=>{height:number;material?:string;water?:number}|void;
export type GroundReceiver=(GroundProbe|{sample:GroundProbe}) & {
  readonly revision?:number;
  readonly dirty?:{minX:number;maxX:number;minZ:number;maxZ:number}|null;
};
export interface HorizonOptions {
  ranges?:readonly number[]; directions?:number; budget?:number; threshold?:number;
}
export class TerrainHorizon {
  constructor(ground:GroundReceiver,options?:HorizonOptions);
  readonly texture:DataTexture; readonly data:Uint8Array;
  readonly directions:number; readonly budget:number;
  readonly samples:number; readonly uploads:number; readonly remaining:number;
  /** True when sampling ran. Check uploads for changes to the quantized texture. */
  update(x:number,y:number,z:number):boolean;
  dispose():void;
}
/** Defines vec3 saltTerrainHorizon(sampler2D, vec3 ray, float spread, vec3 sky, vec3 ground, vec3 zenith, vec3 air). */
export const terrainHorizonGLSL:string;
export class RollingGround {
  /** Owns the geometry and borrows material. Attach mesh to a world-aligned parent. */
  constructor(ground:GroundReceiver|null|undefined,material:Material,options?:{radius?:number;resolution?:number});
  readonly mesh:Mesh; readonly step:number; readonly radius:number;
  readonly samples:number; readonly uploads:number; readonly pendingRows:number;
  /** World XZ, with an optional plane height only for an absent ground sampler. */
  move(x:number,z:number,y?:number):void;
  dispose():void;
}
export interface ProjectionAxles {
  track:number; wheelbase:number; radius:number; front?:number;
}
export interface ProjectionOptions extends ProjectionAxles {
  load?:number; reach?:number; height?:number;
}
export interface ProjectionPanels {
  bottom?:number; top?:number; endZ?:number; sideX?:number; sideZ?:number;
}
export class VehicleProjection {
  constructor(options:ProjectionOptions);
  readonly frame:Vector4; readonly level:number; readonly grade:Vector2;
  readonly cast:Vector4; readonly contact:Vector3[];
  readonly inset:Vector4; readonly anchor:Vector4;
  reshape(source:BufferGeometry,current:BufferGeometry,panels?:ProjectionPanels):void;
  update(pose:Pick<VehiclePose,'x'|'z'|'yaw'|'wheels'>,sun:Vector3,night?:number,castPower?:number):void;
}
export type ShadowPatch=readonly [x:number,z:number,halfWidth:number,halfLength:number,height:number,opacity:number];
export interface WheelShadowOptions {
  patches?:readonly ShadowPatch[];
  halfWidths?:readonly [front:number,rear:number];
  lift?:number;
}
export interface WheelShadowPose {
  yaw?:number;
  wheels?:ReadonlyArray<Partial<Pick<VehicleWheel,'height'|'grounded'|'y'>>>;
}
export class WheelShadow {
  constructor(root:Object3D,config:ProjectionAxles & {cg:number},sun:Vector3,options?:WheelShadowOptions);
  readonly mesh:Mesh<BufferGeometry,ShaderMaterial>;
  readonly positions:BufferAttribute;
  /** Call after moving the parent to the centre of gravity. inv is the optional inverse rotation. */
  sync(pose:WheelShadowPose,inv?:Quaternion,shade?:number):void;
  dispose():void;
}
