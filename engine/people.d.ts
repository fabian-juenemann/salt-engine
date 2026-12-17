import type { Bone, Color, ColorRepresentation, Group, MeshPhysicalMaterial, MeshStandardMaterial, Object3D, Quaternion, Vector3 } from 'three';
import type { CrowdAgent as Agent, CrowdTiers } from './crowd-agents.js';
import type { LodSculpt, PersonLod } from './person-lod.js';
import type { CueOptions, ExpressionMix, ExpressionName, PersonFace, PersonFeatures, RestOptions, SpeechSource } from './person-face.js';

export type PersonAge = 'child' | 'teen' | 'adult' | 'elder';
export type PersonOutfit = 'coat' | 'tunic' | 'poncho' | 'casual';
export type PersonPosture =
  | 'stand' | 'walk' | 'pull' | 'sit' | 'wave' | 'reach' | 'cheer'
  | 'brace' | 'lean' | 'wade' | 'float' | 'carry' | 'shiver' | 'kneel';
export type PersonHairStyle = 'auto' | 'short' | 'bob' | 'bun' | 'ponytail' | 'beanie' | 'hat' | 'bald';
export type { CueOptions, ExpressionMix, ExpressionName, PersonFeatures, RestOptions, SpeechSource } from './person-face.js';

/** A world-space point. An Object3D is tracked live on every update, a vector or array is copied. */
export type PersonTarget = Vector3 | { x: number; y: number; z: number } | readonly [number, number, number] | Object3D;
/** World terrain height under a world point. */
export type GroundHeight = (x: number, z: number) => number;

export interface PersonOptions {
  /** Named age or 4..85. Height, head-to-body ratio and stoop interpolate smoothly. Default 'adult'. */
  age?: PersonAge | number;
  /** Standing height in metres. Default follows `age` (child 1.05, teen 1.58, adult 1.74, elder 1.66). */
  height?: number;
  /** Body width factor, 0.6..1.8. Default 1. */
  build?: number;
  /** Varies cloth folds, hair, face shape, iris tone and idle phase. Default 1. */
  seed?: number;
  /** Default '#d8a98a'. */
  skin?: ColorRepresentation;
  /** Default 'coat'. */
  outfit?: PersonOutfit;
  /** Garment colour. Trousers derive a dark tone from it. Default '#3c5870'. */
  color?: ColorRepresentation;
  /** Scarf, belt, trim, buttons and headwear. Default '#c85a32'. */
  accent?: ColorRepresentation;
  /** Default '#2e221b', or grey above the age of 60. */
  hair?: ColorRepresentation;
  /** Default 'auto', a seeded choice that fits the age. */
  hairStyle?: PersonHairStyle;
  /** Face shape factors 0.3..2; missing entries are seeded. */
  features?: Partial<PersonFeatures> | null;
  /** Default 'stand'. */
  posture?: PersonPosture;
  /** Default true. `receiveShadow` is always on. */
  castShadow?: boolean;
  /** World terrain under the soles: feet plant on slopes and steps, the pelvis follows. Default null (flat floor). */
  groundHeight?: GroundHeight | null;
  /** 0 dry .. 1 soaked. Default 0. */
  wetness?: number;
  /** Height above the soles (metres, -1..20) below which the person is wet; null soaks everything. Default null. */
  soakLine?: number | null;
  /**
   * Rest expression from the start (as rest()). One of neutral, smile, joy, relief, worry, sad, effort, surprise,
   * focused, angry, afraid, blink, or a mix such as { worry: 0.6, effort: 0.3 }. Default 'neutral'.
   */
  expression?: ExpressionName | ExpressionMix;
  /** Default true. */
  autoBlink?: boolean;
  /** Detail level: 'auto' picks it from the pixel height for every camera. Default 'auto'. */
  lod?: 'auto' | 'high' | 'mid' | 'low';
}

export interface PostureOptions {
  /** Tempo factor, 0..10. Default 1. */
  speed?: number;
  /** Motion amplitude, 0..1.5. Default 1. */
  intensity?: number;
  /** Takes the arms from a second posture, for example setPosture('walk', { arms: 'carry' }). Default null. */
  arms?: PersonPosture | null;
}

export interface PersonMoveOptions {
  /**
   * World terrain (x, z) => y that sets group.position.y under the moved group. Default: person.groundHeight;
   * null keeps group.position.y unchanged. Values that are not finite leave y unchanged too.
   */
  groundHeight?: GroundHeight | null;
  /** Largest turn of group.rotation.y toward the motion, radians per second (0..1000). Default 5. */
  turnRate?: number;
}

