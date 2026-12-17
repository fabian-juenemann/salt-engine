import type {ColorRepresentation,DataTexture,Mesh,Object3D,ShaderMaterial,Texture} from 'three';
import type {AircraftState} from './aircraft.js';
import type {FlightRunway} from './flight-pilot.js';
import type {Frame} from './packed-parts.js';

export function flightHeading(pose:Partial<AircraftState>):number;
export class FlightReadout{
  constructor(interval?:number);
  readonly speed:number;
  readonly altitude:number;
  readonly climb:number;
  readonly heading:number;
  readonly throttle:number;
  readonly flaps:number;
  readonly warning:''|'stall'|'terrain';
  /** A new wall-clock FPS estimate on sample frames, null otherwise. */
  readonly fps:number|null;
  reset():void;
  invalidate():void;
  /** True when a HUD refresh is due. dt in seconds and now in milliseconds. */
  update(pose:Partial<AircraftState>,dt:number,paused?:boolean,now?:number):boolean;
}
export interface FlightMapOptions{
  lean?:boolean;
  waypoints?:readonly {x:number;z:number}[];
  runway?:FlightRunway;
  seaLevel?:number;
  terrainHeight?:(x:number,z:number)=>number;
}
export interface FlightMap{map:DataTexture;cx:number;cz:number;dx:number;dz:number}
export function createFlightMap(options?:FlightMapOptions):FlightMap;
export interface FlightInstrumentsOptions extends FlightMapOptions{
  accent?:ColorRepresentation;
  atlas?:Texture;
  routeMap?:FlightMap;
}
export interface FlightInstruments{
  readonly material:ShaderMaterial;
  readonly atlas:Texture;
  readonly routeMap:FlightMap;
  readonly mesh:Mesh|null;
  screen(frame:Frame|null,kind:'primary'|'chart'|'tach'|0|1|2,x?:number,y?:number,z?:number,width?:number,height?:number):void;
  mount(parent:Object3D):Mesh;
  update(pose:Partial<AircraftState>):void;
  dispose():void;
}
export function createFlightInstruments(options?:FlightInstrumentsOptions):FlightInstruments;
