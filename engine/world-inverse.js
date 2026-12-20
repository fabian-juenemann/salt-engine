import { Matrix4, Object3D } from 'three';

// Each owner keeps a private pair. Compare the full world transform after
// updating its ancestors, including any matrices supplied by the caller.
export class WorldInverse {
  constructor() {
    this.world = new Matrix4();
    this.inverse = new Matrix4();
  }

  apply(world, point) {
    if (!this.world.equals(world)) {
      this.world.copy(world);
      this.inverse.copy(world).invert();
    }
    return point.applyMatrix4(this.inverse);
  }

  toLocal(root, point) {
    if (root.worldToLocal !== Object3D.prototype.worldToLocal) return root.worldToLocal(point);
    root.updateWorldMatrix(true, false);
    return this.apply(root.matrixWorld, point);
  }
}
