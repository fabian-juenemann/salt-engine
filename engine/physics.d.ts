import type {Object3D} from 'three';
import {SAPBroadphase} from 'cannon-es';
import type {Body,Broadphase,Constraint,ContactEquation,Material,RaycastResult,RayOptions,Shape,World} from 'cannon-es';
import type {FixedStep} from './time.js';

export type PhysicsPoint = Readonly<{x:number;y:number;z:number}>;
export type PhysicsVector = PhysicsPoint | readonly [number,number,number];
export type PhysicsRotation = Readonly<{x:number;y:number;z:number;w:number}> | readonly [number,number,number,number];
export type PhysicsView = Object3D | ((body:Body,alpha:number)=>void);
export interface PhysicsPart {
  shape?:'box'|'plane'|'sphere'|'cylinder'|'capsule'|Shape;
  /** Full dimensions of a box. */
  size?:PhysicsVector;
  radius?:number;
  /** Capsule cylinder length, excluding its two caps. */
  height?:number;
  top?:number;
  bottom?:number;
  segments?:number;
  offset?:PhysicsVector;
  rotation?:PhysicsRotation;
}
export interface PhysicsBodyOptions extends PhysicsPart {
  mass?:number;
  mode?:'static'|'kinematic'|'dynamic';
  object?:PhysicsView;
  parts?:readonly PhysicsPart[];
  position?:PhysicsVector;
  quaternion?:PhysicsRotation;
  velocity?:PhysicsVector;
  angularVelocity?:PhysicsVector;
  material?:Material;
  linearDamping?:number;
  angularDamping?:number;
  sleepSpeed?:number;
  sleepAfter?:number;
  sleep?:boolean;
  asleep?:boolean;
  fixedRotation?:boolean;
  group?:number;
  mask?:number;
  trigger?:boolean;
}
export interface PhysicsLinkOptions {
  type?:'point'|'hinge'|'lock'|'distance';
  pivotA?:PhysicsVector;
  pivotB?:PhysicsVector;
  axisA?:PhysicsVector;
  axisB?:PhysicsVector;
  distance?:number;
  maxForce?:number;
  collide?:boolean;
}
export interface ImpactCluster {
  readonly x:number;
  readonly y:number;
  readonly z:number;
  readonly speed:number;
  readonly count:number;
}
export type ImpactHandler = (speed:number,a:Body,b:Body,contact:ContactEquation,cluster?:ImpactCluster)=>void;
export interface PhysicsOptions {
  gravity?:PhysicsVector;
  hz?:number;
  maxSteps?:number;
  iterations?:number;
  friction?:number;
  restitution?:number;
  axis?:0|1|2;
  broadphase?:Broadphase;
  /** Borrowed contact and cluster, valid during this synchronous call. */
  onImpact?:ImpactHandler;
  threshold?:number;
  /** Combine nearby event notifications within one fixed tick. */
  impactRadius?:number;
  /** Maximum callbacks per tick. Zero preserves immediate, per-pair delivery. */
  impactLimit?:number;
  sparse?:boolean;
  /** Cull distant built-in box pairs in large compound contacts. Default true. */
  compoundCull?:boolean;
}

export class Sweep extends SAPBroadphase {
  constructor(world?:World);
  readonly tests?:number;
  readonly pairs?:number;
}
export class Physics {
  constructor(options?:PhysicsOptions);
  readonly world:World;
  readonly clock:FixedStep;
  readonly active:ReadonlySet<Body>;
  readonly changed:ReadonlySet<Body>;
  readonly views:ReadonlyMap<Body,PhysicsView|undefined>;
  readonly before:Set<(dt:number,time:number,tick:number)=>void>;
  /** Runs after a real solver step and clustered events, including the last step before sleep. */
  readonly solved:Set<(dt:number,time:number,tick:number)=>void>;
  /** Additional synchronous observers. Their presence does not advance an idle world. */
  readonly impactHandlers:Set<ImpactHandler>;
  readonly after:Set<(dt:number,time:number,tick:number,running:boolean)=>void>;
  readonly slept:Set<()=>void>;
  readonly stepped:number;
  readonly impactLimit:number;
  readonly impactRadius:number;
  readonly impacts:Readonly<{pairs:number;merged:number;dropped:number;emitted:number}>;
  /** Shape pairs examined by the compound filter and retained for cannon-es. */
  readonly compoundStats:Readonly<{pairs:number;candidates:number}>;
  onImpact?:ImpactHandler|null;
  threshold:number;
  add(options?:PhysicsBodyOptions):Body;
  link(a:Body,b:Body,options?:PhysicsLinkOptions):Constraint;
  unlink(link:Constraint):void;
  teleport(body:Body,position:PhysicsVector,quaternion?:PhysicsRotation,stop?:boolean):Body;
  impulse(body:Body,impulse:PhysicsVector,offset?:PhysicsVector):Body;
  /** Unless out is supplied, the result is reused on the next query. */
  ray(from:PhysicsVector,to:PhysicsVector,options?:RayOptions,out?:RaycastResult):RaycastResult|null;
  wakeBounds(min:PhysicsPoint,max:PhysicsPoint,pad?:number,except?:Body):number;
  remove(body:Body,wake?:boolean):boolean;
  /** Consume real or scaled seconds. Returns the fixed-step interpolation phase. */
  advance(dt:number):number;
  dispose():void;
}
