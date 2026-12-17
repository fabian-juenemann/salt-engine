import type { Color, ColorRepresentation, Material, Object3D, Vector3 } from 'three';

export type RealitySwapShape = 'sphere' | 'plane' | 'height';
export type RealitySwapStyle = 'blueprint' | 'palette' | 'thermal' | 'ink-hatch' | 'xray' | 'risograph' | 'cad-paper';

export interface RealitySwapOptions {
  /** Wipe front geometry: expanding 'sphere', moving 'plane', or vertical 'height'. Default 'sphere'. */
  shape?: RealitySwapShape;
  /** Alternate reality look: 'blueprint', 'palette', 'thermal', 'ink-hatch', 'xray', 'risograph' (warm paper crimson/blue halftone), or 'cad-paper' (vellum graphite lines). Default 'blueprint'. */
  style?: RealitySwapStyle;
  origin?: readonly [number, number, number] | Vector3;
  /** Sweep plane normal (for shape:'plane'). Swapped region is `dot(worldPos - origin, normalize(normal)) < radius`, so increasing `radius` advances the wipe in `+normal` direction. Default [0, 0, -1]. */
  normal?: readonly [number, number, number] | Vector3;
  /** Current wipe distance in meters: sphere radius (swapped when `dist < radius`), plane offset (`dot(p - origin, normal) < radius`), or height (`y < radius`). Default -1 (inactive). */
  radius?: number;
  edgeWidth?: number;
  edgeColor?: ColorRepresentation;
  edgeGlow?: number;
  altColor?: ColorRepresentation;
  gridColor?: ColorRepresentation;
  gridScale?: number;
  /** Toggle wipe cleanly on/off (especially helpful for shape:'plane' where signed distance spans -Infinity..+Infinity!). Default true. */
  enabled?: boolean;
}

export class RealitySwap {
  constructor(options?: RealitySwapOptions);
  enabled: boolean;
  shape: RealitySwapShape;
  style: RealitySwapStyle;
  origin: Vector3;
  normal: Vector3;
  radius: number;
  edgeWidth: number;
  edgeGlow: number;
  readonly uniforms: {
    uSwapShape: { value: number };
    uSwapStyle: { value: number };
    uSwapOrigin: { value: Vector3 };
    uSwapNormal: { value: Vector3 };
    uSwapRadius: { value: number };
    uSwapEdgeWidth: { value: number };
    uSwapEdgeColor: { value: Color };
    uSwapEdgeGlow: { value: number };
    uSwapAltColor: { value: Color };
    uSwapGridColor: { value: Color };
    uSwapGridScale: { value: number };
  };
  patchMaterial<T extends Material>(material: T, options?: { highContrastSign?: boolean }): T;
  /** Alias for patchMaterial(material). */
  applyToMaterial<T extends Material>(material: T, options?: { highContrastSign?: boolean }): T;
  /**
   * Patch all MeshStandardMaterial / MeshPhysicalMaterial meshes in root.
   * Automatically preserves high-contrast readability on makeSign3D signs (preserveSignContrast: true by default).
   * Set `mesh.userData.noSwap = true` on skies or props you want completely excluded from the wipe.
   */
  apply(root: Object3D, options?: { preserveSignContrast?: boolean }): this;
  dispose(): void;
}

export interface TriplanarOptions {
  scale?: number;
  contrast?: number;
  dustColor?: ColorRepresentation;
  dustAmount?: number;
  dustSharpness?: number;
}

/** Patch a MeshStandardMaterial with world-space triplanar grain and top-surface dust/sand accumulation. */
export function applyTriplanar<T extends Material>(material: T, options?: TriplanarOptions): T;
export {};
