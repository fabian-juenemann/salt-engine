import type { Camera, Color, Group, Mesh, ShaderMaterial, SphereGeometry, Vector4 } from 'three';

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
  group: Group;
  body: Mesh;
  bodyMat: ShaderMaterial;
  corona: Mesh;
  coronaMat: ShaderMaterial;
  loops?: Group | null;
  applyCase(rc: Record<string, unknown>, options?: Record<string, unknown>): StarPhysicsEstimate;
  setRadius(radius: number): void;
  setRenderOrder(bodyOrder: number, coronaOrder: number): void;
  update(time: number, camera: Camera, viewportHeight: number): void;
  [key: string]: unknown;
}

export function clamp(v: number, lo?: number, hi?: number): number;
export function lerp(a: number, b: number, t: number): number;
export function smoothstep(e0: number, e1: number, x: number): number;
export function hashString(str: string): number;
export function getSharedStarResources(lean?: boolean): { sphere: SphereGeometry; [key: string]: unknown };
export const STAR_ARCHETYPES: Record<string, StarArchetypeSpec>;
export const ARCHETYPE_NAMES: string[];
export function buildStarspotArray(seed: number, count?: number, options?: Record<string, unknown>): Vector4[];
export function sampleSpectralRamp(bpRp: number): { core: Color; mid: Color; limb: Color; [key: string]: unknown };
export function estimateStarPhysics(
  rc: Record<string, unknown>,
  options?: { bpRpOverride?: number | null; absGOverride?: number }
): StarPhysicsEstimate;
export function classifyStarProfile(rc: Record<string, unknown>, options?: Record<string, unknown>): StarPhysicsEstimate;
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
