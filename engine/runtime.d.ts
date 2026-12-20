import type {WebGLRenderer,Camera,Scene,PerspectiveCamera,Vector2,Object3D} from 'three';
import {ResolutionBudget} from './budget.js';
import type {FrameSpike,SpikeLog} from './frame-audit.js';
import type {RenderModes,BudgetEvent,BudgetReason} from './render-modes.js';
import type {WorldClock} from './world-clock.js';
import type {Pacing30} from './pacing30.js';
import type {PrepassReport} from './prepass.js';
export type {FrameSpike} from './frame-audit.js';
export type RenderSortItem={id:number,groupOrder:number,renderOrder:number,z:number,material:{id:number},materialVariant?:number};
export function frontToBack(a:RenderSortItem,b:RenderSortItem):number;
export interface FrameDistribution{
  mean:number;p50:number;p95:number;p99:number;max:number;samples:number;over40:number;
}
export interface FrameReport{
  fps:number;frame:FrameDistribution|null;cpu:FrameDistribution|null;gpu:FrameDistribution|null;
}
/** Timing segments of one frame. 'other' is everything outside a marked pass, for example frame tasks. */
/**
 * The M2 frame-core buckets prepass, vis and sky appear in passMs once a frame marks one of them;
 * so do the M3 buckets ssr and taau.
 */
export type PassName='scene'|'ao'|'post'|'shadows'|'mirrors'|'other'|'prepass'|'vis'|'sky'|'ssr'|'taau';
/**
 * Smoothed milliseconds per pass over recent frames, 0 for a pass that did not run. total is the sum.
 * With EXT_disjoint_timer_query_webgl2 these are graphics processor times, otherwise the script time
 * between the marks (passSource tells which).
 */
export interface PassTimes{scene:number;ao:number;post:number;shadows:number;mirrors:number;other:number;
  /** M2 pipeline (LensPass.setPipeline): depth, normal and velocity prepass. Present once marked. */
  prepass?:number;
  /** M2 pipeline: visibility buffer. Present once marked. */
  vis?:number;
  /** M2 pipeline: sky images, sky pass and aerial setup. Present once marked. */
  sky?:number;
  /** M3 pipeline: half-resolution screen-space reflections. Present once marked. */
  ssr?:number;
  /** M3 pipeline: temporal upscaler resolve (replaces TAA and EASU). Present once marked. */
  taau?:number;
  total:number}
export interface FrameErrorInfo{
  message:string;stack:string;
  /** 'step' for stage.step, 'task' for stage.use() tasks, 'budget' for onBudget listeners. */
  source:'step'|'task'|'budget';
  frame:number;time:number;
}
/**
 * Exceptions thrown by frame callbacks. Errors of step and tasks still propagate, and the frame loop keeps running.
 * Errors of onBudget listeners stop at the Stage; the first one is logged once.
 */