export interface ReachOptions {
  /** Finger curl from open (0) to a closed fist (1). Default 1. */
  grip?: number;
  /** World-space direction the elbow should bend towards. Default: down, back and slightly outwards. */
  pole?: PersonTarget | null;
  /** World-space direction of a rope, bar or handle. The fist aligns with it. */
  axis?: PersonTarget | null;
  /** World-space hand rotation; overrides `axis`. */
  orientation?: Quaternion | null;
}

export interface ReachResult {
  /** False when the target lies outside the limb's range. The limb then points at it, fully extended. */
  readonly reachable: boolean;
  /** World distance in metres between the grip centre (or sole) and the target. */
  readonly error: number;
}

export interface HoldResult extends ReachResult {
  readonly left: ReachResult;
  readonly right: ReachResult;
}

export interface GazeOptions {
  /** Overall weight 0..1. Default 1. */
  weight?: number;
  /** 0..1. Default 1. */
  eyes?: number;
  /** 0..1. Default 1. */
  head?: number;
  /** Upper body share 0..1. Default 0.35. */
  body?: number;
  /** true forces a blink, false suppresses it. Default: blink through shifts larger than about 26 degrees. */
  blink?: boolean;
}

export interface HeadOffset {
  /** Radians, -1..1. */
  yaw?: number;
  /** Radians, -0.8..0.8; positive looks down. */
  pitch?: number;
  /** Radians, -0.6..0.6. */
  roll?: number;
}

export interface Person {
  /** Add this to the scene. Local y = 0 is the ground and local +Z is the facing direction. */
  readonly group: Group;
  /** Alias of `group`. */
  readonly object: Group;
  /** Standing height in metres. */
  readonly height: number;
  /** Resolved numeric age. */
  readonly age: number;
  /** Anchors at the centre of each closed fist. Parent props here. The person's own left is local +X. */
  readonly hands: { readonly left: Object3D; readonly right: Object3D };
  /** Head joint, for attaching props or aiming a camera. */
  readonly head: Bone;
  /** The acting face: expressions, blinking, speech and eye aim. */
  readonly face: PersonFace;
  /** Resolved face shape. */
  readonly features: Readonly<PersonFeatures>;
  /** 0..22 body bones in 1.3.2 order, 23..29 face (jaw, eyeL, eyeR, lidTopL, lidTopR, lidBotL, lidBotR), 30..31 collarbones. */
  readonly bones: readonly Bone[];
  /** Detail control: set `lod.mode`, read `lod.level` and `lod.triangles`. */
  readonly lod: PersonLod;
  /** Seat surface height above the ground that matches the 'sit' posture. */
  readonly seatHeight: number;
  /** Forward speed in m/s that keeps 'walk' at speed 1 and intensity 1 free of foot sliding. */
  readonly walkSpeed: number;
  /** The same for 'wade'. */
  readonly wadeSpeed: number;
  /** Distance from the soles to the water surface for 'float': group.y = water height - floatLine. */
  readonly floatLine: number;
  /** Eye height above the soles in the bind pose, metres. */
  readonly eyeHeight: number;
  readonly posture: PersonPosture;
  /**
   * Cross-fades over 0.35 s once `update` is running, and snaps before that. Ends move() control: the posture
   * runs on time again until the next move().
   */
  setPosture(name: PersonPosture, options?: PostureOptions): Person;
  /**
   * Walk with a velocity (vx, vz) in metres per second, in the parent frame of `group`, for `dt` seconds (dt >= 0):
   * moves group.position by v * dt, turns group.rotation.y toward the motion (eased, at most `turnRate` rad/s, not
   * below 0.05 m/s), grounds group.position.y and switches 'stand' <-> 'walk' with hysteresis (start above 0.1 m/s,
   * stop below 0.05 m/s of the smoothed speed), crossfading like setPosture(). Stride length and cadence both scale with
   * sqrt(speed / walkSpeed) and the stride is locked to the distance travelled, so planted feet do not slide
   * (about 0.3 to 1.8 m/s). Other postures such as 'sit' stay while the speed is low. Does not call update();
   * dt = 0 changes nothing. Throws TypeError for a velocity that is not finite and RangeError for dt < 0.
   */
  move(vx: number, vz: number, dt: number, options?: PersonMoveOptions): Person;
  /** Smoothed ground speed of move() in m/s (time constant 0.1 s). */
  readonly speed: number;
  /** True while move() drives the walk. */
  readonly moving: boolean;
  /** Turns eyes, head and neck towards a target within natural limits. `null` releases the gaze. */
  lookAt(target: PersonTarget | null, weight?: number): Person;
  /** Acted gaze: the eyes jump first, the head follows after about 120 ms, the upper body after about 220 ms. */
  gaze(target: PersonTarget | null, options?: GazeOptions): Person;
  /**
   * Cue an expression or a mix on top of the rest expression. Names: neutral, smile, joy, relief, worry, sad,
   * effort, surprise, focused, angry, afraid, blink. Call express() before update(): it takes effect on the next
   * update() (before the first update() it snaps). The cue stays until express(null), the next express() or the
   * end of `hold` seconds, then crossfades back to rest in `returnFade` seconds:
   * `person.express('smile', 0.8, { hold: 2 }).update(dt)`. Without rest() the rest is the `expression` option.
   */
  express(name: ExpressionName | ExpressionMix | null, weight?: number, options?: CueOptions): Person;
  /**
   * Persistent rest expression (name or mix) that express() cues return to. Without an active cue the face
   * crossfades to it in `fade` seconds (default 1). Takes effect on the next update().
   */
  rest(name: ExpressionName | ExpressionMix, weight?: number, options?: RestOptions): Person;
  /** Move the mouth with a voice handle (read every frame), a function, a level 0..1, or null to stop. */
  speak(voiceOrLevel: SpeechSource | null): Person;
  /** Extra head turn from an outer controller such as PresenceRig, applied on the next update. Stays until changed. */
  headOffset(offset?: HeadOffset): Person;
  /** Places the left grip centre on a world-space point and keeps it there until `releaseHands`. */
  reachLeft(target: PersonTarget, options?: ReachOptions): ReachResult;
  /** Places the right grip centre on a world-space point and keeps it there until `releaseHands`. */
  reachRight(target: PersonTarget, options?: ReachOptions): ReachResult;
  /** Both hands at once. Without `axis`, the fists align with the line between the two points. */
  holdBoth(left: PersonTarget, right: PersonTarget, options?: ReachOptions): HoldResult;
  /** Hands return to the posture over 0.35 s. Ends a linkHands() connection too. */
  releaseHands(): Person;
  /** Put the soles on world points or objects; null gives a foot back to the posture, undefined leaves it. */
  setFootTargets(left: PersonTarget | null | undefined, right: PersonTarget | null | undefined, options?: { weight?: number }): HoldResult;
  releaseFeet(): Person;
  /** World terrain under the soles, or null for a flat floor. */
  groundHeight: GroundHeight | null;
  /** 0 dry .. 1 soaked. */
  wetness: number;
  /** Height above the soles below which the person is wet, or null for everything. */
  soakLine: number | null;
  /** Advance by seconds, or seek to a time when `isAbsolute` is true. */
  update(dtOrTime?: number, isAbsolute?: boolean): Person;
  /** Detaches the group and frees geometry, materials and the shared weave texture once unused. */
  dispose(): void;
}

