import type {Group,Material,Object3D,Texture} from 'three';
import type {GeometryPart} from './asset-geometry.js';

type XYZ=readonly [number,number,number];
type Table<T>=ReadonlyMap<string,T>|Readonly<Record<string,T>>;
type Color=string|number;
// The lower-level geometry function accepts application data. Recipes use a closed grammar.
type Shape<T>=T extends GeometryPart?{[K in keyof T as string extends K?never:number extends K?never:K]:T[K]}:never;

export interface RecipeMaterial {
  /** Hex sRGB as #rgb, #rrggbb or a 24-bit integer. */
  readonly color?:Color;
  readonly roughness?:number;
  readonly metalness?:number;
  readonly emissive?:Color;
  readonly emissiveIntensity?:number;
  readonly opacity?:number;
  readonly doubleSided?:boolean;
  readonly clearcoat?:number;
  readonly clearcoatRoughness?:number;
  readonly transmission?:number;
  readonly ior?:number;
  readonly thickness?:number;
  /** A dictionary key, e.g. material/european_walnut_veneer_04. */
  readonly texture?:string;
}

export interface RecipeRepeat {
  readonly count:number;
  /** Offset per copy in parent space, metres. */
  readonly step?:XYZ;
  /** Added per copy to XYZ Euler angles in degrees. */
  readonly turn?:XYZ;
}

export type RecipePart = {
  readonly name?:string;
  /** A palette key, #rgb, #rrggbb or material/catalog_id. Inherited by children. */
  readonly material?:string;
  readonly at?:XYZ;
  readonly rotate?:XYZ;
  readonly scale?:number|XYZ;
  readonly repeat?:RecipeRepeat;
} & ((Shape<GeometryPart> & {readonly parts?:never}) | {readonly parts:readonly RecipePart[]; readonly shape?:never});

export interface AssetRecipe {
  readonly name?:string;
  readonly materials?:Readonly<Record<string,Color|RecipeMaterial>>;
  readonly parts:readonly RecipePart[];
}

export interface RecipeMaps {
  readonly color:Texture;
  readonly normal?:Texture;
  readonly arm?:Texture;
}

export interface AssetRecipeOptions {
  readonly detail?:number;
  /** Borrowed materials. Explicit bindings can override a recipe palette entry. */
  readonly materials?:Table<Material>;
  /** Borrowed sRGB texture, PBR maps or MaterialLibrary sample. */
  readonly textures?:Table<Texture|RecipeMaps|{readonly maps:RecipeMaps}>;
  readonly castShadow?:boolean;
  readonly receiveShadow?:boolean;
  /** Default true. Disable to retain every authored group and mesh. */
  readonly instance?:boolean;
  readonly maxTriangles?:number;
  readonly maxInstances?:number;
  readonly maxDraws?:number;
  readonly maxBytes?:number;
}

export interface AssetReport {
  readonly name:string;
  /** Authored shape nodes before repeating. */
  readonly parts:number;
  /** Visible shape copies, including single meshes. */
  readonly instances:number;
  readonly geometries:number;
  readonly materials:number;
  /** Mesh batches for a color pass, before culling and multipass effects. */
  readonly draws:number;
  /** Sum over all visible copies. */
  readonly triangles:number;
  /** Vertices in unique geometry buffers. */
  readonly vertices:number;
  /** Geometry, indices and instance matrices. Excludes maps, scene objects and driver overhead. */
  readonly bytes:number;
  /** Conservative local AABB at authoring time. */
  readonly bounds:{readonly min:XYZ;readonly max:XYZ};
  readonly textures:readonly string[];
}

export interface RecipeSource {
  readonly name:string;
  readonly path:string;
  /** Zero-based copy indices in outer-to-inner repeat order. */
  readonly indices:readonly number[];
}

export interface AuthoredAsset {
  readonly root:Group;
  report():AssetReport;
  /** Resolve the original recipe part from a raycast intersection. */
  source(hit?:{object:Object3D;instanceId?:number|undefined}|null):RecipeSource|null;
  /** Detach the root and release only resources allocated by this asset. */
  dispose():void;
}

export class AssetRecipeError extends RangeError {
  constructor(path:string,reason:string,code?:'field'|'type'|'value'|'reference'|'limit'|'geometry');
  readonly path:string;
  readonly code:'field'|'type'|'value'|'reference'|'limit'|'geometry';
  toJSON():{name:string;code:AssetRecipeError['code'];path:string;message:string};
}

/** Check JSON including real geometry bounds. Without a textures table this only lists the required keys. */
export function validateAsset(recipe:unknown,options?:AssetRecipeOptions):AssetReport;
/** Build synchronously from JSON. All referenced maps must already be bound. */
export function makeAsset(recipe:AssetRecipe,options?:AssetRecipeOptions):AuthoredAsset;
