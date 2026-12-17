import type {Object3D,Texture} from 'three';

type Triple = readonly [number,number,number];
type RGB = string | number;
type AlphaMode = 'OPAQUE' | 'MASK' | 'BLEND';
type Channel = 'map' | 'normalMap' | 'aoMap' | 'roughnessMap' | 'metalnessMap' | 'emissiveMap';
type Profile = 'basic' | 'standard' | 'physical';
type Address = {readonly id:string} | {readonly name:string} | {readonly material:string};
interface Changes {
  /** Stable path in the unmodified tree. Root "0", its first child "0.0". */
  readonly id?:string;
  /** Exact Object3D name. */
  readonly name?:string;
  /** Exact material name. Narrows edits to matching material slots. */
  readonly material?:string;
  /** Index in the original material array. A single material uses slot 0. */
  readonly slot?:number;
  /** Index in geometry.groups, independent of its material index. */
  readonly group?:number;
  /** Instance index. Use only with at, rotate or scale. */
  readonly instance?:number;
  /** Permit a selector to match multiple nodes. */
  readonly all?:boolean;
  /** Absolute, local to the parent or to the instance batch. */
  readonly at?:Triple;
  /** Absolute Euler XYZ angles in degrees. */
  readonly rotate?:Triple;
  readonly scale?:number | Triple;
  /** Node visibility, or material visibility with material, slot or group. */
  readonly visible?:boolean;
  /** #rgb, #rrggbb or an integer sRGB color. */
  readonly color?:RGB;
  readonly roughness?:number;
  readonly metalness?:number;
  readonly emissive?:RGB;
  readonly emissiveIntensity?:number;
  readonly opacity?:number;
  readonly alphaMode?:AlphaMode;
  readonly alphaTest?:number;
  readonly doubleSided?:boolean;
  readonly clearcoat?:number;
  readonly clearcoatRoughness?:number;
  readonly transmission?:number;
  readonly ior?:number;
  readonly normalScale?:number;
  /** Map values are texture keys. Null clears a slot. */
  readonly map?:string | null;
  readonly normalMap?:string | null;
  readonly aoMap?:string | null;
  readonly roughnessMap?:string | null;
  readonly metalnessMap?:string | null;
  readonly emissiveMap?:string | null;
  /** One packed texture, R occlusion, G roughness, B metalness. */
  readonly orm?:string | null;
}
export type ModelEdit = Changes & Address;
export interface ModelEditOptions {
  /** Borrowed, already initialized textures. The caller retains ownership. */
  readonly textures?:Readonly<Record<string,Texture>> | ReadonlyMap<string,Texture>;
  /** Upper bound for private group layouts. Defaults to 8 MiB. Zero forbids copies. */
  readonly maxGeometryBytes?:number;
}
export interface ModelEditReport {
  edits:number;parts:number;instances:number;materialCopies:number;geometryCopies:number;geometryBytes:number;active:boolean;
}
export interface ModelEditHandle<T extends Object3D=Object3D> {
  /** The same actor passed to editModel. */
  readonly root:T;
  report():ModelEditReport;
  /** Restore changed properties and release all private resources. Idempotent. */
  revert():void;
  /** Same as revert(). Call before disposing the actor. */
  dispose():void;
}
export interface ModelMaterialInfo {
  slot:number;name:string;type:string;profile:Profile | null;visible:boolean;
  color?:string;opacity?:number;alphaMode?:AlphaMode;alphaTest?:number;doubleSided?:boolean;maps?:Channel[];
  roughness?:number;metalness?:number;emissive?:string;emissiveIntensity?:number;
  clearcoat?:number;clearcoatRoughness?:number;transmission?:number;ior?:number;
}
export interface ModelPartInfo {
  id:string;name:string;type:string;visible:boolean;at:Triple;rotate:Triple;scale:Triple;
  materials?:ModelMaterialInfo[];
  uvChannels?:number[];
  /** Precomputed mesh-local bounds, when available. */
  bounds?:readonly [Triple,Triple];
  /** Original material slot at each geometry group index. */
  groups?:number[];
  instances?:number;
  skinned?:true;
}
export interface ModelDescription {
  total:number;offset:number;next:number | null;parts:ModelPartInfo[];
  capabilities:Record<'selectors'|'node'|'instance'|Profile,string[]>;
}
export interface CompactModelDescription {
  total:number;offset:number;next:number | null;
  parts:{
    id:string;name:string;type?:string;visible?:false;
    /** Local slot -> index into this page's materials array. */
    slots?:number[];groups?:number[];instances?:number;skinned?:true;
  }[];
  materials:{
    name:string;profile:Profile | null;visible?:false;color?:string;
    maps?:Channel[];roughness?:number;metalness?:number;
  }[];
}
export interface ModelDescribeOptions {
  /** Match an exact id or all word fragments across part and material names. */
  readonly search?:string;
  /** Return a small address list with shared material metadata per page. */
  readonly compact?:boolean;
  readonly offset?:number;
  /** Defaults to 64. Maximum 128 parts or 256 material slots, whichever comes first. */
  readonly limit?:number;
}
/** Inspect local part transforms, material factors and available selectors without modifying the model. */
export function describeModel(root:Object3D,options:ModelDescribeOptions & {readonly compact:true}):CompactModelDescription;
export function describeModel(root:Object3D,options?:ModelDescribeOptions & {readonly compact?:false}):ModelDescription;
export function describeModel(root:Object3D,options:ModelDescribeOptions):CompactModelDescription | ModelDescription;
/** Apply 1 to 128 edits to an actor. A validation error includes its JSON path. */
export function editModel<T extends Object3D>(root:T,edits:ModelEdit | readonly ModelEdit[],options?:ModelEditOptions):ModelEditHandle<T>;

export interface ModelExportView {
  /** Read-only input for exportAsset(). Keep the original unchanged until export has settled. */
  readonly root:Object3D;
  report():{meshes:number;expandedAttributes:number;expandedBytes:number;hiddenGroups:number};
  dispose():void;
}
/** Prepare visible static meshes for export without changing their runtime geometry.
 * maxBytes bounds temporary float streams. Defaults to 32 MiB, maximum 128 MiB. */
export function prepareModelExport(root:Object3D,options?:{readonly maxBytes?:number}):ModelExportView;
