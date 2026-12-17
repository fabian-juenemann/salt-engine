import type {Camera,Matrix4,Vector4} from 'three';
export interface ApertureOptions{
  /** Width and height of a centred XY rectangle, in local units. */
  size:readonly [number,number];
  /** Borrowed world transform for the rectangle. Defaults to identity. */
  matrix?:Matrix4;
  /** A horizontal mirror reverses the projected X coordinate. */
  flipX?:boolean;
  /** Filter or distortion allowance as a fraction of the full target. */
  pad?:readonly [number,number];
  /** Extra pixels around the distorted image. Defaults to two. */
  border?:number;
}
export class ApertureWindow{
  constructor(options:ApertureOptions);
  readonly matrix:Matrix4;
  /** Write bottom-left x,y,width,height in pixels. False means skip the pass.
   * rows limits height from the bottom. Update the camera world matrices first. */
  fit(out:Vector4,camera:Camera,width:number,height:number,rows?:number):boolean;
}
