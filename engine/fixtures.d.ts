import type { Color, ColorRepresentation, DataTexture, IUniform, Vector2, Vector3, Vector3Like, Vector4 } from 'three';

type PanelPoint = Vector3 | readonly [number, number, number];
type BlockerSphere = readonly [x: number, y: number, z: number, radius: number];
export interface PanelLightOptions {
  position?: PanelPoint;
  target?: PanelPoint;
  up?: PanelPoint;
  color?: ColorRepresentation;
  power?: number;
  width?: number;
  height?: number;
  /** At most 16 spheres. Vector4 instances are shared with the shader. */
  blockers?: readonly (Vector4 | BlockerSphere)[];
}
export class PanelLight {
  constructor(options?: PanelLightOptions);
  readonly position: Vector3;
  readonly direction: Vector3;
  readonly right: Vector3;
  readonly up: Vector3;
  readonly reference: Vector3;
  readonly target: Vector3;
  readonly color: Color;
  readonly half: Vector2;
  readonly blockers: Vector4[];
  readonly uniforms: {
    lampOrigin: IUniform<Vector3>;
    lampDir: IUniform<Vector3>;
    lampRight: IUniform<Vector3>;
    lampUp: IUniform<Vector3>;
    lampHalf: IUniform<Vector2>;
    lampRGB: IUniform<Color>;
    lampPower: IUniform<number>;
    lampStops: IUniform<Vector4[]>;
  };
  readonly header: string;
  readonly apply: string;
  power: number;
  /** Rebuilds the orthogonal basis after moving the panel or target. */
  aim(target?: Vector3Like): this;
}

export interface ContactFieldOptions {
  size?: number;
  min?: readonly [x: number, z: number];
  max?: readonly [x: number, z: number];
  height?: number;
  strength?: number;
}
export interface ContactField {
  readonly texture: DataTexture;
  readonly options: {
    uniforms: { contactSheet: IUniform<DataTexture>; contactUV: IUniform<Vector4> };
    fragmentHeader: string;
    paint: string;
  };
  dispose(): void;
}
/** Bake a horizontal R8 occlusion sheet. Dispose the returned field after the last receiver. */
export function contactField(spheres: readonly BlockerSphere[], options?: ContactFieldOptions): ContactField;
export {};
