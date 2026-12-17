/** SI units. The first four contacts are front left, front right, rear left and rear right. */
export interface VehicleSoundWheel {
  x?:number;
  y?:number;
  z?:number;
  /** Normal force, N. Zero force mutes this wheel. */
  load?:number;
  /** Suspension compression in metres, relative to static ride height. */
  compression?:number;
  steer?:number;
  spin?:number;
  /** Angular velocity in rad/s. */
  omega?:number;
  /** Signed longitudinal slip ratio. */
  slip?:number;
  /** Signed lateral slip angle in radians. */
  angle?:number;
  skid?:number;
  grounded?:boolean;
  material?:string;
  wetness?:number;
  /** Standing water in metres. */
  water?:number;
  loose?:number;
  softness?:number;
  roughness?:number;
  grip?:number;
  height?:number;
}
export interface VehicleSoundPose {
  /** Signed forward speed in m/s. */
  speed:number;
  lateral?:number;
  vx?:number;
  vy?:number;
  vz?:number;
  yawRate?:number;
  pitchRate?:number;
  rollRate?:number;
  steer?:number;
  throttle?:number;
  brake?:number;
  handbrake?:number|boolean;
  /** Engine speed in rotations per minute. Set to zero when stopped. */
  rpm:number;
  /** Reverse is -1. Neutral is 0. */
  gear?:number;
  acceleration?:number;
  cornering?:number;
  /** Monotonic simulation time in seconds, defaults to context.currentTime. */
  time?:number;
  distance?:number;
  wheels?:readonly VehicleSoundWheel[];
}
export interface VehicleSoundOptions {
  /** Output in the same context. Defaults to context.destination. */
  destination?:AudioNode;
  /** Linear 0 to 1. Defaults to 0.7. */
  volume?:number;
  /** Optional borrowed, loop-ready recording. Keep its lease through disposal. */
  idle?:AudioBuffer|null;
  /** Reference idle RPM from 300 to 2500. Defaults to 780. */
  idleRpm?:number;
}
export interface VehicleSoundReport {
  running:boolean;
  paused:boolean;
  disposed:boolean;
  interior:boolean;
  /** Allocated native sources including modulation, transients and any fading graph. */
  voices:number;
  nodes:number;
  events:number;
  /** Shared generated PCM bytes per context, excluding the borrowed idle. */
  pcmBytes:number;
  bankUsers:number;
  idleBytes:number;
  updates:number;
  changes:number;
  impacts:number;
  shifts:number;
  splashes:number;
  rpm:number;
  firingHz:number;
  speed:number;
  gear:number;
  motor:number;
  load:number;
  coast:number;
  grounded:number;
  roughness:number;
  wetness:number;
  water:number;
  slip:number;
  road:number;
  grit:number;
  skid:number;
  spray:number;
  wind:number;
  roadPan:number;
  gritPan:number;
  skidPan:number;
  sprayPan:number;
  cutoff:number;
}
export class VehicleSound {
  constructor(context:BaseAudioContext,options?:VehicleSoundOptions);
  readonly paused:boolean;
  readonly disposed:boolean;
  readonly volume:number;
  /** Call after the host unlocks audio, then once per rendered or simulated step. */
  update(pose:VehicleSoundPose,options?:{interior?:boolean}):this;
  /** Fade and stop. A fresh update starts the resumed graph. */
  pause(flag?:boolean):this;
  report():VehicleSoundReport;
  /** Idempotent. Never closes the context or disconnects the host bus. */
  dispose():void;
}
