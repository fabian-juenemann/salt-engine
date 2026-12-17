import type {WebGLRenderer} from 'three';
import {LensPass,type LensOptions} from './lens.js';
export interface TravelLensOptions extends LensOptions {
  /** Maximum expected continuous camera speed in world units/second, including the camera rig. Default 0 preserves LensPass. */
  maxSpeed?: number;
}
/** Use cut() for deliberate edits, resets, respawns and teleports. */
export class TravelLens extends LensPass {
  constructor(renderer:WebGLRenderer,options?:TravelLensOptions);
  readonly maxSpeed:number;
}