export interface FrameErrors{count:number;first:FrameErrorInfo|null}
export interface UnlockedMeasure{
  /** Frames that delivered a graphics or script time. */
  frames:number;
  /** Frames per second reached without a frame limit, and the mean frame interval. */
  fps:number;frameMs:number;
  /** Graphics processor time per frame without a frame limit. Null without timer queries. */
  gpu:FrameDistribution|null;
  passMs:PassTimes|null;passSource:'gpu'|'cpu'|null;
  /** The pace before the probe in frames per second, 0 for the rate of the display. */
  lockedFps:number;
  /** Measured refresh rate of the display. */
  refreshHz:number;
  /** Wall time of the probe. */
  ms:number;
}
export interface RevealOptions{
  /** New shader programs compiled per frame at most. Default 1. */
  perFrame?:number;
}
export interface RevealResult{
  /** Shader programs the reveal linked. */
  compiled:number;
  /** Frames between the call and the reveal. */
  frames:number;ms:number;
}
export interface StageReport extends FrameReport{
  /** Size of the rendered scene. */
  width:number;height:number;
  /** Size of the canvas. Differs from width and height only when a render mode enlarges the image. */
  outputWidth:number;outputHeight:number;
  /** Name of the render mode, or 'default'. */
  mode:string;
  /** Mode the app asked for. Same as mode unless the engine had to choose another one. */
  requestedMode:string;
  /** Frames per second the render mode aims for now, 60 or 30 for cinema. The pace of the Stage without a mode, 0 without a limit. */
  modeFps:number;
  /** Why the mode runs at modeFps, for example 'gpu-budget' after cinema went to a steady 30. Null at the planned rate. */
  modeReason:BudgetReason|null;
  /** Subrect resolution (photoreal30), null when off. */
  subrect:StageSubrectReport|null;
  /** GPU-p90 governor (photoreal30), null when off. */
  governor:StageGovernorReport|null;
  /** Depth prepass of the pass, null without one. */
  prepass:PrepassReport|null;
  /** Programs linked after markWarm() outside reveal(). Null before markWarm(). Gate 1 wants 0. */
  programsAfterReveal:number|null;
  /** photoreal30 parts the Stage runs without (for example 'subrect: ...' with temporal motion slots), [] when complete, null outside photoreal30. */
  photorealReasons:string[]|null;
  /** Real pace of the Stage in frames per second, 0 for the rate of the display. A steady 30 is 36 on a 144 Hz display. */
  targetFps:number;
  /** Refresh rate of the display and its interval in milliseconds, as the pacer uses them (snapped to a panel rate). */
  measuredRefreshHz:number;vsyncMs:number;
  /** Raw animation-frame timing behind measuredRefreshHz, for cadence diagnostics. */
  pacing:StagePacingReport;
  /** Recent budget steps of the render mode, oldest first, at most 32. */
  downshifts:BudgetEvent[];
  frameErrors:FrameErrors;
  /** Time per pass. Null before the first measured frame. */
  passMs:PassTimes|null;
  /** 'gpu' for timer queries, 'cpu' for script time between the marks. */
  passSource:'gpu'|'cpu'|null;
  /** Worst long frames with their causes, and the number of all long frames. */
  spikes:FrameSpike[];spikeCount:number;
  scale:number;draws:number;triangles:number;
  geometries:number;textures:number;programs?:number;
}
export interface StagePacingReport{
  /** Refresh period the pacer uses, ms (vsyncMs). */
  periodMs:number;
  /** Measured rate before the panel snap, Hz. */
  rawHz:number;
  /** Mean animation-frame delta after a drawn tick, ms. Larger than idleMs when long draws move the browser's frame clock. */
  postDrawMs:number;
  /** Mean animation-frame delta after a skipped tick, ms. */
  idleMs:number;
}
export interface StageSubrectReport{
  /** Allocated target size (max scale, at most maxPixels). */
  ceilingWidth:number;ceilingHeight:number;
  /** Rendered width over ceiling width. */
  viewScale:number;min:number;max:number;
}
export interface StageGovernorReport{
  scale:number;p90:number;clock:string;hz:number;divisor:number;fps:number;inCut:boolean;
  [count:string]:number|string|boolean;
}
export interface StageSubrectOptions{
  /** Lowest scale. Default 0.67. */
  min?:number;
  /** Highest scale; the targets are allocated at it. Default 0.85. */
  max?:number;
  /** Start scale, default the current one. */
  scale?:number;
  /** Pixel budget of the allocated ceiling. Default 1.5e6. */
  maxPixels?:number;
}
export interface WarmProgress{
  /** Step just finished. */
  step:string;
  /** Steps finished so far and steps in all. */
  done:number;total:number;
  /** Programs linked so far (renderer.info.programs). */
  programs:number;
}
export interface WarmManifestStep{name:string;run():unknown}
export interface WarmManifestOptions{
  onProgress?:((progress:WarmProgress)=>void)|null;
  /** Extra steps after shadows, for example mirrors. */
  steps?:readonly WarmManifestStep[];
  /** Prime the shadow depth programs. Default true. */
  shadows?:boolean;
  /** Also link the lens photo variant (final pass and overlays for a linear target). Default false. */
  photo?:boolean;
  signal?:AbortSignal;
}
export interface WarmManifestResult{
  /** Programs taken as warm by markWarm(). */
  programs:number;
  steps:{name:string;ms:number}[];
  ms:number;
}
export class FrameStats{
  constructor(capacity?:number);
  readonly capacity:number;readonly i:number;readonly j:number;readonly epoch:number;
  /** Index of the first GPU measurement in this epoch, before wrapping the ring. */
  readonly gpuStart?:number;
  readonly frame:Float32Array;readonly cpu:Float32Array;readonly gpu:Float32Array;readonly lastGpu:number;
  reset():void;invalidate():void;add(frameMs:number,cpuMs:number):void;gpuSample(ms:number):void;read():FrameReport;
}
export {ResolutionBudget};
export type {ResolutionOptions} from './budget.js';
/** Display rates a measured rate snaps to: 48, 50, 59.94, 60, 72, 75, 85, 90, 100, 120, 144, 165, 240 Hz. */
export const PANEL_RATES:readonly number[];
/**
 * The panel rate a measured rate snaps to: the nearest of PANEL_RATES within -7 % and +4 %
 * (59.94 only within 0.015 Hz), else the rate itself. 56 to 62 Hz is 60 Hz.
 */
