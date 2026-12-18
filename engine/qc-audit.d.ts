import type { Bone, Camera, ColorRepresentation, Euler, Object3D, Quaternion, Vector3, WebGLRenderer } from 'three';

export interface SemanticTags {
  kind?: 'tree' | 'foliage' | 'flower' | 'lamp' | 'road' | 'water' | 'person' | 'prop' | 'text' | 'cloth' | string;
  foliage?: 'deciduous' | 'evergreen';
  bloom?: boolean;
  clothing?: 'summer' | 'winter' | 'rain' | 'any';
  lit?: boolean;
  allowOpen?: boolean;
  expectedText?: string;
  weatherAware?: boolean;
  [key: string]: unknown;
}

export interface QCIssue {
  code: string;
  severity: 'error' | 'warning';
  target: string;
  message: string;
  programLog?: string;
  vertexLog?: string;
  fragmentLog?: string;
}

export interface WorldLogicState {
  season?: 'spring' | 'summer' | 'autumn' | 'winter' | string | null;
  weather?: 'clear' | 'day' | 'golden' | 'overcast' | 'rain' | 'snow' | string | null;
  rain?: number;
  snow?: number;
  timeOfDay?: 'dawn' | 'day' | 'golden' | 'dusk' | 'night' | string;
  wetness?: number | null;
  sunColor?: ColorRepresentation | null;
  skyTint?: ColorRepresentation | null;
  fogColor?: ColorRepresentation | null;
  fillColor?: ColorRepresentation | null;
  sunDirections?: ReadonlyArray<Vector3 | readonly [number, number, number] | { x: number; y: number; z: number }> | null;
  expectedTexts?: readonly string[];
  hasLoadingScreen?: boolean | null;
  startupMs?: number;
}

export interface ClothColliderSphere {
  center: Vector3 | readonly [number, number, number] | { x: number; y: number; z: number };
  radius: number;
  name?: string;
}

export interface CapturedStateInfo {
  name: string;
  width?: number;
  height?: number;
}

export interface LoadingOverlayOptions {
  title?: string;
  subtitle?: string;
  kicker?: string;
  theme?: 'dark' | 'light' | 'linen' | 'cosmos';
  accent?: string | null;
  container?: HTMLElement | null;
}

export interface LoadingOverlayHandle {
  readonly element: HTMLDivElement | null;
  set(pct: number, msg?: string): void;
  done(): void;
  dispose(): void;
}

export interface SceneQCOptions {
  scene?: Object3D | null;
  camera?: Camera | null;
  renderer?: WebGLRenderer | null;
  state?: WorldLogicState;
  restPoseA?: Map<Bone, Quaternion> | null;
  restPoseB?: Map<Bone, Quaternion> | null;
  dt?: number;
  cloth?: ArrayLike<number> | ReadonlyArray<{ x: number; y: number; z: number }> | null;
  colliders?: readonly ClothColliderSphere[] | null;
  requiredStates?: readonly string[] | null;
  capturedStates?: ReadonlyArray<string | CapturedStateInfo> | null;
  lightFrames?: ReadonlyArray<LightOutlierFrame> | null;
  lightOptions?: LightOutlierOptions;
}

export interface LightOutlierFrame {
  name?: string;
  mean?: number;
  white?: number;
  metrics?: {
    frame: { mean: number; white: number };
    subject?: { mean: number; white: number } | null;
    roi?: { mean: number; white: number } | null;
  };
}

export interface LightOutlierOptions {
  maxWhite?: number;
  lumaRatio?: number;
  maxMean?: number;
  minBaseline?: number;
  useSubject?: boolean;
}

export interface SceneQCResult {
  ok: boolean;
  errors: QCIssue[];
  warnings: QCIssue[];
  issues: QCIssue[];
  visionChecklist: string[];
  summary: string;
}

export function captureRestPose(root: Object3D | null | undefined): Map<Bone, Quaternion>;
export function setBoneOffsetFromRest(
  bone: Bone,
  restPose: Map<Bone, Quaternion> | Quaternion,
  offset: Quaternion | Euler | readonly [number, number, number, string?] | { x?: number; y?: number; z?: number; w?: number }
): boolean;
export function tagSceneSemantics<T extends { userData?: Record<string, unknown> }>(target: T, tags: SemanticTags): T;
export function applySeasonalVisibility(root: Object3D, season?: string, options?: { snow?: number }): { hidden: number; shown: number; isWinter: boolean };
export function createLoadingOverlay(options?: LoadingOverlayOptions): LoadingOverlayHandle;
export function auditBoneDrift(poseA: Map<Bone, Quaternion>, poseB: Map<Bone, Quaternion>, options?: { maxRadians?: number; maxPerSecond?: number; dt?: number }): QCIssue[];
export function auditNearCameraMeshes(scene: Object3D, camera: Camera, options?: { maxDistance?: number; maxBoundaryEdges?: number; checkQuantizedOverflow?: boolean }): QCIssue[];
export function auditClothInterpenetration(
  positions: ArrayLike<number> | ReadonlyArray<{ x: number; y: number; z: number }>,
  colliders: readonly ClothColliderSphere[],
  options?: { tolerance?: number }
): QCIssue[];
export function auditShaderHealth(renderer: WebGLRenderer): QCIssue[];
export function auditShaderPatches(): QCIssue[];
export function auditLightOutliers(frames: ReadonlyArray<LightOutlierFrame>, options?: LightOutlierOptions): QCIssue[];
export function auditWorldLogic(scene: Object3D | null | undefined, state?: WorldLogicState): { issues: QCIssue[]; visionChecklist: string[] };
export function auditCaptureManifest(
  requiredStates: readonly string[],
  capturedStates: ReadonlyArray<string | CapturedStateInfo>,
  options?: { minWidth?: number; minHeight?: number }
): QCIssue[];
export function runSceneQC(options?: SceneQCOptions): SceneQCResult;
