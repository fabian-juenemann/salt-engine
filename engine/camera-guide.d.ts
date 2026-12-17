import type { Box3, Camera, Object3D, Scene, Vector3 } from 'three';
import type { CameraKey, CameraTrack } from './director.js';

export type ShotScale = 'ews' | 'ws' | 'mws' | 'ms' | 'mcu' | 'cu' | 'ecu';
export type CompositionPreset =
  | 'center' | 'left-third' | 'right-third' | 'low-center' | 'high-center'
  | 'golden-left' | 'golden-right' | 'lead-left' | 'lead-right' | 'lead';
export type CameraAnglePreset = 'eye-level' | 'low-angle' | 'hero' | 'worm' | 'high-angle' | 'birds-eye' | 'dutch';
export type CameraMoveType =
  | 'static' | 'push-in' | 'dolly-in' | 'pull-out' | 'dolly-out'
  | 'orbit' | 'arc' | 'truck' | 'track' | 'crane-up' | 'crane-down'
  | 'dolly-zoom' | 'vertigo' | 'reveal' | 'pan';

export type Point3 = readonly [number, number, number] | Vector3;
export type SubjectInput =
  | Object3D
  | Box3
  | Point3
  | { center?: Point3; position?: Point3; size?: Point3; width?: number; height?: number; depth?: number; radius?: number }
  | { bounds: readonly [readonly [number, number, number], readonly [number, number, number]]; at?: Point3; position?: Point3; scale?: number };

export interface ContinuityAxis {
  from: Point3;
  to: Point3;
  side: 'left' | 'right';
}

export interface AabbObstacle {
  min: Point3;
  max: Point3;
}

export interface FrameShotOptions {
  scale?: ShotScale;
  /** Override vertical fill fraction of subject height (e.g. 0.45). */
  fill?: number;
  angle?: CameraAnglePreset;
  composition?: CompositionPreset;
  /** Explicit normalized [screenX, screenY] in [0..1] (0,0 = top-left). */
  screen?: readonly [number, number];
  /** Subject facing vector for automatic composition: 'lead' looking room. */
  facing?: Point3;
  /** Horizontal orbit angle around subject in degrees (0 = +Z front, 90 = +X right). */
  azimuth?: number;
  /** Elevation pitch in degrees (>0 above looking down, <0 below looking up). */
  pitch?: number;
  roll?: number;
  fov?: number;
  focalLength?: number;
  aspect?: number;
  filmGauge?: number;
  anchor?: 'center' | 'eyes' | 'upper' | 'base' | number;
  minY?: number;
  minDistance?: number;
  avoid?: readonly (Object3D | AabbObstacle)[];
  clearance?: number;
  continuity?: ContinuityAxis | null;
}

export interface GroundBounds {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  visible: boolean;
}

export interface FramedPose {
  eye: [number, number, number];
  look: [number, number, number];
  fov: number;
  focalLength: number;
  roll: number;
  distance: number;
  azimuth: number;
  pitch: number;
  screen: [number, number];
  scale: string;
  angle: string;
  /** Visible world XZ footprint on y=0 ground plane for accurate decal/trigger placement. */
  groundBounds: GroundBounds;
  adjustments?: string[];
}

export interface FramePairOptions {
  mode?: 'two-shot' | 'ots' | 'shot-reverse';
  side?: 'left' | 'right';
  focalLength?: number;
  aspect?: number;
  filmGauge?: number;
  angle?: CameraAnglePreset;
  minY?: number;
  margin?: number;
  avoid?: readonly (Object3D | AabbObstacle)[];
}

export interface PairPose extends Partial<FramedPose> {
  mode: 'two-shot' | 'ots' | 'shot-reverse';
  continuity: ContinuityAxis;
  midpoint?: [number, number, number];
  shotA?: PairPose;
  shotB?: PairPose;
}

export interface SubjectFramingReport {
  visible: boolean;
  behind: boolean;
  distance: number;
  screen: { x: number; y: number };
  bbox: { minX: number; maxX: number; minY: number; maxY: number } | null;
  fillWidth: number;
  fillHeight: number;
  areaPct: number;
  headroom: number;
  ruleOfThirdsDist: number;
  clipped: { left: boolean; right: boolean; top: boolean; bottom: boolean };
  occluded?: string | false;
  issues: string[];
}

export interface FramingAudit {
  eye: [number, number, number];
  subjects: Record<string, SubjectFramingReport>;
  issues: { subject: string | null; code: string; message: string }[];
  ok: boolean;
}

