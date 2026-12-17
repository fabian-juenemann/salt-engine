/** Horizontal world coordinates in metres, with Y pointing up. */
export interface FrontCell {
  x:number;
  z:number;
  /** Cloud half-width along local X. */
  radius:number;
  /** Cloud half-width along local Z, defaults to radius. */
  depth?:number;
  /** Positive yaw rotates +X towards -Z, in radians. */
  yaw?:number;
  /** Independent translation in metres per second. */
  vx?:number;
  vz?:number;
  /** Peak local contributions in [0,1]. Both default to one. */
  rain?:number;
  cloud?:number;
  /** Extra wind along the track, defaults to 0.3 times rain. */
  gust?:number;
}
export interface FrontShelter {
  x:number;
  z:number;
  /** Full dimensions in metres. */
  width:number;
  depth:number;
  height:number;
  yaw?:number;
  /** Wind transmission from 0 (solid) to 1 (open). */
  porosity?:number;
  /** Fraction of vertical rain intercepted. Defaults to 1 minus porosity. */
  roof?:number;
}
export interface FrontOptions {
  min?:readonly [x:number,z:number];
  max?:readonly [x:number,z:number];
  /** Nodes along each axis, including both endpoints. 2 to 513, default 33. */
  resolution?:number;
  seed?:number;
  cells?:readonly FrontCell[];
  shelters?:readonly FrontShelter[];
  /** Metres per second at full intensity. Defaults to 0.00002 m/s. */
  rainRate?:number;
  /** Metres per second at maximum drying. Defaults to 0.000001 m/s. */
  dryRate?:number;
}
/** Reads the matching fields of WeatherFrame. All scalar inputs are normalized. */
export interface FrontWeather {
  flow?:{x:number;z:number};
  rain?:number;
  cloud?:number;
  day?:number;
  humidity?:number;
}
export interface FrontSample {
  /** Wind travels towards this XZ direction. Magnitude is in [0,1]. */
  windX:number;
  windZ:number;
  wind:number;
  cloud:number;
  /** Rain before and after local interception, respectively. */
  skyRain:number;
  rain:number;
  /** Fraction of wind removed. Zero means exposed. */
  shelter:number;
  /** Local wind-wave drive in [0,1]. */
  wave:number;
  drying:number;
  /** Rain above roofs, rain reaching the surface and evaporation, in m/s. */
  skyRainRate:number;
  rainRate:number;
  evaporation:number;
}
/** Matches a RunoffField. x,z describe the lower corner of the first cell. */
export interface FrontGrid {
  width:number;
  height:number;
  cellSize:number;
  x:number;
  z:number;
}
export class WeatherFronts {
  constructor(options?:FrontOptions);
  readonly minX:number;
  readonly minZ:number;
  readonly stepX:number;
  readonly stepZ:number;
  readonly resolution:number;
  readonly rainRate:number;
  readonly dryRate:number;
  /** CPU grid storage only. */
  readonly bytes:number;
  readonly time:number;
  readonly revision:number;
  /** Absolute local seconds, including negative values for preroll. */
  update(seconds:number,weather?:FrontWeather):this;
  /** Reuses an internal result unless a caller-owned target is supplied. */
  sample(x:number,z:number):FrontSample;
  sample<T extends object>(x:number,z:number,out:T):T&FrontSample;
  /** Write rain above roofs and local evaporation in m/s at cell centres. */
  force(field:FrontGrid,rainOut:Float32Array|Float64Array,evaporationOut:Float32Array|Float64Array,
    materialFactor?:number|Float32Array|Float64Array):this;
  /** Local evaporation in m/s, scaled by a nonnegative material factor. */
  dry(x:number,z:number,materialFactor?:number):number;
}
