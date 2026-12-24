// Subrect views for dynamic resolution without reallocation. Salt's own code.
// Render targets stay allocated at the ceiling size. A frame renders into the
// lower left corner (viewport and scissor of the target) and every reader maps
// its logical uv in [0, 1] over that corner: SV(uv) = uv * saltView.xy, where
// saltView.xy is active size / allocated size. SV_SIZE(s) is the active texel
// size of a sampler, SV_CLAMP(s, uv) maps like SV and keeps a bilinear tap
// inside the written texels of s. Without SALT_VIEW the macros are the identity.
// Changing the view only writes uniforms and viewports: 0 allocations, 0
// program compiles.
//
// SV_SIZE is integer exact: with A the active main size (saltView.zw) and F
// the allocated main size, a target of T texels has max(1, floor(T * A / F + 1/2))
// active texels. viewTarget computes the same value on the CPU, so the shader
// and the viewport never disagree by a texel on odd views. GPUs have no integer
// division: a float estimate, at most one off, is corrected with exact products.

/** GLSL prelude. Include guarded, so a shader can contain it more than once. */
export const VIEW_GLSL = `
#ifndef SALT_VIEW_GLSL
#define SALT_VIEW_GLSL
#ifdef SALT_VIEW
uniform vec4 saltView;
#define SV(uv) ((uv)*saltView.xy)
ivec2 saltViewSize(ivec2 size){
  ivec2 full=ivec2(saltView.zw/saltView.xy+.5),n=ivec2(vec2(size)*saltView.xy+.5);
  ivec2 rest=2*size*ivec2(saltView.zw+.5)+full-2*full*n;
  return max(ivec2(1),n+ivec2(greaterThanEqual(rest,2*full))-ivec2(lessThan(rest,ivec2(0))));
}
#define SV_SIZE(s) saltViewSize(textureSize(s,0))
#define SV_CLAMP(s,uv) clamp(SV(uv),.5/vec2(textureSize(s,0)),(vec2(SV_SIZE(s))-.5)/vec2(textureSize(s,0)))
#else
#define SV(uv) (uv)
#define SV_SIZE(s) textureSize(s,0)
#define SV_CLAMP(s,uv) (uv)
#endif
#endif
`;

/** Active texels of an allocated size T at scale k: round half up, 1 <= n <= T. */
export function viewSize(T, k) {
  // T * k is T * A / F up to rounding; a true half is at least 1 / (2 F) away
  // from any other value, so the epsilon only decides exact halves (up).
  return Math.max(1, Math.min(T, Math.floor(T * k + 0.5 + 1e-9)));
}

/**
 * Set the viewport and scissor of a target to its active corner: the allocated
 * size times kx, ky, rounded like SV_SIZE, at least one texel. The scissor
 * test is on while the corner is smaller than the target, so clears stay in
 * the corner too. Returns the target.
 */
export function viewTarget(target, kx, ky) {
  if (!target) return target;
  const w = viewSize(target.width, kx);
  const h = viewSize(target.height, ky);
  target.viewport.set(0, 0, w, h);
  target.scissor.set(0, 0, w, h);
  target.scissorTest = w < target.width || h < target.height;
  return target;
}

/** Turn the SALT_VIEW define on or off. Returns true when a program has to be rebuilt. */
export function viewDefine(material, on) {
  if (!material) return false;
  const defines = material.defines ??= {};
  const has = Object.hasOwn(defines, 'SALT_VIEW');
  if (on === has) return false;
  if (on) defines.SALT_VIEW = 1;
  else delete defines.SALT_VIEW;
  material.needsUpdate = true;
  return true;
}
