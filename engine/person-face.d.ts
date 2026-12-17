import type { Bone, Color, IUniform, Object3D, Vector3, Vector4 } from 'three';
import type { LodSculpt } from './person-lod.js';
import type { PersonBody } from './people.js';

/** Material part codes, stored in the vertex colour alpha. */
export const PART: Readonly<{ SKIN: 1; LID: 0.95; MATTE: 0.75; HAIR: 0.65; CODED_HAIR: 0.5; TOOTH: 0.36; MOUTH: 0.3; EYE: 0 }>;
/** Index of the head bone. */
export const HEAD: 4;
/** Facial bones, children of the head bone, at indices 23..29 of a person's skeleton. */
export const FACE_BONES: readonly ['jaw', 'eyeL', 'eyeR', 'lidTopL', 'lidTopR', 'lidBotL', 'lidBotR'];
export const JAW: 23;
export const EYE_L: 24;
export const LID_TOP_L: 26;
export const LID_BOT_L: 28;
/** First index after the facial bones. */
export const FACE_END: 30;

/** Individual face shape. Every entry is a factor around 1, valid 0.3..2. */
export interface PersonFeatures {
  brow: number;
  jaw: number;
  nose: number;
  noseWidth: number;
  lips: number;
  cheeks: number;
  eyes: number;
  chin: number;
}
/** Seeded features; given entries override the seeded ones. Throws RangeError outside 0.3..2. */
export function readFeatures(rnd: () => number, given?: Partial<PersonFeatures> | null): PersonFeatures;

/** Linear colour into c[0..2] and a PART code into c[3]. */
export function tone(c: number[], color: Color, k?: number, part?: number): void;
export function mixTone(c: number[], a: Color, b: Color, t: number, k?: number, part?: number): void;

export const HAIR_STYLES: readonly ['short', 'bob', 'bun', 'ponytail', 'beanie', 'hat', 'bald'];

/** Head frame shared by geometry, bones and shader (metres). @internal */
export interface HeadFrame {
  readonly h: number;
  readonly centre: Vector3;
  readonly eye: Vector3;
  readonly radius: number;
  readonly lips: number;
  readonly jaw: Vector3;
  readonly features: PersonFeatures;
  readonly surface: unknown;
}
/** @internal */
export function headFrame(B: PersonBody, features?: PersonFeatures | null, plain?: boolean): HeadFrame;
/** Head, neck, eyes, lids, mouth, ears and hair into a body builder. @internal */
export function sculptHead(sc: LodSculpt, B: PersonBody, look: { skin: Color; rnd: () => number; coded?: boolean; [key: string]: unknown }, frame: HeadFrame): void;

/** Closing angles of both lids for a full blink, in radians. */
export const LID_CLOSE: Readonly<{ top: 0.62; bottom: 0.15 }>;
/** GLSL of the face displacement (vertex) and the per-pixel face detail (fragment). @internal */
export const FACE_FIELD: string;
/** @internal */
export const FACE_PIXEL: string;

export type FaceChannel =
  | 'smile' | 'frown' | 'pucker' | 'stretch' | 'browIn' | 'browDown' | 'browUp' | 'cheek'
  | 'press' | 'upperLip' | 'lowerLip' | 'noseWrinkle' | 'jaw' | 'lidTop' | 'lidBottom';
/** Twelve channels drive the shader displacement ([uniform, component]), three drive bones (null). */
export const CHANNELS: Readonly<Record<FaceChannel, readonly [string, 'x' | 'y' | 'z' | 'w'] | null>>;

/**
 * The twelve expressions, in EXPRESSIONS order: neutral, smile, joy, relief, worry, sad, effort, surprise, focused,
 * angry, afraid, blink. Act them with express() or rest(); call express() before update(), it takes effect on the
 * next update() (before the first update() it snaps).
 */
export type ExpressionName =
  | 'neutral' | 'smile' | 'joy' | 'relief' | 'worry' | 'sad' | 'effort' | 'surprise' | 'focused' | 'angry' | 'afraid' | 'blink';
/** A mix of expressions with weights 0..1.5, for example { worry: 0.7, effort: 0.3 }. */
export type ExpressionMix = Partial<Record<ExpressionName, number>>;
export const EXPRESSIONS: Readonly<Record<ExpressionName, Readonly<Partial<Record<FaceChannel, number>>>>>;

