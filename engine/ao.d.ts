import type {Matrix4,ShaderMaterial,Texture,Vector3,WebGLRenderTarget} from 'three';
import type {LensAmbientOcclusion,LensContactShadows,LensPass} from './lens.js';

export const AO_DEFAULTS:Readonly<{radius:number;intensity:number;bias:number}>;
export const CONTACT_DEFAULTS:Readonly<{strength:number;length:number}>;
/** GLSL of the final pass: uniforms lensOcclusion, lensOcclusionMix, lensAoProtect and vec2 occlusionAt(vec2 uv, float viewDepth). */
export const OCCLUSION_GLSL:string;

export interface OcclusionFrame {
  /** The projection that drew the depth, including any temporal jitter. */
  projection:Matrix4;
  /** World to view matrix. */
  view:Matrix4;
  /** World direction towards the sun. */
  sun:Vector3;
  ao:Readonly<LensAmbientOcclusion>;
  contact:Readonly<LensContactShadows>;
}

/** Half-size depth, occlusion with contact shadows and blur passes owned by a LensPass. */
export class AmbientOcclusion {
  constructor(
    lens:LensPass,
    shader:(name:string,fragmentShader:string,uniforms:Record<string,{value:unknown}>,defines:Record<string,unknown>)=>ShaderMaterial
  );
  readonly materials:ShaderMaterial[];
  /** Null until the first render. */
  readonly targets:WebGLRenderTarget[]|null;
  /** Image storage of the half-size targets. Zero before the first render. */
  readonly bytes:number;
  resize(width:number,height:number):void;
  /** Draw the three passes and return the half-size (ambient, contact, depth) texture. */
  render(screen:(material:ShaderMaterial,target:WebGLRenderTarget)=>void,frame:OcclusionFrame):Texture;
  dispose():void;
}
