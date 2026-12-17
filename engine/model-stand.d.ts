import type {Object3D,Mesh,Group,InstancedMesh,Material} from 'three';
export type StandPlacement={x:number;y:number;z:number;height:number;yaw?:number};
export type StandBounds=readonly [readonly [number,number,number],readonly [number,number,number]];
export type ModelStand={group:Group;parts:InstancedMesh[];dispose():void};
/** References existing materials and buffers. Release the stand before releasing its source. */
export function modelStand(root:Object3D,bounds:StandBounds,placements:StandPlacement[],material?:(part:Mesh)=>Material|Material[]|null):ModelStand;
