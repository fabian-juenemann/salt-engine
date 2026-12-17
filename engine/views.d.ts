import type {Camera,Scene,Vector2,WebGLRenderer} from 'three';

export interface CameraView {
  camera:Camera;
  scene?:Scene;
  /** Normalized left, top, width, height. Omit for the entire target. */
  rect?:readonly [number,number,number,number];
  visible?:boolean;
  /** Temporarily fit a perspective camera to this view's aspect. Default true. */
  fit?:boolean;
  /** Enable renderer.autoClear inside this scissor. Default true. */
  clear?:boolean;
}
/** Render in array order to the current target. Returns the view count. */
export function renderViews(renderer:WebGLRenderer,scene:Scene,views:readonly CameraView[]):number;
/** Topmost view at normalized canvas coordinates, optionally writing local NDC. */
export function pickView<T extends CameraView>(views:readonly T[],u:number,v:number,ndc?:Vector2):T|null;