export interface TrackAuditOptions {
  aspect?: number;
  minY?: number;
  maxAngularSpeed?: number;
  maxLinearSpeed?: number;
  minCutAngle?: number;
  minShotSeconds?: number;
  continuity?: ContinuityAxis | null;
  subjects?: Record<string, SubjectInput> | readonly SubjectInput[] | null;
}

export interface TrackAudit {
  duration: number;
  keyCount: number;
  cuts: number;
  peakLinearSpeed: number;
  peakAngularSpeed: number;
  framingSamples?: { at: number; ok: boolean; issues: FramingAudit['issues']; subjects: FramingAudit['subjects'] }[];
  warnings: { code: string; at?: number; message: string }[];
  ok: boolean;
}

export interface ShotMove {
  type: CameraMoveType;
  ease?: 'linear' | 'smooth' | 'smoother' | 'in' | 'out';
  curve?: 'linear' | 'spline' | 'paced';
  /** Push-in / pull-out target scale or fill multiplier. */
  toScale?: ShotScale;
  toComposition?: CompositionPreset;
  toAngle?: CameraAnglePreset;
  toSubject?: SubjectInput;
  factor?: number;
  /** Orbit arc or crane elevation delta in degrees. */
  degrees?: number;
  toPitch?: number;
  /** Truck lateral travel or reveal offset in meters. */
  distance?: number;
  lockSubject?: boolean;
  offset?: number;
  /** Dolly-zoom focal length sweep in mm. */
  fromFocalLength?: number;
  toFocalLength?: number;
  /** Pan destination subject or point. */
  to?: SubjectInput;
}

export interface ShotSpec extends FrameShotOptions {
  id?: string;
  at?: number;
  duration?: number;
  cut?: boolean;
  /** Primary subject (required unless both foreground and background are provided for dual-subject interactive framing). */
  subject?: SubjectInput;
  /** Interactive foreground control for automatic dual-subject frameForegroundHero() staging inside choreograph(). */
  foreground?: SubjectInput;
  /** Monumental background landmark paired with foreground. */
  background?: SubjectInput;
  foregroundFill?: number;
  side?: 'right' | 'left';
  eyeElevation?: number;
  move?: CameraMoveType | ShotMove;
}

export interface ChoreographyPlan {
  aspect?: number;
  filmGauge?: number;
  minY?: number;
  continuity?: ContinuityAxis | null;
  avoid?: readonly (Object3D | AabbObstacle)[];
  subjects?: Record<string, SubjectInput>;
  shots: readonly ShotSpec[];
}

export interface ChoreographyResult {
  keys: CameraKey[];
  track: CameraTrack;
  shots: {
    id: string;
    at: number;
    end: number;
    duration: number;
    move: string;
    cut: boolean;
    start: CameraKey;
    finish: CameraKey;
    groundBounds: { start: GroundBounds; finish: GroundBounds };
    framing: { start: SubjectFramingReport; finish: SubjectFramingReport };
  }[];
  audit: TrackAudit;
}

export interface FramingRigOptions {
  distance?: number;
  azimuth?: number;
  pitch?: number;
  composition?: CompositionPreset;
  screen?: readonly [number, number];
  deadZone?: readonly [number, number];
  softZone?: readonly [number, number];
  damping?: readonly [number, number];
  lookAhead?: number;
  minY?: number;
}

export const SHOT_SCALES: Readonly<Record<ShotScale, { name: string; fill: number; focalLength: number; maxWidthFill: number; use: string }>>;
export const COMPOSITIONS: Readonly<Record<Exclude<CompositionPreset, 'lead'>, readonly [number, number]>>;
export const ANGLES: Readonly<Record<CameraAnglePreset, { pitch: number; roll: number; use: string }>>;
export const MOVES: readonly CameraMoveType[];