/**
 * One expressive procedural person in two draw calls with three detail levels: sculpted acting face, articulated
 * fingers, analytical arm and leg IK, woven cloth and scattering skin. Needs no files.
 */
export function makePerson(options?: PersonOptions): Person;

export interface PersonSpec extends PersonOptions {
  /** Position inside the shared group. */
  position?: PersonTarget | null;
  /** Rotation around +Y in radians. */
  yaw?: number;
}
export interface People extends Array<Person> {
  readonly group: Group;
  update(dtOrTime?: number, isAbsolute?: boolean): People;
  dispose(): void;
}
/** Build several people at once into one group. They share the builder memory, the weave texture and two shader programs. */
export function makePeople(specs: readonly PersonSpec[], options?: { group?: Group }): People;

export interface LinkHandsOptions {
  /** 'auto' takes the hands nearer each other, or [hand of a, hand of b]. Default 'auto'. */
  hands?: 'auto' | readonly ['left' | 'right', 'left' | 'right'];
  /** Finger curl 0..1. Default 0.62. */
  grip?: number;
  /** Forward swing while walking, 0..3. Default 1. */
  swing?: number;
  /** Fixed hand height above the mean ground of both, metres; null lets the arms hang. Default null. */
  height?: number | null;
}
export interface LinkedHands {
  readonly hands: readonly ['left' | 'right', 'left' | 'right'];
  /** World point where both palms meet. */
  readonly point: Vector3;
  readonly active: boolean;
  readonly reachable: boolean;
  /** Larger distance of the two palms from the meeting point, in metres. */
  readonly error: number;
  /** Solve again after moving one of the groups without calling update(). */
  refresh(): LinkedHands;
  release(): void;
}
/** Two people hold hands; the grip follows both while they move. releaseHands() on either ends it. */
export function linkHands(a: Person, b: Person, options?: LinkHandsOptions): LinkedHands;

