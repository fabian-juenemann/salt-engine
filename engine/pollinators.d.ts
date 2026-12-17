import type {Camera,ColorRepresentation,Group,InstancedBufferGeometry,Mesh,ShaderMaterial,Vector3} from 'three';
import type {Lighting} from './lighting.js';

export type PollinatorVisitor='bee'|'butterfly';
export type PollinatorSpecies=PollinatorVisitor|'firefly';
export type PollinatorState='fly'|'approach'|'feed'|'evade'|'return'|'hidden'|'glow';
export type PollinatorFlowerKind=PollinatorVisitor|'both'|'daisy'|'bellflower';
export interface PollinatorFlower {
  /** Live contact point, at the top of the blossom in metres. */
  position:Vector3;
  /** Upward surface direction. Defaults to +Y. */
  normal?:Vector3;
  /** Default 'both'. 'daisy' selects bees, 'bellflower' selects butterflies. */
  kind?:PollinatorFlowerKind;
  radius?:number;
  color?:ColorRepresentation;
  active?:boolean;
}
export interface PollinatorAgent {
  readonly id:number;
  readonly species:PollinatorSpecies;
  readonly position:Vector3;
  readonly velocity:Vector3;
  readonly normal:Vector3;
  readonly state:PollinatorState;
  /** Reserved flower index or -1. Includes approach and flight to the target. */
  readonly flower:number;
  readonly visits:number;
  readonly scale:number;
  readonly angle:number;
  readonly glow:number;
  readonly visible:boolean;
  readonly near:boolean;
  readonly pixels:number;
}
export interface PollinatorFrame {
  camera?:Camera;
  weather?:{
    day?:number;
    rain?:number;
    snow?:number;
    wind?:number;
    flow?:{x:number;z:number};
  };
  disturbance?:Vector3|null;
  player?:Vector3|null;
  /** Drawing-buffer height in pixels. Defaults to 1080. */
  height?:number;
}
export interface PollinatorOptions {
  lighting?:Pick<Lighting,'surface'>;
  flowers?:readonly (Vector3|PollinatorFlower)[];
  flowerKinds?:readonly PollinatorFlowerKind[];
  flowerNormals?:readonly Vector3[];
  ground?:(x:number,z:number)=>number;
  obstacles?:readonly {x:number;z:number;radius:number}[];
  seed?:number;
  low?:boolean;
  bees?:number;
  butterflies?:number;
  fireflies?:number;
  maxDetail?:number;
}
export interface PollinatorReport {
  count:number;
  visible:number;
  near:number;
  far:number;
  active:number;
  landed:number;
  avoiding:number;
  fireflies:number;
  visits:number;
  calls:number;
  triangles:number;
  /** Total typed-array payload of all geometry and instance attributes. */
  bytes:number;
  /** Dynamic attribute ranges prepared for the last frame. */
  uploadBytes:number;
  droppedTime:number;
}
export class Pollinators {
  constructor(options?:PollinatorOptions);
  readonly group:Group;
  readonly agents:readonly PollinatorAgent[];
  readonly target:Vector3;
  readonly time:number;
  readonly disposed:boolean;
  /** Request a visit without teleporting the animal or bypassing the weather. */
  invite(index:number,species:PollinatorVisitor,hold?:number):PollinatorAgent|null;
  update(dt:number,frame?:PollinatorFrame):this;
  report():PollinatorReport;
  dispose():void;
}

export interface PollinatorCloudOptions {
  /** Anchors are sampled once. One visitor per supplied active flower at most. */
  flowers?:readonly (Vector3|PollinatorFlower)[];
  min?:readonly [number,number,number];
  max?:readonly [number,number,number];
  seed?:number;
  bees?:number;
  butterflies?:number;
  fireflies?:number;
  size?:number;
  /** Maximum billboard diameter before rotation, from 4 through 64 pixels. */
  pixelLimit?:number;
  /** Exposure duration for the projected wing width, in seconds. */
  shutter?:number;
}
export interface PollinatorCloudReport {
  count:number;
  anchored:number;
  bytes:number;
  seedBytes:number;
  /** CPU base texture payload without GPU-generated mip levels. */
  profileBytes:number;
  /** Instance buffer only. Uniforms still change. */
  uploadBytes:0;
  /** Potential submissions before frustum and per-instance shader culling. */
  calls:number;
  triangles:number;
}
export class PollinatorCloud {
  constructor(options?:PollinatorCloudOptions);
  readonly group:Group;
  readonly mesh:Mesh<InstancedBufferGeometry,ShaderMaterial>|null;
  readonly count:number;
  readonly anchored:number;
  readonly time:number;
  readonly disposed:boolean;
  update(dt:number,frame?:PollinatorFrame):this;
  report():PollinatorCloudReport;
  dispose():void;
}
