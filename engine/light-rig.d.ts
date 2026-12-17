import type {DirectionalLight,FogExp2,HemisphereLight,Object3D,Scene,Texture,WebGLRenderer} from 'three';
import type {SunLight} from 'three/addons/lights/SunLight.js';
import type {Stage} from './runtime.js';
import type {Lighting} from './lighting.js';
import type {GlareSun} from './glare.js';
import type {LightControl,LightControlOptions,LightControls,LightReport} from './light-control.js';
import type {LightScheduler,LightSchedulerOptions,ScheduledLightReport} from './light-scheduler.js';
import type {LightCue,LightCues} from './light-cues.js';
import type {DirectionOptions,DirectionReport} from './light-director.js';
import type {LightPatch} from './light-studio.js';
import type {LightIntent} from './light-direction.js';
import type {WeatherCycle,WeatherFrame} from './weather.js';
export {INTENTS} from './light-direction.js';
export interface ThreeLightTargets {
  sun?:DirectionalLight|SunLight|null;
  hemi?:HemisphereLight|null;
  fog?:FogExp2|null;
  glare?:GlareSun|null;
}
export interface SyncThreeLightsOptions {
  distance?:number;
  sunScale?:number;
  hemiScale?:number;
  glareScale?:number;
  syncFogDensity?:boolean;
  fogScale?:number;
}
export interface SyncThreeLightsResult {
  sunIntensity:number;
  hemiIntensity:number;
}
export function syncThreeLights(source:LightRig|Lighting,targets?:ThreeLightTargets,options?:SyncThreeLightsOptions):SyncThreeLightsResult;
export interface SyncThreeEnvironmentOptions {
  /** Change of the sky colors or the sun that draws the map again. Default 0.05. */
  threshold?:number;
  /** A change above this is a cut and is shown in the same frame. Default 0.35. */
  cut?:number;
  /** Shortest time between two maps during a slow change, in seconds. Default 0.15. */
  minInterval?:number;
  /** Edge of the sky cube in pixels, 16 to 2048. Default 256. */
  size?:number;
  /** @deprecated Without effect since 1.5. The sky cube is filtered without an extra blur. */
  sigma?:number;
  /** Far plane of the sky capture. Raise it for an own dome with a larger radius. Default 2000. */
  far?:number;
  /** Optional scene.environmentIntensity override. */
  intensity?:number;
  /** Register with stage.own() when target is a Stage. Default true. */
  own?:boolean;
}
export interface ThreeEnvironmentRig {
  /** The same texture for the whole life of the rig. Its content changes with the light. */
  readonly texture:Texture|null;
  readonly disposed:boolean;
  /** Number of times the map was drawn. */
  readonly count:number;
  /** An own sky dome to reflect instead of Salt's sky. */
  sky:Object3D|null;
  paused:boolean;
  /** Draw the map again soon, for example after an own sky has changed. */
  invalidate():this;
  /** Draw the map when the sky has changed enough, or at once with force. True when it was drawn. */
  update(force?:boolean):boolean;
  dispose():void;
}
/**
 * Maintain scene.environment from Salt's sky, so metallic Three.js materials reflect it. The map is drawn
 * again in place, without new textures. An environment that the scene sets for itself is kept.
 */
export function syncThreeEnvironment(
  source:LightRig|Lighting,
  target:Stage|{renderer:WebGLRenderer;scene:Scene;own?:(item:unknown)=>unknown},
  options?:SyncThreeEnvironmentOptions
):ThreeEnvironmentRig;
export interface LightRigOptions extends Omit<LightControlOptions,'light'|'stage'> {
  light?:Lighting;weather?:WeatherCycle;intent?:LightIntent;
  scheduler?:LightSchedulerOptions|false;
  cues?:LightCues|readonly LightCue[];
  /** Automatically maintain a PMREM scene.environment from Salt's sky for metallic Three.js meshes. Default false. */
  env?:boolean|SyncThreeEnvironmentOptions;
  /** After weather and before the studio. Keep identical inputs for repeated dt=0 draws. */
  prepare?:(light:Lighting,dt:number,time:number,frame?:WeatherFrame)=>void;
}
export interface LightRigReport {
  intent:LightIntent;light:LightReport;budget:ScheduledLightReport|null;calibration:DirectionReport|null;
}
export interface LightRig {
  readonly light:Lighting;readonly control:LightControl;readonly studio:LightControls;
  readonly scheduler:LightScheduler|null;readonly cues:LightCues|null;
  readonly environment:ThreeEnvironmentRig|null;
  readonly weatherTime:number|null;
  readonly intent:LightIntent;readonly disposed:boolean;readonly weight:number;
  /** Pin deterministic WeatherCycle seconds for story acts or Director.seek(); pass null to resume live stage.time. */
  setWeatherTime(seconds:number|null|undefined):this;
  transition(target:LightIntent|LightPatch,seconds?:number):this;
  cue(seconds:number):this;
  /** Synchronous. Use on load or cut, outside Stage.draw. */
  calibrate(options?:DirectionOptions):DirectionReport;
  report():LightRigReport;
  dispose():void;
}
/** Registers with Stage. Supplied lighting, lens, focus and night remain caller-owned. */
export function directLighting(stage:Stage,options?:LightRigOptions):LightRig;