export interface ExpressOptions {
  /** Crossfade time in seconds, 0 snaps. Default 0.35. */
  fade?: number;
}
/** Options of PersonFace.express() and Person.express(): a cue on top of the rest expression. */
export interface CueOptions extends ExpressOptions {
  /**
   * Seconds of update() time after which the cue returns to the rest expression, counted from the first update()
   * after express(); > 0, or null / Infinity (default) to stay until clear() or the next express().
   */
  hold?: number | null;
  /** Crossfade time back to the rest expression in seconds, 0 snaps. Default: `fade`. */
  returnFade?: number | null;
}
/** Options of rest(). */
export interface RestOptions {
  /** Crossfade time in seconds when no cue is active, 0 snaps. Default 1. */
  fade?: number;
}
/** Options of clear(). */
export interface ClearOptions {
  /** Crossfade time back to rest in seconds, 0 snaps. Default: the cue's returnFade. */
  fade?: number | null;
}
/**
 * Channel goals of an expression request, written into `goals` (one value per CHANNELS key, in key order).
 * Returns the requested weights. Throws for an unknown name or a non-finite weight.
 */
export function expressionGoals(name: ExpressionName | ExpressionMix, weight: number | undefined, goals: Float64Array | number[]): ExpressionMix;
/** Rate multiplier of the expression mixer for a fade in seconds; 0 returns Infinity (snap). */
export function expressionPace(fade: number): number;

/** Automatic blinking as a pure function of time (about 14 per minute). Returns lid closure 0..1. */
export function autoBlinkAt(t: number, salt?: number, period?: number): number;
/** Small fixation jumps of the eyes: writes [yaw, pitch] in radians into `out` and returns it. */
export function microSaccade<T extends number[] | Float32Array | Float64Array>(t: number, salt: number, out: T): T;

/** Mouth shapes a voice can report through visemes() (audio.js Voice). */
export const VISEMES: readonly ['aa', 'E', 'I', 'O', 'U', 'PP', 'FF', 'SS'];
export type VisemeName = 'aa' | 'E' | 'I' | 'O' | 'U' | 'PP' | 'FF' | 'SS';
/** Viseme weights 0..1 that already include loudness, plus the level itself. */
export type VisemeWeights = Readonly<Record<VisemeName, number>> & { readonly level: number };
/**
 * Something that speaks, read every frame: a voice handle with visemes() (shapes the mouth) or level(), a function,
 * or a level 0..1. A handle with `active === false` ends the speech.
 */
export type SpeechSource =
  | { visemes(): VisemeWeights; level?(): number; readonly active?: boolean }
  | { level(): number; readonly active?: boolean }
  | (() => number)
  | number;

/** Smooth 0..1 follower of a voice level with separate attack and release times in seconds. */
export class SpeechLevel {
  constructor(options?: { attack?: number; release?: number });
  attack: number;
  release: number;
  /** Current smoothed level 0..1. */
  value: number;
  /** Viseme weights of the last step when the voice offers visemes(), else null. The object is reused. */
  readonly shapes: Readonly<Record<VisemeName, number>> | null;
  get source(): SpeechSource | null;
  set source(value: SpeechSource | null | undefined);
  readonly active: boolean;
  step(dt: number, snap?: boolean): number;
}

export interface SpeechMouth {
  /** Jaw opening 0..1. */
  talk: number;
  /** Mouth width -1..1. */
  wide: number;
  /** Lip rounding 0..1. */
  round: number;
  /** Lips pressed together 0..1. */
  press: number;
  /** Lower lip drop factor 0..1. */
  lip: number;
}
/**
 * Mouth of speech shared by PersonFace and ActorRig: follows viseme `shapes` when given, else a deterministic wobble
 * around the level. Writes into `out` and returns it.
 */
export function speechMouth<T extends Partial<SpeechMouth>>(t: number, salt: number, level: number, shapes: Readonly<Record<VisemeName, number>> | null, out: T): T & SpeechMouth;

