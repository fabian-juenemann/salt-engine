import type {Group,Mesh,Object3D,Texture,Vector3} from 'three';
import type {Lighting} from './lighting.js';
import type {AircraftState,AircraftWheel} from './aircraft.js';
import type {FlightInstruments,FlightInstrumentsOptions} from './flight-instruments.js';

export interface AircraftLivery{
  paint?:string;stripe?:string;accent?:string;leather?:string;display?:string;registration?:string;
}
export interface AircraftModelOptions extends Omit<FlightInstrumentsOptions,'accent'>{
  environment?:Texture|null;
  light?:Lighting;
  livery?:AircraftLivery;
}
export type AircraftPose=Omit<Partial<AircraftState>,'wheels'> & {
  damage?:number;
  wheels?:readonly Partial<AircraftWheel>[];
};
export interface AircraftModel{
  readonly root:Group;
  readonly cockpit:Object3D;
  readonly hull:Mesh;
  readonly canopy:Mesh;
  readonly surfaces:readonly {mesh:Mesh;key:'flap'|'rudder'|'elevator'|'aileron';axis:Vector3;sign:number}[];
  readonly wheels:readonly {pivot:Group;housing:Mesh;roll:Mesh;y:number}[];
  readonly propeller:Mesh;
  readonly instruments:FlightInstruments;
  readonly stats:{triangles:number;geometryBytes:number;geometries:number;materials:number};
  setCockpit(enabled:boolean):void;
  update(pose:AircraftPose,dt?:number):void;
  dispose():void;
}
export function createAircraftModel(options?:AircraftModelOptions):AircraftModel;
