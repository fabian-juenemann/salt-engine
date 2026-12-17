import type {DataTexture,Texture,Vector4,WebGLRenderer,WebGLRenderTarget} from 'three';

export interface DropletVector {x:number;y:number}
export interface DropletOptions {
  seed?:number;
  /** 104 field rows and 72 default beads, instead of 144 rows and 144 beads. */
  low?:boolean;
  /** Maximum bead count, from 1 to 384. */
  capacity?:number;
  /** Fraction of optical distortion removed in the centre. Default .96. */
  centerProtection?:number;
  /** Global optical effect in [0,1]. Zero bypasses simulation. */
  strength?:number;
  /** Specular intensity in [0,4]. */
  glint?:number;
  width?:number;
  height?:number;
}
export interface DropletFrame {
  rain?:number;
  /** Positive local camera rotation about +Z, radians. */
  roll?:number;
  /** Camera-local acceleration in multiples of g. Right and up are positive. */
  acceleration?:DropletVector;
  /** Screen-space direction to the light, right and up positive. */
  light?:DropletVector;
  width?:number;
  height?:number;
}
export interface DropletSample {
  u:number;
  v:number;
  /** Radius in fractions of the image height. */
  radius:number;
  /** In image heights per second. */
  vx:number;
  vy:number;
  age:number;
}
export interface DropletReport {
  active:boolean;
  count:number;
  capacity:number;
  moving:number;
  arrivals:number;
  merges:number;
  departures:number;
  trailCells:number;
  fieldWidth:number;
  fieldHeight:number;
  /** Base RGBA8 texture payload. */
  textureBytes:number;
  /** CPU tile and trail buffers only. */
  fieldBytes:number;
  /** Dynamic texture bytes marked on the latest update. */
  uploadBytes:number;
  standaloneDraws:number;
  droppedTime:number;
}
export class Droplets {
  constructor(options?:DropletOptions);
  /** GLSL defining vec4 saltDroplets(vec2 screenUV). */
  readonly glsl:string;
  readonly uniforms:Record<string,{value:unknown}>&{
    saltDropField:{value:DataTexture|null};
    saltDropGrid:{value:Vector4};
    saltDropView:{value:Vector4};
    saltDropAxes:{value:Vector4};
  };
  readonly active:boolean;
  readonly count:number;
  readonly capacity:number;
  readonly width:number;
  readonly height:number;
  readonly disposed:boolean;
  resize(width:number,height:number):this;
  /** Bottom-left UV. Radius .001 to .04 in image-height units. */
  deposit(u:number,v:number,radius?:number,velocity?:DropletVector):boolean;
  /** Returns the number of accepted beads. Amount from 0 to 2. */
  splash(u?:number,v?:number,amount?:number):number;
  /** Advances by elapsed seconds and builds the field used by LensPass. */
  update(dt:number,frame?:DropletFrame):this;
  /** Optional direct presentation of a scene texture. No draw when dry. */
  render(renderer:WebGLRenderer,source:Texture,target?:WebGLRenderTarget|null):boolean;
  /** Snapshot by current pool index. Indices may change during coalescence. */
  sample(index:number,out?:DropletSample):DropletSample|null;
  report():DropletReport;
  clear():this;
  dispose():void;
}