export type CrowdAction = 'stand' | 'walk' | 'pull' | 'sit' | 'gather' | 'cheer' | 'wave' | 'brace' | 'shiver' | 'kneel';

export interface CrowdDetailOptions {
  /** Pixel height for close-up figures. Default 300. */
  near?: number;
  /** Pixel height for middle detail. Default 110. */
  mid?: number;
  /** Pixel height for low detail; smaller agents use the GPU-animated far figure. Default 36. */
  low?: number;
  /** Most close-up figures per camera. Default 12. */
  nearCap?: number;
  /** Triangles of the whole crowd per camera pass. Default 450000. */
  budget?: number;
  /** Agents up to this many metres outside the view keep a far figure for their shadows. Default 6. */
  margin?: number;
}

export interface CrowdOptions {
  /** Default 7. */
  seed?: number;
  /** Mix of named ages or numbers. Default ['child', 'adult', 'elder']. */
  ages?: ReadonlyArray<PersonAge | number>;
  /** Width and depth in metres for seeded placement around the origin. Default [28, 28]. */
  area?: readonly [number, number];
  /** Explicit group-local placement: [x, z], [x, y, z] or Vector3, at least one per figure. */
  positions?: ReadonlyArray<readonly [number, number] | readonly [number, number, number] | Vector3> | null;
  /** Ground height in group-local coordinates. Default: flat at 0. */
  heightAt?: ((x: number, z: number) => number) | null;
  /** Garment colours. */
  palette?: ReadonlyArray<ColorRepresentation>;
  /** Skin colours. */
  skinPalette?: ReadonlyArray<ColorRepresentation>;
  /** Default 'stand'. */
  action?: CrowdAction;
  /** Default true. */
  castShadow?: boolean;
  /** Per-camera detail tiers. false draws the five classic meshes directly at one level. Default true. */
  tiers?: boolean;
  /** Tier thresholds and budget. */
  detail?: CrowdDetailOptions | null;
}

/** One member of a crowd. Positions and headings are local to the crowd group; change it through set(). */
export type CrowdAgent = Agent;

/** How the crowd drew its last camera pass: per-camera detail tiers or the classic meshes directly. */
export type CrowdDrawMode = 'tiers' | 'direct';
/**
 * Why: 'tiers' (tiers on and drawn), 'tiers-off' (tiers: false, direct on purpose) or 'replaced' (tiers: true, but a
 * classic geometry or material was replaced, so the crowd fell back to direct drawing and warned once).
 */
export type CrowdDrawReason = 'tiers' | 'tiers-off' | 'replaced';

export interface CrowdStats {
  readonly mode: CrowdDrawMode;
  readonly reason: CrowdDrawReason;
  /** The replaced part that forced direct drawing, such as 'CrowdHeads.material'; null otherwise. */
  readonly replaced: string | null;
  readonly near: number;
  readonly mid: number;
  readonly low: number;
  /** Agents drawn as the GPU-animated far figure (animated with the time given to update()). */
  readonly far: number;
  /** Agents drawn: near + mid + low + far with tiers, every agent with visible: true when direct. */
  readonly visible: number;
  /** Agents culled by the tiers (outside the view or turned off). 0 when direct. */
  readonly hidden: number;
  /** Triangles of the last camera pass. */
  readonly triangles: number;
  /** True while the classic meshes draw directly (mode === 'direct'). */
  readonly direct: boolean;
}

export interface HoldLineOptions {
  /** Rope height above the ground. `null` follows the exact 3D segment between both points. Default 1.05. */
  height?: number | null;
  /** Distance between neighbours on one side. Default spreads everybody over the full length. */
  spacing?: number | null;
  /** Seen from `start` towards `end`. Default 'both'. */
  side?: 'both' | 'left' | 'right';
}

