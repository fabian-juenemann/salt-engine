import type {Mesh,Object3D} from 'three';
import type {AssetRecipe,AssetRecipeOptions,AssetReport,AuthoredAsset,RecipeMaterial,RecipePart,RecipeSource} from './asset-recipe.js';
import type {SurfaceRecipe} from './surface-recipe.js';
import type {Stage} from './runtime.js';
import type {AssetPoolReport} from './lifetime.js';

export interface PreviewRecipe extends AssetRecipe{
  readonly surfaces?:Readonly<Record<string,SurfaceRecipe>>
}
type Editable<T>=T extends object?{-readonly [K in keyof T]:Editable<T[K]>}:T;
type Selection=Pick<RecipeSource,'path'|'indices'>;
export const maxRecipeText:number;
/** Parses a bounded local draft. Shape and surface validation happens in build. */
export function readPreviewRecipe(text:string):Record<string,unknown>;
export function printPreviewRecipe(recipe:PreviewRecipe|RecipePart|SurfaceRecipe):string;
export function previewPart(recipe:PreviewRecipe,source:Selection):{
  part:RecipePart;key:string;mat:RecipeMaterial;surface:SurfaceRecipe|undefined
};
export function partRecipe(recipe:PreviewRecipe,source:Selection):Editable<RecipePart>;
/** A private draft. The returned part is inside recipe at path, with no remaining repeat indices. */
export function isolatePart(recipe:PreviewRecipe,source:Selection):{
  recipe:Editable<PreviewRecipe>;part:Editable<RecipePart>;path:string;key:string
};

export interface PreviewRow extends RecipeSource{
  readonly order:number;readonly mesh:Mesh;readonly instance:number
}
export interface RecipeModel{
  readonly recipe:PreviewRecipe;
  readonly asset:AuthoredAsset;
  readonly stats:AssetReport;
  /** Estimated map payload for referenced names, before sharing. */
  readonly bytes:number;
  readonly meshRefs:readonly PreviewRow[];
  row(hit:{object:Object3D;instanceId?:number|undefined}):PreviewRow|undefined;
  /** Keep this handle alive until encoding finishes. */
  glb():Promise<Uint8Array>;
  /** Detach the root first. Release after the next draw or before the next build. */
  retire(stage:Pick<Stage,'use'>):void;
  dispose():void
}
export interface RecipePreviewOptions{
  bytes?:number;idleBytes?:number;maxMapBytes?:number;maxWork?:number;maxPixels?:number;anisotropy?:number;
  limits?:Pick<AssetRecipeOptions,'maxDraws'|'maxInstances'|'maxTriangles'|'maxBytes'|'instance'|'detail'>
}
export class RecipeHistory{
  constructor(limit?:number);
  readonly undo:number;
  readonly redo:number;
  peek(action:'undo'|'redo'):{input:string;selection:RecipeSource|undefined}|undefined;
  commit(previous:PreviewRecipe,source?:RecipeSource,action?:'edit'|'undo'|'redo'):void;
  clear():void
}
export class RecipePreview{
  constructor(options?:RecipePreviewOptions);
  report():AssetPoolReport;
  build(recipe:PreviewRecipe|string):Promise<RecipeModel>;
  dispose():void
}
