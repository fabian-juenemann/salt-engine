import type { ColorRepresentation, DataTexture, IUniform, Material, Mesh, Object3D, Texture, Vector3, Vector4 } from 'three';
import type { HullWake, HullWakeOptions } from './hull-wake.js';
import type { MirrorEntry } from './mirrors.js';
import type { PlanarReflection } from './planar.js';
import type { SkyLUT } from './sky-lut.js';
import type { RippleField } from './ripples.js';
import type { StageRigHandle } from './staging.js';

/** Ground height in world metres at a place. */
export type GroundHeight = (x: number, z: number) => number;

export interface WaterShoreOptions {
  /** Ground height. Baked once into a small depth texture. */
  height?: GroundHeight;
  /** Or a ready depth texture: R = (water depth + rise) / (depth + rise) at the level y. Not disposed by the water. */
  texture?: Texture;
  /** Texels per side of the baked texture. Default 128. */
  resolution?: number;
  /** Depth in metres that R = 1 stands for. Deeper water counts as deep. Default 6. */
  depth?: number;
  /**
   * Metres of ground above the water that the bake keeps, so setLevel() can raise the water this far with a correct
   * shoreline and surf. Lower levels need none. A texel then covers (depth + rise) / 255 metres. Default 0.
   */
  rise?: number;
  /** Centre [x, z] of the baked area. Default [0, 0]. */
  center?: readonly [number, number];
  /** Size of the baked area. Default the size of the plane. */
  size?: number | readonly [number, number];
  /** Beer-Lambert absorption per metre; red is absorbed most. Default 0.35. */
  absorb?: number;
  /** Width in metres of depth with surf. Default 1.2. */
  foamWidth?: number;
  /** Surf foam, 0 to 1. Default 0.8. */
  foam?: number;
  /** Color of the bed seen through shallow water. Default 0xb9a57c. */
  bed?: ColorRepresentation;
}

export interface WaterWakeOptions {
  /** Side in metres of the square follow region. Default 8. */
  span?: number;
  /** Grid cells per side. Default 160. */
  size?: number;
  /** Kelvin wake of a moving follow target, or false for none. Default { beam: 1.2, length: 3 }. */
  hull?: HullWakeOptions | false;
  /** Strength of wake normals. Default 1. */
  normal?: number;
  /** Wake foam, 0 to 1. Default 0.6. */
  foam?: number;
}

export interface WaterLevelOptions {
  /**
   * Also move the surface: the mesh, the reflection plane and heightAt() follow the level. Default true.
   * false changes only the shading, for a surface that the app moves itself.
   */
  move?: boolean;
}

export interface WaterShoreInfo {
  readonly texture: Texture;
  readonly depth: number;
  /** Metres of ground above the bake level that the texture keeps. */
  readonly rise: number;
  /** minX, minZ, 1 / sizeX, 1 / sizeZ of the baked area. */
  readonly box: Vector4;
  /** Bake time in milliseconds. 0 for a given texture. */
  readonly bakeMs: number;
  /** Water level in world metres that the shore shades for. */
  readonly level: number;
  /**
   * Tide or flood: set the water level in world metres. Beer-Lambert depth and surf move on the graphics processor
   * through the uShoreLevel uniform (uOceanShoreLevel on an ocean); no texel is written again. Above the bake level
   * plus rise the water floods without a shoreline and a warning is logged once. Throws a RangeError for a value that is not finite.
   */
  setLevel(y: number, options?: WaterLevelOptions): this;
}

export interface WaterWaveState {
  readonly field: RippleField;
  readonly hull: HullWake | null;
  readonly span: number;
}

