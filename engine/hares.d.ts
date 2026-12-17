import type {Camera,Group,Object3D,ShaderMaterial,Vector3} from 'three';

export interface HareShadow {
  cast(root:Object3D,enabled?:boolean):unknown;
}
export interface HareOptions {
  lighting:{
    surface(options?:object):ShaderMaterial;
    shadow?:HareShadow|null;
  };
  shadow?:HareShadow|null;
  ground?:(x:number,z:number)=>number;
  obstacles?:readonly {x:number;z:number;radius:number}[];
  seed?:number;
  onLand?:(event:{index:number;x:number;z:number;yaw:number})=>void;
}
export interface HareFrame {
  camera?:Camera;
  weather?:{rain?:number;wind?:number;wet?:number;snow?:number;cover?:number};
  ground?:(x:number,z:number)=>number;
  disturbance?:Vector3|null;
  /** Height of the drawing buffer in pixels. */
  height?:number;
}
export type HareState='graze'|'watch'|'prepare'|'hop'|'settle';
export interface HareReport {
  count:number;
  bodyTriangles:number;
  guardHairs:number;
  sharedGeometryBytes:number;
  agents:{
    x:number;y:number;z:number;yaw:number;air:number;
    state:HareState;phase:number;graze:number;alert:number;
    jumps:number;fur:boolean;visibleHairs:number;ears:[number,number];
  }[];
}
export class Hares {
  constructor(options:HareOptions);
  readonly group:Group;
  /** Live framing point of the first hare in metres. */
  readonly target:Vector3;
  readonly disposed:boolean;
  update(dt:number,frame?:HareFrame):this;
  report():HareReport;
  dispose():void;
}
