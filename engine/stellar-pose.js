import { Camera, Object3D } from 'three';

// The standard Three getter refreshes the body and its ancestors.
export function inverseStarBody(body, orientation) {
  if (body.getWorldQuaternion !== Object3D.prototype.getWorldQuaternion) body.updateWorldMatrix(true, false);
  body.getWorldQuaternion(orientation).invert();
}

export function refreshStarFrame(root, body, camera) {
  // A direct child updates the whole chain. Retain the original refresh
  // order for independently parented meshes and custom camera hooks.
  const native = Object3D.prototype;
  const attached = body.parent === root &&
    body.updateWorldMatrix === native.updateWorldMatrix &&
    root.updateWorldMatrix === native.updateWorldMatrix &&
    root.getWorldQuaternion === native.getWorldQuaternion &&
    camera.updateWorldMatrix === Camera.prototype.updateWorldMatrix;
  if (!attached) root.updateWorldMatrix(true, false);
  body.updateWorldMatrix(true, false);
  camera.updateWorldMatrix(true, false);
  return attached;
}

export function inverseStarRoot(root, position, current, orientation, scale) {
  // Match getWorldQuaternion on the refreshed matrix, including parent scale.
  if (current) {
    root.matrixWorld.decompose(position, orientation, scale);
    orientation.invert();
  } else {
    root.getWorldQuaternion(orientation).invert();
    position.setFromMatrixPosition(root.matrixWorld);
  }
}
