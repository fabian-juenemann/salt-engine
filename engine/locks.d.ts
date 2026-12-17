import {Mesh} from 'three';
import type {Box3,BufferGeometry,Data3DTexture,InstancedBufferGeometry,IUniform,ShaderMaterial,Vector3} from 'three';
import type {PortraitLight} from './dermis.js';
import type {SunCache} from './sun.js';

type Triple=readonly [number,number,number];
export interface CubicLockOptions {
  count:number;
  /** Even, 4 to 64. Maximum count times segments is 1048576. */
  segments?:number;
  msaa?:boolean;
  /** Packing centre, density cube minimum, rotation pivot and guard planes are always in metres. */
  origin?:Triple;
  minimum?:Triple;
  pivot?:Triple;
  guard?:readonly [y:number,z:number];
  /** Only append and gentle inputs use millimetres. */
  millimetres?:boolean;
  sweep?:IUniform<Vector3>;
  dark?:Triple;
  lightest?:Triple;
}
export interface StrandOptions {
  width:number;
  wave?:number;
  /** Wave phase advance in radians from root to tip. */
  turn?:number;
  tone?:number;
  phase?:number;
  edge?:number;
  fine?:boolean;
  variation?:number;
  inset?:number;
  /** Samples in the rest-density bake. */
  steps?:number;
  /** Override automatic half-resolution strip selection. */
  gentle?:boolean;
}
export class CubicLocks extends Mesh<InstancedBufferGeometry,ShaderMaterial> {
  constructor(light:Pick<PortraitLight,'uniforms'>,options:CubicLockOptions);
  readonly capacity:number;
  readonly strandCount:number;
  readonly bounds:Box3;
  readonly reach:number;
  readonly volume:Data3DTexture;
  readonly packed:boolean;
  gentle(a:Vector3,b:Vector3,c:Vector3,wave:number,turn:number):boolean;
  /** All three control handles are offsets from root. Normal must be unit length. */
  append(root:Vector3,a:Vector3,b:Vector3,c:Vector3,normal:Vector3,options:StrandOptions):this;
  /** One-way finalization. Padding in metres. */
  commit(options?:{padding?:number}):this;
  contact(geometry:BufferGeometry,accept?:(vertex:number)=>boolean):this;
  dispose():void;
}
export interface LockSample {
  readonly x:number; readonly y:number; readonly z:number;
  readonly ax:number; readonly ay:number; readonly az:number;
  readonly phase:number; readonly turn:number; readonly tone:number;
}
export function lockField(scale:number,salt:number):(root:Vector3,x:number,y:number)=>LockSample;
export function strandRandom(seed?:number):()=>number;
/** Patch the receiving material once. The result switches only the bound volume and its minimum. */
export function lockShadows(material:ShaderMaterial,cache:SunCache,locks:CubicLocks,options?:{minY?:number}):
  (replacement:CubicLocks)=>void;
