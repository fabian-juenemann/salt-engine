import type { ColorRepresentation, DirectionalLight, Group, Mesh, Object3D, PointLight, SpotLight } from 'three';
import type { LookName } from './looks.js';
import type { StageRigHandle } from './staging.js';

export type SculptLightStyle = 'threePoint' | 'rembrandt' | 'chiaroscuro' | 'rim' | 'silhouette' | 'museum' | 'neon';
export type GoboPattern = 'blinds' | 'canopy' | 'grid' | 'window' | 'arch';

export interface PracticalLampSpec {
  at?: readonly [number, number, number];
  position?: readonly [number, number, number];
  color?: ColorRepresentation;
  /** Planckian blackbody color temperature in Kelvin (1667..25000, e.g. 2200 sodium, 3200 tungsten, 8500 cool). */
  kelvin?: number;
  intensity?: number;
  distance?: number;
  range?: number;
  decay?: number;
  /** Attach a raymarched Salt HaloVolume mist halo around the lamp. Default true. */
  halo?: boolean | { radius?: number; power?: number };
  /** Place a small HDR emissive bulb sphere at the lamp origin. Default true. */
  bulb?: boolean;
  castShadow?: boolean;
}

export interface SculptLightOptions {
  /** Hero Object3D or { center, size } to orient key/rim/fill around and tightly auto-fit shadow frustum. */
  subject?: Object3D | { center?: readonly [number, number, number]; size?: readonly [number, number, number] } | null;
  style?: SculptLightStyle;
  /** Key-to-fill contrast ratio in EV stops (e.g. 2 = balanced, 3 = Rembrandt, 4+ = chiaroscuro). */
  ratio?: number;
  key?: { color?: ColorRepresentation; kelvin?: number; intensity?: number; azimuth?: number; elevation?: number; castShadow?: boolean };
  fill?: { color?: ColorRepresentation; kelvin?: number; intensity?: number; stops?: number; azimuth?: number; elevation?: number };
  rim?: false | { color?: ColorRepresentation; kelvin?: number; intensity?: number; ev?: number; azimuth?: number; elevation?: number };
  /** Shadowless upward floor bounce approximation (pass false to disable). Default true. */
  bounce?: boolean | { color?: ColorRepresentation; kelvin?: number; intensity?: number };
  /** Practical PointLights auto-paired with emissive bulbs and Salt raymarched HaloVolume halos. */
  practicals?: readonly PracticalLampSpec[];
  /** Procedural SpotLight.map gobo cookie ('blinds'|'canopy'|'grid'|'window'|'arch'). */
  gobo?: GoboPattern | null;
  beam?: { gobo?: GoboPattern; color?: ColorRepresentation; kelvin?: number; intensity?: number; angle?: number; penumbra?: number; azimuth?: number; elevation?: number; sweep?: number; speed?: number } | null;
  /** Reduce default rig ambient sun, hemi and scene.environmentIntensity so sculpted lights carve dramatic shadows. Default true. */
  dimAmbientSun?: boolean;
  /** Dynamically follow a moving subject Object3D every frame so shadows never lag behind. Default true. */
  track?: boolean;
}

export interface SculptLightHandle {
  readonly group: Group;
  readonly key: DirectionalLight;
  readonly fill: DirectionalLight;
  readonly rim: DirectionalLight;
  readonly bounce: DirectionalLight;
  readonly goboSpot: SpotLight | null;
  readonly practicals: { light: PointLight; bulb: Mesh | null; halo: unknown; baseIntensity: number }[];
  setPracticals(scale?: number): this;
  dispose(): void;
}

