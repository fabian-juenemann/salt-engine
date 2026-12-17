// Physically based automotive metallic lacquer extension for Lighting.surface().
// Key innovation: exact Gaussian slope-convolution subpixel flakes with
// derivative-aware mip fade (zero sparkle aliasing at >=1 px footprint),
// Fresnel-coupled wet clearcoat, subtle hue flop, and preserved black response.
//
// How to A/B:
// 1. Static A/B: compare lighting.surface(opts) against
//    lighting.surface(flakeCoat(opts)).
// 2. Live runtime A/B (no shader recompile): set
//    mat.uniforms.fcStrength.value = 0 and mat.uniforms.fcGloss.value = 0
//    for an exact baseline no-op, then restore defaults (0.13, 0.11).
// 3. Stress-test mip fade by zooming out and tilting to grazing angles on
//    curved panels; verify zero shimmering once pixel footprint passes 1 flake.

const HEADER_MARKER = 'uniform float fcDensity;';

const HEADER_GLSL = `uniform float fcDensity;
uniform float fcStrength;
uniform float fcGloss;
uniform float fcWetness;

float fcDGGX(float nh, float a2) {
  float d = nh * nh * (a2 - 1.0) + 1.0;
  return a2 / (3.14159265 * d * d + 1e-7);
}

float fcVGGX(float nv, float nl, float a2) {
  float gv = nl * sqrt(nv * nv * (1.0 - a2) + a2);
  float gl = nv * sqrt(nl * nl * (1.0 - a2) + a2);
  return 0.5 / max(gv + gl, 1e-5);
}

void fcONB(vec3 n, out vec3 t, out vec3 b) {
  float s = n.z >= 0.0 ? 1.0 : -1.0;
  float a = -1.0 / (s + n.z);
  float k = n.x * n.y * a;
  t = vec3(1.0 + s * n.x * n.x * a, s * k, -s * n.x);
  b = vec3(k, s + n.y * n.y * a, -n.y);
}`;

const COAT_GLSL = `{
  // Unconditional derivatives before branches (WebGL2 2x2 quad-safe)
  vec3 fcDpx = dFdx(P);
  vec3 fcDpy = dFdy(P);
  vec3 fcDnx = dFdx(N);
  vec3 fcDny = dFdy(N);
  float fcFootprint = max(length(fcDpx), length(fcDpy)) * fcDensity;
  float fcNVar = min(0.16, 0.35 * max(dot(fcDnx, fcDnx), dot(fcDny, fcDny)));

  float fcNv = max(dot(N, V), 1e-4);
  float fcNl = max(dot(N, saltSun), 0.0);
  float fcTv = 1.0 - fcNv;
  float fcFv = fcTv * fcTv;
  fcFv = fcFv * fcFv * fcTv;

  // Slight luminance-neutral hue flop and grazing depth; zero on black/grey
  float fcLuma = dot(base, vec3(0.2126, 0.7152, 0.0722));
  vec3 fcChroma = base - vec3(fcLuma);
  vec3 fcHue = vec3(fcChroma.b - fcChroma.g, fcChroma.r - fcChroma.b, fcChroma.g - fcChroma.r);
  fcHue -= dot(fcHue, vec3(0.2126, 0.7152, 0.0722));
  float fcFlop = (0.18 + 0.82 * fcFv) * clamp(fcStrength * 1.15 + fcGloss * 0.45, 0.0, 0.35);
  base = max(base + fcHue * fcFlop, vec3(0.0));
  base = mix(base, base * base, fcFv * clamp(fcGloss * (0.45 + 0.55 * fcWetness), 0.0, 0.25));
  base *= 1.0 - fcStrength * 0.22 * (1.0 - metal);

  // Subtle wet clearcoat roughness tightening for env/probe reflections
  float fcCoatPull = fcGloss * (0.45 + 0.85 * fcWetness) * (0.35 + 0.65 * fcFv);
  rough = min(rough, max(0.04, rough * (1.0 - clamp(fcCoatPull, 0.0, 0.45))));

  if (fcNl > 0.0 && (fcStrength > 0.0 || fcGloss > 0.0)) {
    vec3 fcHv = saltSun + V;
    float fcHlen = length(fcHv);
    vec3 fcH = fcHlen > 1e-4 ? fcHv / fcHlen : N;
    float fcNh = max(dot(N, fcH), 0.0);
    float fcVh = max(dot(V, fcH), 0.0);
    float fcTh = 1.0 - fcVh;
    float fcFh = fcTh * fcTh;
    fcFh = fcFh * fcFh * fcTh;

    // Wet clearcoat highlight (dielectric Fresnel, normal-variance AA)
    float fcCoatA = mix(0.105, 0.042, fcWetness);
    float fcCoatA2 = clamp(fcCoatA * fcCoatA + fcNVar, 1e-4, 1.0);
    float fcF0 = fcGloss * (0.25 + 0.25 * fcWetness);
    float fcCoatF = fcF0 + (min(1.0, fcF0 * 12.0) - fcF0) * fcFh;
    float fcCoatSpec = fcDGGX(fcNh, fcCoatA2) * fcVGGX(fcNv, fcNl, fcCoatA2);
    vec3 fcCoatLight = saltEnergy * (fcCoatSpec * fcCoatF * fcNl);
    float fcTrans = 1.0 - fcCoatF;

    // Energy-compensated subpixel flakes via exact slope-variance split
    vec3 fcFlakeLight = vec3(0.0);
    if (fcStrength > 0.0 && fcLuma > 1e-4) {
      float fcVis = 1.0 - smoothstep(0.12, 0.85, fcFootprint);
      const float fcMacro2 = 0.0576;
      const float fcMicro2 = 0.004225;
      float fcEff2 = clamp(fcMacro2 + fcMicro2 + fcNVar, fcMicro2, 1.0);
      float fcTilt2 = fcMacro2 * fcVis * fcVis;
      float fcLobe2 = max(fcEff2 - fcTilt2, fcMicro2);

      float fcNh2 = max(fcNh * fcNh, 0.04);
      float fcDist2 = (1.0 - fcNh2) / fcNh2;
      float fcCellMod = 1.0;

      // Skip noise/ONB when mip-faded (>=0.85 px) or outside specular cone
      if (fcVis > 0.001 && fcNh > 0.55) {
        vec3 fcAn = abs(N);
        vec2 fcUv = fcAn.y >= max(fcAn.x, fcAn.z) ? P.xz : (fcAn.x >= fcAn.z ? P.yz : P.xy);
        vec2 fcG = fcUv * fcDensity;
        fcG.x += 0.5 * mod(floor(fcG.y), 2.0);
        vec2 fcCell = floor(fcG);
        vec2 fcLoc = mod(fcCell, 128.0);
        vec2 fcTile = mod(floor(fcCell * (1.0 / 128.0)), 128.0);
        vec2 fcP0 = fcLoc + vec2(fcTile.y * 37.0, fcTile.x * 53.0);
        vec2 fcP1 = fcLoc + vec2(fcTile.x * 29.0 + 41.0, fcTile.y * 61.0 + 73.0);
        float fcN0 = noiseAt((fcP0 + 0.5) * (1.0 / 128.0));
        float fcN1 = noiseAt((fcP1 + 0.5) * (1.0 / 128.0));

        float fcAng = fcN0 * 6.2831853;
        float fcRad = sqrt(fcTilt2 * (-log(max(fcN1, 0.015))));
        vec2 fcSlope = fcRad * vec2(cos(fcAng), sin(fcAng));
        vec3 fcT, fcB;
        fcONB(N, fcT, fcB);
        vec2 fcSh = vec2(dot(fcH, fcT), dot(fcH, fcB)) / max(fcNh, 0.2);
        vec2 fcDiff = fcSh - fcSlope;
        fcDist2 = dot(fcDiff, fcDiff);
        float fcDepth = fract(fcN0 * 13.7 + fcN1 * 7.3);
        fcCellMod = mix(1.0, 0.65 + 0.7 * fcDepth, fcVis);
      }

      float fcD = exp(-fcDist2 / fcLobe2) / (3.14159265 * fcLobe2 * fcNh2 * fcNh2 + 1e-7);
      float fcV = fcVGGX(fcNv, fcNl, fcEff2);
      float fcMs = 1.0 + (0.14 + 0.28 * fcTv) * fcEff2;
      vec3 fcTint = max(mix(vec3(fcLuma), base, 0.62) + fcHue * (0.25 * fcFh), vec3(0.0));
      float fcGate = clamp(fcLuma * 4.0, 0.0, 1.0);
      vec3 fcF = fcTint + (vec3(1.0) - fcTint) * (fcFh * fcGate);
      float fcSpec = min(fcD * fcV * fcCellMod, 22.0);
      fcFlakeLight = saltEnergy * fcF * (fcSpec * fcNl * fcStrength * fcMs * fcTrans);
    }

    emit += fcCoatLight + fcFlakeLight;
  }
}`;