export interface GazeWeights {
  /** 0..1. Default 1. */
  eyes?: number;
  /** 0..1. Default 1. */
  head?: number;
  /** 0..1. Default 0.3. */
  chest?: number;
}
export interface GazeLayer {
  readonly point: Vector3;
  weight: number;
}
/** Eyes lead, the head follows (about 120 ms later), the upper body joins last (about 220 ms). */
export class Gaze {
  /** [start, end] in seconds after a change, for eyes, head and chest. */
  static readonly TIMING: readonly (readonly [number, number])[];
  constructor();
  /** Eyes, head and chest, as sampled last. */
  readonly layers: readonly [GazeLayer, GazeLayer, GazeLayer];
  readonly active: boolean;
  readonly changedAt: number;
  /** Returns the angle in radians between the old and the new target (0 when the target only moved a little). */
  set(t: number, target: Vector3 | Object3D | null, weights?: GazeWeights, origin?: Vector3 | null): number;
  /** Finish every ramp now, for the first frame of a scene. */
  settle(): void;
  sample(t: number): readonly [GazeLayer, GazeLayer, GazeLayer];
}

/** Uniforms of the body shader for one face. @internal */
export function faceUniforms(frame: HeadFrame | { centre: Vector3; h: number; eye: Vector3; radius: number }, options: {
  features?: PersonFeatures; lines?: number; adult?: number; iris: Color; brow: Color;
}): Record<string, IUniform<Vector4 | Color>>;

export interface FaceOffset {
  /** Extra jaw opening in radians. */
  jaw?: number;
  /** Extra eye yaw and pitch in radians. */
  yaw?: number;
  pitch?: number;
  /** Extra lid closure, 0 open .. 1 closed. */
  lid?: number;
}
export interface EyeLook {
  yawL: number;
  yawR: number;
  pitch: number;
  weight: number;
}
/** The acting face of one person: expressions, blinking, speech and eye aim, on top of the body pose. */
export class PersonFace {
  constructor(bones: Bone[], uniforms: Record<string, IUniform>, salt?: number);
  static readonly expressions: readonly ExpressionName[];
  /** Blink on its own, about 14 times a minute. Default true. */
  autoBlink: boolean;
  /** Scale of the small idle eye movements, 0 switches them off. Default 1. */
  eyeLife: number;
  readonly expressions: readonly ExpressionName[];
  /** Weights the face is heading to now: the active express() cue, otherwise the rest expression. */
  readonly current: ExpressionMix;
  /** Weights of the rest expression (the person's `expression` option until rest() is called). */
  readonly resting: ExpressionMix;
  /** True while an express() cue is active. */
  readonly cued: boolean;
  /** Smoothed speech level 0..1. */
  readonly speech: number;
  readonly speaking: boolean;
  /** jaw, eyeL, eyeR, lidTopL, lidTopR, lidBotL, lidBotR. */
  readonly bones: Bone[];
  /**
   * Persistent rest expression that cues return to. Without an active cue the face crossfades to it in `fade`
   * seconds (default 1); during a cue it waits, and the cue returns to it.
   */
  rest(name: ExpressionName | ExpressionMix, weight?: number, options?: RestOptions): this;
  /**
   * Cue one expression or a mix on top of the rest expression: express('smile', 0.6) or
   * express({ worry: 0.7, effort: 0.3 }, 1, { hold: 2 }). The cue stays until clear(), the next express() or the
   * end of `hold`. express(null) is clear(). Expressions: neutral, smile, joy, relief, worry, sad, effort, surprise,
   * focused, angry, afraid, blink. Call it before update(): it takes effect on the next update(); before the first
   * update() it snaps. Callers that never use rest() see the 1.5.0 behaviour (the cue simply stays).
   */
  express(name: ExpressionName | ExpressionMix | null, weight?: number, options?: CueOptions): this;
  /** End the express() cue and crossfade back to the rest expression. No-op without a cue. */
  clear(options?: ClearOptions): this;
  /** Cue the neutral face (a persistent cue, as express('neutral')). */
  neutral(options?: CueOptions): this;
  blink(): this;
  speak(source: SpeechSource | null): this;
  /** Offsets from an outer controller, added to the acting. Values stay until changed. */
  offset(values: FaceOffset): this;
  /** Advance to time t; called by the person's update(). */
  update(t: number, dt: number, look?: EyeLook | null, seek?: boolean): void;
}
