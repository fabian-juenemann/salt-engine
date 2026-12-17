// Procedural frozen mountain lake ice shader (WebGL2 GLSL, linear color).
export const iceGLSL = `
vec2 saltIceHash(vec2 p) {
  vec3 q = fract(p.xyx * vec3(0.1031, 0.1030, 0.0973));
  q += dot(q, q.yzx + 33.33);
  return fract((q.xx + q.yz) * q.zy);
}
// Pure-ALU C1 smooth wave in [0, 1] for macro depth, glassy streaks, and frost.
vec4 saltIceWave(vec4 v) {
  vec4 t = abs(fract(v) - 0.5);
  return t * t * (12.0 - 16.0 * t);
}
// Angular, refracting hairline fracture network: returns (hairline, sheet, depthFrac).
vec3 saltIceCrack(vec2 q, vec2 stepQ, float depth, float aa, float wHair, float density, float seed) {
  vec2 cell = floor(q), f = fract(q);
  vec2 h0 = saltIceHash(cell + seed);
  vec2 h1 = saltIceHash(cell + vec2(0.0, 1.0) + seed);
  float str = smoothstep(1.0 - density, 1.28 - density, mix(h0.y, h1.y, f.y));
  if (str <= 0.001) return vec3(0.0);
  float x0 = 0.22 + 0.56 * h0.x, x1 = 0.22 + 0.56 * h1.x;
  float mid = (fract(h0.y * 7.31 + h0.x * 3.17) - 0.5) * 0.20;
  float lx0 = mix(x0, x1, f.y) + mid * (1.0 - abs(2.0 * f.y - 1.0));
  float slope = (x1 - x0) + (f.y < 0.5 ? 2.0 : -2.0) * mid;
  float f0 = f.x - lx0;
  float y1 = f.y + stepQ.y * depth;
  float lx1;
  if (y1 >= 0.0 && y1 <= 1.0) {
    lx1 = mix(x0, x1, y1) + mid * (1.0 - abs(2.0 * y1 - 1.0));
  } else {
    float dy = y1 > 1.0 ? 1.0 : -1.0;
    vec2 h2 = saltIceHash(cell + vec2(0.0, dy > 0.0 ? 2.0 : -1.0) + seed);
    float x2 = 0.22 + 0.56 * h2.x;
    float fy1 = y1 - dy;
    float a = dy > 0.0 ? x1 : x2, b = dy > 0.0 ? x2 : x0;
    vec2 hm = dy > 0.0 ? h1 : h2;
    float m2 = (fract(hm.y * 7.31 + hm.x * 3.17) - 0.5) * 0.20;
    lx1 = mix(a, b, fy1) + m2 * (1.0 - abs(2.0 * fy1 - 1.0));
  }
  float tilt = (mix(fract(h0.x * 13.7), fract(h1.x * 13.7), f.y) - 0.5) * 0.26;
  float f1 = f.x + (stepQ.x + tilt) * depth - lx1;
  float aaS = max(aa, 1e-4);
  float dTop = abs(f0) * inversesqrt(1.0 + slope * slope);
  float wAA = max(wHair, aaS * 1.35);
  float rW = wHair / wAA;
  float hair = (1.0 - smoothstep(0.0, wAA, dTop)) * (rW / (0.38 + 0.62 * rW));
  float df = f0 - f1, adf = abs(df);
  float uRaw = f0 / (df + (df >= 0.0 ? 1e-5 : -1e-5));
  float u = clamp(uRaw, 0.0, 1.0), dec = 1.0 - u, dec2 = dec * dec;
  float enter = smoothstep(-aaS, aaS, uRaw * adf);
  float sheet = enter * smoothstep(0.0, aaS * 2.0, adf) * (0.44 * dec2 * dec2 + 0.16 * dec2) / (1.0 + aaS * 7.0);
  return vec3(hair * str, sheet * str, u);
}
// Depth-separated entrained micro-bubble layer (squared-distance AA, no sqrt).
float saltIceBubble(vec2 xz, float sc, float seed, float mask, float fp) {
  float pix = fp * sc, fade = 1.0 - smoothstep(0.07, 0.42, pix);
  if (fade <= 0.0) return 0.0;
  vec2 q = xz * sc, h = saltIceHash(floor(q) + seed);
  float keep = step(1.0 - mask, fract(h.x * 19.3 + h.y * 7.1));
  if (keep <= 0.0) return 0.0;
  float r = mix(0.045, 0.19, fract(h.y * 13.7));
  float e = max(0.032, pix * 0.85);
  vec2 d = fract(q) - 0.5 - (h - 0.5) * (0.86 - 2.0 * r);
  float r0 = max(r - e, 0.0), r1 = r + e;
  return fade * (1.0 - smoothstep(r0 * r0, r1 * r1, dot(d, d)));
}
void saltIce(inout vec3 albedo, inout float roughness, vec3 p, vec3 viewDir, float thickness, float footprint) {
  float t = max(thickness, 0.0), fp = max(footprint, 0.0), cover = smoothstep(0.0, 0.03, t);
  if (cover <= 0.0) return;
  if (fp > 0.25) {
    albedo = mix(albedo, vec3(0.029, 0.113, 0.171), cover);
    roughness = mix(roughness, 0.12, cover);
    return;
  }
  vec2 rXZ = -viewDir.xz * 0.76336;
  float rY = sqrt(max(1.0 - dot(rXZ, rXZ), 0.36));
  vec2 stepXZ = rXZ / rY;
  vec3 absorb = exp(-vec3(2.4, 0.52, 0.22) * (t / rY));
  float slab = clamp(t, 0.02, 0.85);
  // Macro variation, glassy subsurface trapped-air streaks, and surface frost bits.
  vec4 w1 = saltIceWave(vec4(
    dot(p.xz, vec2(0.181, 0.059)),
    dot(p.xz, vec2(0.102, 0.239)),
    dot(p.xz, vec2(-0.134, 0.301)),
    dot(p.xz, vec2(-0.368, 0.180))
  ) + vec4(0.13, 0.41, 0.73, 0.29));
  float macro = 0.35 * w1.x + 0.30 * w1.y + 0.20 * w1.z + 0.15 * w1.w;
  vec2 warp = vec2(w1.x - w1.z, w1.y - w1.w);
  vec2 pSub = p.xz + stepXZ * (slab * 0.14);
  vec4 w2 = saltIceWave(vec4(
    dot(pSub, vec2(-0.52, 0.94)) + 0.42 * w1.y - 0.28 * w1.w,
    dot(pSub, vec2(-0.68, 1.56)) + 0.55 * w1.z - 0.31 * w1.x,
    dot(p.xz, vec2(1.42, -1.28)) + 0.48 * w1.x + 0.34 * w1.w,
    dot(p.xz, vec2(-0.96, 2.12)) - 0.44 * w1.y + 0.36 * w1.z
  ));
  float streak = smoothstep(0.42, 0.88, 0.62 * w2.x + 0.38 * w2.y) * smoothstep(0.28, 0.72, 0.55 * w1.x + 0.45 * w1.y);
  float frost = smoothstep(0.36, 0.78, w2.z * w2.w * (0.45 + 0.75 * w1.w)) * (1.0 - smoothstep(0.05, 0.16, fp)) * 0.58;
  // Restrained deep glacial teal-blue base + subsurface glassy trapped air.
  vec3 lake = vec3(0.003, 0.018, 0.036) + vec3(0.020, 0.112, 0.175) * (0.30 + 0.70 * macro) * (0.40 + 0.60 * absorb);
  vec3 col = mix(albedo * absorb, lake, smoothstep(0.02, 0.22, t));
  col = mix(col, vec3(0.24, 0.44, 0.54) * mix(vec3(1.0), absorb, 0.20), streak * 0.26);
  // Entrained white micro-bubbles separated across three parallax depth strata.
  float bMask = clamp(smoothstep(0.26, 0.76, macro) * 0.52 + streak * 0.46, 0.0, 0.80);
  float b3 = saltIceBubble(mat2(-0.6, -0.8, 0.8, -0.6) * (p.xz + stepXZ * (slab * 0.46)), 7.5, 31.7, bMask * 0.72, fp);
  float b2 = saltIceBubble(mat2(0.8, -0.6, 0.6, 0.8) * (p.xz + stepXZ * (slab * 0.22)), 13.5, 17.3, bMask * 0.88, fp);
  float b1 = saltIceBubble(p.xz + stepXZ * (slab * 0.06), 23.0, 5.1, bMask * 0.80, fp);
  col = mix(col, vec3(0.62, 0.80, 0.89) * mix(vec3(1.0), absorb, 0.52), b3 * 0.60);
  col = mix(col, vec3(0.74, 0.86, 0.93) * mix(vec3(1.0), absorb, 0.26), b2 * 0.74);
  col = mix(col, vec3(0.86, 0.92, 0.96) * mix(vec3(1.0), absorb, 0.08), b1 * 0.84);
  col = mix(col, vec3(0.12, 0.27, 0.36) * (0.42 + 0.58 * absorb), bMask * smoothstep(0.018, 0.095, fp) * 0.24);
  // Two subtly converging angular refracting hairline fracture families.
  mat2 r1 = mat2(0.9455, 0.3256, -0.3256, 0.9455);
  mat2 r2 = mat2(0.8988, -0.4384, 0.4384, 0.8988);
  vec2 s1 = vec2(0.58, 0.46), s2 = vec2(0.84, 0.70);
  vec3 c1 = saltIceCrack((r1 * p.xz) * s1 + warp * 0.34, (r1 * stepXZ) * s1, clamp(t * 0.45, 0.02, 0.10), fp * 0.58, 0.0022, 0.78, 11.3);
  vec3 c2 = saltIceCrack((r2 * p.xz) * s2 + warp * 0.26 + vec2(w1.w - 0.5, w1.x - 0.5) * 0.22, (r2 * stepXZ) * s2, clamp(t * 0.30, 0.015, 0.065), fp * 0.84, 0.0020, 0.64, 47.9);
  c2.xy *= 0.52 + 0.48 * w1.z;
  float glint = 0.82 + 0.18 * (1.0 - clamp(viewDir.y, 0.0, 1.0));
  col = mix(col, vec3(0.46, 0.68, 0.80) * glint * mix(vec3(1.0), absorb, c2.z * 0.42), clamp(c2.y * 0.72, 0.0, 0.62));
  col = mix(col, vec3(0.54, 0.76, 0.88) * glint * mix(vec3(1.0), absorb, c1.z * 0.55), clamp(c1.y * 0.85, 0.0, 0.72));
  float hair = clamp(c1.x * 0.90 + c2.x * 0.62, 0.0, 0.92);
  col = mix(col, vec3(0.78, 0.89, 0.96) * glint, hair);
  // Glossy fractured ice roughness contrast and filtered far blend.
  float farMix = smoothstep(0.085, 0.245, fp);
  albedo = mix(albedo, mix(mix(col, vec3(0.60, 0.71, 0.80), frost), vec3(0.029, 0.113, 0.171), farMix), cover);
  float rough = clamp(0.038 + frost * 0.46 + hair * 0.28 + clamp(fp * 0.25, 0.0, 0.07), 0.03, 0.85);
  roughness = mix(roughness, mix(rough, 0.12, farMix), cover);
}
`;

export function iceSurface(options = {}, thickness = 0.18) {
  const u = typeof thickness === 'object' ? thickness : { value: thickness };
  if (!Number.isFinite(u?.value) || u.value < 0) throw RangeError('Bad ice thickness');
  return {
    ...options,
    uniforms: { ...options.uniforms, saltIceDepth: u },
    fragmentHeader: (options.fragmentHeader ?? '') + '\nuniform float saltIceDepth;\n' + iceGLSL,
    coat: (options.coat ?? '') + '\nsaltIce(base,rough,P,V,saltIceDepth,max(length(dFdx(P)),length(dFdy(P))));\n'
  };
}
