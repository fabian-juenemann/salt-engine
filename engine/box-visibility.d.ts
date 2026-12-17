import type {Box3,BufferGeometry,Camera,Object3D} from 'three';
export interface PivotBoxOptions {
  minY:number;maxY:number;extraX?:number;extraZ?:number;stretch?:number;pad?:number;
}
export function pivotBounds(geometry:BufferGeometry,options:PivotBoxOptions):Box3[];
export class BoxVisibility {
  constructor(group:Object3D,measure?:(node:Object3D)=>Box3|readonly Box3[]);
  readonly visible:number;
  rebuild():this;
  update(camera?:Camera|null):number;
  restore():number;
  dispose():void;
}
