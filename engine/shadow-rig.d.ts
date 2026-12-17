import type { Camera, ColorRepresentation, DirectionalLight, Material, Mesh, Object3D, Vector3 } from 'three';
import type { SunLight } from 'three/addons/lights/SunLight.js';
import type { ContactShadows } from './contact-shadows.js';
import type { Stage } from './runtime.js';

/**
 * box: one shadow map around a point, drawn every frame.
 * cached: the same map, drawn again only after a change.
 * cascade: a Three.js SunLight with two maps fitted to the camera. Both are drawn in every frame, none of them alone.
 */
export type ShadowMode = 'box' | 'cached' | 'cascade';
export const SHADOW_MODES: readonly ShadowMode[];

export interface ShadowRigOptions {
  mode?: ShadowMode;
  /** Half the width of the shadow box in world units. */
  half?: number;
  distance?: number;
  /** Cached mode: draw the map at least this often per second. 0 waits for a change. */
  refreshHz?: number;
}

export interface ShadowContactOptions {
  /** Pixels of the contact map. Default 192. */
  size?: number;
  /** Covered part of the ground as [[minX, minZ], [maxX, maxZ]]. Defaults to the surroundings of the objects. */
  area?: readonly [readonly [number, number], readonly [number, number]] | null;
  /** Height of the ground. */
  height?: number | null;
  /** Largest distance between object and ground that still darkens. Default 0.47. */
  reach?: number;
  softness?: number;
  strength?: number;
}

export interface ShadowContact {
  readonly field: ContactShadows;
  readonly height: number;
  /** Runs by itself once per frame. Returns true when the map was drawn again. */
  update(): boolean;
  dispose(): void;
}

export interface ShadowRigReport {
  mode: ShadowMode;
  half: number;
  mapSize: number;
  updates: number;
  center: [number, number, number] | null;
  following: boolean;
  contacts: number;
}

/** A sun with two shadow maps that follow the camera. range is the shadow distance in world units. */
export function makeSunLight(options?: { color?: ColorRepresentation; intensity?: number; range?: number; mapSize?: number }): SunLight;

/**
 * Sun shadows of a Stage. createStageRig() creates one as rig.shadows.
 * It changes only its own light and never renderer.shadowMap.
 */
export class ShadowRig {
  constructor(stage: Stage, sun: DirectionalLight | SunLight, options?: ShadowRigOptions);
  readonly stage: Stage;
  readonly sun: DirectionalLight | SunLight;
  mode: ShadowMode;
  readonly half: number;
  readonly distance: number;
  minDistance: number;
  refreshHz: number;
  /** Number of times a cached map was requested. */
  readonly updates: number;
  readonly contacts: ReadonlySet<ShadowContact>;
  /** Center of the shadow box, or null for a cascade. */
  readonly center: Vector3 | null;
  /** Draw a cached map again on the next frame, for example after something moved. */
  invalidate(): this;
  /** A whole number from 64 to 8192. */
  setMapSize(size: number): this;
  /** Keep the box around an object, a camera or a point. It moves in whole texels, so still edges do not crawl. null stops. */
  follow(target: Object3D | Camera | Vector3 | null, options?: { half?: number }): this;
  /** Fit the box around objects, or around every visible mesh that casts a shadow. The direction of the sun stays. */
  fit(objects?: Object3D | readonly Object3D[] | null, options?: { margin?: number; minRadius?: number; maxRadius?: number }): { center: [number, number, number]; half: number };
  /** Once per frame, after the light has its direction. createStageRig() calls it. */
  update(stage?: Stage): void;
  /** Soft darkening where objects touch a ground with a standard material. At most four calls per material, each with any number of objects. */
  contact(ground: Mesh | Material | readonly Material[], casters: Mesh | Object3D | readonly Object3D[], options?: ShadowContactOptions): ShadowContact;
  report(): ShadowRigReport;
  dispose(): void;
}
