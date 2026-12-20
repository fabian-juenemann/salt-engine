import type { BufferGeometry, Camera, Color, Data3DTexture, Group, Mesh, PlaneGeometry, ShaderMaterial, SphereGeometry, Vector3, Vector4 } from 'three';

export type StarFilterMode = 'true' | 'halpha' | 'coronagraph';

export interface StarPhysicsEstimate {
  bpRp: number;
  teffK: number;
  bcG: number;
  absG: number | null;
  radiusSolar: number | null;
  sizeKnown: boolean;
  lumClass: string;
  spectralLabel: string;
  archetype: string;
  radiusMul: number;
  camZoom: number;
  giantness: number;
  rotSpeed: number;
  core: Color;
  mid: Color;
  limb: Color;
  [key: string]: unknown;
}

export interface StarArchetypeSpec {
  label: string;
  [key: string]: unknown;
}

export interface StarAsset {
  root: Group;
  group?: Group;
  body: Mesh;
  bodyMat: ShaderMaterial;
  corona: Mesh;
  coronaMat: ShaderMaterial;
  loops?: Mesh | Group | null;
  glint?: Mesh;
  glintMat?: ShaderMaterial;
  loopsMat?: ShaderMaterial;
  readonly profile: StarPhysicsEstimate;
  readonly baseRadius: number;
  applyProfile(profile: StarPhysicsEstimate, options?: Record<string, unknown>): StarPhysicsEstimate;
  applyCase(rc: Record<string, unknown>, options?: Record<string, unknown>): StarPhysicsEstimate;
  setBpRp(bpRp: number, options?: Record<string, unknown>): StarPhysicsEstimate;
  setRadius(radius: number): void;
  setRenderOrder(bodyOrder: number, coronaOrder?: number): void;
  setPulsation(amp: number, phase: number, options?: { nonRadial?: number; tempShift?: number }): void;
  setTidalWorldDir(amp: number, worldDir?: Vector3 | null): void;
  setHotspotWorldDir(strength: number, worldDir?: Vector3 | null): void;
  setFlare(strength: number, options?: { wave?: number; dir?: Vector3 | null; erupt?: number }): void;
  setErupt(val: number): void;
  setCmePhase(phase: number, dir?: Vector3 | null): void;
  setOverrides(next: Record<string, unknown>): void;
  refreshFilter(): void;
  update(time: number, camera: Camera, viewportHeight?: number): void;
  [key: string]: unknown;
}

export function clamp(v: number, lo?: number, hi?: number): number;
export function lerp(a: number, b: number, t: number): number;
export function smoothstep(e0: number, e1: number, x: number): number;
export function hashString(str: string): number;
/** Shared across stars in one quality profile. Release once per acquisition. */
export interface SharedStarResources {
  readonly key: 'lean' | 'full';
  readonly refs: number;
  readonly field: Data3DTexture;
  readonly fieldFreq: number;
  readonly unitSphere: BufferGeometry;
  readonly coronaSphere: SphereGeometry;
  readonly loops: Readonly<Record<'solar' | 'active' | 'giant', BufferGeometry>>;
  readonly glintQuad: PlaneGeometry;
  release(): void;
}
export function getSharedStarResources(lean?: boolean): SharedStarResources;
export const STAR_ARCHETYPES: Record<string, StarArchetypeSpec>;
export const ARCHETYPE_NAMES: string[];
export function buildStarspotArray(seed: number, count?: number, options?: Record<string, unknown>): Vector4[];
export function sampleSpectralRamp(bpRp: number): { swatch: string; [key: string]: unknown };
/** Convert a Gaia BP-RP colour index to a Harre & Heller calibrated sRGB hex swatch. */
export function bpRpToHex(bpRp: number): string;
export function estimateStarPhysics(
  rc: Record<string, unknown>,
  options?: { bpRpOverride?: number | null; absGOverride?: number }
): StarPhysicsEstimate;
export function classifyStarProfile(rc: Record<string, unknown>, options?: Record<string, unknown>): StarPhysicsEstimate;
export function getGlobalStarFilter(): StarFilterMode;
export function setGlobalStarFilter(mode: StarFilterMode): void;
export function onStarFilterChange(cb: (mode: StarFilterMode) => void): () => void;
export function applyCanonicalSun(
  asset: StarAsset | null | undefined,
  options?: { near?: number; filter?: StarFilterMode | null }
): void;
export function makeStarAsset(options?: Record<string, unknown>): StarAsset;
export function makeMassTransferStream(lean: boolean, track: <T>(resource: T) => T): { mesh: Mesh; [key: string]: unknown };
export function makeShockShell(lean: boolean, track: <T>(resource: T) => T): { mesh: Mesh; [key: string]: unknown };
export function makeRingedCompanion(options?: {
  bodyRadius?: number;
  ringInner?: number;
  ringOuter?: number;
  lean?: boolean;
  track?: <T>(resource: T) => T;
}): { group: Group; ringMat: ShaderMaterial; [key: string]: unknown };