function isRecord(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function checkNumber(name, value, min, max, strictMin = false) {
  if (typeof value !== 'number') {
    throw new TypeError(`flakeCoat: ${name} must be a number`);
  }
  if (!Number.isFinite(value) || (strictMin ? value <= min : value < min) || value > max) {
    const bound = strictMin ? `(${min}, ${max}]` : `[${min}, ${max}]`;
    throw new RangeError(`flakeCoat: ${name} must be a finite number in ${bound}`);
  }
}

export function flakeCoat(surfaceOptions = {}, options = {}) {
  if (!isRecord(surfaceOptions)) {
    throw new TypeError('flakeCoat: surfaceOptions must be an object');
  }
  if (!isRecord(options)) {
    throw new TypeError('flakeCoat: options must be an object');
  }

  const { density = 150, strength = 0.13, gloss = 0.11, wetness = 0.5 } = options;
  checkNumber('density', density, 0, Number.MAX_VALUE, true);
  checkNumber('strength', strength, 0, 1);
  checkNumber('gloss', gloss, 0, 1);
  checkNumber('wetness', wetness, 0, 1);

  if (surfaceOptions.uniforms !== undefined && !isRecord(surfaceOptions.uniforms)) {
    throw new TypeError('flakeCoat: surfaceOptions.uniforms must be an object');
  }
  if (surfaceOptions.fragmentHeader !== undefined && typeof surfaceOptions.fragmentHeader !== 'string') {
    throw new TypeError('flakeCoat: surfaceOptions.fragmentHeader must be a string');
  }
  if (surfaceOptions.coat !== undefined && typeof surfaceOptions.coat !== 'string') {
    throw new TypeError('flakeCoat: surfaceOptions.coat must be a string');
  }

  const prevHeader = surfaceOptions.fragmentHeader || '';
  const prevCoat = surfaceOptions.coat || '';
  const hasCoat = prevHeader.includes(HEADER_MARKER);

  return {
    ...surfaceOptions,
    uniforms: {
      ...surfaceOptions.uniforms,
      fcDensity: { value: density },
      fcStrength: { value: strength },
      fcGloss: { value: gloss },
      fcWetness: { value: wetness },
    },
    fragmentHeader: hasCoat
      ? prevHeader
      : prevHeader ? `${prevHeader}\n${HEADER_GLSL}` : HEADER_GLSL,
    coat: hasCoat
      ? prevCoat
      : prevCoat ? `${prevCoat}\n${COAT_GLSL}` : COAT_GLSL,
  };
}
