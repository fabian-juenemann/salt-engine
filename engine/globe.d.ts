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
  /** Linear red opacity proxy. */
  clouds?:Texture|null;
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
  cloudOpacity?:number;
  /** Seconds. */
  time?:number;
  sunPower?:number;
  airPower?:number;
  /** Ocean wind speed in m/s, 0 to 60. */
  wind?:number;
  nightPower?:number;
  /** Omit ripple detail, cloud edge lighting and topographic normals. */
  lean?:boolean;
}

/** Analytic unit globe, conventional perspective projection and positive uniform scale. */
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
