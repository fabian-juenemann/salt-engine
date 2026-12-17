// Maritime storm sky shader for stormSky; shares host lighting uniforms and 128x128 noise.
export const maritimeSkyGLSL = `
uniform vec4 stormSkyA, stormSkyB, stormSkyC, stormSkyD;
float saltMarineNoise(vec2 p) { return noiseAt(p / 128.0); }
vec3 saltStormSky(vec3 ray, vec3 sky) {
  float sev = stormSkyA.x;
  if (sev <= 0.0 || ray.y < -0.04) return sky;

  float y = max(ray.y, 0.0);
  float hLen = length(ray.xz);
  vec2 front = stormSkyC.xy;
  vec2 perp = vec2(-front.y, front.x);
  vec2 hRay = hLen > 1e-4 ? ray.xz / hLen : front;
  float fwd = dot(hRay, front);
  float lat = dot(hRay, perp);
  float az = lat / (0.62 + 0.38 * max(fwd, 0.0));
  float wallMask = smoothstep(-0.35, 0.62, fwd);
  float skyFade = smoothstep(-0.035, 0.0, ray.y);
  float flash = stormSkyA.y;
  float gust = stormSkyA.z;

  // Single curved planetary shell projection for low-cost perspective and parallax.
  float tShell = sqrt(y * y + 0.028) - y;
  float distN = sat(tShell * 5.976);
  float cloudFog = smoothstep(0.30, 0.96, distN);
  float horFog = exp2(-y * 28.0);
  vec2 pDeck = ray.xz * (tShell * 46.0);
  vec2 drift = front * mod(saltTime * 0.022, 128.0);
  vec2 driftFast = front * mod(saltTime * 0.042, 128.0);
  mat2 rotA = mat2(0.80, -0.60, 0.60, 0.80);
  mat2 rotB = mat2(-0.52, -0.854, 0.854, -0.52);

  // 4 samples: slow warped blue-grey cloud deck and sun-offset 3D relief.
  vec2 uvDeck = pDeck * 0.65 - drift + vec2(17.3, 41.9);
  float nMacro = saltMarineNoise(uvDeck);
  float nWarp = saltMarineNoise(rotA * (uvDeck * 1.95) - drift * 1.15 + vec2(53.1, 19.7));
  vec2 warp = (vec2(nMacro, nWarp) - 0.5) * 1.65;
  float nDetail = saltMarineNoise(rotB * (uvDeck * 3.8 + warp) - driftFast + vec2(91.4, 127.2));
  vec2 sunStep = clamp(saltSun.xz / (abs(saltSun.y) + 0.35), -1.35, 1.35);
  float nSunLit = saltMarineNoise(rotB * ((uvDeck + sunStep * 0.36) * 3.8 + warp) - driftFast + vec2(91.4, 127.2));

  // 3 samples: low dark slate nimbus base, storm front wall, vertical perspective shaft.
  vec2 uvBase = pDeck * 1.25 - driftFast * 1.2 + warp * 0.65 + vec2(113.7, 67.4);
  float nBase = saltMarineNoise(rotA * uvBase);
  float hNorm = y / 0.44;
  float shear = stormSkyD.w * smoothstep(0.28, 0.92, hNorm);
  vec2 uvTow = vec2((az - shear) * 3.4, y * 4.8) + vec2(stormSkyA.w * 24.0, -mod(saltTime * 0.015, 128.0));
  float nTower = saltMarineNoise(rotA * uvTow + warp * 0.35 + vec2(29.8, 83.5));
  float azShaft = az - y * (0.10 + 0.16 * gust);
  vec2 uvShaft = vec2(azShaft * 7.5 + (nTower - 0.5) * 1.1, y * 1.35 + mod(saltTime * 0.075, 128.0));
  float nShaft = saltMarineNoise(uvShaft + vec2(161.3, 47.9));

  // Patchy storm cloud deck density and deep optical thickness contrast.
  float cloudField = nMacro * 0.50 + nWarp * 0.30 + nDetail * 0.20;
  float deckLo = 0.44 - 0.14 * wallMask - 0.04 * sev;
  float deck = smoothstep(deckLo, deckLo + 0.26, cloudField);
  float thickLo = 0.36 - 0.08 * wallMask;
  float deckThick = smoothstep(thickLo, thickLo + 0.36, cloudField + (nBase - 0.5) * 0.18);

  // Dark slate low nimbus slabs and thin backlit vein mask along slab fissures.
  float nimbusBand = smoothstep(0.008, 0.065, y) * (1.0 - smoothstep(0.18, 0.52, y));
  float nimbusField = nBase * 0.62 + nDetail * 0.26 + nMacro * 0.12;
  float slabLo = 0.44 - 0.16 * wallMask - 0.06 * gust;
  float nimbusSlab = smoothstep(slabLo, slabLo + 0.24, nimbusField);
  float nimbusAlpha = sat(nimbusSlab * nimbusBand * (0.68 + 0.32 * wallMask) * sev * stormSkyD.z);
  float veinSeam = smoothstep(slabLo - 0.12, slabLo + 0.03, nimbusField) * (1.0 - smoothstep(slabLo + 0.03, slabLo + 0.18, nimbusField));
  float veinMask = veinSeam * nimbusBand * (0.50 + 0.85 * smoothstep(0.30, 0.72, nDetail));

  // Brooding cumulonimbus storm wall without high-frequency stripe artifacts.
  float halfW = mix(0.42, 0.82, smoothstep(0.34, 0.86, hNorm)) * (1.0 - 0.24 * smoothstep(0.82, 1.12, hNorm));
  float dSide = abs(az - shear) / max(halfW, 0.08);
  float towShape = nTower * 0.68 + nDetail * 0.32;
  float anvilMask = smoothstep(0.008, 0.065, y) * smoothstep(-0.08, 0.38, fwd);
  anvilMask *= 1.0 - smoothstep(0.44, 1.02, dSide + (0.48 - towShape) * 0.52);
  anvilMask *= 1.0 - smoothstep(0.68, 1.06, hNorm + (towShape - 0.5) * 0.34);
  anvilMask *= sev * stormSkyD.y;

  // Vertical perspective precipitation shaft descending from dark nimbus base.
  float shaftW = mix(0.32, 0.52, smoothstep(0.0, 0.18, y));
  float shaftCore = smoothstep(-0.04, 0.54, fwd) * (1.0 - smoothstep(0.35, 1.05, abs(azShaft) / shaftW + (0.5 - nTower) * 0.38));
  float shaftTop = 1.0 - smoothstep(0.08, 0.22, y + (nBase - 0.5) * 0.045);
  float rainAlpha = sat(shaftCore * shaftTop * (0.62 + 0.38 * smoothstep(0.22, 0.78, nShaft)) * sev * (0.58 + 0.32 * gust));

  // Desaturated blue-grey and dark slate palette anchored to scene saltAir exposure.
  float dayVis = mix(0.14, 1.0, sat(saltDay));
  float airLum = dot(saltAir, vec3(0.2126, 0.7152, 0.0722));
  float envScale = mix(dayVis, clamp(airLum * 1.45, 0.12, 1.05), 0.35);
  vec3 slateBase = vec3(0.055, 0.064, 0.082);
  vec3 slateMid = vec3(0.155, 0.172, 0.205);
  vec3 slateTop = vec3(0.36, 0.385, 0.43);
  vec3 farTone = mix(slateMid * envScale, saltAir, 0.72);

  // Occluded sunset forward-scattering and warm backlit vein color.
  float sunDot = dot(ray, saltSun);
  float sFwd = sat(sunDot);
  float mieBroad = sFwd * sFwd;
  float mieMid = mieBroad * mieBroad;
  float mieTight = mieMid * mieMid * mieMid;
  float sunVis = smoothstep(-0.08, 0.06, saltSun.y) * sat(saltDay * 1.4 + 0.15);
  float lowSun = 1.0 - smoothstep(0.08, 0.38, saltSun.y);
  vec3 warmHue = mix(vec3(0.82, 0.78, 0.74), vec3(1.05, 0.46, 0.18), lowSun);
  vec3 backCol = mix(warmHue, saltHorizon * vec3(1.15, 0.78, 0.52) + saltEnergy * 0.28, 0.42);
  float sunHLen = length(saltSun.xz);
  vec2 sunH = sunHLen > 1e-4 ? saltSun.xz / sunHLen : -front;
  float sunAz = sat(dot(hRay, sunH) * 0.5 + 0.5);
  float sunAz2 = sunAz * sunAz;

  // Lightning direction, proximity, and intracloud transmission factors.
  float lDot = sat(dot(ray, stormSkyB.xyz));
  float lWide = lDot * lDot;
  float lMid = lWide * lWide;
  float lCore = lMid * lMid;
  float lProx = 0.65 + 0.55 * stormSkyB.w;
  vec3 boltCol = mix(vec3(0.48, 0.60, 0.96), vec3(0.84, 0.91, 1.24), lCore);
  float icGain = flash * lProx * (0.20 * lWide + 0.85 * lMid + 1.05 * lCore);

  // Desaturate underlying sky, occlude direct sun disk, and deepen zenith under storm.
  float totalOcc = sat(deck * 0.92 + nimbusAlpha * 0.95 + anvilMask * 0.95 + rainAlpha * 0.85);
  vec3 skyLuma = vec3(dot(sky, vec3(0.2126, 0.7152, 0.0722)));
  vec3 storm = mix(sky, skyLuma * vec3(0.86, 0.92, 1.04), sev * 0.56);
  float sunKill = smoothstep(0.94, 0.998, sunDot) * sev * (0.48 + 0.52 * totalOcc);
  storm = mix(storm, min(storm, mix(slateMid, saltAir, 0.55) * (envScale * 1.12)), sunKill);
  storm *= 1.0 - sev * (0.38 + 0.36 * wallMask) * smoothstep(0.0, 0.24, y + 0.03);

  // Occluded sunset glow tucked beneath the low nimbus base near the horizon.
  float underBand = exp2(-y * 14.0) * smoothstep(0.003, 0.032, y);
  float underSun = (0.14 + 0.86 * sunAz2 * sunAz2) * (1.0 - 0.78 * rainAlpha);
  storm += backCol * (sev * stormSkyC.z * underBand * underSun * sunVis * (0.22 + 0.34 * lowSun));

  // Patchy desaturated blue-grey cloud deck with deep shadow pockets and thin backlit seams.
  float relief = sat(0.46 + (nDetail - nSunLit) * 1.35 + (nWarp - 0.5) * 0.32);
  float hGrad = smoothstep(0.04, 0.34, y);
  float baseShade = mix(0.42, 1.0, hGrad) * mix(1.0, 0.48, deckThick);
  vec3 deckCol = mix(slateBase, slateMid, relief * 0.76 + hGrad * 0.24) * baseShade;
  deckCol = mix(deckCol, slateTop, sat(relief * hGrad * 0.44 * (1.0 - deckThick * 0.72))) * envScale;
  float deckVein = smoothstep(0.10, 0.42, deck) * (1.0 - smoothstep(0.42, 0.82, deckThick));
  deckCol += backCol * (sunVis * (0.10 * mieBroad + 0.34 * mieMid + 0.45 * mieTight) * (0.18 + 1.05 * deckVein) * (1.0 - 0.78 * rainAlpha));
  deckCol += boltCol * (icGain * stormSkyD.x * (0.25 + 0.75 * deckVein) * 0.55);
  deckCol = mix(deckCol, farTone, cloudFog * 0.72);
  storm = mix(storm, deckCol, sat(deck * sev * (0.76 + 0.22 * wallMask) * smoothstep(0.0, 0.03, y)));

  // Dark storm front wall and anvil with restrained volumetric relief.
  float towRelief = sat(0.42 + (nDetail - nTower) * 0.75 + 0.28 * smoothstep(0.30, 0.88, hNorm));
  vec3 anvilCol = mix(slateBase * 0.85, slateMid * 0.95, smoothstep(0.08, 0.58, hNorm) * (0.45 + 0.55 * towRelief));
  anvilCol = mix(anvilCol, slateTop * 0.88, smoothstep(0.56, 0.98, hNorm) * towRelief * (0.26 + 0.36 * mieBroad)) * envScale;
  anvilCol += backCol * (0.12 * mieBroad * smoothstep(0.46, 0.94, hNorm) * towRelief * sunVis);
  float anvilGlow = flash * lProx * (0.28 + 1.35 * lWide + 1.25 * lCore) + stormSkyC.w * stormSkyD.x * 0.20;
  anvilCol = mix(anvilCol + boltCol * (anvilGlow * (0.34 + 0.80 * towRelief)), farTone, cloudFog * 0.56);
  storm = mix(storm, anvilCol, sat(anvilMask * 0.92));

  // Intracloud glow bleeding through thinner storm seams.
  float cloudGap = mix(0.28, 1.08, mix(cloudField, towShape, wallMask)) * (1.0 - 0.45 * deckThick);
  float icBand = smoothstep(0.015, 0.10, y) * exp2(-y * 6.0);
  float distantIC = stormSkyC.w * wallMask * icBand * smoothstep(0.32, 0.80, towShape);
  storm += boltCol * ((icGain * cloudGap + distantIC) * sev * stormSkyD.x * 0.75);

  // Dark slate low nimbus base with backlit sunset veins along eroded fissures.
  vec3 nimbusCol = mix(slateBase * 0.72, slateBase * 1.28, nDetail * 0.55 + 0.22) * mix(1.0, 0.74, wallMask) * envScale;
  float veinScatter = sunVis * (0.14 * mieBroad + 0.58 * mieMid + 0.92 * mieTight) * (1.0 - 0.82 * rainAlpha);
  nimbusCol += backCol * (veinMask * veinScatter * (0.75 + 0.55 * lowSun) * stormSkyC.z);
  nimbusCol += boltCol * (flash * lProx * 0.34 * lWide * (0.25 + 0.75 * veinSeam));
  nimbusCol = mix(nimbusCol, farTone, cloudFog * 0.55);
  storm = mix(storm, nimbusCol, nimbusAlpha);
  storm += backCol * (veinMask * (1.0 - nimbusAlpha) * veinScatter * sev * stormSkyC.z * (0.35 + 0.40 * lowSun));

  // Vertical perspective rain shaft blending cleanly into horizon saltAir.
  vec3 rainCol = mix(slateBase * 0.82, slateMid * 0.78, 0.25 + 0.35 * nShaft + 0.25 * (1.0 - smoothstep(0.0, 0.16, y))) * envScale;
  rainCol += backCol * (sunVis * (0.08 * mieBroad + 0.18 * mieMid) * (1.0 - 0.65 * rainAlpha) * (1.0 - smoothstep(0.0, 0.18, y)));
  rainCol += boltCol * (flash * lProx * 0.26 * lWide * (0.45 + 0.55 * nShaft));
  storm = mix(storm, rainCol, rainAlpha);

  // Soft seamless convergence with saltAir at the horizon eliminates fog cut-off and reflection mismatch.
  storm = mix(storm, saltAir, horFog * sev);
  return mix(sky, storm, skyFade);
}
`;
