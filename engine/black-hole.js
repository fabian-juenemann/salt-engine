// Fast, 60-FPS relativistic Schwarzschild geodesic black-hole stage (illustrative ESA context only).
// Optimizations for native 1920x914:
//   - Analytically advances rays to bounding sphere R = 9.5 (skips wasted empty space).
//   - Outside impact parameter b = 7.4 (and outside companion star), uses exact weak-field deflection
//     with ZERO loop iterations (~75% of screen pixels!).
//   - Adaptive 36-step geodesic integration with lightweight 2-octave fBM disc filaments.
//   - Pure pitch-black event horizon shadow (zero haze bleed into swallowed pixels) + smooth photon ring.

import * as T from 'three';

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

export function buildBlackHoleStage(lean, track) {
  const group = new T.Group();
  group.name = 'Stage: black-hole (ESA context)';

  const quadGeo = track(new T.PlaneGeometry(2, 2));
  const quadMat = track(new T.ShaderMaterial({
    name: 'Relativistic Black Hole Raymarch',
    transparent: false,
    depthTest: false,
    depthWrite: false,
    defines: { BH_STEPS: lean ? 30 : 44 },
    uniforms: {
      uTime: { value: 0 },
      uAspect: { value: 16 / 9 },
      uWidescreen: { value: 1.0 },
      uYaw: { value: 0.22 },
      uPitch: { value: 0.18 },
      uDist: { value: 14.5 },
      uAccreting: { value: 1.0 },
      uCompCol: { value: new T.Color('#FFF0D2') },
      uCompRadius: { value: 0.85 },
      uOrbitRadius: { value: 6.4 },
      uOrbitAngle: { value: -0.35 },
      uEcc: { value: 0.0 }
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = position.xy;
        gl_Position = vec4(position.xy, 0.9999, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uAspect;
      uniform float uWidescreen;
      uniform float uYaw;
      uniform float uPitch;
      uniform float uDist;
      uniform float uAccreting;
      uniform vec3 uCompCol;
      uniform float uCompRadius;
      uniform float uOrbitRadius;
      uniform float uOrbitAngle;
      uniform float uEcc;
      varying vec2 vUv;

      float hash21(vec2 p) {
        p = fract(p * vec2(123.34, 456.21));
        p += dot(p, p + 45.32);
        return fract(p.x * p.y);
      }
      float hash31(vec3 p) {
        p = fract(p * 0.1031);
        p += dot(p, p.yzx + 33.33);
        return fract((p.x + p.y) * p.z);
      }
      float noise2(vec2 p) {
        vec2 i = floor(p), f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(hash21(i), hash21(i + vec2(1.0, 0.0)), f.x),
          mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), f.x),
          f.y
        );
      }
      float fbm2(vec2 p) {
        float s = 0.58 * noise2(p);
        p = mat2(0.80, -0.60, 0.60, 0.80) * p * 2.13 + vec2(11.3, 6.7);
        return s + 0.42 * noise2(p);
      }

      // Crisp lensed procedural starfield + subtle Milky Way dust band.
      vec3 skyField(vec3 d) {
        float lat = asin(clamp(d.y, -1.0, 1.0));
        float lon = atan(d.z, d.x);
        // Suppress polar singularity wrap along |d.y| -> 1 (eliminates 12/6 o'clock pinch dashes in lensed sky)
        float poleFade = 1.0 - smoothstep(0.86, 0.995, abs(d.y));
        float band = exp(-lat * lat * 20.0) * poleFade;
        float dust = noise2(vec2(lon * 4.2, lat * 10.0));
        float wisp = fbm2(vec2(lon * 7.5 + 1.8, lat * 18.0));
        vec3 col = mix(vec3(0.036, 0.029, 0.026), vec3(0.058, 0.049, 0.044), 1.0 - uAccreting) * band * (0.40 + 1.15 * dust * (0.55 + 0.65 * wisp)) * mix(1.28, 0.55, uAccreting);

        vec3 q = d * 190.0;
        vec3 cell = floor(q);
        vec3 f = fract(q) - 0.5;
        float h = hash31(cell);
        float thr = mix(0.932, 0.974, uAccreting);
        if (h > thr) {
          vec3 off = (vec3(hash31(cell + 1.3), hash31(cell + 5.7), hash31(cell + 9.2)) - 0.5) * 0.62;
          float dd = dot(f - off, f - off);
          float br = (h - thr) / (1.0 - thr);
          br = br * br * 2.6;
          float pt = exp(-dd * 72.0);
          float tint = hash31(cell + 19.4);
          vec3 scCol = mix(vec3(0.76, 0.86, 1.0), vec3(1.0, 0.88, 0.70), tint);
          col += scCol * pt * br * (1.0 + band * 1.4);
        }
        // Finer background star layer so concentric Einstein-ring lensing arcs read crisply around dormant BHs
        if (uAccreting < 0.5) {
          vec3 q2 = d * 340.0 + 17.3;
          vec3 c2 = floor(q2);
          float h2s = hash31(c2);
          if (h2s > 0.962) {
            vec3 f2 = fract(q2) - 0.5;
            vec3 o2 = (vec3(hash31(c2 + 2.1), hash31(c2 + 6.4), hash31(c2 + 11.7)) - 0.5) * 0.58;
            float br2 = (h2s - 0.962) / 0.038;
            col += vec3(0.84, 0.90, 1.0) * exp(-dot(f2 - o2, f2 - o2) * 86.0) * br2 * br2 * 1.35 * (0.7 + band);
          }
        }
        return col;
      }

      // Accretion disc emission at equatorial crossing point p (r_s = 1.0, M = 0.5).
      // Illustrative inner edge ~1.5-2 r_s; note the Schwarzschild ISCO is 3 r_s, a smaller inner
      // edge implies a spinning (Kerr) hole. Uses the Schwarzschild redshift factor of a circular
      // equatorial emitter: g = sqrt(1 - 3M/r) / (1 - Omega * lambda), Omega = sqrt(M / r^3),
      // with lambda = -hVec.y (photon angular momentum about +y, sign flipped because rays are
      // traced backwards from the camera; disc rotates about +y so the approaching side brightens).
      // Liouville intensity I_obs = g^3 * I_em and colour temperature T_obs = g * T_em.
      vec3 sampleDisc(vec3 p, float lam) {
        float r = length(p.xz);
        if (r < 1.52 || r > 6.6) return vec3(0.0);
        float inner = smoothstep(1.52, 2.02, r);
        float outer = 1.0 - smoothstep(3.6, 6.6, r);
        float invR = 1.0 / max(r, 1.0);
        float radial = inner * outer * (2.6 * invR * sqrt(invR));

        float ang = atan(p.z, p.x);
        float phi = ang + uTime * 0.48 * invR - log(r) * 4.2;
        float n1 = fbm2(vec2(cos(phi) * 2.4 + r * 0.7, sin(phi) * 2.4));
        float rings = 0.55 + 0.45 * sin(r * 12.5 + n1 * 3.8);
        float streaks = 0.30 + 1.05 * fbm2(vec2(phi * 3.2, r * 4.2 + n1));
        float dens = radial * rings * streaks;

        // Relativistic Doppler beaming + gravitational redshift (I_obs ~ g^3, T_obs ~ g)
        float Om = sqrt(0.5 * invR * invR * invR);
        float g = sqrt(max(0.0, 1.0 - 1.5 * invR)) / clamp(1.0 - Om * lam, 0.40, 2.2);
        float beam = min(g * g * g, 3.0) * 1.35;

        float temp = clamp(1.12 - (r - 1.55) * 0.24 + (g - 1.0) * 0.55, 0.0, 1.35);
        vec3 col = mix(vec3(0.56, 0.13, 0.03), vec3(1.22, 0.56, 0.18), smoothstep(0.0, 0.52, temp));
        col = mix(col, vec3(1.62, 1.30, 0.94), smoothstep(0.52, 1.25, temp));
        return col * dens * beam * 1.9;
      }

      // Fast analytic intersection with companion star for dormant BHs
      float intersectSphere(vec3 ro, vec3 rd, vec3 c, float r) {
        vec3 oc = ro - c;
        float b = dot(oc, rd);
        float h = b * b - (dot(oc, oc) - r * r);
        if (h < 0.0) return -1.0;
        float t = -b - sqrt(h);
        return t > 0.0 ? t : -1.0;
      }

      void main() {
        vec2 sc = vUv;
        sc.x += 0.24 * uWidescreen;
        sc.x *= uAspect;

        float cy = cos(uYaw), sy = sin(uYaw);
        float cp = cos(uPitch), sp = sin(uPitch);
        vec3 ro = vec3(sy * cp, sp, cy * cp) * uDist;
        vec3 fwd = normalize(-ro);
        vec3 right = normalize(cross(fwd, vec3(0.0, 1.0, 0.0)));
        vec3 up = cross(right, fwd);
        float roll = uAccreting * 0.12;
        vec3 r2 = right * cos(roll) + up * sin(roll);
        vec3 u2 = -right * sin(roll) + up * cos(roll);
        vec3 rd = normalize(fwd * 1.88 + r2 * sc.x + u2 * sc.y);

        vec3 hVec = cross(ro, rd);
        float lam = -hVec.y;
        float h2 = dot(hVec, hVec);
        float impact = sqrt(h2);

        float orbR = uOrbitRadius * (1.0 - uEcc * uEcc * 0.55) / max(0.38, 1.0 + uEcc * cos(uOrbitAngle));
        orbR = max(orbR, 2.45 + uCompRadius * 1.2);
        vec3 compPos = vec3(cos(uOrbitAngle) * orbR, sin(uOrbitAngle) * 0.44, sin(uOrbitAngle) * orbR);

        // Fast path for rays far from the black hole (zero geodesic steps!)
        float R_BOUND = uAccreting > 0.5 ? 7.6 : (orbR + uCompRadius * 2.4 + 2.6);
        if (impact > R_BOUND) {
          // Smooth weak-field Einstein deflection (delta ~ 2 / b) matching the geodesic exit angle
          vec3 perp = normalize(ro - rd * dot(ro, rd));
          vec3 defl = normalize(rd - perp * (2.0 / max(impact, 1.0)));
          vec3 col = skyField(defl);
          gl_FragColor = vec4(clamp(col, vec3(0.0), vec3(4.0)), 1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
          return;
        }

        // Advance ray analytically onto bounding sphere R_START so zero steps are wasted in empty space
        float R_START = R_BOUND + 1.8;
        vec3 p = ro;
        float bProj = dot(ro, rd);
        float discS = bProj * bProj - (dot(ro, ro) - R_START * R_START);
        if (dot(ro, ro) > R_START * R_START && discS > 0.0) {
          p = ro + rd * max(0.0, -bProj - sqrt(discS));
        }
        vec3 v = rd;

        vec3 accum = vec3(0.0);
        float trans = 1.0;
        bool swallowed = false;
        float minR = 100.0;
        float minStarD = 100.0;

        for (int i = 0; i < BH_STEPS; i++) {
          float r2p = dot(p, p);
          float r = sqrt(r2p);
          minR = min(minR, r);
          if (r < 1.0) { swallowed = true; break; }
          if (r > R_START + 1.5 && dot(p, v) > 0.0) break;

          // Adaptive step: fine near photon sphere, broad enough that wrapped rays always exit
          float dt = clamp(0.24 * r + 0.08 * max(0.0, r - 2.2), 0.16, 1.95);
          if (uAccreting > 0.5 && r < 6.8) {
            dt = min(dt, max(0.18, abs(p.y) * 0.85 + 0.14));
          }
          vec3 acc = (-1.5 * h2 / (r2p * r2p * r)) * p;
          vec3 pNext = p + v * dt + 0.5 * acc * dt * dt;
          vec3 vNext = normalize(v + acc * dt);

          // Accretion disc equatorial crossing
          if (uAccreting > 0.5 && p.y * pNext.y <= 0.0) {
            float f = abs(p.y) / max(0.0001, abs(p.y - pNext.y));
            vec3 hit = mix(p, pNext, f);
            vec3 dCol = sampleDisc(hit, lam);
            float lum = max(dCol.r, max(dCol.g, dCol.b));
            accum += dCol * trans;
            trans *= exp(-clamp(lum * 0.62, 0.0, 2.4));
            if (trans < 0.015) break;
          }

          // Dormant BH companion star (exact analytic sphere-segment entry so giant discs never show step creases!)
          if (uAccreting < 0.5) {
            vec3 seg = pNext - p;
            float segLen = length(seg);
            vec3 segD = seg / max(0.0001, segLen);
            vec3 oc = p - compPos;
            float tNear = clamp(-dot(oc, segD), 0.0, segLen);
            float dStar = length(oc + segD * tNear);
            minStarD = min(minStarD, dStar);
            float bS = dot(oc, segD);
            float hS = bS * bS - (dot(oc, oc) - uCompRadius * uCompRadius);
            if (hS >= 0.0) {
              float sqH = sqrt(hS);
              float tHit = -bS - sqH;
              if (tHit >= 0.0 && tHit <= segLen) {
                vec3 hitP = p + segD * tHit;
                vec3 nrm = normalize(hitP - compPos);
                float limb = pow(clamp(dot(nrm, -segD), 0.0, 1.0), 0.62);
                float g1 = fbm2(nrm.xy * 11.0 + nrm.z * 5.0 + vec2(uTime * 0.015, 0.0));
                float g2 = fbm2(nrm.yz * 22.0 - nrm.x * 7.0);
                float gran = 0.78 + 0.22 * g1 + 0.10 * g2;
                vec3 edgeTint = uCompCol * vec3(1.0, 0.72, 0.46);
                vec3 surfCol = mix(edgeTint, uCompCol * 1.18, limb);
                accum += surfCol * (0.38 + 1.48 * limb) * gran * trans;
                trans = 0.0;
                break;
              }
            }
          }

          p = pNext;
          v = vNext;
        }

        if (!swallowed && trans > 0.005) {
          accum += skyField(v) * trans;
          if (uAccreting < 0.5 && minStarD < uCompRadius * 3.0) {
            float edge = 1.0 - smoothstep(uCompRadius * 1.4, uCompRadius * 2.9, minStarD);
            float halo = exp(-pow(max(0.0, minStarD - uCompRadius) / (uCompRadius * 0.72), 1.8)) * 0.52 * edge;
            accum += uCompCol * halo * trans;
          }
        }

        // Dormant BHs emit nothing: gravitational lensing conserves surface brightness, so the only light near
        // the shadow is lensed background sky and the lensed companion (both already traced above). No analytic
        // Einstein glow is added; a companion Einstein ring appears only when the geodesics actually produce it.
        if (!swallowed) {
          float horizonAA = smoothstep(1.00, 1.09, minR);
          // The march can exhaust its budget between the horizon and photon sphere.
          float ringOffset = (minR - 1.50) * 6.2;
          float pr = exp(-ringOffset * ringOffset);
          float sharpOffset = (minR - 1.50) * 18.0;
          float prSharp = exp(-sharpOffset * sharpOffset) * 0.65;
          // Dormant: a hairline photon-ring cue at roughly sky-average brightness (stacked, demagnified sky images
          // at 1.5 r_s that the coarse march under-samples). Accreting: lensed disc light piles up there.
          vec3 ringCol = mix(vec3(0.72, 0.80, 0.94) * 0.10, vec3(1.55, 1.06, 0.58) * 0.95, uAccreting);
          float ringShape = mix(prSharp * 1.4 + pr * 0.15, pr + prSharp, uAccreting);
          accum += ringCol * ringShape * horizonAA;
          if (uAccreting > 0.5) {
            float haze = exp(-pow(max(0.0, impact - 2.6) * 0.45, 2.0)) * 0.075;
            accum += vec3(0.95, 0.44, 0.14) * haze;
          }
        }

        gl_FragColor = vec4(clamp(accum, vec3(0.0), vec3(4.0)), 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `
  }));

  const quad = new T.Mesh(quadGeo, quadMat);
  quad.name = 'Black Hole Raymarch Quad';
  quad.renderOrder = -180;
  quad.frustumCulled = false;
  group.add(quad);

  let orbitSpeed = 0.14;
  let massScale = 1.0;

  return {
    group,
    hideParallax: true,
    cam: { dist: 5.0, fov: 38, elev: 0.0, az: 0.0, shiftX: 0.0, shiftY: 0.0, driftAz: 0.0, driftEl: 0.0 },
    lens: { bloom: 0.25, exposure: 1.02, knee: 0.70, sky: 0.0 },
    configure(rc) {
      const raw = rc.raw || {};
      const acc = raw.bhMode === 'accreting';
      quadMat.uniforms.uAccreting.value = acc ? 1.0 : 0.0;
      quadMat.uniforms.uCompCol.value.set(raw.compHex || '#FFF0D2');
      massScale = acc ? 1.0 : clamp(raw.bhShadowScale ?? 1.0, 0.74, 1.38);
      quadMat.uniforms.uCompRadius.value = (raw.compRadius ?? 0.82) / Math.pow(massScale, 0.45);
      quadMat.uniforms.uOrbitRadius.value = raw.orbitRadius ?? 6.4;
      quadMat.uniforms.uEcc.value = acc ? 0.0 : clamp(raw.ecc ?? 0.0, 0.0, 0.62);
      orbitSpeed = acc ? 0.14 : clamp(raw.orbitSpeed ?? 0.14, 0.08, 0.30);
    },
    update(_phase, time, _flux, _camera, height, width, widescreen, orbit) {
      const h = Math.max(1, height);
      const w = Math.max(1, width);
      const acc = quadMat.uniforms.uAccreting.value > 0.5;
      quadMat.uniforms.uTime.value = time;
      quadMat.uniforms.uAspect.value = w / h;
      quadMat.uniforms.uWidescreen.value = widescreen;
      quadMat.uniforms.uYaw.value = (acc ? 0.20 : 0.0) + (orbit?.yaw || 0) + Math.sin(time * 0.07) * 0.04;
      quadMat.uniforms.uPitch.value = clamp((acc ? 0.20 : 0.10) + (orbit?.pitch || 0), -1.15, 1.15);
      const baseDist = acc ? 16.2 : (23.6 / Math.pow(massScale, 0.48));
      quadMat.uniforms.uDist.value = clamp(baseDist * (orbit?.zoom || 1.0), 6.2, 34.0);
      // Continuous non-wrapping orbit (no 120s reset jump!) passing cleanly behind the shadow to reveal Einstein arcs.
      quadMat.uniforms.uOrbitAngle.value = 3.95 + time * orbitSpeed;
      return { sky: 0.0, bloom: acc ? 0.26 : 0.24 };
    }
  };
}
