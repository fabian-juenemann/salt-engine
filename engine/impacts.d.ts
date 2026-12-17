import type {Object3D} from 'three';
import type {Body,ContactEquation} from 'cannon-es';
import type {Physics} from './physics.js';
import type {StructureReplay} from './replay.js';
import type {Mixer} from './audio.js';
import type {Soundscape} from './soundscape.js';
import type {Haptics} from './haptics.js';
import type {ContactRecipe} from './synthesis.js';

export type ImpactMaterial = NonNullable<ContactRecipe['material']>;
export interface ContactMotion {
  /** Positive when approaching. */
  normal:number;
  /** Relative speed at the contact in its tangent plane. */
  slide:number;
  /** Tangential translation canceled by rotation. */
  roll:number;
}
export function contactMotion(contact:ContactEquation,out?:ContactMotion):ContactMotion;

export interface ImpactControls {
  material?:ImpactMaterial;
  /** Level for newly emitted sounds, 0 to 1. Zero also stops existing voices. */
  volume?:number;
  /** Surface texture and contact brightness, 0 to 1. */
  roughness?:number;
  /** Tail of each impact, 0 to 1. */
  resonance?:number;
}
export interface ImpactEvent {
  time:number;
  kind:'impact'|'scrape'|'roll';
  material:ImpactMaterial;
  x:number;
  y:number;
  z:number;
  speed:number;
  level:number;
  volume:number;
  pitch:number;
  duration:number;
  occlusion:number;
  replay:boolean;
}
export interface ImpactOptions extends ImpactControls {
  /** Optional shared mixer. Without one, start() creates a private mixer. */
  mixer?:Mixer;
  /** Optional running scene using the supplied mixer. */
  soundscape?:Pick<Soundscape,'running'|'closed'|'emit'> & {readonly mixer?:Mixer};
  haptics?:Haptics;
  replay?:StructureReplay;
  /** Call Mixer.update while voices are active. Defaults to true for a private mixer. */
  driveMixer?:boolean;
  /** The contact is borrowed only for this call. */
  surface?:(a:Body,b:Body,contact:ContactEquation)=>ImpactMaterial|undefined;
  onEvent?:(event:ImpactEvent)=>void;
  threshold?:number;
  radius?:number;
  interval?:number;
  maxHits?:number;
  maxVoices?:number;
  /** Zero disables the motion scan. */
  maxContacts?:number;
  /** Number of played events held for forward replay. Zero disables event storage. */
  history?:number;
  seed?:number;
}
export interface ImpactReport {
  received:number;
  rejected:number;
  merged:number;
  dropped:number;
  inspected:number;
  scans:number;
  impacts:number;
  scrapes:number;
  rolls:number;
  played:number;
  replayed:number;
  suppressed:number;
  hapticFrames:number;
  errors:number;
  running:boolean;
  vibrating:boolean;
  paused:boolean;
  voices:number;
  pcmBytes:number;
  historyBytes:number;
  events:number;
}
export class ImpactSounds {
  constructor(physics:Physics,options?:ImpactOptions);
  readonly physics:Physics;
  readonly mixer?:Mixer;
  readonly haptics?:Haptics;
  readonly replay?:StructureReplay;
  readonly material:ImpactMaterial;
  readonly volume:number;
  readonly roughness:number;
  readonly resonance:number;
  readonly running:boolean;
  readonly vibrating:boolean;
  readonly paused:boolean;
  readonly closed:boolean;
  /** Call inside a user gesture. Returns false if activation or preparation fails. */
  start():Promise<boolean>;
  /** Stop only audio. Vibration is independently enabled. */
  stop():this;
  /** Call with true inside a separate vibration gesture. Returns the new state. */
  vibration(flag:boolean,event?:Parameters<Haptics['enable']>[0]):boolean;
  set(options:ImpactControls):this;
  pause(flag?:boolean):this;
  /** Clear live voices, counters, deterministic variation and recorded events. */
  reset():this;
  /** After advancing Physics or StructureReplay. */
  update(camera?:Object3D|null,scale?:number):this;
  report():ImpactReport;
  dispose():void;
}
