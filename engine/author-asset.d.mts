import type {AssetRecipe,AssetReport} from './asset-recipe.js';
import type {SurfaceRecipe,BakedSurfaceReport} from './surface-recipe.js';

type Channels<T>=Readonly<Record<'color'|'normal'|'arm',T>>;
type Surfaces=Readonly<Record<string,SurfaceRecipe>>;

/** AssetRecipe plus a dictionary of authored textures. A local key can also
 * serve as a material name when the palette has no entry of that name. */
export interface AuthorAssetRecipe extends AssetRecipe {
  readonly surfaces?:Surfaces;
}

export interface AuthorSurfaceOptions {
  /** Local host-selected folder containing materials/catalog.json. */
  readonly catalogRoot?:string;
  readonly signal?:AbortSignal;
  /** False verifies inputs without encoding or decoding image pixels. */
  readonly emit?:boolean;
  /** Output file budget in bytes. Sum all three PNGs for authorSurface. */
  readonly maxBytes?:number;
  /** GPU map bytes including mipmaps, summed across all used textures. */
  readonly maxTextureBytes?:number;
  /** Per-output pixel cap. At most 2048 squared. */
  readonly maxPixels?:number;
}
export interface AuthorAssetOptions extends AuthorSurfaceOptions {
  /** Additional keys. Repeating an inline definition is an error. */
  readonly surfaces?:Surfaces;
  readonly detail?:number;
  readonly copyright?:string;
  readonly maxInstances?:number;
  readonly maxDraws?:number;
  readonly maxTriangles?:number;
  readonly maxGeometryBytes?:number;
}
export interface AuthorTextureReport extends BakedSurfaceReport {
  readonly key:string;
  /** True when embedding existing encoded local bytes directly. In this
   * case cpuBytes is zero because no decoded map backing is created. */
  readonly original:boolean;
}
export interface AuthorAssetReport extends AssetReport {
  readonly textureBytes:number;
  readonly surfaces:readonly AuthorTextureReport[];
  readonly catalog:readonly string[];
  readonly outputBytes:number|null;
}
export interface AuthorSurfaceReport extends BakedSurfaceReport {
  readonly catalog:readonly string[];
  readonly outputBytes:number|null;
}
type Result<R,Payload,Emit extends boolean>={
  readonly credits:string;
  readonly report:R & {readonly outputBytes:Emit extends true?number:null};
} & (Emit extends true?Payload:{readonly [K in keyof Payload]?:never});
export type AuthorAssetResult<Emit extends boolean=boolean>=Result<AuthorAssetReport,{
  readonly glb:Uint8Array;
  readonly sha256:string;
},Emit>;
export type AuthorSurfaceResult<Emit extends boolean=boolean>=Result<AuthorSurfaceReport,{
  readonly images:Channels<Uint8Array>;
  readonly sha256:Channels<string>;
},Emit>;

/** Node only. Returns a self-contained GLB or a check report. Never writes files. */
export function authorAsset(recipe:AuthorAssetRecipe,options?:AuthorAssetOptions & {emit?:true}):Promise<AuthorAssetResult<true>>;
export function authorAsset(recipe:AuthorAssetRecipe,options:AuthorAssetOptions & {emit:false}):Promise<AuthorAssetResult<false>>;
export function authorAsset(recipe:AuthorAssetRecipe,options:AuthorAssetOptions):Promise<AuthorAssetResult>;

/** Node only. Returns three lossless PNGs or a check report. Reading a
 * material/<id> as pixel input for baking requires the optional sharp peer. */
export function authorSurface(recipe:SurfaceRecipe,options?:AuthorSurfaceOptions & {emit?:true}):Promise<AuthorSurfaceResult<true>>;
export function authorSurface(recipe:SurfaceRecipe,options:AuthorSurfaceOptions & {emit:false}):Promise<AuthorSurfaceResult<false>>;
export function authorSurface(recipe:SurfaceRecipe,options:AuthorSurfaceOptions):Promise<AuthorSurfaceResult>;
