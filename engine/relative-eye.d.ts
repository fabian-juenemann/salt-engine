import type { Vector3 } from 'three';

export interface RelativeEyeCamera {
  readonly position: Vector3;
}

/**
 * Set the full CPU camera position and a pair of single precision vectors
 * for star or point shaders. Reuse the two vectors across frames. All three
 * positions must be distinct and expressed in the same frame. If the camera
 * has a transformed parent, supply coordinates local to that parent.
 * In the shader subtract high and low separately, then apply view rotation.
 * The caller remains responsible for updating the world matrices.
 */
export function setRelativeEye(camera: RelativeEyeCamera, high: Vector3, low: Vector3,
  x: number, y: number, z: number): void;
