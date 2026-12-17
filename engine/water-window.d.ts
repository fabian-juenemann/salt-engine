import type {Camera} from 'three';
import type {PlanarReflection} from './planar.js';

/** Vertical capture extent from the bottom. padY is in UV and border in pixels. */
export function waterRows(camera:Camera,rows:number,padY?:number,border?:number,overscan?:number):number;
export interface WaterWindowOptions{
  /** Maximum world Z reached by the mirror. Defaults to an unbounded water plane. */
  front?:number;
  /** Largest filtered roughness sampled by any receiver, including rain. Default .68. */
  maxRoughness?:number;
  /** Extra displacement allowance in world metres. Default .002. */
  margin?:number;
}
/** Controls one horizontal mirror's scissor. The caller owns the mirror. */
export class WaterWindow{
  constructor(mirror:PlanarReflection,options?:WaterWindowOptions);
  readonly mirror:PlanarReflection;
  readonly front:number;readonly maxRoughness:number;readonly margin:number;
  readonly coverage:number;
  /** Set false to restore full-target capture. */
  enabled:boolean;
  /** Update camera world matrices first. slope is maximum horizontal normal length over normal Y. uvPad adds extra rows for ripple displacement. */
  fit(camera:Camera,slope?:number,uvPad?:number):boolean;
}
