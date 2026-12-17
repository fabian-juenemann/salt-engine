// Procedural alpine snow shading for WebGL2 (GLSL ES 1.00 / 3.00 compatible).
// Zero textures, loops, or derivatives; footprint-filtered in world space.

export const snowGLSL = `
vec3 saltSnowUnit(vec3 v) {
  return v * inversesqrt(max(dot(v, v), 1e-8));
}

void saltSnowLayer(
  inout vec3 albedo,
  inout float roughness,
  inout vec3 n,
  vec3 p,
  vec3 viewDir,
  float amount,
  float compression,
  float footprint
) {
  float cov = clamp(amount, 0.0, 1.0);
  if (cov <= 0.0) return;
  float comp = clamp(compression, 0.0, 1.0);
  float fp = max(footprint, 0.0);

  vec3 n0 = saltSnowUnit(n);
  vec3 v0 = saltSnowUnit(viewDir);
  float ndv = clamp(dot(n0, v0), 0.0, 1.0);

  // Smooth Nyquist attenuation for drift ripples (f1) and fine pores (f2).
  float f1 = 1.0 / (1.0 + fp * 22.0);
  float f2 = f1 * f1;

  // Two non-commensurate 3D gyroid octaves (1x and rotated sqrt(2)x) from one trig pair.
  vec3 q = fract(p * 11.0 + vec3(0.13, 0.41, 0.27)) * 6.2831853;
  vec3 s = sin(q);
  vec3 c = cos(q);
  vec3 cc = c * c.yzx;
  float g1 = dot(s, c.yzx);
  vec3 grad1 = cc - s * s.zxy;

  vec3 s2 = s * c.yzx + c * s.yzx;
  vec3 c2 = cc - s * s.yzx;
  float g2 = dot(s2, c2.zxy);
  vec3 du = c2 * c2.zxy - s2 * s2.yzx;
  vec3 grad2 = du + du.zxy;

  // Porous cavity darkening and ice-absorption blue shift in compressed tracks.
  float pore = clamp(0.5 - (g1 * 0.18 + g2 * 0.15 * f1) * f1, 0.0, 1.0);
  float poreF = pore * f1;
  float graze = (1.0 - ndv) * (1.0 - ndv);

  vec3 snowBase = mix(vec3(0.75, 0.79, 0.83), vec3(0.48, 0.60, 0.74), comp);
  float poreDark = 1.0 - 0.11 * comp - poreF * (0.04 + 0.10 * comp);
  vec3 snowAlbedo = snowBase * poreDark + vec3(0.03, 0.035, 0.04) * ((1.0 - comp) * graze);

  // Velvety powder to glazed tracks; filtered micro-relief folds into roughness.
  float snowRough = clamp(
    0.82 - 0.39 * comp + 0.07 * poreF - 0.06 * (f2 + comp * graze),
    0.18,
    0.94
  );

  // Tangent-projected micro-normal; coarse ripples flatten in tracks, silhouettes stay safe.
  vec3 gSum = grad1 * (0.10 * f1 * (1.0 - 0.55 * comp)) + grad2 * (0.045 * f2 * (0.85 + 0.20 * comp));
  gSum -= n0 * dot(gSum, n0);
  vec3 nPert = n0 - gSum * (cov * (0.35 + 0.65 * ndv));

  albedo = mix(albedo, snowAlbedo, cov);
  roughness = mix(roughness, snowRough, cov);
  n = saltSnowUnit(nPert);
}

vec3 saltSnowScatter(
  vec3 n,
  vec3 v,
  vec3 sun,
  float density,
  float compactness,
  vec3 p,
  float footprint
) {
  float dens = clamp(density, 0.0, 1.0);
  if (dens <= 0.0) return vec3(0.0);
  float comp = clamp(compactness, 0.0, 1.0);
  float fp = max(footprint, 0.0);

  vec3 n0 = saltSnowUnit(n);
  vec3 v0 = saltSnowUnit(v);
  vec3 s0 = saltSnowUnit(sun);

  float nl = dot(n0, s0);
  float ndv = dot(n0, v0);
  float nv = clamp(ndv, 0.0, 1.0);

  // Subsurface wrap and forward sun-ray translucency, smoothed with footprint.
  float wrap = clamp(nl * 0.7142857 + 0.2857143, 0.0, 1.0);
  float sssWrap = wrap * wrap * (1.0 - max(nl, 0.0) * 0.72);
  float back = clamp(-(dot(v0, s0) + 0.35 * ndv), 0.0, 1.0);
  float fwd = back * back * back * wrap;
  float scatterFade = 1.0 / (1.0 + fp * 4.0);
  vec3 sssTint = mix(vec3(0.76, 0.88, 1.00), vec3(0.38, 0.67, 0.96), comp);
  vec3 scatter = sssTint * ((sssWrap * 0.14 + fwd * 0.28) * (1.0 - 0.30 * comp) * scatterFade);

  // Tiny 3D crystal grain glints with sine-free hash and smooth footprint roll-off.
  vec3 hSum = v0 + s0;
  vec3 h = hSum * inversesqrt(max(dot(hSum, hSum), 1e-6));
  vec3 g = p * 185.0 + vec3(0.37, 0.71, 0.19);
  vec3 cell = floor(g);
  vec3 q = fract(cell * vec3(0.1031, 0.1030, 0.0973));
  q += dot(q, q.yxz + 33.33);
  vec3 r = fract((q.xxy + q.yxx) * q.zyx) - 0.5;

  vec3 d = (g - cell) - 0.5 - r * 0.32;
  float dn = dot(d, n0);
  float spot = max(0.0, 1.0 - (dot(d, d) - 0.82 * dn * dn) * 10.5);

  vec3 facet = n0 + r * (1.16 - 0.68 * comp);
  float align = dot(facet, h) * inversesqrt(max(dot(facet, facet), 1e-6));
  float sparkle = smoothstep(0.968, 0.997, align);
  float lit = smoothstep(0.0, 0.14, nl) * smoothstep(0.0, 0.10, nv);
  float glintFade = 1.0 / (1.0 + fp * 52.0);
  float amp = sparkle * glintFade;
  float glintAmp = amp * amp * spot * lit * (1.0 - 0.45 * comp) * 0.85;
  vec3 glint = (vec3(0.94, 0.97, 1.00) + r * 0.14) * glintAmp;

  return (scatter + glint) * dens;
}
`;
