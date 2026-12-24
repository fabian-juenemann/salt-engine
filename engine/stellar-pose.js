import { Camera, Matrix4, Object3D, Quaternion, Vector3 } from 'three';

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
  if (!attached) root.updateWorldMatrix(true, false);
}

const back = new Vector3(), up = new Vector3(), side = new Vector3(), normal = new Vector3(), edge = new Vector3();
const sight = new Vector3(), fall = new Vector3();
const turn = new Quaternion(), inverse = new Matrix4(), basis = new Matrix4(), star = new Matrix4();

// Turn a flat quad of the star square to the line of sight, not to the picture. A sphere away
// from the middle of a wide picture looks stretched, and only then does the quad keep to its edge.
// The quad is a child of root and keeps the roll of the camera. The world matrix of the root counts,
// so that a mirrored or stretched parent does not turn the quad away. An orthographic camera sees
// along parallel lines. toEye receives the unit direction to the eye in the space of the root.
export function faceEye(root, camera, orientation, toEye) {
  const world = root.matrixWorld, view = camera.matrixWorld;
  back.setFromMatrixColumn(view, 2).normalize();
  up.setFromMatrixColumn(view, 1).normalize();
  if (camera.isOrthographicCamera) toEye.copy(back);
  else {
    toEye.setFromMatrixPosition(view).sub(normal.setFromMatrixPosition(world)).normalize();
    up.applyQuaternion(turn.setFromUnitVectors(back, toEye));
  }
  // A plane keeps its normal through the transpose, a direction in it through the inverse.
  normal.set(toEye.dot(side.setFromMatrixColumn(world, 0)), toEye.dot(side.setFromMatrixColumn(world, 1)),
    toEye.dot(side.setFromMatrixColumn(world, 2))).normalize();
  up.transformDirection(inverse.copy(world).invert());
  toEye.transformDirection(inverse);
  side.crossVectors(up, normal).normalize();
  orientation.setFromRotationMatrix(basis.makeBasis(side, up.crossVectors(normal, side), normal));
}

// Cover a star with a flat disc. The unit circle of the quad, times reach, falls on the outline of the star as the
// camera sees it. wide and tall are the half axes of a flattened star across and along its poles, in units of the body.
// The disc is placed where the star is a perfect sphere. The transform from there keeps straight lines and so keeps
// the outline, for a flattened star and under a stretched or mirrored parent. The quad is a child of root.
// A star that is no ellipsoid, such as a teardrop next to a close companion, passes shape = { rise, frame, distance,
// reach }. rise is the largest share by which a point of it stands above the ellipsoid. The disc moves in front of it,
// and reach receives the size that holds its outline. frame receives the directions of the disc in the space of the
// ellipsoid: across, up and towards the eye. With them and the distance of the eye, 0 for parallel sight lines, a
// shader can follow the outline. The eye has to stand outside the ellipsoid.
// Returns false when the near plane leaves no room for the whole disc in front of the star.
export function coverStar(quad, root, body, camera, wide, tall, reach = 1, shape = null) {
  const view = camera.matrixWorld, tip = 1 + (shape?.rise || 0), parallel = camera.isOrthographicCamera;
  star.copy(body.matrixWorld).scale(side.set(wide, tall, wide));
  inverse.copy(star).invert();
  // sight is the eye in the space of the ellipsoid and back the direction to it.
  sight.setFromMatrixPosition(view).applyMatrix4(inverse);
  if (parallel) back.setFromMatrixColumn(view, 2).transformDirection(inverse);
  else back.copy(sight).normalize();
  const distance = parallel ? 0 : sight.length();
  side.crossVectors(up.setFromMatrixColumn(view, 1).transformDirection(inverse), back).normalize();
  up.crossVectors(back, side);
  // The outline of a ball that holds the whole star.
  if (tip > 1) reach *= tip * (parallel ? 1 : Math.sqrt(Math.max(0.25, distance * distance - 1) / Math.max(0.05, distance * distance - tip * tip)));
  // The depth in front of the camera, as the picture has it, falls along fall. The disc is tilted against the
  // picture away from its middle or on a stretched star, so its rim comes closer to the camera than its centre.
  // The disc of a perspective camera shrinks on the way to the eye.
  const depth = camera.matrixWorldInverse.elements;
  edge.set(depth[2], depth[6], depth[10]);
  fall.set(edge.dot(normal.setFromMatrixColumn(star, 0)), edge.dot(normal.setFromMatrixColumn(star, 1)), edge.dot(normal.setFromMatrixColumn(star, 2)));
  const ahead = fall.dot(back), tilt = reach * Math.hypot(fall.dot(side), fall.dot(up));
  const narrow = parallel ? 0 : 1 / Math.sqrt(Math.max(0.25, distance * distance - 1));
  // The highest place at which the whole disc keeps the depth near.
  const place = near => parallel ? (fall.dot(sight) - near - tilt) / ahead
    : ahead > narrow * tilt ? distance - near / (ahead - narrow * tilt) : -Infinity;
  const room = place(camera.near), fits = room > 1.002 * tip;
  // The disc stays in front of the surface, and from near by also behind the near plane.
  let lift = parallel ? 1.06 * tip : Math.min(1.06 * tip, (tip + distance) / 2);
  // The near plane of parallel sight lines may lie at the camera or behind it.
  if (fits) lift = Math.min(lift, Math.max(camera.near > 0 ? place(1.3 * camera.near) : -Infinity, (tip + room) / 2));
  const size = parallel ? 1 : (distance - lift) * narrow;
  if (shape) {
    shape.frame.set(side.x, up.x, back.x, side.y, up.y, back.y, side.z, up.z, back.z);
    shape.reach = reach;
    shape.distance = distance;
  }
  basis.makeBasis(side, up, back).scale(normal.setScalar(size * reach)).setPosition(back.multiplyScalar(lift));
  quad.matrix.copy(root.matrixWorld).invert().multiply(star).multiply(basis);
  quad.matrixAutoUpdate = false;
  quad.matrixWorldNeedsUpdate = true;
  return fits;
}

