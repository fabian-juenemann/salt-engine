import type {Camera,Intersection,Object3D,PerspectiveCamera,Scene,Vector3,WebGLRenderer} from 'three';
import type {CameraRig} from './input.js';
import type {LensPass,LensStage} from './lens.js';
import type {CameraView} from './views.js';

export function focusPull(from:number,to:number,t:number):number;
/** Call at setup before the main target is allocated. Returns 0 for no MSAA. */
export function setLensSamples(renderer:WebGLRenderer,lens:LensPass,limit?:number):number;
export interface LensFrame extends LensStage{
  readonly camera:PerspectiveCamera;
  readonly time:number;
}
export interface LensView extends Omit<CameraView,'camera'|'rect'>{
  camera:PerspectiveCamera;
  /** Normalized [left,top,width,height]. Checked at render time. */
  rect?:readonly number[];
}
export class LensViews{
  /** Reuses a borrowed lens. The prepare callback receives a transient frame before each render. */
  constructor(renderer:WebGLRenderer,lens:LensPass,prepare?:(frame:LensFrame,split:boolean)=>void);
  readonly lens:LensPass;
  single(scene:Scene,camera:PerspectiveCamera,dimensions:LensStage['dimensions'],time?:number):1;
  /** Canvas only. A shared split pass resets temporal history between views. */
  render(scene:Scene,views:readonly LensView[],time?:number):number;
  /** Coordinates are NDC within the view, after display distortion. */
  pick(camera:Camera,items:Object3D[],x:number,y:number):Intersection|null;
}
type Point=Vector3|readonly [number,number,number];
export interface OrbitMove{
  /** Seconds. A zero duration snaps immediately. */
  duration?:number;
  /** Absolute roll around local Z, radians. */
  roll?:number;
  /** World offset at the halfway point. */
  arc?:Point;
}
export class OrbitGlide{
  constructor(rig:CameraRig);
  readonly rig:CameraRig;
  readonly progress:number;
  readonly roll:number;
  readonly moving:boolean;
  move(eye:Point,target:Point,options?:OrbitMove):this;
  /** Advance the transition before rig.update(). Interrupting keeps the current pose. */
  update(dt:number,interrupt?:boolean):this;
  /** Apply the absolute roll after rig.update(). */
  orient():this;
}
export {};