export function fovFromFocalLength(focalLength: number, aspect?: number, filmGauge?: number): number;
export function focalLengthFromFov(fovDeg: number, aspect?: number, filmGauge?: number): number;
export function resolveSubject(subject: SubjectInput, anchor?: FrameShotOptions['anchor']): {
  min: Vector3; max: Vector3; center: Vector3; size: Vector3; radius: number; anchor: Vector3;
};
export function continuitySide(eye: Point3, from: Point3, to: Point3): 'left' | 'right' | 'on-axis';
export function frameShot(subject: SubjectInput, options?: FrameShotOptions): FramedPose;
export function framePair(subjectA: SubjectInput, subjectB: SubjectInput, options?: FramePairOptions): PairPose;
export function frameForegroundHero(
  foreground: SubjectInput,
  background: SubjectInput,
  options?: { side?: 'right' | 'left'; foregroundFill?: number; focalLength?: number; aspect?: number; filmGauge?: number; minY?: number; eyeElevation?: number; maxOverlap?: number }
): {
  eye: [number, number, number];
  look: [number, number, number];
  fov: number;
  focalLength: number;
  roll: number;
  distanceToForeground: number;
  distanceToBackground: number;
  overlapRatio: number;
  groundBounds: GroundBounds;
  foregroundFraming: SubjectFramingReport;
  backgroundFraming: SubjectFramingReport;
  ok: boolean;
};
export function analyzeFraming(
  cameraOrPose: Camera | { eye: readonly [number, number, number]; look: readonly [number, number, number]; fov?: number; roll?: number },
  subjects: Record<string, SubjectInput> | Map<string, SubjectInput> | readonly SubjectInput[],
  options?: { aspect?: number; near?: number; far?: number; minY?: number; scene?: Scene | null }
): FramingAudit;
export function auditTrack(keys: readonly CameraKey[], options?: TrackAuditOptions): TrackAudit;
export function choreograph(plan: ChoreographyPlan): ChoreographyResult;

export class FramingRig {
  constructor(options?: FramingRigOptions);
  distance: number;
  azimuth: number;
  pitch: number;
  screenX: number;
  screenY: number;
  deadZone: [number, number];
  softZone: [number, number];
  damping: [number, number];
  lookAhead: number;
  minY: number;
  readonly look: Vector3;
  readonly eye: Vector3;
  sync(camera: Camera | null | undefined, targetPos: Point3): this;
  update<T extends Camera>(camera: T, targetPos: Point3, dt?: number, velocity?: Point3 | null): T;
}
export interface WarpCameraOptions {
  warp?: { point(p: Point3): Vector3 } | null;
  anchor?: Point3;
  back?: number;
  height?: number;
  lookAhead?: number;
  lookHeight?: number;
  fov?: number;
  mode?: 'follow' | 'over-the-top' | 'stay-level';
}

export interface WarpCameraPose {
  eye: [number, number, number];
  look: [number, number, number];
  up: [number, number, number];
  fov: number;
}

export interface RevealShotOptions {
  /** Starting camera pose ({ eye, look, fov? }), Three.js Camera, or foreground SubjectInput. */
  from?: Camera | { eye: readonly [number, number, number]; look: readonly [number, number, number]; fov?: number } | SubjectInput | null;
  /** Large landscape / ground-canvas subject revealed from above. */
  subject: SubjectInput;
  /** Optional minimum aerial altitude in meters above subject center. */
  height?: number | null;
  duration?: number;
  startAt?: number;
  /** Aerial downward pitch in degrees (clamped <= 84 to stay gimbal-free). Default 80. */
  endPitch?: number;
  azimuth?: number;
  fov?: number | null;
  startFov?: number | null;
  endFov?: number;
  aspect?: number;
  steps?: number;
  orbitDegrees?: number;
  fill?: number;
  ease?: 'linear' | 'smooth' | 'smoother' | 'in' | 'out';
  minY?: number;
}

export interface RevealShotResult {
  keys: CameraKey[];
  track: CameraTrack;
  start: CameraKey;
  finish: CameraKey;
  groundBounds: { start: GroundBounds; finish: GroundBounds };
  audit: TrackAudit;
}

/** Compute the exact world-meter XZ rectangle visible on horizontal plane y=groundY. */
export function computeGroundBounds(
  cameraOrPose: Camera | { eye: readonly [number, number, number]; look: readonly [number, number, number]; up?: readonly [number, number, number]; fov?: number; roll?: number },
  options?: { aspect?: number; groundY?: number; maxRange?: number }
): GroundBounds;
export interface LiveBoundsFrameOptions {
  /** Optional starting pose/camera to also compile a continuous reveal track from current view to the full sculpture. */
  from?: Camera | { eye: readonly [number, number, number]; look: readonly [number, number, number]; fov?: number } | SubjectInput | null;
  /** Bounding-box padding multiplier so the whole creation breathes inside the frame. Default 1.2. */
  margin?: number;
  pitch?: number;
  azimuth?: number;
  fov?: number;
  aspect?: number;
  duration?: number;
  orbitDegrees?: number;
  minY?: number;
}

