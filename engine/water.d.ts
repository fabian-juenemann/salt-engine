import type {IUniform,Mesh,Object3D,PerspectiveCamera,PlaneGeometry,Scene,ShaderMaterial,Vector3,WebGLRenderer} from 'three';
import type {Lighting,SurfaceOptions} from './lighting.js';
import type {ViewTarget} from './planar.js';
import type {WaterWaves} from './caustics.js';

type Rect=readonly [minX:number,minZ:number,maxX:number,maxZ:number];
type Coefficients=readonly [red:number,green:number,blue:number];

export interface WaterSurfaceOptions {
  /** The same displacement field may drive the surface, Caustics and Waterline. */
  waves?:WaterWaves;
  level?:number;
  bounds?:Rect;
  /** Distances below and above the water level in world units. */
  depth?:number;
  ceiling?:number;
  /** Ignore dry trim within this height of the level only when viewed through water from below. */
  airClearance?:number;
  /** Air volume used for ray projection. Must enclose the pool horizontally. */
  room?:Rect;
  ior?:number;
  /** Extinction per metre in linear RGB. */
  absorption?:Coefficients;
  /** Single-scattering approximation in linear RGB. */
  scatter?:Coefficients;
  width?:number;
  height?:number;
  wetWidth?:number;
  wetHeight?:number;
  /** Mesh segments along its longer side. Default 152. */
  grid?:number;
  overscan?:number;
  hdr?:boolean;
  depthCorrection?:boolean;
  exclude?:Iterable<Object3D>;
  /** Three layer masks for air and submerged captures respectively. */
  airLayers?:number;
  subLayers?:number;
  maxBytes?:number;
}

export class WaterSurface {
  constructor(lighting:Lighting,options?:WaterSurfaceOptions);
  readonly waves:WaterWaves;
  readonly dry:ViewTarget;
  readonly wet:ViewTarget;
  readonly mesh:Mesh<PlaneGeometry,ShaderMaterial>;
  readonly uniforms:Record<string,IUniform>;
  readonly level:number;
  readonly bounds:Rect;
  readonly depth:number;
  readonly room:Rect;
  readonly ceiling:number;
  readonly airClearance:number;
  readonly ior:number;
  readonly absorption:Vector3;
  readonly scatter:Vector3;
  readonly bytes:number;
  readonly underwater:boolean;
  readonly busy:boolean;
  readonly closed:boolean;
  exclude(...objects:Object3D[]):this;
  invalidate():this;
  /** Direct underwater attenuation on opaque receivers, suppressed during capture. */
  surface<T extends SurfaceOptions=SurfaceOptions>(options?:T):Omit<T,'fragmentHeader'|'medium'> & {
    fragmentHeader:string;medium:string;uniforms:Record<string,IUniform>
  };
  /** Run before the main draw. Change epochs only when captured content changes. */
  capture(renderer:WebGLRenderer,scene:Scene,camera:PerspectiveCamera,epoch?:number,wetEpoch?:number):boolean;
  dispose():void;
}
export {};
