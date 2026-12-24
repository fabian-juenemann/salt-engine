import type {BufferGeometry,Mesh,Quaternion,ShaderMaterial,Texture,Vector3} from 'three';

/** Degrees, positive north and east. */
export interface GlobeProjection {
  latitude?:number;
  longitude?:number;
}
export interface GlobeFrame {
  readonly east:Vector3;
  readonly up:Vector3;
  readonly south:Vector3;
  readonly quaternion:Quaternion;
  /** Metres per radius in the local Mercator frame. */
  readonly radius:6378137;
}
export function globeFrame(projection?:GlobeProjection):GlobeFrame;

export interface GlobeTile {
  texture:Texture|null;
  /** Full side in metres at the pin, coarse tiles first. */
  meters:number;
  /** Linear reference brightness to divide out. Defaults to 1. */
  gain?:number;
  /** Contribution in [0,1] before the edge feather. */
  mix?:number;
}
export interface GroundTilesOptions {
  /** One to three concentric tiles. The first is required and fully opaque. */
  tiles:readonly GlobeTile[];
  cameraGain?:number;
  /** Edge haze amount, 0 to 1. */
  mist?:number;
  /** Linear RGB. The material stores a copy. */
  mistColor?:Vector3;
  /** Full-weight inner radius as a fraction of the third tile side, 0 to .497. */
  innerCore?:number;
}

/** Linear colour material for a centred XZ plane, in metres. Textures stay caller owned. */
export class GroundTiles extends ShaderMaterial {
  constructor(options:GroundTilesOptions);
  /** Full width of the outer image in metres. */
  readonly meters:number;
  /** GLSL saltGroundColour(vec2 eastNorth, vec2 dx, vec2 dy) for a second surface sharing uniforms. */
  readonly fragmentHeader:string;
  readonly disposed:boolean;
  cameraGain:number;
  mist:number;
  innerCore:number;
  /** Replace the tiles in place. The number of layers must stay fixed. */
  setTiles(tiles:readonly GlobeTile[]):this;
  setTileMix(index:number,mix:number):this;
  dispose():void;
}

export interface GlobeMaps {
  /** Global sRGB albedo, wrap S, north up. All textures are borrowed. */
  day?:Texture|null;
  /** Linear RGB. R night emission, G water, B elevation divided by 8500 m. */
  surface?:Texture|null;
  /** Red. Visual density, linear, or with cloudAlbedo the cloud reflectance divided by it, in an sRGB or linear texture. */
  clouds?:Texture|null;
}
/** Thins the cloud layer around one place. Radii in degrees of arc. */
export interface GlobeCloudGap {
  latitude:number;
  longitude:number;
  /** Fully thinned inside this radius, default 16. At least 0. */
  inner?:number;
  /** Unchanged outside this radius, default 32. At least .01 above inner, up to 90. */
  outer?:number;
  /** 0 to 1, default 1. */
  amount?:number;
}
export interface GlobeOptions extends GlobeMaps {
  /** Direction towards the sun in world space, held by reference. */
  sun?:Vector3;
  projection?:GlobeProjection;
  tiles?:readonly GlobeTile[];
  /** Linear exposure multiplier on albedo before lighting. */
  cameraGain?:number;
  /** 1 selects an unlit flat plane tangent to the pin. Use close to the pin. */
  groundMix?:number;
  /**
   * 0 to 1, default 1. The layer is a shell 6 km up, seen from above. It also
   * fades out while the camera sinks from 30 to 10 km above the surface.
   */
  cloudOpacity?:number;
  /** Seconds. */
  time?:number;
  sunPower?:number;
  airPower?:number;
  /** Ocean wind speed in m/s, 0 to 60. */
  wind?:number;
  nightPower?:number;
  /**
   * Cloud reflectance of a full red value, .001 to .98. The map then holds the
   * reflectance of the cloud alone, drawn without added detail, and light
   * follows a two-stream layer above the ground. The default 0 keeps the visual
   * density model. Fixed after creation.
   */
  cloudAlbedo?:number;
  cloudGap?:GlobeCloudGap|null;
  /** Omit ripple detail, cloud edge lighting and topographic normals. */
  lean?:boolean;
}

/**
 * Analytic unit globe, conventional perspective projection and positive uniform
 * scale. The camera stays above the surface. Clouds need 30 km for full strength.
 */
export class Globe extends Mesh<BufferGeometry,ShaderMaterial>{
  constructor(options?:GlobeOptions);
  readonly frame:GlobeFrame;
  readonly disposed:boolean;
  sun:Vector3;
  groundMix:number;
  cloudOpacity:number;
  time:number;
  cameraGain:number;
  wind:number;
  sunPower:number;
  airPower:number;
  nightPower:number;
  /** Strength of the current cloud gap, 0 to 1. Stays 0 without a gap. */
  cloudGapAmount:number;
  setCloudGap(gap?:GlobeCloudGap|null):this;
  setMaps(maps?:GlobeMaps):this;
  setTiles(tiles:readonly GlobeTile[]):this;
  setTileMix(index:number,mix:number):this;
  /** Releases the internal LUT, geometry and material only. */
  dispose():void;
}

export interface MoonMaps {
  day?:Texture|null;
  /** Linear red. Decoded elevation = R * 22000 - 10000 metres. */
  height?:Texture|null;
}
export interface MoonOptions extends MoonMaps {
  sun?:Vector3;
  sunPower?:number;
  earthshine?:number;
  relief?:number;
}
/** For a SphereGeometry with equirectangular UVs. */
export class MoonMaterial extends ShaderMaterial {
  constructor(options?:MoonOptions);
  readonly disposed:boolean;
  sun:Vector3;
  sunPower:number;
  earthshine:number;
  relief:number;
  setMaps(maps?:MoonMaps):this;
  dispose():void;
}