export interface WaterPlaneOptions {
  /**
   * 'pond': water with a planar reflection. 'puddles': a wet ground with puddles.
   * 'ocean': Gerstner waves in one draw call, which work with world warp and reality swap.
   */
  kind?: 'pond' | 'puddles' | 'ocean';
  size?: number | readonly [number, number];
  y?: number;
  /** Wave strength. 0 is flat water. Default 0.35. */
  waves?: number;
  /** Share of the ground that is wet with kind 'puddles'. Default 0.45. */
  puddles?: number;
  /** Water color. On an ocean it sets the troughs and the crests in the proportions of the default palette. */
  tint?: ColorRepresentation;
  /** Ocean: color of deep troughs. Wins over tint. */
  deepColor?: ColorRepresentation | null;
  /** Ocean: light that shines through the crests. Wins over tint. */
  shallowColor?: ColorRepresentation | null;
  /** Ocean: foam on the crests, 0 to 1.5. 0 is no foam. Default 0.65. */
  foam?: number;
  /** Ocean: subdivisions of the plane. Default 96. */
  segments?: number;
  rippleSpeed?: number;
  /** Rings of raindrops, 0 to 1. Default 0. */
  rainRings?: number;
  /** Size of the reflection image before overscan. Default 512 x 288. */
  width?: number;
  height?: number;
  /** Keep highlights above 1 in the reflection: true or 'half' (RGBA16F), 'r11g11b10f' (packed). Default false. */
  hdr?: boolean | 'half' | 'r11g11b10f';
  /** Refreshes of the reflection per second while it is visible. Default 30. */
  refreshHz?: number;
  /** Wider view of the reflection, 1 to 2, so a turning camera finds a valid edge. Default 1.15. */
  overscan?: number;
  /** Reflect only these objects and their children. Skies always stay. Mark an own sky mesh with userData.saltSky = true. */
  only?: Object3D | readonly Object3D[] | null;
  /**
   * Ocean and pond: shoreline from groundHeight(x, z) or options. Baked once; adds 1 texture unit only when set.
   * Shallow water shows the bed through Beer-Lambert absorption, and a soft surf band laps the shore.
   */
  shore?: GroundHeight | WaterShoreOptions | null;
  /**
   * Compile wakes in, so addWake() and stepWave() never compile a shader after warmup. 1 texture unit.
   * The ripple field itself is allocated on the first addWake() or stepWave(). Default false.
   */
  wakes?: boolean | WaterWakeOptions;
  /** Ocean: seed of the shared slope map. Default 1. */
  seed?: number;
  /**
   * Beer-Lambert absorption per metre of water seen through the surface while refraction is on (setRefraction):
   * [r, g, b] in linear RGB, or one number for red (green 0.2 and blue 0.13 of it). Default WATER_ABSORPTION.
   */
  absorption?: number | readonly [number, number, number] | null;
}

/** The opaque image of the frame and its depth, as a LensPass exposes them (lens.opaqueSnapshot). */
export interface WaterOpaqueSnapshot {
  /** Opaque HDR snapshot (TAAU, internal allocated size, active view in the lower left corner), or null. */
  readonly color: Texture | null;
  /** Depth of the opaque scene, same size, or null. */
  readonly depth: Texture | null;
  readonly width?: number;
  readonly height?: number;
}

/**
 * Where the water reads what lies behind it. A LensPass-like object (opaqueSnapshot getter): with softUniforms the
 * water moves to the lens soft layer and reads its depth copy, because the main depth is attached while it draws.
 * Or plain textures { color, depth }: the depth must not be attached to the target the water draws into, and the
 * color must not contain the water. Both are read again every frame; a null member turns refraction off for it.
 */
export type WaterRefractionSource =
  | { readonly opaqueSnapshot: WaterOpaqueSnapshot | null; readonly softUniforms?: { saltSoftDepth: IUniform } }
  | { readonly color: Texture | null; readonly depth: Texture | null };

export interface WaterRefractionOptions {
  /** Strength of the Snell offset. Default 1. */
  strength?: number;
  /** Largest offset of the tap in uv. Default 0.06. */
  maxOffset?: number;
  /** Caustic shimmer, 0 to 1. Default 1 (subtle). */
  caustics?: number;
  /** Water depth in metres beyond which the offset stops growing. Default 4. */
  maxDepth?: number;
  /** Absorption per metre, as the absorption option. Default: the water's current absorption. */
  absorption?: number | readonly [number, number, number];
}

/** Beer-Lambert absorption per metre of clear fresh water, linear RGB. */
export const WATER_ABSORPTION: readonly [number, number, number];
export const WATER_REFRACT_DEFAULTS: Readonly<Required<Omit<WaterRefractionOptions, 'absorption'>>>;
/** Linear view depth of a raw [0, 1] depth sample (CPU mirror of the shader). */
export function waterLinearDepth(raw: number, near: number, far: number, orthographic?: boolean): number;
/** exp(-sigma * max(depth, 0)) per channel (CPU mirror of the shader). */
export function waterTransmittance(sigma: readonly number[], depth: number, out?: number[]): number[];
/**
 * CPU mirror of the refracted tap: Snell offset scaled by the water depth and capped, then the foreground guard.
 * depthAt(u, v) returns the linear scene depth; proj is half of projectionMatrix elements 0 and 5.
 */
