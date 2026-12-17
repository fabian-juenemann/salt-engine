import type { AnimationAction, AnimationClip, AnimationMixer, Color, ColorRepresentation, Group, Material, Object3D, Vector3, WebGLRenderer } from 'three';
import type { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import type { Actor, ModelAsset } from './models.js';
import type { UploadQueue } from './upload-queue.js';
import type { ClearOptions, CueOptions, ExpressionMix, ExpressionName, FaceOffset, RestOptions, SpeechSource } from './person-face.js';

/** Bone name without rig prefixes: 'mixamorigLeftEye', 'Bip01_LEye' and 'eye_L' become comparable keys. */
export function boneKey(name: string): string;
/** Morph name without exporter prefixes: 'AK_44_MouthSmileLeft', 'mouthSmileLeft' and 'mouthSmile_L' agree; visemes get 'viseme:'. */
export function morphKey(name: string): string;
/**
 * Clip by index, exact name, then case and punctuation blind, then the shortest name starting with or containing the
 * request, then aliases (greet finds wave, talk finds speak, idle finds breathe). null when nothing matches.
 */
export function findClip(clips: readonly AnimationClip[], id: string | number): AnimationClip | null;

export interface ClipBinding {
  readonly clips: AnimationClip[];
  /** Hip height of the target over the source; scales root and hip travel. */
  readonly ratio: number;
  /** Tracks kept and dropped (scale, morph and non-hip position tracks, unknown bones). */
  readonly kept: number;
  readonly dropped: number;
}
/** Bind clips of the same rig family by bone name onto `target`. `source` is an instance of the clips' own file. */
export function bindClips(clips: readonly AnimationClip[], target: Object3D, source?: Object3D | null): ClipBinding;

export interface StrideMeasure {
  /** Ground distance of one full cycle (two steps), in root space. */
  readonly length: number;
  readonly duration: number;
  /** length / duration: the ground speed of the clip at speed 1. */
  readonly speed: number;
  /** True when measured from the hip travel of the clip, false for the in-place estimate or the fallback. */
  readonly travel: boolean;
}
/**
 * Ground distance of one cycle of a locomotion clip. Clips whose hips travel are measured from that travel (exact);
 * in-place clips are posed on a private mixer and measured from the forward swing of both feet (within about 7 % on
 * the Rocketbox walks); without feet, hip height * 1.45. The pose of `root` is restored.
 */
export function measureStride(root: Object3D, clip: AnimationClip, options?: { samples?: number; forward?: Vector3 | null }): StrideMeasure;

/** The four looks of a glTF human. */
export const ACTOR_STYLES: readonly ['realistic', 'painterly', 'clay', 'matte'];
export type ActorStyle = (typeof ACTOR_STYLES)[number];
/** A colour: Color, CSS string, hex number or linear [r, g, b]. */
export type ActorColor = ColorRepresentation | readonly [number, number, number];
/** 'head' gets the skin light, 'detail' (hair, eyes, lashes, transparent cards) nothing, 'wardrobe' the wardrobe tint. */
export type ActorPart = 'head' | 'detail' | 'wardrobe';
/** How ActorLook treats a material, from its name and transparency. */
export function actorPart(material: Material): ActorPart;
/** Strip all-zero morph targets from meshes (e.g. female Rocketbox *_opacity meshes). Returns count of dropped targets. */
export function stripZeroMorphTargets(root: Object3D): number;
/** @internal The shared KTX2Loader promise per renderer and transcoder path (concurrent loads share one worker pool). */
export function _sharedKtx2(renderer: WebGLRenderer, transcoderPath: string): Promise<import('three/addons/loaders/KTX2Loader.js').KTX2Loader>;
/** Bake per-vertex `aSaltActorClass` attribute (0=skin, 1=eye, 2=tongue, 3=cloth, 4=hair; 0 texture units). */
export function bakeActorClassAttribute(root: Object3D): { meshes: number; skin: number; eye: number; tongue: number; cloth: number; hair: number };

export interface ActorStyleOptions {
  /** Skin light on head materials: true 1, false 0, or an amount 0..1. Left out: on for realistic, off otherwise. */
  skin?: boolean | number | null;
  /** Whole-figure tint (multiplied), null removes it. Under clay without `color` it becomes the clay colour. */
  tint?: ActorColor | null;
  /** Wardrobe tint: recolours body and clothes, keeping their shading and skin-coloured texels. null removes it. */
  wardrobeTint?: ActorColor | null;
  /** Clay base colour. Default '#c9b6a4'. */
  color?: ActorColor | null;
}
export interface ActorLookOptions extends ActorStyleOptions {
  /** Default 'realistic'. */
  style?: ActorStyle;
  /** Name of a vec4 varying with a per-instance wardrobe tint (rgb, amount), written by an instancing vertex hook. */
  instanceTint?: string | null;
  /** Convert transparent hair/opacity detail cards to opaque alphaHash (depthWrite on, TAAU-ready). Default false. */
  alphaHash?: boolean;
}
/**
 * Style, tints and skin light of the standard materials under a root. Styles switch by uniforms only: setStyle never
 * compiles after the first non-realistic style or tint. Patches the materials in place, 0 extra texture units.
 */
export class ActorLook {
  constructor(root: Object3D, options?: ActorLookOptions);
  readonly style: ActorStyle;
  /** Skin light amount on head materials, 0 when off. */
  readonly skin: number;
  readonly tint: Color | null;
  readonly wardrobeTint: Color | null;
  readonly materials: ReadonlyArray<{ readonly material: Material; readonly part: ActorPart }>;
  /** Materials that carry an active skin light. */
  readonly skinned: Material[];
  readonly disposed: boolean;
  /** Options left out keep their value; null removes a tint. */
  setStyle(style: ActorStyle, options?: ActorStyleOptions): this;
  /** Removes every hook; the materials compile back to their own shaders. */
  dispose(): void;
}
export function actorLook(root: Object3D, options?: ActorLookOptions): ActorLook;

/** A glTF as returned by GLTFLoader: it stays owned by the caller, the actor clones it. */
export interface LoadedGltf {
  scene: Object3D;
  animations: AnimationClip[];
}
export type ActorSource = string | URL | ArrayBuffer | ArrayBufferView | ModelAsset | LoadedGltf;

export interface LoadActorOptions {
  /** Clips of the same rig family from another file (or clips), bound by bone name. */
  clipsUrl?: ActorSource | readonly AnimationClip[] | null;
  /** Needed for KTX2 textures; the transcoder loads on first use. */
  renderer?: WebGLRenderer | null;
  /** Basis transcoder directory. Default './assets/basis/'. */
  transcoderPath?: string;
  /** Uniform scale of the root. Default 1. */
  scale?: number;
  /** Default true. */
  castShadow?: boolean;
  /** Default true. */
  receiveShadow?: boolean;
  /** Default true. */
  autoBlink?: boolean;
  /** Varies blink timing and eye jitter. */
  seed?: number;
  signal?: AbortSignal;
  draco?: NonNullable<GLTFLoader['dracoLoader']>;
  /** Overrides the lazy KTX2 loader made from `renderer`. */
  ktx2?: NonNullable<GLTFLoader['ktx2Loader']>;
  /** Overrides the lazy meshopt decoder. */
  meshopt?: NonNullable<GLTFLoader['meshoptDecoder']>;
  configure?: (loader: GLTFLoader) => void;
  basePath?: string;
  /** Default 'realistic' (with skin light on the head). */
  style?: ActorStyle;
  /** Skin light: true, false or 0..1. Default: on for realistic, off for the other styles. */
  skin?: boolean | number | null;
  tint?: ActorColor | null;
  wardrobeTint?: ActorColor | null;
  /** Clay base colour. */
  color?: ActorColor | null;
  /** Rest expression from the start, as rest(). */
  expression?: ExpressionName | ExpressionMix | null;
  /** Ground for move() and walkTo(): (x, z) => y in the parent space of root, a height, or null. */
  groundHeight?: GroundHeight | null;
  /** Minimum anisotropy applied to actor textures (clamped to device max). */
  anisotropy?: number | null;
  /** Optional UploadQueue for hitch-free GPU texture preparation (B8). */
  uploadQueue?: UploadQueue | null;
  /** Convert transparent hair/opacity detail cards to opaque alphaHash (depthWrite on, TAAU-ready). Default false. */
  alphaHash?: boolean;
  /** Enable LimbPlant two-bone foot-planting onto groundHeight/terrain. Default false. */
  footPlant?: boolean | { lockHeight?: number; fade?: number; soleOffset?: number | null };
}
/** Ground under a moving actor: a function of x and z, or a fixed height. */
export type GroundHeight = number | ((x: number, z: number) => number);
/**
 * Load a rigged glTF human and make it act. Meshopt and KTX2 decoders load on first use. The actor gets its own
 * copies of the materials, so a style or tint never reaches another instance of the asset.
 */
export function loadActor(source: ActorSource, options?: LoadActorOptions): Promise<ActorRig>;

export interface ActorPlayOptions {
  /** Crossfade seconds. Default 0.25. */
  fade?: number;
  /** Default true. */
  loop?: boolean;
  /** Default 1. */
  speed?: number;
  /** Hold the last frame of a one-shot clip. Default true. */
  clamp?: boolean;
  start?: number;
  /** Remove the clip's travel per cycle so a loop never jumps back. Default: equal to `loop`. */
  inPlace?: boolean;
}
export interface ActorGazeOptions {
  /** 0..1. Default 1. */
  eyes?: number;
  /** 0..1. Default 1. */
  head?: number;
  /** 0..1. Default 0.3. */
  chest?: number;
}
export interface ActorBones {
  readonly hips: Object3D | null;
  readonly chest: Object3D | null;
  readonly neck: Object3D | null;
  readonly head: Object3D | null;
  readonly eyeL: Object3D | null;
  readonly eyeR: Object3D | null;
  readonly jaw: Object3D | null;
  readonly upperArmL: Object3D | null;
  readonly foreArmL: Object3D | null;
  readonly handL: Object3D | null;
  readonly upperArmR: Object3D | null;
  readonly foreArmR: Object3D | null;
  readonly handR: Object3D | null;
  readonly thighL: Object3D | null;
  readonly calfL: Object3D | null;
  readonly footL: Object3D | null;
  readonly thighR: Object3D | null;
  readonly calfR: Object3D | null;
  readonly footR: Object3D | null;
}
export interface ActorSampleOptions {
  /** Wrap the time into the clip. Default true. */
  loop?: boolean;
  /** Remove the clip's travel. Default: equal to `loop`. */
  inPlace?: boolean;
}
/** Clip names of the locomotion set; a missing stroll or run clip is skipped, a walk clip is required. */
export interface ActorGaitClips {
  /** Default 'idle'. */
  idleClip?: string | null;
  /** Default 'stroll'. */
  strollClip?: string | null;
  /** Default 'walk'. */
  walkClip?: string;
  /** Default 'run'. */
  runClip?: string | null;
}
export type ActorGait = 'idle' | 'stroll' | 'walk' | 'run' | 'stop';
export interface ActorMoveOptions extends ActorGaitClips {
  /** Overrides the rig's groundHeight for this call. */
  groundHeight?: GroundHeight | null;
  /** Most radians per second the root turns toward the velocity. Default 6. */
  turnRate?: number;
  /** Scale of the lean into speed changes and turns, 0 off. Default 1. */
  lean?: number;
  /** Crossfade seconds between gaits. Default 0.3. */
  fade?: number;
  /** 'auto' picks by speed; a gait name forces that clip while moving. Default 'auto'. */
  pace?: 'auto' | 'stroll' | 'walk' | 'run';
}
export interface WalkToOptions extends ActorGaitClips {
  /** Ground speed. Default 1.35. */
  speed?: number;
  /** Arrival distance. Default 0.15. */
  arriveRadius?: number;
  pace?: 'auto' | 'stroll' | 'walk' | 'run';
  groundHeight?: GroundHeight | null;
  /** Runs once, inside update(), when the actor stands at the target. */
  onArrive?: ((rig: ActorRig) => void) | null;
  /** Default 4. */
  turnRate?: number;
  /** Default 0.3. */
  fade?: number;
  /** One-shot clip that ends the walk with its own travel. null brakes instead. Default 'walk_stop'. */
  stopClip?: string | null;
}
export type WalkTarget = Vector3 | Object3D | readonly [number, number] | readonly [number, number, number] | { x: number; y?: number; z: number };
export type HandSide = 'left' | 'right' | 'l' | 'r';
export interface ReachOptions {
  /** 0..1. Default 1. */
  weight?: number;
  /** Seconds from no weight to full weight and back. Default 0.2; 0 snaps. */
  fade?: number;
  /** World direction the elbow points to. Default: outward, down and back. */
  pole?: Vector3 | null;
}
export interface ArmState {
  readonly weight: number;
  readonly goal: number;
  /** False when the last solve could not reach the target. */
  readonly reachable: boolean;
  readonly active: boolean;
}
export interface FootPlantState {
  readonly active: boolean;
  readonly weight: number;
  readonly reachable: boolean | null;
  readonly soleOffset: number;
}

/**
 * A glTF actor that answers the acting calls of makePerson: play, speak, express, gaze, blink. The animation owns the
 * pose; the rig adds on top after the mixer and takes its additions back before the next step.
 */
export class ActorRig {
  constructor(actor: Actor, options?: {
    binding?: ClipBinding | null; seed?: number; autoBlink?: boolean; release?: (() => void) | null;
    style?: ActorStyle; skin?: boolean | number | null; tint?: ActorColor | null; wardrobeTint?: ActorColor | null; color?: ActorColor | null;
    expression?: ExpressionName | ExpressionMix | null; groundHeight?: GroundHeight | null; alphaHash?: boolean;
    footPlant?: boolean | { lockHeight?: number; fade?: number; soleOffset?: number | null };
  });
  readonly actor: Actor;
  /** Add this to the scene. */
  readonly root: Group;
  readonly mixer: AnimationMixer;
  readonly clips: readonly AnimationClip[];
  readonly clipNames: string[];
  readonly action: AnimationAction | null;
  /** Name of the playing clip, or null. */
  readonly clip: string | null;
  readonly time: number;
  readonly expressions: ExpressionName[];
  /** Weights the face heads to: the active cue, else the rest expression. */
  readonly current: ExpressionMix;
  /** The rest expression. */
  readonly resting: ExpressionMix;
  /** True while an express() cue is active. */
  readonly cued: boolean;
  readonly speech: number;
  readonly speaking: boolean;
  readonly disposed: boolean;
  /** Joints found by name. */
  readonly bones: ActorBones;
  /** Normalised names of all morph targets (see morphKey). */
  readonly morphs: readonly string[];
  /** Facing direction of the rig in root space. */
  readonly forward: Vector3;
  /** Result of binding clipsUrl, or null. */
  readonly binding: { readonly ratio: number; readonly kept: number; readonly dropped: number } | null;
  /** True when the face can act: ARKit, viseme or simple morphs, or a jaw bone for speech. */
  readonly canAct: boolean;
  autoBlink: boolean;
  /** Scale of the small idle eye movements, 0 switches them off. Default 1. */
  eyeLife: number;
  /** Ground for move() and walkTo(). */
  groundHeight: GroundHeight | null;
  /** Style, tints and skin light of this actor's own materials. */
  readonly look: ActorLook;
  readonly style: ActorStyle;
  /** Ground speed of the last move() or walkTo() step. */
  readonly speed: number;
  /** Gait chosen by move() or walkTo(), or null while play() or sample() own the clips. */
  readonly gait: ActorGait | null;
  /** True while a walkTo() is under way. */
  readonly walking: boolean;
  /** Reach state per side, null for a side without an arm chain. */
  readonly arms: { readonly left: ArmState | null; readonly right: ArmState | null };
  /** LimbPlant foot-planting state per side, null without a consecutive thigh-calf-foot chain. */
  readonly feet: { readonly left: FootPlantState | null; readonly right: FootPlantState | null };
  readonly footPlant: boolean;
  setFootPlant(enabled: boolean): this;
  /**
   * Crossfade to a clip by loose name or index. Throws a RangeError listing the clips when nothing matches.
   * Ends a walkTo() and hands the clips back from move() until the next move().
   */
  play(name: string | number, options?: ActorPlayOptions): this;
  stop(): this;
  /** Hold the pose of a clip at a time; the same call always shows the same frame. update() keeps it until play(). */
  sample(name: string | number, time: number, options?: ActorSampleOptions): this;
  /** Pose a locomotion clip at the point of its cycle reached after `meters` of travel. */
  sampleDistance(name: string | number, meters: number, options?: ActorSampleOptions): this;
  /** Ground distance of one cycle (two steps) at the current root scale. */
  strideLength(name: string | number | AnimationClip): number;
  /** Ground speed of a clip at speed 1. */
  strideSpeed(name: string | number | AnimationClip): number;
  /**
   * Move with a velocity (parent units per second) for dt seconds: travel, turn toward the velocity, stand on the
   * ground, pick idle, stroll, walk or run with hysteresis and lock the clip's time scale to the speed. Call before update().
   */
  move(vx: number, vz: number, dt: number, options?: ActorMoveOptions): this;
  /** Walk to a point or follow an object inside update(); ends with the stop clip and runs onArrive once. */
  walkTo(target: WalkTarget, options?: WalkToOptions): this;
  /** End a walkTo() or a move() and fade to idle; onArrive does not run. */
  stopWalk(options?: { fade?: number }): this;
  /** Bring one wrist to a point or object on top of the animation; null lets go. */
  reach(side: HandSide, target: Vector3 | Object3D | null, options?: ReachOptions): this;
  holdBoth(left: Vector3 | Object3D | null, right: Vector3 | Object3D | null, options?: ReachOptions): this;
  releaseHands(options?: { fade?: number }): this;
  /** World position of a wrist as posed now, null without such a hand. */
  handPosition(side: HandSide, out?: Vector3): Vector3 | null;
  /** Switch the look live; returns the rig. */
  setStyle(style: ActorStyle, options?: ActorStyleOptions): this;
  /** A voice with visemes() shapes viseme morphs directly; a level drives visemes, ARKit jawOpen or the jaw bone. */
  speak(source: SpeechSource | null): this;
  /** Persistent rest expression that express() cues return to. */
  rest(name: ExpressionName | ExpressionMix, weight?: number, options?: RestOptions): this;
  /** Same names, mixing and hold as person.express; express(null) is clear(). No effect without face morphs. */
  express(name: ExpressionName | ExpressionMix | null, weight?: number, options?: CueOptions): this;
  /** End the cue and fade back to the rest expression. */
  clear(options?: ClearOptions): this;
  neutral(options?: CueOptions): this;
  blink(): this;
  /** Offsets from an outer controller, added to the acting. Values stay until changed. */
  offset(values: FaceOffset): this;
  /** Look at a world point or follow an object: eyes first, the head about 120 ms later, the chest after about 220 ms. */
  gaze(target: Vector3 | Object3D | null, options?: ActorGazeOptions): this;
  /** Advance clips and acting by dt seconds (>= 0). */
  update(dt: number): this;
  /** Restores the pose, disposes the actor and releases a model asset loaded by loadActor. */
  dispose(): void;
}
