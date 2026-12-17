export type RoadMaterial='asphalt'|'concrete'|'cobble'|'paint'|'steel'|'gravel'|'dirt'|'grass'|'leaves'|'sand'|'mud'|'snow'|'ice';
export interface RoadContact {
  material:RoadMaterial;
  /** Effective wetness in [0,1], including a local water film. */
  wetness:number;
  /** Standing water in metres. */
  water:number;
  /** Longitudinal and lateral friction coefficients for game physics. */
  grip:number;
  side:number;
  /** Rolling resistance coefficient. */
  rolling:number;
  /** Surface texture, loose particles and softness, each in [0,1]. */
  roughness:number;
  loose:number;
  softness:number;
}
export interface RoadSample extends RoadContact {
  /** World Y in metres, followed by dh/dx and dh/dz. */
  height:number;
  dx:number;
  dz:number;
}
export type RoadProfile=Readonly<Omit<RoadContact,'wetness'|'water'> & {wetGrip:number;wetRolling:number}>;
export const roadSurfaces:Readonly<Record<RoadMaterial,RoadProfile>>;
export function roadContact<T extends object={}>(material?:RoadMaterial,wetness?:number,out?:T,water?:number):T & RoadContact;
export type RoadPoint=readonly [number,number];
export interface RoadGrid {
  columns:number;
  rows:number;
  /** Metres per cell. Defaults to 1. */
  step?:number;
  /** XZ of the first sample, defaults to [0,0]. */
  origin?:RoadPoint;
  /** Metre offsets from the base plane, increasing X first, then Z. */
  heights:readonly number[]|Float32Array|Float64Array;
}
export interface RoadRuts {
  /** Centre-to-centre distance of the two channels, in metres. */
  spacing:number;
  /** Full width and maximum depth of each channel, in metres. */
  width:number;
  depth:number;
}
export type RoadZone={
  material?:RoadMaterial;
  wetness?:number;
  water?:number;
  /** Additive height in metres. */
  lift?:number;
  /** Positive transition distance inside the edge in metres, default 0.45. */
  feather?:number;
} & (
  | {rect:readonly [number,number,number,number]}
  | {circle:readonly [number,number,number]}
  | {path:readonly RoadPoint[];width:number;crown?:number;ruts?:RoadRuts}
);
export interface RoadSurfaceRecipe {
  material?:RoadMaterial;
  wetness?:number;
  water?:number;
  /** World Y at the origin before grid and zone offsets. */
  height?:number;
  /** dh/dx and dh/dz of the base plane. */
  slope?:RoadPoint;
  grid?:RoadGrid;
  zones?:readonly RoadZone[];
}
export class RoadSurface {
  constructor(recipe?:RoadSurfaceRecipe);
  wetness:number;
  /** Return the supplied mutable object, preserving unrelated fields. */
  sample<T extends object={}>(x:number,z:number,out?:T):T & RoadSample;
}
