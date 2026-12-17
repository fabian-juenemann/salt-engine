import type {AnimationClip} from 'three'
import type {Actor} from './models.js'

export type MotionRig = 'adult' | 'person'
export type MotionDelta = readonly [number,number,number]
export interface MotionContact {
  foot:'left'|'right'
  /** Inclusive seconds in this clip, excluding blend ramps. */
  start:number
  end:number
  /** Surface in metres above the starting floor. */
  height:number
}
export interface MotionVariant {
  file:string
  bytes:number
  sha256:string
  /** Local motion to apply to the actor's parent space each cycle, in metres. */
  rootDelta:MotionDelta
  /** Residual pelvic displacement stored in the skeleton. */
  hipDelta:MotionDelta
  contacts:readonly MotionContact[]
  /** Minimum seat surface in the reference chair footprint. */
  seatHeight?:number
  /** Most forward wrist point measured on this clip, in rig space. */
  reach?:{joint:'LeftHand';time:number;at:MotionDelta}
}
export interface MotionEntry extends MotionVariant {
  key:`motion/${string}`
  id:string
  name:string
  category:string
  tags:readonly string[]
  rig:MotionRig
  loop:boolean
  inPlace:true
  duration:number
  source:string
  origin?:readonly {file:string;bytes:number;sha256:string}[]
  license:string
  author:string
  changes:string
  variants?:{person?:MotionVariant}
}
export interface MotionCatalog {
  version:1
  rig:'adult'
  entries:readonly MotionEntry[]
}
export interface MotionSearch {
  category?:string
  loop?:boolean
  rig?:MotionRig
  limit?:number
}
export interface MotionIndex {
  readonly size:number
  get(key:string,rig?:MotionRig):MotionEntry
  search(query?:string,options?:MotionSearch):MotionEntry[]
}
export interface MotionSampler {
  readonly time:number
  readonly cycles:number
  readonly left:boolean
  readonly right:boolean
  sample(seconds:number):this
  dispose():void
}
export function motionJoints(rig?:MotionRig):readonly string[]
export function indexMotions(entries:Iterable<MotionEntry>):MotionIndex
export function motionVariant(entry:MotionEntry,rig?:MotionRig):MotionEntry
/** Decode trusted local data synchronously. Catalog identity, layout and values are validated. */
export function decodeMotion(input:ArrayBuffer|ArrayBufferView,entry?:MotionEntry):AnimationClip
/** Resolve the file beside the catalog and check the exact length and SHA-256 before decoding. */
export function loadMotion(catalogUrl:string|URL,entry:MotionEntry,options?:{signal?:AbortSignal}):Promise<AnimationClip>
/** Exclusive sampler. Use inPlace when movement comes from physics or path following. */
export function bindMotion(actor:Pick<Actor,'root'|'disposed'>,clip:AnimationClip,entry:MotionEntry,
  options?:{loop?:boolean;inPlace?:boolean}):MotionSampler