export function panelRate(hz:number):number;
export class FramePacer{
  constructor(fps?:number);fps:number;
  /**
   * Raw measured refresh interval (EMA) and its 96-tick mean, ms. Both gate the mean of two
   * neighbouring deltas, so a delayed tick and the tick back on the vsync grid stay in together.
   */
  readonly refresh:number;readonly native:number;
  /**
   * The refresh interval the pacer uses, ms, snapped to a panel rate (panelRate). Of two readings,
   * every delta (native, else refresh) and deltas after skipped ticks only (idleMs), the one closer
   * to a panel rate wins, so a browser that delays the tick after a long draw cannot move it. The
   * winner of each 96-tick window is held while either reading still points to it; another rate
   * takes over after two windows in a row. reset() and a display switch forget it. 59.94 Hz comes
   * from the native mean only; idleMs reads it as 60 Hz.
   */
  readonly period:number;
  /** Mean animation-frame delta after a drawn and after a skipped tick, ms. idleMs is the second reading of period. */
  readonly postDrawMs:number;readonly idleMs:number;
  /** Use a whole number of display refreshes per frame, so every frame is shown equally long. Default false. */
  locked:boolean;
  /**
   * photoreal30: frames last ceil(hz / 30.5) refreshes (30.0 fps at 60 and 120 Hz, 28.8 at 144 Hz),
   * counted in whole refreshes per tick; a pause over 100 ms starts over. Default false. Turning it off forgets the divisor.
   */
  divisor:boolean;
  /**
   * Milliseconds between two frames, 0 without a limit. Locked on a display under 14.5 ms: targets over
   * 40 fps take the most whole refreshes that fit (72 fps at 144 Hz, 75 at 75 Hz), a 30 fps target never
   * runs faster than itself (28.8 fps at 144 Hz, 25 at 75 Hz).
   */
  readonly interval:number;
  reset():void;resync():void;tick(nowMs:number):number;
}
export interface StageOptions<R=WebGLRenderer,C extends Camera=PerspectiveCamera>{
  canvas?:HTMLCanvasElement|OffscreenCanvas;scene?:Scene;camera?:C;renderer?:R;
  /** Browser animation cadence by default. A positive value opts into a ceiling. */
  fps?:number;
  /** Performance target for resolution feedback, independent of the frame limit. */
  minFps?:number;
  scale?:number;minScale?:number;maxScale?:number;maxPixels?:number;adaptive?:boolean;
  antialias?:boolean;measure?:boolean;linear?:boolean;opaque?:boolean;depth?:boolean;
  opaqueSort?:typeof frontToBack|null;width?:number;height?:number;powerPreference?:WebGLPowerPreference;
  /** 'none' disables tone mapping; default is ACESFilmicToneMapping. */
  look?:'none'|null;
  autoResize?:boolean;autoHide?:boolean;
  /** A static scene redraws only on demand when set to false. */
  continuous?:boolean;
  /** Suspend frames when the element is outside the viewport. */
  offscreen?:boolean;
  /** Check every shader program for errors. This stalls each new program. Default: only with ?qa in the address. */
  checkShaders?:boolean;
}
export class Stage<R=WebGLRenderer,C extends Camera=PerspectiveCamera>{
  constructor(options?:StageOptions<R,C>);
  readonly canvas:HTMLCanvasElement|OffscreenCanvas;readonly renderer:R;scene:Scene;camera:C;
  readonly ownsRenderer:boolean;readonly stats:FrameStats;readonly pacer:FramePacer;readonly budget:ResolutionBudget;
  /** Size of the rendered scene in pixels. */
  readonly dimensions:Vector2;
  /** Size of the canvas in pixels. */
  readonly output:Vector2;
  /** 'canvas' resizes the canvas with the resolution. 'internal' keeps its size and the pass enlarges the image. */
  scaling:'canvas'|'internal';
  /** Long frames and their causes. */
  readonly spikes:SpikeLog;
  /** Advanced once per frame when it is set. createStageRig() sets it. */
  clock:WorldClock|null;
  modes:RenderModes|null;
  readonly width:number;readonly height:number;maxPixels:number;
  time:number;frame:number;adaptive:boolean;continuous:boolean;readonly remaining:number;
  /** Number of request() calls so far. */
  readonly requests:number;
  readonly running:boolean;readonly paused:boolean;readonly hidden:boolean;readonly lost:boolean;
  readonly outside:boolean;readonly disposed:boolean;readonly measure:boolean;
  pass?:{main?:unknown;render(stage:Stage<R,C>):void;resize?(width:number,height:number):void;
    readonly subrect?:boolean;setSubrect?(on:boolean):unknown;readonly prepass?:unknown}|null;
  /** Opaque sort the main pass uses (stage options or rig sort 'front'). A depth prepass restores it. */
  opaqueSort:typeof frontToBack|null;
  /** Allocated size of the pass targets under subrect resolution, 0 x 0 when off. */
  readonly ceiling:Vector2;
  /** GPU-p90 governor of photoreal30. While set it owns the scale instead of the resolution budget. */
  governor:Pacing30|null;
  /**
   * Subrect resolution (photoreal30): the pass allocates its targets once at max scale and renders the
   * current scale into their lower left corner, so a scale step costs a viewport, no reallocation and no
   * compile. Needs a pass with setSubrect (LensPass). true takes the defaults, null turns it off.
   */
  setSubrect(options?:StageSubrectOptions|true|null|false):this;
  /** Subrect settings, or null when off. */
  readonly subrect:{min:number;max:number;maxPixels:number}|null;
  /**
   * Announce a planned camera cut. For frames (default the governor's cutFrames, else 8) the governor
   * neither steps nor counts drops, the render mode takes no load sample and the spike log records no interval.
   */
  announceCut(frames?:number):this;
  /** True during the frames of an announced cut. */
  readonly inCut:boolean;
  /** True when the last drawn frame was a frame of an announced cut, so its stats entry is no load. */
  readonly lastFrameCut:boolean;
  /** Take the programs linked so far as warm. Returns their number. */
  markWarm():number;
  /**
   * Programs linked after markWarm() outside reveal(), latched: a program that links and is
   * released again still counts. Null before markWarm(). Gate 1 wants 0.
   */
  readonly programsAfterReveal:number|null;
  /** Names of the programs counted by programsAfterReveal. */
  readonly latePrograms:string[];
  /**
   * Link every program a frame needs before the scene shows: prepass hooks, scene, prepass variants,
   * lens passes and depth pyramid (with options.photo its photo variant), shadow depth programs, then
   * options.steps. Uses compileAsync (KHR_parallel_shader_compile) and links synchronously without it.
   * Ends with markWarm(). A rig's warmup() is the fuller path: it also renders the environment map
   * and compiles extra roots, and calls markWarm() as well.
   */
  warmManifest(options?:WarmManifestOptions):Promise<WarmManifestResult>;
  step?:(dt:number,time:number,stage:this)=>void;
  onResize?:(width:number,height:number)=>void;onVisibility?:(visible:boolean)=>void;
  /** Fires on becoming eligible or ineligible to render, including nested holds, not on idle sleep. */
  onActivity?:(active:boolean)=>void;
  onContext?:(lost:boolean)=>void;afterDraw?:(stage:this)=>void;
  resize(width?:number,height?:number,redraw?:boolean):this;quality(scale:number,auto?:boolean):this;
  use(task:(stage:this,dt:number)=>void):()=>boolean;own<T>(item:T):T;
  readonly holds:number;hold():()=>void;
  request(frames?:number):this;start(step?:(dt:number,time:number,stage:this)=>void):this;
  pause(flag?:boolean):this;stop():void;
  /** End a WebGL timer before a separate presentation queue. Safe to repeat. */
  endGpu():void;
  /**
   * Switch the timing segment of the current frame and return the previous one, to restore it.
   * Works only during draw(); outside it returns 'other'. Shadow maps and a Stage without a pass mark themselves.
   */
  passMark(name:PassName):PassName;
  /** Called on every step down or recovery of the render mode, and when a mode is chosen. Returns a function that removes the listener. */
  onBudget(listener:(event:BudgetEvent)=>void):()=>boolean;
  /**
   * Draw frames without the frame limit and measure them, then restore the pace. Times measured at a steady 30
   * can be too high because the graphics processor clocks down. Render modes and the resolution budget ignore
   * these frames. Needs a running Stage. Default 20 frames.
   */
  measureUnlocked(frames?:number):Promise<UnlockedMeasure>;
  /** True while measureUnlocked() runs. */
  readonly probing:boolean;
  /**
   * Hide an object, compile its materials for the current target at most perFrame new programs per frame,
   * then show it again. Resolves after the reveal. Needs a running Stage.
   */
  reveal(object:Object3D,options?:RevealOptions):Promise<RevealResult>;
  /** The programs reveal() compiled on purpose. QA (?qa=1, qaLateCompiles) does not count them as late compiles. */
  readonly revealedPrograms:{has(program:object):boolean};
  readonly frameErrors:FrameErrors;
  /** Compile for the pass's main WebGLRenderTarget, or the current target. Pass null for the screen. */
  warmup(target?:import('three').WebGLRenderTarget|null):Promise<void>;
  draw(dt?:number,actualMs?:number):void;
  /** reset:true starts a new measurement after reading this one, for example when loading has finished. */
  report(options?:{reset?:boolean}):StageReport;dispose():void;
}
export function settled(renderer:WebGLRenderer,{signal,timeout}?:{signal?:AbortSignal,timeout?:number}):Promise<boolean>;