export interface LiveBoundsFrameResult {
  bounds: [[number, number, number], [number, number, number]];
  center: [number, number, number];
  size: [number, number, number];
  pose: FramedPose;
  reveal?: RevealShotResult;
}

export interface StandAtOptions {
  /** Fixed world-space human viewpoint [x, y, z] (e.g. [0, 1.7, 12]). */
  eye: Point3;
  subject: SubjectInput;
  /** Desired frame dominance in 0.25..0.96. Default 0.72. */
  dominance?: number;
  anchor?: FrameShotOptions['anchor'];
  minFov?: number;
  maxFov?: number;
  aspect?: number;
  filmGauge?: number;
}

export interface StandAtResult {
  eye: [number, number, number];
  look: [number, number, number];
  fov: number;
  focalLength: number;
  roll: number;
  distance: number;
  groundBounds: GroundBounds;
  framing: SubjectFramingReport;
}

export interface StoryTrackBeat {
  /** Normalized progress position 0..1 along the story. */
  at: number;
  ease?: 'linear' | 'smooth' | 'smoother' | 'cinema' | 'hold';
  pose?: { eye: Point3; look: Point3; up?: Point3; fov?: number };
  eye?: Point3;
  look?: Point3;
  up?: Point3;
  fov?: number;
  /** Fixed eye-level monumental framing beat. */
  standAt?: StandAtOptions;
  /** Auto-framed shot beat. */
  frame?: SubjectInput;
  scale?: ShotScale;
  angle?: CameraAnglePreset;
  composition?: CompositionPreset;
  azimuth?: number;
  /** Walk past a subject at eye height. */
  walkPast?: SubjectInput;
  offset?: Point3;
  eyeHeight?: number;
  /** Smoothly turn (including 180 deg turns behind the visitor!) to find a subject. */
  turnToFind?: SubjectInput;
  /** Tilt upward along a WorldWarp curve. */
  lookUpAlong?: { point(p: Point3): Vector3 } | true;
  pitch?: number;
  distance?: number;
  /** Over-the-shoulder framing beat between two subjects. */
  overShoulder?: readonly [SubjectInput, SubjectInput];
  side?: 'right' | 'left';
  warp?: { point(p: Point3): Vector3 } | null;
  solve?: (prevPose: { eye: [number, number, number]; look: [number, number, number]; up: [number, number, number]; fov: number } | null) => { eye: Point3; look: Point3; up?: Point3; fov?: number };
}

export interface StoryTrackHandle {
  readonly beats: readonly StoryTrackBeat[];
  poseAt(progress: number): { eye: [number, number, number]; look: [number, number, number]; up: [number, number, number]; fov: number };
  punchIn(amount?: number, decay?: number): void;
  sample(progress: number, dt?: number): { eye: [number, number, number]; look: [number, number, number]; up: [number, number, number]; fov: number };
}

/** Progress-driven (0..1), scrub-safe, reversible & WorldWarp-aware cinematic camera story choreographer. */
export function storyTrack(
  camera: Camera | null | undefined,
  beats: readonly StoryTrackBeat[],
  options?: { warp?: { point(p: Point3): Vector3 } | null; aspect?: number }
): StoryTrackHandle;

/** Stand at a fixed human eye position and solve look + lens for monumental awe without retreating 300m away. */
export function standAt(options: StandAtOptions): StandAtResult;
/** Auto-compute live combined bounds for dynamic/user-built 3D objects and frame (or reveal) the whole creation without cropping! */
export function frameLiveBounds(objects: SubjectInput | readonly SubjectInput[], options?: LiveBoundsFrameOptions): LiveBoundsFrameResult;
/** Solve a continuous huge scale-jump reveal (eye-level -> 400m aerial top-down) keeping the subject continuously framed with zero gimbal flip. */
export function solveRevealShot(options: RevealShotOptions): RevealShotResult;
/** Solve gimbal-free curved-space camera pose for WorldWarp ('follow' | 'over-the-top' | 'stay-level'). */
export function solveWarpCamera(options?: WarpCameraOptions): WarpCameraPose;
/** Apply { eye, look, up?, fov? } to a Three.js camera (sets camera.up before lookAt for safe upside-down curls). */
export function applyCameraPose<T extends Camera>(camera: T, pose: { eye?: readonly [number, number, number]; look?: readonly [number, number, number]; up?: readonly [number, number, number]; fov?: number }): T;
export {};
