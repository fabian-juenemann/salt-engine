import type {Object3D,PerspectiveCamera} from 'three';
import type {AircraftState} from './aircraft.js';

export type FlightView='chase'|'cockpit'|'orbit';
export type FlightCameraPose=Pick<AircraftState,'x'|'y'|'z'|'pitch'|'yaw'|'roll'> & Partial<AircraftState>;
export interface FlightCameraOptions{
  model?:{root?:Object3D;cockpit?:Object3D;setCockpit?(active:boolean):void};
  heightAt?:(x:number,z:number)=>number;
  reducedMotion?:boolean;
  view?:FlightView;
  look?:number;
  distance?:number;
  fov?:number;
  cockpitFov?:number;
  followRoll?:number;
  seaLevel?:number;
  far?:number;
  viewportHeight?:number|(()=>number);
  paused?:()=>boolean;
  request?:()=>void;
}
export class FlightCamera{
  constructor(camera:PerspectiveCamera,options?:FlightCameraOptions);
  readonly camera:PerspectiveCamera;
  readonly mode:FlightView;
  readonly zoom:number;
  /** Set before the next update when teleporting. */
  snap:boolean;
  setView(view:FlightView):void;
  reset():void;
  drag(dx:number,dy:number):void;
  dolly(amount:number):void;
  strike(speed:number):void;
  update(pose:FlightCameraPose,dt:number):PerspectiveCamera;
}