// The eye in the space of the body, and its distance. An orthographic camera sees along parallel lines, as from far away.
export function starEye(eye, body, camera) {
  inverse.copy(body.matrixWorld).invert();
  if (camera.isOrthographicCamera) eye.setFromMatrixColumn(camera.matrixWorld, 2).transformDirection(inverse).multiplyScalar(1000);
  else eye.setFromMatrixPosition(camera.matrixWorld).applyMatrix4(inverse);
  return eye.length();
}

// The rows that turn a direction into the space of the camera, into side, up and back. They hold the scale of a parent.
function viewAxes(camera) {
  const e = camera.matrixWorldInverse.elements;
  side.set(e[0], e[4], e[8]); up.set(e[1], e[5], e[9]); back.set(e[2], e[6], e[10]);
}

// Pixels across a sphere with radius 1 in the space of the body.
export function starPixels(body, camera, distance, height) {
  const zoom = Math.max(1, height) * (camera?.projectionMatrix?.elements?.[5] || 2.8);
  if (!camera?.isOrthographicCamera) return zoom / Math.max(0.5, distance);
  // The longest half axis of the outline in the picture plane. A stretch along the line of sight does not show.
  viewAxes(camera);
  let xx = 0, yy = 0, xy = 0;
  for (let i = 0; i < 3; i++) {
    normal.setFromMatrixColumn(body.matrixWorld, i);
    const x = normal.dot(side), y = normal.dot(up);
    xx += x * x; yy += y * y; xy += x * y;
  }
  return zoom * Math.sqrt((xx + yy) / 2 + Math.hypot((xx - yy) / 2, xy));
}

// Pixels across the longest diameter of the outline of an ellipsoid with the half axes wide, tall and wide in the space
// of the body. Away from the middle of a wide picture the outline is longer than its angle suggests.
export function starOutline(body, camera, wide, tall, height) {
  viewAxes(camera);
  let xx = 0, yy = 0, xy = 0, xz = 0, yz = 0, zz = 0;
  for (let i = 0; i < 3; i++) {
    normal.setFromMatrixColumn(body.matrixWorld, i).multiplyScalar(i === 1 ? tall : wide);
    const x = normal.dot(side), y = normal.dot(up), z = normal.dot(back);
    xx += x * x; yy += y * y; xy += x * y; xz += x * z; yz += y * z; zz += z * z;
  }
  if (!camera.isOrthographicCamera) {
    // The outline is a conic. Its dual follows from the ellipsoid and the eye, and gives the centre and the axes.
    normal.setFromMatrixPosition(body.matrixWorld).sub(edge.setFromMatrixPosition(camera.matrixWorld));
    const x = normal.dot(side), y = normal.dot(up), z = normal.dot(back), w = z * z - zz;
    if (!(w > 0) || z > 0) return Infinity; // The star reaches the plane of the eye.
    const mx = (x * z - xz) / w, my = (y * z - yz) / w;
    [xx, yy, xy] = [(xx - x * x) / w + mx * mx, (yy - y * y) / w + my * my, (xy - x * y) / w + mx * my];
  }
  return Math.max(1, height) * (camera.projectionMatrix?.elements?.[5] || 2.8) * Math.sqrt(Math.max(0, (xx + yy) / 2 + Math.hypot((xx - yy) / 2, xy)));
}
