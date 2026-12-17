import type {Object3D,Mesh} from 'three';
import type {RayVector,RayPlane,RayChart} from './ray-mask.js';

export type RayEmitter=
  | {direction:RayVector;angularRadius?:number}
  | {position:RayVector;radius?:number}
  | {position:RayVector;width:number;height:number;normal?:RayVector}
  | {position:RayVector;u:RayVector;v:RayVector}
  | {origin:RayVector;u:RayVector;v:RayVector};
export interface RayBakeOptions extends RayPlane {
  sources:readonly RayEmitter[];
  width?:number;height?:number;samples?:number;seed?:number;epsilon?:number;
  /** Set false to integrate all trials per pixel for thin geometry. */
  adaptive?:boolean;
  include?:(mesh:Mesh)=>boolean;
  maxTriangles?:number;maxBytes?:number;maxRays?:number;
  signal?:AbortSignal;
  onProgress?:(row:{channel:number;channels:number;done:number;total:number;rays:number})=>void;
}
export interface RayBakeStats {
  triangles:number;meshes:number;instances:number;texels:number;channels:number;samples:number;
  rays:number;bruteForceRays:number;savedRatio:number;edgeTexels:number;adaptive:boolean;
  bytes:number;flatBytes:number;indirect:boolean;
}
/** Offline or worker-side calculation. Requires the optional three-mesh-bvh peer. */
export function bakeRayMask(root:Object3D,options:RayBakeOptions):Promise<RayChart&{stats:RayBakeStats}>;
