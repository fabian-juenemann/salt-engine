import type {FixedStep} from './time.js';
import type {RoadContact,RoadMaterial,RoadSample} from './road-surface.js';

export interface AirVelocity {x:number;y:number;z:number}
/** Velocity of the air in world axes, m/s. Set out and return it, or return a tuple. */
export type AircraftWind = AirVelocity | readonly [number,number,number] |
  ((x:number,y:number,z:number,time:number,out:AirVelocity)=>AirVelocity|readonly [number,number,number]|void);
export interface AircraftSurface extends Partial<RoadContact> {
  height:number;
  dx:number;
  dz:number;
}
export type AircraftSurfaceSampler =
  (x:number,z:number,out:AircraftSurface)=>Partial<RoadSample>|number|void;
/** Constant Y, RoadSurface-compatible sampler or callback. Defaults to dry asphalt at Y=0. */
export type AircraftGround = number | AircraftSurfaceSampler | {sample:AircraftSurfaceSampler};

export interface AircraftObstacle {
  /** World centre and full box dimensions, metres. */
  x:number;y:number;z:number;
  width:number;height:number;depth:number;
  id?:string|number;
}
export interface AircraftImpact {
  type:'landing'|'hard-landing'|'collision';
  part:'nose'|'left'|'right'|'body'|'tail'|'leftWing'|'rightWing'|'propeller';
  /** Normal closing speed in m/s and estimated impact energy in joules. */
  speed:number;energy:number;
  x:number;y:number;z:number;time:number;
  id?:string|number;
}
export interface AircraftOptions {
  /** Kilograms, 800 to 1400. Default 1050. */
  mass?:number;
  /** Rated shaft power in W, 90000 to 190000. Default 140000. */
  power?:number;
  /** Threshold in m/s, 1.5 to 8. Default 3.2. */
  hardLanding?:number;
  /** Surface-based assistance with trim, bank and crosswind. Default true. */
  assist?:boolean;
  ground?:AircraftGround;
  wind?:AircraftWind;
  obstacles?:readonly AircraftObstacle[];
  /** A borrowed event valid during this synchronous call. Apply gameplay responses after advance. */
  onImpact?:(event:Readonly<AircraftImpact>)=>void;
}

export interface AircraftControls {
  /** Throttle, brake and flap fraction from 0 to 1. */
  throttle?:number;brake?:number;flaps?:number;
  /** Inputs from -1 to 1. Positive roll banks left, pitch pulls up, yaw turns left. */
  roll?:number;pitch?:number;yaw?:number;
  /** Positive trim raises the nose. */
  trim?:number;
  /** Override assistance for this advance only. */
  assist?:boolean;
}
export interface AircraftReset {
  /** Centre of mass in metres. Omit y to sit on the current surface. */
  x?:number;y?:number;z?:number;
  /** Initial orientation, YXZ radians. Positive pitch points down, positive roll raises the left wing. */
  yaw?:number;pitch?:number;roll?:number;
  pitchRate?:number;yawRate?:number;rollRate?:number;
  /** Horizontal speed along heading, m/s. Explicit world velocity components override it. */
  speed?:number;vx?:number;vy?:number;vz?:number;
  throttle?:number;brake?:number;flaps?:number;trim?:number;
}
export interface AircraftWheel {
  /** World wheel centre, load in N and upward suspension travel from static in metres. */
  x:number;y:number;z:number;load:number;compression:number;
  /** Steering about local +Y, spin about local +X in radians, angular speed in rad/s. */
  steer:number;spin:number;omega:number;
  grounded:boolean;
  material:RoadMaterial;wetness:number;water:number;grip:number;roughness:number;height:number;
}
export interface AircraftState {
  /** Centre of mass and local-to-world unit quaternion. */
  x:number;y:number;z:number;qx:number;qy:number;qz:number;qw:number;
  /** YXZ Euler display angles. +yaw turns left, +pitch lowers nose, +roll raises left wing. */
  yaw:number;pitch:number;roll:number;
  /** Body angular rates about Y, X, Z in rad/s. */
  yawRate:number;pitchRate:number;rollRate:number;
  vx:number;vy:number;vz:number;
  /** Signed longitudinal speed, horizontal ground speed, true airspeed and vertical speed in m/s. */
  speed:number;groundSpeed:number;airspeed:number;verticalSpeed:number;
  /** Centre of mass altitude, local terrain height and their difference in metres. */
  altitude:number;height:number;agl:number;
  windX:number;windY:number;windZ:number;
  /** Angle of attack and sideslip in radians. Stall cue from 0 to 1. */
  alpha:number;beta:number;stall:number;stalled:boolean;
  /** Proper load along local +Y in g, aerodynamic and propulsive forces in newtons. */
  loadFactor:number;lift:number;drag:number;thrust:number;
  grounded:boolean;contacts:number;
  throttle:number;brake:number;flaps:number;trim:number;
  /** Engine rpm and unwrapped propeller angle about +Z. */
  rpm:number;propeller:number;
  /** Left aileron +X (right opposite), elevator +X, rudder +Y, flap +X. Radians. */
  aileron:number;elevator:number;rudder:number;flap:number;
  /** Simulated seconds and horizontal distance in metres. */
  time:number;distance:number;
  /** Nose, left main, right main. */
  wheels:[AircraftWheel,AircraftWheel,AircraftWheel];
}

/** Standalone civilian game aircraft. +Y up, +Z forward, +X left. */
export class Aircraft {
  constructor(options?:AircraftOptions);
  readonly mass:number;
  readonly power:number;
  readonly hardLanding:number;
  readonly ground:AircraftGround;
  wind:AircraftWind;
  assist:boolean;
  onImpact?:AircraftOptions['onImpact'];
  readonly clock:FixedStep;
  readonly sleeping:boolean;
  readonly state:Readonly<AircraftState>;
  readonly wheels:AircraftState['wheels'];
  reset(options?:AircraftReset):this;
  wake():this;
  /** Seconds. Tracks throttle, flap and trim setpoints when omitted. Other axes spring to neutral. */
  advance(dt:number,controls?:AircraftControls):this;
  /** Use a separate reusable object. Includes interpolated wheel data. */
  sample<T extends object={}>(out?:T):T & AircraftState;
}
