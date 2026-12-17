import type {DataTexture,MeshStandardMaterial,ShaderMaterial,Texture} from 'three';
import type {Lighting,SurfaceOptions} from './lighting.js';

type Pair=readonly [number,number];
type Axes=number|Pair;
type Bytes=Uint8Array|Uint8ClampedArray;
type MapName='color'|'normal'|'arm';
type RGB=`#${string}`;

export type SurfaceKind='solid'|'wood'|'stone'|'marble'|'metal'|'paint'|'fabric';
export type SurfacePattern='grid'|'stripes'|'checker'|'bricks'|'dots'|'wear'|'flecks'|'noise'|'scratches';

interface Effects {
  /** Hex sRGB, #RGB or #RRGGBB. */
  readonly color?:RGB;
  readonly roughness?:number;
  readonly metalness?:number;
  /** Additive relative height in [-1,1]. Negative values engrave. */
  readonly height?:number;
  readonly opacity?:number;
}
type Change={ [K in Exclude<keyof Effects,'opacity'>]:Required<Pick<Effects,K>> }[Exclude<keyof Effects,'opacity'>];
interface Placement {
  /** Center from the top left of each repeat. Defaults to [0.5,0.5]. */
  readonly at?:Pair;
  /** Fraction of a cell's dimensions. Defaults to 1. */
  readonly size?:Axes;
  /** Whole copies per axis. Defaults to 1. */
  readonly repeat?:Axes;
}
export type SurfaceLayer=Effects & (
  | (Change & {
    readonly pattern:SurfacePattern;
    /** Number of whole pattern repeats in a tile. */
    readonly scale?:Axes;
    readonly amount?:number;
    readonly offset?:Pair;
    readonly seed?:number;
  })
  | (Placement & {
    readonly pattern:'image';
    readonly source:string;
    readonly mask?:'alpha'|'luma';
  })
  | (Change & Placement & {
    readonly pattern:'stamp';
    /** Same-width rows. Space or dot clears, # paints, digits give 0/9 to 9/9 coverage. */
    readonly rows:readonly string[];
  })
);

interface Finish {
  readonly size?:Axes;
  readonly seed?:number;
  readonly tint?:RGB;
  readonly exposure?:number;
  readonly saturation?:number;
  readonly contrast?:number;
  readonly roughness?:number;
  readonly metalness?:number;
  readonly roughnessScale?:number;
  readonly ao?:number;
  readonly relief?:number;
  readonly heightFromColor?:number;
  readonly repeat?:Axes;
  readonly alphaTest?:number;
  readonly layers?:readonly SurfaceLayer[];
}
export type SurfaceRecipe=Finish & (
  | {readonly kind?:SurfaceKind; readonly color?:RGB; readonly accent?:RGB; readonly scale?:number; readonly source?:never}
  | {readonly source:string; readonly kind?:never; readonly color?:never; readonly accent?:never; readonly scale?:never}
);

/** Decoded, top-left RGBA8 rows. Use unassociated alpha and OpenGL +Y. */
export interface SurfaceSource {
  readonly width:number;
  readonly height:number;
  readonly albedo:Bytes;
  readonly normal?:Bytes;
  readonly orm?:Bytes;
  /** Optional linear grayscale, one unsigned byte per pixel. */
  readonly heightMap?:Bytes;
}
export interface SurfacePixels extends SurfaceSource {
  readonly albedo:Uint8Array;
  readonly normal:Uint8Array;
  readonly orm:Uint8Array;
}

export interface SurfaceRecipeOptions {
  readonly sources?:ReadonlyMap<string,SurfaceSource>|Readonly<Record<string,SurfaceSource>>;
  /** Limit on the output pixel count. Maximum 2048 squared. */
  readonly maxPixels?:number;
  /** GPU map payload budget, including the complete mip chain. */
  readonly maxBytes?:number;
  readonly anisotropy?:number;
}

export interface SurfaceReport {
  /** Null until the dimensions of an implicit-size base picture are known. */
  readonly width:number|null;
  readonly height:number|null;
  readonly bytes:number|null;
  readonly cpuBytes:number|null;
  readonly sources:readonly string[];
  readonly layers:number;
}
export type BakedSurfaceReport=SurfaceReport & {
  readonly width:number; readonly height:number; readonly bytes:number; readonly cpuBytes:number
};

export type SurfaceEncoder=(rgba:Uint8Array,width:number,height:number,name:MapName)=>Uint8Array|Promise<Uint8Array>;
export interface AuthoredSurface {
  /** Owned by the surface together with the three maps. */
  readonly material:MeshStandardMaterial;
  readonly maps:Readonly<Record<MapName,DataTexture>>;
  /** Backing arrays shared with maps. */
  readonly pixels:SurfacePixels;
  readonly bytes:number;
  report():BakedSurfaceReport;
  /** Creates a caller-owned Salt shader borrowing these maps. */
  surface(light:Lighting,options?:Omit<SurfaceOptions,'map'|'normalMap'>):ShaderMaterial;
  /** Encodes the three maps sequentially. PNG by default. */
  images(encoder?:SurfaceEncoder):Promise<Map<Texture,Uint8Array>>;
  /** After removing users, dispose once and drop the handle. */
  dispose():void;
}

export class SurfaceRecipeError extends RangeError {
  constructor(path:string,reason:string,code?:string);
  readonly path:string;
  readonly code:string;
}
/** JSON Schema Draft 7. Additional runtime checks apply to budgets and external images. */
export const surfaceSchema:Readonly<Record<string,unknown>>;
/** Preflight without baking. Omit sources to discover the source keys. */
export function validateSurface(recipe:SurfaceRecipe,options?:SurfaceRecipeOptions):SurfaceReport;
/** Produces new CPU buffers. No DOM or GPU required. */
export function composeSurface(recipe:SurfaceRecipe,options?:SurfaceRecipeOptions):SurfacePixels;
/** Compose and bind PBR maps. A renderer is only needed when drawing them. */
export function makeSurface(recipe:SurfaceRecipe,options?:SurfaceRecipeOptions):AuthoredSurface;
/** Copy a MaterialLibrary sample's decoded maps or authored RGBA8 DataTextures. */
export function surfacePixels(maps:Readonly<Record<MapName,Texture>>):SurfacePixels;
