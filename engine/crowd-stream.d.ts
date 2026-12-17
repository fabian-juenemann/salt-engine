import type {BufferAttribute,Camera,InstancedBufferAttribute,Vector3} from 'three';
import type {View} from './visibility.js';

export function uploadInstances(attribute:BufferAttribute,count:number,start?:number):void;
export interface InstanceSelection {
  readonly capacity:number;
  reset():void;
  push(id:number):void;
  commit():number;
}
export function compactInstances(attributes:Iterable<InstancedBufferAttribute>,options?:{stable?:boolean}):InstanceSelection;
export type ColumnFormat='f32'|'unorm8'|'snorm16';
export function instanceColumns<K extends string>(capacity:number,layout:Record<K,ColumnFormat>,options?:{track?:readonly K[]}):Record<K,InstancedBufferAttribute>;
export function flushInstances(attribute:BufferAttribute,count:number):void;
export function putRaw4(attribute:BufferAttribute,row:number,x:number,y:number,z:number,w:number):void;
export function copyRaw4(dst:BufferAttribute,row:number,src:BufferAttribute,from:number):void;
export function packSigned4(attribute:BufferAttribute,row:number,x:number,y:number,z:number,w:number):void;

export interface CrowdPoint {x:number; z:number; y?:number; layer?:number; blend?:number}
export interface CrowdSample extends CrowdPoint {y:number; layer:number; blend:number}
export class CrowdView<T extends CrowdPoint=CrowdPoint> {
  constructor(options?:{range?:number;radius?:number;center?:number;depthCenter?:number;focal?:number;band?:number});
  readonly view:View;
  readonly eye:Vector3;
  readonly timeChanged:boolean;
  readonly active:readonly (T&CrowdSample)[];
  invalidate():void;
  begin(camera:Camera,time:number,state?:unknown,height?:(x:number,z:number)=>number):boolean;
  track(row:T,transition:number,base?:number):row is T&CrowdSample;
  nearest(x:number,z:number,range?:number):T&CrowdSample|null;
}
export interface CrowdBudget {
  reset():void;
  reserve(level:number,extra?:number):void;
  blend(level:number,fade:number):number;
  readonly remaining:number;
}
export function crowdBudget(levels:readonly {triangles:number}[],triangles:number):CrowdBudget;
export const crowdTransformGLSL:string;
export const crowdMaskGLSL:string;
