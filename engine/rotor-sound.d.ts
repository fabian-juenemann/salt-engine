export interface RotorSoundOptions {
  destination?:AudioNode;
  /** Supply a dedicated bus to enable the optional warning oscillator. */
  warning?:AudioNode;
  blades?:number;
  volume?:number;
}
export interface RotorPose {
  rpm:number;
  throttle?:number;
  /** Positive metres per second. */
  airspeed?:number;
  stall?:number;
  grounded?:boolean;
  beta?:number;
  x?:number;
  y?:number;
  z?:number;
  /** Direct stereo offset in place of the listener-relative projection. */
  pan?:number;
}
export interface RotorView {
  interior?:boolean;
  damage?:number;
  camera?:{position:{x:number;y:number;z:number};matrixWorld:{elements:ArrayLike<number>}};
}
export interface RotorSoundReport {
  voices:number;
  nodes:number;
  pcmBytes:number;
  bankUsers:number;
  disposed:boolean;
  writes:number;
  bladeHz:number;
}
export class RotorSound {
  constructor(context:BaseAudioContext,options?:RotorSoundOptions);
  readonly bytes:number;
  readonly voices:number;
  readonly disposed:boolean;
  update(pose:RotorPose,view?:RotorView):this;
  report():RotorSoundReport;
  dispose():void;
}
