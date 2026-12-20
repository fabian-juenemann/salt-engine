// A CPU view transform and its GPU high and low uniforms have different
// precision requirements. Keep the low bits in the camera for local meshes,
// projection, picking and orbit controls. The vectors can be shared by
// multiple materials. All arguments use the same coordinate system.
export function setRelativeEye(camera, high, low, x, y, z) {
  const eye = camera?.position;
  if (!eye?.isVector3 || !high?.isVector3 || !low?.isVector3 ||
      high === low || high === eye || low === eye) {
    throw new TypeError('Expected distinct camera, high and low position vectors');
  }
  if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) {
    throw new RangeError('Expected finite camera coordinates');
  }
  const hx = Math.fround(x), hy = Math.fround(y), hz = Math.fround(z);
  if (!Number.isFinite(hx) || !Number.isFinite(hy) || !Number.isFinite(hz)) {
    throw new RangeError('Camera coordinates exceed shader range');
  }
  eye.set(x, y, z);
  high.set(hx, hy, hz);
  low.set(Math.fround(x - hx), Math.fround(y - hy), Math.fround(z - hz));
}
