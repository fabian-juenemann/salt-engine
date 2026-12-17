import type { BoxGeometry, Material, Object3D, Quaternion, Vector3 } from 'three';

/**
 * Spatial deformation modes:
 * - 'curl': lifts ground past pivot.z along a circular arc of radius `radius` (360 deg halo ring when `maxAngle: 0`, or vertical wall at `maxAngle: Math.PI * 0.48`).
 * - 'fold': hinged planar fold upward past pivot.z.
 * - 'planet': wraps flat ground radially around `pivot` into a full sphere (closes at antipode `Math.PI * radius`, full circumference `2 * Math.PI * radius`). Note: wide warped meshes squeeze near the far pole: use `warp.carry(obj, dist)` for rigid props!
 * - 'twist': helical twist around Z past pivot.z.
 * - 'wave': animated monumental ground swell driven by `warp.time`.
 * - 'pinch': gravitational sinkhole funnel pulling toward `pivot`.
 */
export type WorldWarpMode = 'curl' | 'fold' | 'planet' | 'twist' | 'wave' | 'pinch';

export interface WorldWarpOptions {
  /** Deformation mode. Default 'curl' (Inception-style upward horizon curl). */
  mode?: WorldWarpMode;
  /** Bend strength (0 = flat world, 1 = full bend). Default 0. */
  strength?: number;
  /** World hinge / origin point [x, y, z]. Default [0, 0, -10]. */
  pivot?: readonly [number, number, number] | Vector3;
  /** Characteristic bend radius in meters. Default 36. */
  radius?: number;
  /** Wave animation clock (used by mode:'wave'). */
  time?: number;
  /** Optional max curl angle in radians (0 = unlimited 360+ halo ring; e.g. Math.PI * 0.48 turns horizon into a C1-smooth vertical wall without curling upside-down). Default 0. */
  maxAngle?: number;
}

export class WorldWarp {
  constructor(options?: WorldWarpOptions);
  mode: WorldWarpMode;
  strength: number;
  pivot: Vector3;
  radius: number;
  /** Minimum recommended ground width/depth (>= radius * 8) so curled horizons never expose raw edges. */
  readonly recommendedGroundSize: number;
  time: number;
  /** Optional max curl angle in radians (0 = unlimited; e.g. Math.PI * 0.48 for a vertical wall with zero upside-down wrap). */
  maxAngle: number;
  readonly uniforms: {
    uWarpMode: { value: number };
    uWarpStrength: { value: number };
    uWarpPivot: { value: Vector3 };
    uWarpRadius: { value: number };
    uWarpTime: { value: number };
    uWarpMaxAngle: { value: number };
  };
  patchMaterial<T extends Material>(material: T): T;
  /** Alias for patchMaterial(material). */
  applyToMaterial<T extends Material>(material: T): T;
  /**
   * Patch all MeshStandardMaterial / MeshPhysicalMaterial meshes in root (+ shadow depth materials).
   * Set `mesh.userData.noWarp = true` on skies, HUD meshes or foreground props you want excluded from bending.
   */
  apply(root: Object3D, options?: { shadows?: boolean }): this;
  /** Exact CPU mirror of the GPU vertex warp for keeping GrabRig handles, labels & framing synced. */
  point(worldPoint: readonly [number, number, number] | Vector3, out?: Vector3): Vector3;
  /** Compute exact surface basis `{ position, forward, up, right, quaternion }` at `worldPoint` on the bent world. */
  frame(worldPoint: readonly [number, number, number] | Vector3, options?: { eps?: number }): {
    position: Vector3; forward: Vector3; up: Vector3; right: Vector3; quaternion: Quaternion;
  };
  /** Place & orient a rigid `noWarp` Object3D on the bent surface (curl/planet/fold/wave) without far-pole squashing! Accepts `[x,y,z]`/`Vector3` or scalar distance along `-Z` from `pivot`. */
  carry(object: Object3D, pointOrDist: number | readonly [number, number, number] | Vector3, options?: { heading?: number; yOffset?: number; markNoWarp?: boolean }): {
    position: Vector3; forward: Vector3; up: Vector3; right: Vector3; quaternion: Quaternion;
  };
  dispose(): void;
}
/** Create an auto-subdivided BoxGeometry (to stepMeters resolution) so walls/monoliths bend smoothly under WorldWarp. */
export function warpBox(width?: number, height?: number, depth?: number, stepMeters?: number): BoxGeometry;
export {};
