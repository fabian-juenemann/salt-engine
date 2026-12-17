import type {DepthTexture,IUniform,Material,Mesh,Object3D,PerspectiveCamera,Scene,ShaderMaterial,
  Texture,Vector3,WebGLRenderer,WebGLRenderTarget} from 'three';
import type {Lighting} from './lighting.js';
import type {ReflectionProbe} from './reflections.js';
import type {PanelLight} from './fixtures.js';

export interface GlassVolumeOptions {
  /** Analytic local sphere or a closed outward-facing convex mesh with up to 32 planes. */
  shape?:'sphere'|'convex';
  /** Square crop side, 32 to 2048 pixels. Defaults to 384. */
  size?:number;
  /** Request a half-float scene color target. Falls back to RGBA8 if unavailable. */
  hdr?:boolean;
  /** Glass-to-air index, default 1.48. */
  ior?:number;
  /** Per-channel absorption per world unit, default [0.16, 0.045, 0.02]. */
  absorption?:readonly [number,number,number];
  /** Reflection blur and sun highlight width. */
  roughness?:number;
  /** Borrowed local reflection probe, including fallback for off-screen rays. */
  probe?:ReflectionProbe|null;
  /** Optional reflected softbox. Uses the rig's PanelLight when present. */
  panel?:PanelLight|null;
  /** Extra capture width on each side as a fraction of projected diameter. */
  margin?:number;
  /** Maximum exterior screen ray distance in world units. Defaults to 24. */
  distance?:number;
  /** Depth acceptance width as a fraction of the largest transformed radius. */
  tolerance?:number;
  /** Coarse interior screen samples, from 2 to 24. Defaults to 5. */
  steps?:number;
  /** Search for ordinary geometry within the solid. Disable on empty props. */
  interior?:boolean;
  /** Optional opaque Salt meshes enclosed in a uniformly scaled sphere. */
  contents?:readonly Mesh[]|null;
  /** Side of the optional inclusion image. Defaults to size. */
  contentSize?:number;
  /** Reflected segments after total internal reflection, from 0 to 3. Defaults to 1. */
  internalBounces?:number;
  /** Objects to temporarily hide from the cropped view. */
  exclude?:Iterable<Object3D>;
  enabled?:boolean;
  /** Maximum color and depth payload, default 16 MiB. */
  maxBytes?:number;
}

export interface GlassPath {
  entry:Vector3;
  exit:Vector3;
  /** Outgoing direction or null when the internal bounce limit was reached. */
  direction:Vector3|null;
  /** Distance travelled in glass, in world units. */
  distance:number;
  inside:boolean;
  bounces:number;
  /** Throughput after Fresnel transmission and Beer absorption. */
  transmission:Vector3;
}

/** Attaches a solid dielectric shader to one rigid mesh. Dispose to restore the previous material. */
export class GlassVolume {
  constructor(light:Lighting,mesh:Mesh,options?:GlassVolumeOptions);
  readonly mesh:Mesh;
  readonly original:Material|Material[];
  readonly material:ShaderMaterial;
  readonly target:WebGLRenderTarget;
  readonly camera:PerspectiveCamera;
  readonly probe:ReflectionProbe|null;
  readonly panel:PanelLight|null;
  readonly size:number;
  readonly bytes:number;
  readonly contentBytes:number;
  readonly interior:boolean;
  readonly hdr:boolean;
  readonly shape:'sphere'|'convex'|'bowl';
  readonly absorption:Vector3;
  readonly ior:number;
  readonly roughness:number;
  readonly margin:number;
  readonly tolerance:number;
  readonly steps:number;
  readonly internalBounces:number;
  readonly count:number;
  readonly ready:boolean;
  readonly busy:boolean;
  readonly closed:boolean;
  /** Current capture bounds in source normalized device coordinates, left, bottom, right, top. */
  readonly rect:Float64Array;
  enabled:boolean;
  /** Hide additional external sampler slots while rendering the capture. Returns an unbind function. */
  bind(color:IUniform<Texture|null>,depth:IUniform<DepthTexture|null>):()=>void;
  invalidate():this;
  /** Analytic CPU path through the solid, ignoring other scene objects. Null on a miss. */
  trace(origin:Vector3,direction:Vector3):GlassPath|null;
  /** Capture the opaque scene when the camera, prop, or supplied scene epoch changes. */
  capture(renderer:WebGLRenderer,scene:Scene,camera:PerspectiveCamera,epoch?:number):boolean;
  dispose():void;
}