export interface LightTrackKey {
  at: number;
  look?: LookName;
  hour?: number;
  cloud?: number;
  sunSide?: string;
  sunScale?: number;
  hemiScale?: number;
  exposure?: number;
  contrast?: number;
  saturation?: number;
  warmth?: number;
  vignette?: number;
  fogColor?: ColorRepresentation;
  fogDensity?: number;
  /** Override volumetric Atmosphere density (rig.air.fog.x) at this keyframe (set 0 for crisp smog-free indoor scenes). */
  airDensity?: number;
  airShafts?: number;
  practicals?: number;
  /** Deterministic storm lightning flash intensity (0..1) triggered at this timestamp. */
  flash?: number;
  /** Solar eclipse darkening & twilight shift (0..1). */
  eclipse?: number;
  ease?: 'linear' | 'smooth' | 'cinema' | 'hold';
}

export interface LightTrackHandle {
  readonly keys: readonly Record<string, unknown>[];
  bindSculpt(sculpt: SculptLightHandle | null): this;
  seek(timeSec?: number): { time: number; hour: number; cloud: number; exposure: number; eclipse: number; flash: number; practicals: number };
}

export interface LightBeamOptions {
  from?: readonly [number, number, number] | { x: number; y: number; z: number };
  to?: readonly [number, number, number] | { x: number; y: number; z: number };
  radiusTop?: number;
  radiusBottom?: number;
  color?: ColorRepresentation | null;
  kelvin?: number;
  intensity?: number;
  /** Procedural 3D drifting dust intensity (0..1). Default 0.35. */
  dust?: number;
  dustSpeed?: number;
  /** Fresnel edge falloff exponent (higher = softer center-weighted beam). Default 2.2. */
  angleFade?: number;
  softEnd?: number;
  additive?: boolean;
  segments?: number;
}

export interface LightBeamCone {
  readonly from: import('three').Vector3;
  readonly to: import('three').Vector3;
  readonly dir: import('three').Vector3;
  readonly length: number;
  readonly radiusTop: number;
  readonly radiusBottom: number;
  readonly intensity: number;
}

export interface LightBeamHandle {
  readonly mesh: Mesh;
  readonly material: unknown;
  readonly uniforms: Record<string, { value: unknown }>;
  /** Current world-space cone geometry for ground shaders or gameplay queries. */
  readonly cone: LightBeamCone;
  setEndpoints(from: readonly [number, number, number] | { x: number; y: number; z: number }, to: readonly [number, number, number] | { x: number; y: number; z: number }): this;
  /** Orient the beam from an origin along a world direction vector for `length` meters. */
  aim(origin: readonly [number, number, number] | { x: number; y: number; z: number }, direction: readonly [number, number, number] | { x: number; y: number; z: number }, length?: number): this;
  /** Normalized 0..1 illumination of a world point or Object3D inside the cone (0 outside or when dimmed). */
  contains(point: Object3D | readonly [number, number, number] | { x: number; y: number; z: number }): number;
  setIntensity(v: number): this;
  setColor(color: ColorRepresentation | null, kelvin?: number): this;
  update(timeSec: number): this;
  dispose(): void;
}

/** Cinema-grade 3-point / chiaroscuro / Rembrandt / silhouette / museum / neon light sculptor with practical HaloVolumes & gobos. */
export function sculptLight(rigOrStage: StageRigHandle | { stage?: unknown; scene?: unknown; camera?: unknown }, options?: SculptLightOptions): SculptLightHandle;
/** Pure deterministic scrub/seek-safe dynamic lighting timeline (looks, sun-breaks, storm lightning flashes, eclipses, fog caps & practicals). */
export function lightTrack(rig: StageRigHandle, keys: readonly LightTrackKey[], options?: { cameraAzimuth?: number; sculpt?: SculptLightHandle | null; maxFogDensity?: number }): LightTrackHandle;
/** Ultra-fast (<0.3ms, 1 draw call), smog-free localized volumetric light beam / god-ray cone with Fresnel edge fade & drifting dust motes. */
export function makeLightBeam(rigOrScene: StageRigHandle | { stage?: unknown; scene?: unknown } | Object3D, options?: LightBeamOptions): LightBeamHandle;
export {};
