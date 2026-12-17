import type {FlightAxes} from './flight-pilot.js';

export const flightKeys:Readonly<Record<string,string>>;
export interface FlightControlsOptions{
  camera?:{drag(dx:number,dy:number):void;dolly(value:number):void;reset():void};
  keys?:Readonly<Record<string,string>>;
  keyboard?:HTMLCanvasElement|Window|false;
  action?:(name:string)=>void;
  request?:()=>void;
  modal?:()=>boolean;
  signal?:AbortSignal;
  stick?:HTMLElement;
  thumb?:HTMLElement;
  throttle?:HTMLElement;
  holds?:Iterable<HTMLElement>;
  gamepad?:number|false;
}
export interface FlightControls{
  /** A reused sample, including absolute throttle while its lever is held. */
  sample(dt:number):FlightAxes;
  clear():void;
  dispose():void;
}
export function bindFlightControls(canvas:HTMLCanvasElement,options?:FlightControlsOptions):FlightControls;
