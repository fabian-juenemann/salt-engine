import type {BufferGeometry,Material,Mesh,Camera,CubeTexture,IUniform,Scene,WebGLCubeRenderTarget,WebGLRenderer} from 'three';
import {ReflectionProbe,type ReflectionProbeOptions} from './reflections.js';
import type {GlassVolume} from './refract.js';
import type {Stage} from './runtime.js';

export class CaptureClock{
  /** Seconds of timing tolerance, default zero. */
  constructor(hz?:number,tolerance?:number);
  hz:number;
  readonly tolerance:number;
  readonly last:number;
  readonly epoch:number;
  /** True when a requested image differs or the time slot elapsed. Does not advance the clock. */
  due(time:number,camera?:Camera|null,force?:boolean):boolean;
  /** Call after a successful capture. Keep camera argument consistent with due(). */
  mark(time:number,camera?:Camera|null):this;
  /** Forget the last successful image but retain the monotone epoch. */
  reset():this;
}

export interface GlassSchedule{
  active?:()=>boolean;
  changing?:()=>boolean;
  hz?:number;
  /** Stable primitive or object identity until the next discrete scene edit. */
  revision?:()=>unknown;
}
/** Borrows a stage and volume. Dispose the binding before disposing the volume. */
export function scheduleGlass(stage:Stage,volume:GlassVolume,options?:GlassSchedule):{dispose():void};

/** Borrow replacement mesh parts for a synchronous secondary render. */
export class CaptureProxy{
  add(mesh:Mesh,replacements:{geometry?:BufferGeometry;material?:Material|Material[]}):this;
  run<T>(draw:()=>T):T;
  run<V,T>(draw:(value:V)=>T,value:V):T;
}

export interface BlendedProbeOptions extends ReflectionProbeOptions{
  /** Cross-fade duration in seconds. Default 0.09. */
  fade?:number;
  /** Minimum seconds between animated updates. Default 0.135. */
  interval?:number;
  /** Minimum combined phase and rain change during animation. Default 0.015. */
  threshold?:number;
  /** Release the spare cube after this many seconds at rest. Default 0.75. */
  idle?:number;
  /** Positive finite scene exposure used only for compensation between captures. */
  gain?:(phase:number,rain:number)=>number;
}
export class BlendedProbe extends ReflectionProbe{
  constructor(options?:BlendedProbeOptions);
  readonly previous:WebGLCubeRenderTarget|null;
  readonly uniforms:ReflectionProbe['uniforms'] & {
    priorRoom:IUniform<CubeTexture|null>;
    roomMix:IUniform<number>;
  };
  /** Drop the spare target, keeping the latest completed cube. */
  release():void;
  /** Discard cached imagery, for example on graphics restoration. */
  reset():this;
}

export interface ProbeSignal{
  phase?:number;
  rain?:number;
  revision?:unknown;
  animated?:boolean;
}
export class ProbeQueue{
  /** Borrows probes in descending priority for ties. */
  constructor(probes:Iterable<BlendedProbe>);
  readonly probes:readonly BlendedProbe[];
  readonly next:BlendedProbe|null;
  readonly blending:boolean;
  update(time:number,signal?:ProbeSignal):this;
  /** Spend the selected slot once. Pass true to warm every due cube at once. */
  capture(renderer:WebGLRenderer,scene:Scene,all?:boolean):number;
  reset():this;
}