export function waterRefractUV(
  uv: readonly [number, number], normal: readonly [number, number, number], incident: readonly [number, number, number],
  waterZ: number, depthAt: (u: number, v: number) => number,
  options?: { proj?: readonly [number, number]; strength?: number; maxOffset?: number; maxDepth?: number }
): { u: number; v: number; depth: number; guarded: boolean };

export interface WaterPlaneHandle {
  readonly kind: 'pond' | 'puddles' | 'ocean';
  readonly mesh: Mesh;
  /** The reflection of a pond or of puddles. null on an ocean. */
  readonly planar: PlanarReflection | null;
  /** Schedule of the reflection. Absent on an ocean. */
  readonly mirror?: MirrorEntry;
  readonly material: Material;
  /** Ocean: uOceanTime, uOceanAmp, uOceanFoam, uOceanDeep, uOceanShallow. Pond: uWaves, uTint, uRainRings, uPuddles. */
  readonly uniforms: Record<string, IUniform>;
  /** Ocean: the shared slope map (slope-map.js) that carries the micro detail. Released by dispose(). */
  readonly slopeMap?: DataTexture;
  /** The baked shore, or null without the shore option. */
  readonly shore: WaterShoreInfo | null;
  /** The wake simulation, or null before the first addWake() or stepWave(). */
  readonly wave: WaterWaveState | null;
  /** Height of the surface in world metres. */
  readonly level: number;
  /** Move the water to a level in world metres, with its shore shading when there is one. Same as shore.setLevel(). */
  setLevel(y: number, options?: WaterLevelOptions): this;
  /** Ocean: exact height of the waves at a place, for boats and other floating objects. */
  heightAt?(x: number, z: number, tSec?: number): number;
  /** Ocean: height, normal and foam at a place. */
  sample?(x: number, z: number, tSec?: number): { y: number; normal: Vector3; foam: number };
  setWaves(v: number): this;
  setTint(color: ColorRepresentation): this;
  /** Ocean only. */
  setFoam?(v: number): this;
  /** Pond and puddles only. */
  setRainRings?(v: number): this;
  /**
   * Use the RGB aerial perspective of a SkyLUT instead of the scalar scene fog: pond and puddles also
   * resolve it inside the reflection (PlanarReflection.setAerial). null restores the fog. Call before warmup.
   * kind 'puddles' is transparent: the LensPass aerial applies at the depth of the opaque ground below it.
   * options.background (pond and puddles, default true): the reflected sky is the SkyLUT sky.
   */
  setAerial(sky: SkyLUT | null, options?: { background?: boolean }): this;
  /**
   * Push the water down at a place: a ring wave spreads from it. Radius in metres (default 0.35),
   * strength in metres (default 0.012). Returns false outside the follow region.
   */
  addWake(x: number, z: number, radius?: number, strength?: number): boolean;
  /**
   * Advance the wakes by dt seconds and keep the 8 m follow region on the target. A moving target
   * leaves a Kelvin wake. Without calls the stage steps the wakes by itself.
   */
  stepWave(dt: number, followTarget?: Object3D | { x: number; z: number } | null): this;
  /** The refraction source, or null. */
  readonly refraction: WaterRefractionSource | null;
  /** true when the last frame drew with refraction (snapshot and depth were there). */
  readonly refracting: boolean;
  /**
   * Show what lies behind the surface: the opaque snapshot bent by Snell's law, absorbed by Beer-Lambert over the
   * water depth (scene depth minus surface depth), with a foreground guard and a subtle caustic shimmer. Adds 2
   * texture units and compiles once; throws (and changes nothing) past the strict 14-unit cap. null turns it off
   * and the water is exactly as before. Without a snapshot in a frame the water draws as without refraction.
   */
  setRefraction(source: WaterRefractionSource | null, options?: WaterRefractionOptions): this;
  /** Absorption per metre, as the absorption option. */
  setAbsorption(value: number | readonly [number, number, number]): this;
  dispose(): void;
}

export function makeWaterPlane(rig: StageRigHandle, options?: WaterPlaneOptions): WaterPlaneHandle;
