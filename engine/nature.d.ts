import type { ColorRepresentation, DirectionalLight, Material, Mesh, MeshDepthMaterial, Object3D, Vector3 } from 'three';
import type { StageRigHandle } from './staging.js';
export { makeWaterPlane } from './water-plane.js';
export type { WaterPlaneHandle, WaterPlaneOptions } from './water-plane.js';

export interface LivingSkyOptions {
  mode?: 'clouds' | 'storm' | 'aurora';
  cover?: number;
  speed?: number;
  wind?: readonly [number, number];
  /** Enable fractal HDR SkyBolt lightning & synchronized flash light. Defaults true in mode:'storm'. */
  bolts?: boolean;
  stars?: boolean;
  lower?: ColorRepresentation;
  upper?: ColorRepresentation;
  power?: number;
}

export interface LivingSkyHandle {
  readonly mesh: Mesh;
  readonly sky: unknown;
  readonly bolt: unknown;
  readonly flashLight: DirectionalLight | null;
  strike(x?: number, z?: number): void;
  setCover(cover: number): this;
  dispose(): void;
}

export interface StormOptions {
  kind?: 'rain' | 'snow' | 'thunderstorm';
  intensity?: number;
  area?: number;
  height?: number;
  wind?: readonly [number, number];
  count?: number;
  /** Optional ground height callback (e.g. terrain.heightAt) for splash/contact alignment. */
  ground?: ((x: number, z: number) => number) | null;
  /** Follow camera (true) or a specific Object3D so rain/snow stays centered across large vistas. Default false. */
  follow?: boolean | Object3D;
}

export interface StormHandle {
  readonly rain: import('./rain.js').Rain | null;
  readonly snow: import('./weather.base.js').Snow | null;
  readonly bolt: import('./sky-bolt.js').SkyBolt | null;
  readonly flashLight: DirectionalLight | null;
  readonly intensity: number;
  setIntensity(v: number): this;
  /** Current time freeze in [0,1]. */
  readonly freeze: number;
  /**
   * Time freeze in [0,1], clamped; non-finite values throw. Rain streaks
   * shorten into suspended lens beads and stop falling, snow holds still, a
   * lightning flash in flight holds its frame and frozen seconds postpone the
   * next strike. Works with a running clock; a paused WorldClock (rig.clock.scale = 0) also holds everything.
   */
  setFreeze(v: number): this;
  /** Current wind as [x, z]. */
  readonly wind: readonly [x: number, z: number];
  /**
   * Change the wind live; non-finite values throw. Snow drift follows at once.
   * Rain tilts by 0.14 per unit and re-traces its contacts only when the tilt
   * changes, so gusts every frame cost one contact pass each.
   */
  setWind(x: number, z: number): this;
  strike(x?: number, z?: number): void;
  dispose(): void;
}

export interface WindyOptions {
  stage?: StageRigHandle | { use?: unknown; own?: unknown } | null;
  strength?: number;
  speed?: number;
  height?: number;
  direction?: readonly [number, number];
}

export interface WindyHandle {
  readonly uniforms: Record<string, { value: unknown }>;
  readonly depthMaterial: MeshDepthMaterial;
  strength: number;
  speed: number;
  update(dtOrTime: number, isAbsolute?: boolean): this;
  dispose(): void;
}

export interface TerrainOptions {
  preset?: 'dunes' | 'hills' | 'canyon' | 'plateau';
  size?: number;
  height?: number;
  segments?: number;
  material?: Material | null;
  color?: ColorRepresentation;
  /** Optional cliff/steep-slope vertex color tint (enables geological vertex colors). */
  rockColor?: ColorRepresentation | null;
  /** Optional lowland/valley vertex color tint. */
  valleyColor?: ColorRepresentation | null;
  /** Optional world-Y elevation where alpine snow starts accumulating on flatter faces. */
  snowLine?: number | null;
  /** Snow cap tint when snowLine is set. Default 0xe9eef4. */
  snowColor?: ColorRepresentation;
  /** Optional hydraulic droplet erosion pass (`true` = 25,000 droplets, or droplet count; keeps CPU heightAt & GPU mesh synced). */
  erode?: boolean | number;
  seed?: number;
}

export interface TerrainHandle {
  readonly mesh: Mesh;
  heightAt(x: number, z: number): number;
  normalAt(x: number, z: number, out?: Vector3): Vector3;
  dispose(): void;
}

export function makeLivingSky(rig: StageRigHandle, options?: LivingSkyOptions): LivingSkyHandle;
export function makeStorm(rig: StageRigHandle, options?: StormOptions): StormHandle;
export function makeWindy(target: Object3D | Material, options?: WindyOptions): WindyHandle;
export function makeTerrain(options?: TerrainOptions): TerrainHandle;
export {};
