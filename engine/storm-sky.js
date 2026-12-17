// Analytical storm sky layer for Lighting.sky ShaderMaterial.
const active = new WeakMap();
const FN_RE = /vec3\s+saltVisibleSky\s*\(/;
const MAIN_RE = /void\s+main\s*\(/;
const RET_RE = /return\s+sky\s*;/;
const CALL_RE = /vec3\s+sky\s*=\s*saltVisibleSky\s*\(\s*ray\s*,[^)]+\)\s*;/;

const STORM_GLSL = `
uniform vec4 stormSkyA, stormSkyB, stormSkyC, stormSkyD;
vec3 saltStormSky(vec3 ray, vec3 sky){
  float sev = stormSkyA.x;
  if(sev <= 0.0 || ray.y < -0.04) return sky;
  float y = max(ray.y, 0.0);
  float hLen = length(ray.xz);
  vec2 hRay = hLen > 1e-4 ? ray.xz / hLen : stormSkyC.xy;
  vec2 front = stormSkyC.xy;
  vec2 perp = vec2(-front.y, front.x);
  vec2 sH = front;
  float wallMask = smoothstep(-0.3, 0.65, dot(hRay, front));
  float clearMask = 1.0 - wallMask;
  float skyFade = smoothstep(-0.03, 0.02, ray.y);
  float flash = stormSkyA.y;
  float gust = stormSkyA.z;

  // Vertical anvil turbulence (2 calls) and low scudding clouds (2 calls).
  float fwd = dot(hRay, sH);
  float side = (hRay.x * sH.y - hRay.y * sH.x) / max(fwd, 0.32);
  float hTop = .342;
  float hn = y / hTop;
  vec2 anvilUV = vec2(side * .065 - stormSkyD.w * hn * .09, y * .21) + vec2(stormSkyA.w * 0.37, -saltTime * 0.0022);
  float nAnvA = noiseAt(anvilUV);
  float nAnvB = noiseAt(anvilUV * 3.08 + vec2(0.31, -saltTime * 0.0045));
  float billow = nAnvA * 0.64 + nAnvB * 0.36;

  vec2 domeLow = ray.xz * (0.11 / (y + 0.055));
  vec2 scudUV = vec2(dot(domeLow, front) * 0.098 - saltTime * 0.008, dot(domeLow, perp) * .19);
  float nScudA = noiseAt(scudUV * 0.26);
  float nScudB = noiseAt(scudUV * 0.68 + vec2(0.19 - saltTime * 0.006, 0.41));
  float scudField = nScudA * 0.62 + nScudB * 0.38;

  // Storm sky dimming and directionally occluded warm horizon.
  sky *= 1.0 - sev * (0.24 + 0.34 * wallMask) * smoothstep(0.0, 0.22, y + 0.05);
  float hBand = exp2(-y * 18.75) * skyFade;
  float rainCurtain = sat(wallMask * (0.65 + 0.35 * nScudA));
  float sunHLen = length(saltSun.xz);
  vec2 sunH = sunHLen > 1e-4 ? saltSun.xz / sunHLen : -front;
  float warmOpen = clearMask * (1.0 - 0.65 * rainCurtain) * (0.6 + 0.4 * sat(dot(hRay, sunH)));
  float warmVis = mix(0.16, 1.0, sat(saltDay * 1.35));
  vec3 warmCol = mix(vec3(1.05, 0.48, 0.18), saltHorizon * vec3(1.3, 0.85, 0.52) + saltEnergy * 0.16, 0.42);
  sky = mix(sky, sky * 0.48 + saltAir * 0.08, sev * stormSkyC.z * hBand * rainCurtain * 0.62);
  sky += warmCol * (sev * stormSkyC.z * hBand * warmOpen * warmVis * 0.46);

  // Analytical vertical cumulonimbus anvil lit by lightning.
  float shear = stormSkyD.w * smoothstep(0.42, 0.96, hn);
  float halfW = mix(0.24, 0.56, smoothstep(0.48, 0.90, hn)) * (1.0 - 0.32 * smoothstep(0.86, 1.14, hn));
  float dSide = abs(side - shear) / max(halfW, 0.05);
  float anvilMask = smoothstep(0.005, 0.055, y) * smoothstep(0.12, 0.42, fwd);
  anvilMask *= 1.0 - smoothstep(0.56, 1.06, dSide + (0.5 - billow) * 0.48);
  anvilMask *= 1.0 - smoothstep(0.76, 1.08, hn + (billow - 0.5) * 0.30);
  anvilMask *= sev * stormSkyD.y;

  float lDot = sat(dot(ray, stormSkyB.xyz));
  float lWide = sq(lDot);
  float lCore = sq(sq(lWide));
  float ridge = sat(0.42 + (nAnvB - nAnvA) * 2.4 + 0.35 * smoothstep(0.35, 0.85, hn));
  vec3 boltCol = mix(vec3(0.52, 0.58, 0.96), vec3(0.86, 0.92, 1.28), lCore);
  vec3 anvilDark = mix(saltAir, saltZenith, 0.5) * mix(0.20, 0.44, sat(hn)) * mix(0.35, 1.0, saltDay);
  vec3 anvilSun = saltEnergy * (0.12 * saltDay * smoothstep(0.55, 0.98, hn) * sat(dot(ray, saltSun) * 0.5 + 0.5));
  float anvilGlow = flash * (0.35 + 1.65 * lWide + 1.4 * lCore) + stormSkyC.w * stormSkyD.x * 0.15;
  sky = mix(sky, anvilDark + anvilSun + boltCol * (anvilGlow * (0.45 + 0.95 * ridge)), sat(anvilMask * 0.92));

  // Distant intracloud glow bleeding through thinner cloud seams.
  float cloudGap = mix(0.38, 1.15, billow) * (1.0 - 0.45 * scudField);
  float icBand = smoothstep(0.01, 0.10, y) * exp2(-y * 6.5);
  float activeIC = flash * (0.24 * lWide + 1.05 * sq(lWide) + 1.15 * lCore) * cloudGap;
  float distantIC = stormSkyC.w * wallMask * icBand * smoothstep(0.32, 0.85, billow);
  vec3 icCol = mix(vec3(0.42, 0.48, 0.88), vec3(0.80, 0.88, 1.25), sat(lCore * 0.75 + flash * 0.35));
  sky += icCol * ((activeIC + distantIC) * sev * stormSkyD.x * skyFade);

  // Foreground low dark scudding layers with lightning and warm-horizon rim.
  float scudCov = smoothstep(0.64 - 0.28 * sev - 0.08 * gust, 0.92 - 0.16 * sev, scudField);
  float scudBand = smoothstep(0.0, 0.065, y) * (1.0 - 0.32 * smoothstep(0.45, 0.95, y));
  float scudAlpha = sat(scudCov * scudBand * (0.68 + 0.34 * wallMask) * sev * stormSkyD.z);
  vec3 scudBase = mix(saltAir, saltZenith, 0.58) * mix(0.11, 0.22, saltDay);
  vec3 scudRim = boltCol * (flash * 0.42 * lWide * (1.0 - 0.6 * scudCov)) + warmCol * (warmOpen * hBand * warmVis * 0.16);
  return mix(sky, scudBase + scudRim, scudAlpha);
}
`;

function clamp01(v) { return v <= 0 ? 0 : v >= 1 ? 1 : v; }
function optNum(v, fb, min, max) { return Number.isFinite(v) ? (v < min ? min : v > max ? max : v) : fb; }

function patchFragment(src,shader) {
  const fn = FN_RE.exec(src);
  const main = MAIN_RE.exec(src);
  if (fn) {
    const end = main && main.index > fn.index ? main.index : src.length;
    const ret = RET_RE.exec(src.slice(fn.index, end));
    if (ret) {
      const at = fn.index + ret.index, orig = ret[0], rep = 'return saltStormSky(ray,sky);';
      return { out: src.slice(0, fn.index) + shader + src.slice(fn.index, at) + rep + src.slice(at + orig.length), orig, rep };
    }
  }
  if (main) {
    const call = CALL_RE.exec(src.slice(main.index));
    if (call) {
      const at = main.index + call.index, orig = call[0], rep = orig + 'sky=saltStormSky(ray,sky);';
      return { out: src.slice(0, main.index) + shader + src.slice(main.index, at) + rep + src.slice(at + orig.length), orig, rep };
    }
  }
  throw new Error('stormSky: sky color hook not found in fragmentShader');
}

export function stormSky(material, options = {}) {
  if (!material || typeof material.fragmentShader !== 'string' || !material.uniforms || typeof material.uniforms !== 'object') {
    throw new TypeError('stormSky requires a sky ShaderMaterial');
  }
  const existing = active.get(material);
  if (existing) { existing.configure(options); return existing.api; }

  const cfg = { intracloud: 1, anvil: 1, scud: 1, horizon: 1, flashScale: 1, ambientGlow: 0.18, cloudAltitude: 220, bearing: NaN };
  const uA = { x: 0, y: 0, z: 0, w: 0 };
  const uB = { x: 0.78, y: 0.22, z: 0.58, w: 0.35 };
  const uC = { x: 0.8, y: 0.6, z: 1, w: 0 };
  const uD = { x: 1, y: 1, z: 1, w: 0 };

  function configure(o) {
    if (!o) return;
    cfg.intracloud = optNum(o.intracloud, cfg.intracloud, 0, 4);
    cfg.anvil = optNum(o.anvil, cfg.anvil, 0, 4);
    cfg.scud = optNum(o.scud, cfg.scud, 0, 4);
    cfg.horizon = optNum(o.horizon, cfg.horizon, 0, 4);
    cfg.flashScale = optNum(o.flashScale, cfg.flashScale, 0, 8);
    cfg.ambientGlow = optNum(o.ambientGlow, cfg.ambientGlow, 0, 2);
    cfg.cloudAltitude = optNum(o.cloudAltitude, cfg.cloudAltitude, 20, 20000);
    if (Number.isFinite(o.bearing)) cfg.bearing = o.bearing;
    uC.z = cfg.horizon; uD.x = cfg.intracloud; uD.y = cfg.anvil; uD.z = cfg.scud;
  }
  configure(options);

  const origFrag = material.fragmentShader;
  const origUniforms = material.uniforms;
  const shader=options?.shader??STORM_GLSL;
  const patched = patchFragment(origFrag,shader);
  // Shallow-copy uniform map so user global uniforms are never mutated.
  const patchedUniforms = Object.assign({}, origUniforms, {
    stormSkyA: { value: uA }, stormSkyB: { value: uB }, stormSkyC: { value: uC }, stormSkyD: { value: uD }
  });
  material.fragmentShader = patched.out;
  material.uniforms = patchedUniforms;
  material.needsUpdate = true;

  let disposed = false;
  function update(frame, severity) {
    if (disposed) return;
    const rawSev = severity !== undefined ? severity : (frame && Number.isFinite(frame.intensity) ? frame.intensity : (frame ? 1 : 0));
    const sev = Number.isFinite(rawSev) ? clamp01(rawSev) : 0;
    if (sev <= 0) { uA.x = 0; uA.y = 0; uA.z = 0; uC.w = 0; return; }

    let fx = 0.8, fz = 0.6;
    if (Number.isFinite(cfg.bearing)) {
      fx = Math.cos(cfg.bearing); fz = Math.sin(cfg.bearing);
    } else if (frame && Number.isFinite(frame.windX) && Number.isFinite(frame.windZ)) {
      const wl = Math.sqrt(frame.windX * frame.windX + frame.windZ * frame.windZ);
      if (wl > 1e-4) { fx = frame.windX / wl; fz = frame.windZ / wl; }
    }
    uC.x = fx; uC.y = fz;

    const gust = frame && Number.isFinite(frame.gust) ? clamp01(frame.gust) : 0;
    const flash = frame && Number.isFinite(frame.flash) ? clamp01(frame.flash) : 0;
    const rumble = frame && Number.isFinite(frame.rumble) ? clamp01(frame.rumble) : 0;
    const sx = frame && Number.isFinite(frame.strikeX) ? frame.strikeX : 0;
    const sz = frame && Number.isFinite(frame.strikeZ) ? frame.strikeZ : 0;
    const sl = Math.sqrt(sx * sx + sz * sz);

    if (sl > 1e-4) {
      const dist = frame && Number.isFinite(frame.distance) && frame.distance > 0 ? frame.distance : sl;
      const alt = cfg.cloudAltitude;
      const dyRaw = alt / (dist + alt * 1.15);
      const dy = dyRaw < 0.13 ? 0.13 : dyRaw > 0.44 ? 0.44 : dyRaw;
      const hScale = Math.sqrt(1 - dy * dy) / sl;
      const nd = dist / 650;
      uB.x = sx * hScale; uB.y = dy; uB.z = sz * hScale; uB.w = 1 / (1 + nd * nd);
    } else {
      const hScale = 0.9755;
      uB.x = fx * hScale; uB.y = 0.22; uB.z = fz * hScale; uB.w = 0.35;
    }

    uA.x = sev;
    uA.y = flash * 2.6 * cfg.flashScale * sev;
    uA.z = gust;
    uA.w = .37;
    uC.w = cfg.ambientGlow * sev * (0.45 + 0.35 * gust + 0.55 * rumble);
    uD.w = .14 + .09 * gust;
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    active.delete(material);
    if (material.fragmentShader === patched.out) {
      material.fragmentShader = origFrag;
    } else {
      material.fragmentShader = material.fragmentShader.replace(shader, '').replace(patched.rep, patched.orig);
    }
    if (material.uniforms === patchedUniforms) {
      material.uniforms = origUniforms;
    } else if (material.uniforms) {
      delete material.uniforms.stormSkyA;
      delete material.uniforms.stormSkyB;
      delete material.uniforms.stormSkyC;
      delete material.uniforms.stormSkyD;
    }
    material.needsUpdate = true;
  }

  const api = { update, dispose };
  active.set(material, { api, configure });
  return api;
}
