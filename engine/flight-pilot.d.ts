import type {Aircraft,AircraftImpact,AircraftObstacle,AircraftOptions,AircraftReset,AircraftState} from './aircraft.js';

export interface FlightRunway{x?:number;y?:number;z?:number;yaw?:number;width?:number;length?:number}
export interface Waypoint{x:number;y:number;z:number;label?:string}
export type FlightMode='tour'|'start'|'approach'|'free';
export interface FlightPreset extends AircraftReset{mode:FlightMode;name?:string}
export interface FlightContact extends AircraftImpact{sea:boolean}
export interface FlightAxes{
  pitch?:number;roll?:number;yaw?:number;
  /** Absolute 0..1 throttle overrides the incremental thrust axis. */
  throttle?:number;thrust?:number;trim?:number;brake?:number;
}
export interface FlightPilotOptions{
  vehicle?:Pick<AircraftOptions,'mass'|'power'|'assist'|'hardLanding'>;
  route?:readonly Waypoint[];
  presets?:readonly FlightPreset[];
  start?:number;
  runway?:FlightRunway;
  obstacles?:readonly AircraftObstacle[];
  wind?:{x?:number;z?:number;gusts?:number};
  /** Additional paved areas at runway elevation. */
  paved?:(x:number,z:number,width:number)=>boolean;
  heightAt?:(x:number,z:number)=>number;
  seaLevel?:number|null;
  onImpact?:(event:FlightContact)=>void;
  sensitivity?:number;
  invertPitch?:boolean;
}
export class FlightPilot{
  constructor(options?:FlightPilotOptions);
  readonly sim:Aircraft;
  readonly state:AircraftState;
  readonly runway:Required<FlightRunway>;
  readonly route:readonly Waypoint[];
  readonly presets:readonly FlightPreset[];
  readonly auto:''|'tour'|'approach'|'start';
  readonly index:number;
  readonly mode:FlightMode;
  readonly course:number;
  readonly completed:number;
  readonly damage:number;
  readonly crashTime:number;
  readonly failure:''|'collision'|'gear'|'sea';
  readonly touch:AircraftImpact|null;
  readonly last:FlightContact|null;
  assist:boolean;
  sensitivity:number;
  invertPitch:boolean;
  reset(index?:number):AircraftState;
  setAuto(enable?:boolean):boolean;
  cycleFlaps():void;
  /** Returns the same interpolated pose object on every call. */
  advance(dt:number,axes?:FlightAxes):AircraftState;
}
