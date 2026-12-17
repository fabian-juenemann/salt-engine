import type {Camera, Object3D, Vector3, Vector3Like} from 'three';

/** Split metre coordinates. Keep small displacements separate from large positions. */
export class WorldPoint {
  static readonly cellSize: number;
  constructor(x?: number, y?: number, z?: number);
  set(x: number, y: number, z: number): this;
  /** Exact integer cell indices, +/-(2^52 - 1). Resets the local offset. */
  setCell(x: number, y: number, z: number): this;
  getCell(out?: Vector3): Vector3;
  /** Each component is in [-32768, 32768) metres. */
  getOffset(out?: Vector3): Vector3;
  copy(point: WorldPoint): this;
  clone(): WorldPoint;
  add(offset: Vector3Like): this;
  /** Signed displacement in metres, this minus base. */
  relativeTo(base: WorldPoint, out?: Vector3): Vector3;
}

export class FloatingOrigin {
  readonly size: number;
  /** Borrow a root under an identity parent and a mutable world anchor. */
  add(root: Object3D, anchor: WorldPoint): this;
  remove(root: Object3D): boolean;
  /** Copy the eye, centre the camera and move all registered roots into that frame. */
  update(eye: WorldPoint, camera: Camera): this;
  toLocal(point: WorldPoint, out?: Vector3): Vector3;
  toWorld(offset: Vector3Like, out?: WorldPoint): WorldPoint;
  /** Release bindings only. Does not dispose the objects. */
  dispose(): void;
}
