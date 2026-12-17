import type {BufferGeometry,Group,Mesh,Object3D,PerspectiveCamera,PlaneGeometry,Points,
  ShaderMaterial,Vector3,WebGLRenderer} from 'three';

export interface GalaxyOptions {
  /** Optional parent. The group may be positioned, rotated or uniformly scaled. */
  scene?:Object3D;
  /** Smaller fields, fewer stars and fewer integration intervals. */
  lean?:boolean;
  /** Deterministic integer seed, default 173. */
  seed?:number;
}

export interface GalaxySample {
  /** Master fade, 0 to 1. Multiplies both extinction and light. */
  opacity?:number;
  /** Unresolved light and extinction, 0 to 1. */
  volume?:number;
  /** Light from individual stars, 0 to 1. */
  stars?:number;
  /** Integration budget multiplier, .25 to 1.5. Default 1. */
  quality?:number;
}

export interface GalaxyReport {
  seed:number;
  lean:boolean;
  time:number;
  closed:boolean;
  /** Whether the current volume image comes from prepare. */
  prepared:boolean;
  /** Bytes reserved for the optional integration target. */
  targetBytes:number;
  stars:number;
  /** Layer draws including prepare. Excludes culling and parent visibility. */
  draws:number;
  /** Per-ray budget before the last partial step and early termination. */
  minSamples:number;
  maxSamples:number;
  /** Camera distance to the Sun in galactic radii. */
  distanceToSun:number;
  /** CPU storage. The atlas has additional mip levels on the GPU. */
  atlasBytes:number;
  cloudBytes:number;
  pointBytes:number;
}

export interface Galaxy {
  /** Centre (0,0,0), radius 1, Y up. */
  readonly root:Group;
  /** Fixed local navigation anchor. Clone before transforming it. */
  readonly sun:Vector3;
  readonly volume:Mesh<PlaneGeometry,ShaderMaterial>;
  readonly stars:Points<BufferGeometry,ShaderMaterial>;
  /** Call after finalizing the camera and parent transforms, before render. */
  sample(seconds:number,camera:PerspectiveCamera,options?:GalaxySample):void;
  /** Optional integration in a smaller HDR target. Pass full output pixels.
   * Returns false if native rendering is used. Sample again for a new view. */
  prepare(renderer:WebGLRenderer,camera:PerspectiveCamera,width:number,height:number,scale?:number):boolean;
  report():GalaxyReport;
  dispose():void;
}

/** Optical depth, stellar emission and parallax for a linear HDR WebGL 2 scene. */
export function buildGalaxy(options?:GalaxyOptions):Galaxy;
