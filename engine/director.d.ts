import type {Camera,Object3D,Vector3} from 'three';
import type {PlayOptions} from './audio.js';

export type CameraPoint = readonly [number,number,number] | Float32Array | Float64Array;
export interface CameraKey {
  at:number;
  /** Position in the camera parent's coordinate system. */
  eye:CameraPoint;
  /** World position or moving target. */
  look:CameraPoint | Vector3 | Object3D;
  /** Jump to this shot on arrival. */
  cut?:boolean;
  /** Interpolation on the segment leaving this key. */
  ease?:'linear'|'smooth'|'smoother'|'in'|'out';
  curve?:'linear'|'spline'|'paced';
  /** Degrees about the optical axis. */
  roll?:number;
  /** Vertical degrees. Mutually exclusive with focalLength. */
  fov?:number;
  /** Millimetres, using the camera's film gauge. */
  focalLength?:number;
}
export interface ShotTrack {
  sample(camera:Camera,time:number):unknown;
  cutBetween?(from:number,to:number):boolean;
}
export class CameraTrack implements ShotTrack {
  constructor(keys:readonly CameraKey[]);
  readonly keys:readonly CameraKey[];
  readonly point:Vector3;
  cutBetween(from:number,to:number):boolean;
  sample<T extends Camera>(camera:T,time:number):T;
}
export class CameraHandoff {
  readonly active:boolean;
  /** Capture the displayed pose immediately before changing controllers. */
  capture(camera:Camera,seconds?:number):this;
  /** Apply after the new controller writes its desired pose every frame. */
  apply<T extends Camera>(camera:T,dt:number):T;
  cancel():this;
}

export interface DirectorCue {
  at:number;
  /** Clip seconds. Required to restore a sound after seeking or waiting. */
  duration?:number;
  sound?:string;
  options?:Omit<PlayOptions,'group'>;
  /** When true, fire() is replayed in chronological order during seek() / scrub() / play(id, offset). */
  state?:boolean;
  fire?:(director:Director,cue:DirectorCue)=>void;
  /** Optional callback fired when scrubbing backwards past this cue via scrub() / driver. */
  reverse?:(director:Director,cue:DirectorCue)=>void;
}
export interface DirectorCaption {at:number;end:number;text:string}
export interface DirectorGate {
  at:number;
  id?:string;
  enter?:(director:Director)=>void;
  /** Idle seconds at this gate before calling onHint once. */
  hintAfter?:number;
  onHint?:(director:Director,gate:DirectorGate)=>void;
  /** Idle seconds at this gate before automatically releasing (uses autoChoice or first choice key). */
  autoAfter?:number;
  autoChoice?:string;
  onAuto?:(director:Director,gate:DirectorGate)=>void;
  /** Map a selection to a clip name. null continues the current clip. */
  choices?:Readonly<Record<string,string|null>>;
}
export interface DirectorClip {
  duration:number;
  skippable?:boolean;
  camera?:readonly CameraKey[] | ShotTrack;
  cues?:readonly DirectorCue[];
  captions?:readonly DirectorCaption[];
  gates?:readonly DirectorGate[];
  enter?:(director:Director)=>void;
  sample?:(seconds:number,director:Director)=>void;
  /** Optional visitor-driven clock override returning target clip seconds (e.g. from drag/scroll progress). */
  driver?:(director:Director,dt:number)=>number;
  exit?:(director:Director)=>void;
  next?:string | ((director:Director,skipped:boolean)=>string|null|undefined);
}
export interface DirectorAudio {
  pause(paused:boolean):unknown;
  stopGroup(group:string):unknown;
  play(key:string,options:PlayOptions):{readonly active:boolean;stop():void}|null|void;
}
export interface DirectorOptions {
  camera?:Camera;
  mixer?:DirectorAudio;
  /** Exclusive group for this director's sound cues. Defaults to cinema. */
  group?:string;
  onCaption?:(text:string)=>void;
  onChange?:(id:string)=>void;
  onFinish?:(id:string,skipped:boolean)=>void;
  onControl?:(free:boolean)=>void;
  onCut?:(id:string,time:number,reason:'play'|'seek'|'cut'|'skip')=>void;
  /** Warn via console.warn when seek() skips one-shot cue.fire callbacks. Default true. */
  warnOnSeekSkip?:boolean;
  /** Optional visitor-driven timeline source returning target clip seconds (moves forward & backward). */
  driver?:((director:Director,dt:number)=>number)|null;
  /** Optional exponential smoothing rate for driver tracking (0 = immediate). */
  driverDamping?:number;
}
export class Director {
  constructor(clips?:Readonly<Record<string,DirectorClip>>,options?:DirectorOptions);
  readonly clips:ReadonlyMap<string,DirectorClip>;
  camera?:Camera;
  mixer?:DirectorAudio;
  readonly group:string;
  readonly key:string;
  readonly clip:DirectorClip|null;
  readonly track:ShotTrack|null;
  readonly time:number;
  readonly paused:boolean;
  readonly running:boolean;
  readonly control:boolean;
  readonly caption:string;
  readonly waiting:string|boolean;
  readonly lastSeekSkipped:number;
  warnOnSeekSkip:boolean;
  driver:((director:Director,dt:number)=>number)|null;
  driverDamping:number;
  speed:number;
  add(id:string,clip:DirectorClip):this;
  play(id:string,offset?:number):this;
  advance(dt:number):void;
  /** Move timeline bidirectionally (forward or backward), syncing camera, sample(t), captions and cues. */
  scrub(time:number):this;
  sample():void;
  setCaption(text:string):void;
  release(id?:string|true,choice?:string):boolean;
  pause(flag?:boolean):this;
  seek(time:number):this;
  skip():boolean;
  restart():this;
  finish(skipped?:boolean):void;
  stop():this;
  dispose():void;
}