export interface Crowd {
  readonly group: Group;
  /** Alias of `group`. */
  readonly object: Group;
  readonly count: number;
  readonly agents: ReadonlyArray<CrowdAgent>;
  readonly action: CrowdAction;
  /** Colour-pass draw calls of the last camera pass. A shadow-casting light adds its own. */
  readonly drawCalls: number;
  /**
   * Drawing of the last camera pass (a copy): mode and reason, agents per tier, visible and hidden agents, triangles.
   * Before the first pass the tier counts are 0 and mode follows `tiers`.
   */
  readonly stats: CrowdStats;
  /** Live tier thresholds and budget: near, mid, low, nearCap, budget, margin. */
  readonly detail: CrowdTiers;
  /** false draws the classic meshes directly, with every agent at one detail level. */
  tiers: boolean;
  /** Largest distance in metres between a gripping hand and its rope point. 0 without a line. */
  readonly gripError: number;
  /** `sync` 0..1 blends individual timing into unison. Default 1 for 'pull', otherwise 0. */
  setAction(action: CrowdAction, options?: { speed?: number; sync?: number }): Crowd;
  /** Everybody looks at a world-space point and turns where the action allows it. `null` releases. */
  lookAt(target: PersonTarget | null): Crowd;
  /**
   * Places everybody along a rope given in world space and starts 'pull'. The crew faces `end`, leans back
   * towards `start` and grips the line. 'stand' keeps the grip, every other action lets go.
   */
  holdLine(start: PersonTarget, end: PersonTarget, options?: HoldLineOptions): Crowd;
  /** New seeded placement with personal space. Keeps the previous area when omitted. */
  scatter(area?: number | readonly [number, number]): Crowd;
  /**
   * Advance by seconds, or seek to a time when `isAbsolute` is true. This time also drives the far figures on the
   * GPU, so they freeze when the story clock stops.
   */
  update(dtOrTime?: number, isAbsolute?: boolean): Crowd;
  dispose(): void;
}

/**
 * A crowd of individually aged, sized, coloured and posed figures. After update(), the classic meshes CrowdTorsos,
 * CrowdLimbs, CrowdHeads, CrowdHands and CrowdShoes hold every agent's rows (1, 8, 1, 2, 2 per agent) as in 1.3.2;
 * with tiers each camera draws close-up, middle, low and GPU-animated far figures from them.
 */
export function makeCrowd(count?: number, options?: CrowdOptions): Crowd;

// Building blocks shared with person-hands.js and the crowd. Not part of the stable API.

/** Body measures in metres. @internal */
export interface PersonBody {
  readonly age: number; readonly H: number; readonly m: number; readonly build: number; readonly stoop: number;
  readonly head: number; readonly chin: number; readonly hipY: number; readonly kneeY: number; readonly ankleY: number;
  readonly shoulderY: number; readonly hand: number; readonly neckY: number; readonly spineY: number; readonly chestY: number;
  readonly skullY: number; readonly shoulderX: number; readonly hipX: number; readonly upper: number; readonly fore: number;
  readonly thigh: number; readonly shin: number; readonly girth: number; readonly limb: number;
}
/** @internal */
export function randomFrom(seed: number): () => number;
/** Reads a PersonTarget into `out` (world position for an Object3D). Throws with `name` for bad input. @internal */
export function readPoint(value: PersonTarget, out: Vector3, name: string): Vector3;
/** @internal */
export function makeBody(age: number, height: number | undefined, build: number): PersonBody;
/** S holds 42 channels since 1.5.2 (two foot-roll channels at 40, 41); solvePose treats missing ones as 0. @internal */
export function writePosture(S: Float64Array, name: PersonPosture, t: number, B: PersonBody, intensity: number, phase: number): void;
/** @internal */
export function makePose(): Record<string, unknown>;
/** @internal */
export function makeControl(): Record<string, unknown> & { nudge: { yaw: number; pitch: number; roll: number } };
/** @internal */
export function solvePose(B: PersonBody, S: Float64Array, pose: Record<string, unknown>, control: Record<string, unknown>, fingers: boolean): void;
/** @internal */
export function bindPositions(B: PersonBody): Vector3[];
/** @internal */
export const DIGITS: readonly (readonly [number, number])[];
/** @internal */
export function sculptHand(sc: LodSculpt, B: PersonBody, look: { skin: Color }, side: 0 | 1, options?: {
  curl?: number; twoSided?: boolean; fine?: boolean;
  /** Bone of finger k (0..3, 4 thumb, -1 wrist and palm) at joint j. */
  bones?: ((finger: number, joint: number) => number) | null;
  /** Receives the joint positions: three per finger, two for the thumb. */
  pivots?: Vector3[][] | null;
}): void;
/** Drops one user of the shared weave texture. @internal */
export function releaseWeave(): void;
/** @internal */
export function clothMaterial(sheen: Color, options?: { seed?: number; metres?: number; wet?: { value: Vector3 } }): MeshPhysicalMaterial;
/** @internal */
export function bodyMaterial(options?: { seed?: number; metres?: number; wet?: { value: Vector3 }; face?: Record<string, { value: unknown }> }): MeshStandardMaterial;
/** @internal */
export function positive<T extends number | undefined>(value: number | null | undefined, fallback: T, name: string, min: number, max: number): number | T;

export {};
