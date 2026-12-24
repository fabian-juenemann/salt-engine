export interface DeviceFeatures {
  webgl2:boolean;
  colorFloat:boolean;
  linearFloat:boolean;
  query:boolean;
  parallelCompile:boolean;
  compressed:('astc'|'etc2'|'bc7'|'rgtc'|'s3tc'|'pvrtc')[];
  maxTexture:number;
  max3D:number;
  samples:number;
  textureUnits:number;
  pixelRatio:number;
  memoryGiB:number|null;
  threads:number|null;
  wasm:boolean;
  audio:boolean;
  touch:boolean;
  reduceMotion:boolean;
  dataSaver:boolean;
  worker:boolean;
  offscreen:boolean;
}
/** Omit canvas or pass context:null to collect device hints without binding a GPU context. */
export function features(canvas?:HTMLCanvasElement|OffscreenCanvas|null,options?:{
  context?:WebGL2RenderingContext|null;
  pixelRatio?:number;
}):DeviceFeatures;
export type ProfileName='canvas'|'low'|'balanced'|'high'|'ultra';
export interface ProfileOptions {
  mode?:ProfileName|'auto';
  /** 0 (default) accepts every browser frame. A positive value requests an explicit cap. */
  fps?:number;
  qualityBias?:number;
}
export interface RenderProfile {
  name:ProfileName;
  /** The selected scheduler cap. Zero means uncapped. */
  fps:number;
  maxPixels:number;
  shadowSize:number;
  textureSize:number;
  assetBytes:number;
  audioBytes:number;
  particleScale:number;
  minScale:number;
  maxScale:number;
  hdr:boolean;
  msaa:boolean;
  motion:number;
  adaptive:boolean;
  preload:number;
}
export function chooseProfile(caps:Pick<DeviceFeatures,'webgl2'>&Partial<DeviceFeatures>,options?:ProfileOptions):RenderProfile;
export function fitViewport(w:number,h:number,limit:number,ratio?:number):{
  width:number;
  height:number;
  scale:number;
};
