import type {Camera,Group,ShaderMaterial,Vector3} from 'three';

export type BirdPoint=readonly [number,number,number]|{x:number;y:number;z:number};
export type BirdSpecies='kingfisher'|'blue-tit';
export type BirdState='perched'|'takeoff'|'flight'|'landing';

export interface BirdCall {
  id:number;
  species:BirdSpecies;
  /** New world-space copy in metres. */
  position:Vector3;
  pitch:number;
  volume:number;
}
export interface BirdsOptions {
  lighting?:{
    surface(options?:object):ShaderMaterial;
    shadow?:{layer:number}|null;
  }|null;
  /** Heights and placement use local metres, +Y up. */
  ground?:(x:number,z:number)=>number;
  /** Contact points on top of a branch. Bird zero uses the first one. */
  perches?:readonly BirdPoint[];
  obstacles?:readonly {x:number;z:number;radius:number}[];
  center?:BirdPoint;
  radius?:number;
  size?:number;
  waterLevel?:number;
  seed?:number;
  /** Reduce the default population and raise the pixel thresholds. */
  low?:boolean;
  /** Set false for CPU raycasts against deformed distant triangles. */
  gpuFar?:boolean;
  /** Population from 1 to 128, including one kingfisher. */
  count?:number;
  /** Limit simultaneous detailed models to 0 through 8. */
  nearLimit?:number;
  startleDistance?:number;
  onChirp?:(event:BirdCall)=>void;
}
export interface BirdsFrame {
  camera?:Camera;
  /** Actual drawing buffer height in pixels. */
  height?:number;
  /** Defaults to camera position. Set null for wildlife photography. */
  player?:BirdPoint|null;
  /** One-frame impulse at a world-space point. */
  disturbance?:BirdPoint|null;
  weather?:{day?:number;rain?:number;wind?:number};
}
export interface BirdPose {
  id:number;
  species:BirdSpecies;
  state:BirdState;
  position:Vector3;
  velocity:Vector3;
  visible:boolean;
  pixels:number;
  near:number;
  gliding:boolean;
  /** Local orientation and wing angles in radians. */
  heading:number;
  pitch:number;
  bank:number;
  stroke:number;
  wrist:number;
  /** Normalized wing extension, tail spread, gape and eyelid closure. */
  open:number;
  tail:number;
  beak:number;
  blink:number;
}
export interface BirdsReport {
  count:number;
  perched:number;
  /** All airborne birds, including takeoff and landing. */
  flight:number;
  gliding:number;
  visible:number;
  near:number;
  mid:number;
  far:number;
  departures:number;
  approaches:number;
  landings:number;
  calls:number;
  draws:number;
  triangles:number;
  /** Allocated typed array payload. */
  bytes:number;
  /** Changed dynamic attribute bytes requested this update. */
  uploadBytes:number;
  /** Reference bytes for per-vertex position, normal and fade rewrites. */
  fullUploadBytes:number;
  /** Total simulation seconds discarded after long frames. */
  dropped:number;
}
export class Birds {
  constructor(options?:BirdsOptions);
  readonly group:Group;
  /** Live world-space framing point of the kingfisher. */
  readonly target:Vector3;
  readonly count:number;
  readonly nearLimit:number;
  readonly gpuFar:boolean;
  readonly time:number;
  readonly disposed:boolean;
  /** Returns the same live counters each frame. */
  update(dt:number,frame?:BirdsFrame):Readonly<BirdsReport>;
  /** Launch nearby perched birds and alert airborne birds. */
  startle(point:BirdPoint,radius?:number):number;
  inspect(index?:number):BirdPose;
  /** Independent copy of the counters. */
  report():BirdsReport;
  dispose():void;
}
export function birdCall(context:Pick<BaseAudioContext,'createBuffer'>,species?:BirdSpecies):AudioBuffer;
