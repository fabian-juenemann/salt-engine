import type {BufferGeometry,ColorRepresentation,Group,InstancedMesh,Material,Matrix4,Object3D,Vector3} from 'three';

export interface StaticBatchOptions{
  /** Equal keys share a draw for each geometry and material. */
  cell?:(x:number,y:number,z:number)=>number|string;
  /** Ignore cell splitting for groups this small or smaller. */
  threshold?:number;
}
export interface StaticBatch{
  /** Rotations in radians, applied with Euler order YXZ. */
  stamp(geometry:BufferGeometry,material:Material,x:number,y:number,z:number,width:number,height:number,depth:number,
        color:ColorRepresentation,rx?:number,ry?:number,rz?:number):void;
  /** Centre the local Y axis between start and end. Use unit-height source geometry. */
  beam(geometry:BufferGeometry,material:Material,start:readonly [number,number,number],end:readonly [number,number,number],
       width:number,color:ColorRepresentation,depth?:number):void;
  /** Attach ready-to-render batches, release temporary records and return owned meshes. */
  finish():InstancedMesh[];
}
export function staticBatch(root:Object3D,options?:StaticBatchOptions):StaticBatch;

export interface SimplifyGeometryOptions{
  ratio?:number;
  maxError?:number;
  lockBorder?:boolean;
  lockSeams?:boolean;
  normalWeight?:number;
  uvWeight?:number;
  minTris?:number;
  stripDegenerates?:boolean;
}
export interface SimplifyAssetOptions extends SimplifyGeometryOptions{
  /** Optional simplification ratio for cutout foliage/leaf materials (omitted = skip foliage). */
  foliageRatio?:number|null;
  foliageMaxError?:number;
}
export interface SimplifiedAssetResult{
  map:Map<BufferGeometry,BufferGeometry>;
  geometries:BufferGeometry[];
  dispose():void;
}
export interface PropTemplateAsset{
  instantiate(options?:{cloneMaterials?:boolean}):{root:Object3D;dispose?():void};
}
export interface PropTemplatePart{
  geometry:BufferGeometry;
  material:Material;
  localMatrix:Matrix4;
  foliage:boolean;
}
export interface PreparePropTemplateOptions{
  castShadow?:boolean;
  receiveShadow?:boolean;
  alphaTest?:number;
  doubleSide?:boolean;
  envIntensity?:number;
  foliage?:boolean;
  darken?:number;
  liftDark?:number;
  lod?:SimplifiedAssetResult|Map<BufferGeometry,BufferGeometry>|null;
  weather?:boolean;
  noPrepass?:boolean;
  keepTransmission?:boolean;
  mergeByMaterial?:boolean;
  cloneMaterials?:boolean;
}
export interface PropTemplate{
  root:Group;
  parts:PropTemplatePart[];
  instance:{root:Object3D;dispose?():void};
  size:Vector3;
  geometries:BufferGeometry[];
  dispose():void;
}
export interface PropInstancerOptions{
  cell?:number;
  castShadow?:boolean;
  receiveShadow?:boolean;
  staticTag?:boolean;
  namePrefix?:string;
}
export interface PropPlaceOptions{
  noPrepass?:boolean;
}
export interface PropInstancer{
  readonly count:number;
  readonly meshes:InstancedMesh[];
  place(template:PropTemplate|Object3D|null|undefined,x:number,y:number,z:number,yaw?:number,
        scale?:number|readonly [number,number,number],options?:boolean|PropPlaceOptions):boolean;
  flush():InstancedMesh[];
  dispose():void;
}
export function simplifyGeometry(geometry:BufferGeometry,options?:SimplifyGeometryOptions):Promise<BufferGeometry|null>;
export function simplifyAsset(asset:PropTemplateAsset|Object3D|null|undefined,options?:SimplifyAssetOptions):Promise<SimplifiedAssetResult>;
export function preparePropTemplate(asset:PropTemplateAsset|null|undefined,targetHeight:number,options?:PreparePropTemplateOptions):PropTemplate|null;
export function getPropParts(templateOrRoot:PropTemplate|Object3D|null|undefined):PropTemplatePart[]|null;
export function createPropInstancer(parent:Object3D|null|undefined,options?:PropInstancerOptions):PropInstancer;
