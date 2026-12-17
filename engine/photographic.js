// Photographic linear-HDR to browser-sRGB LensOutput transform for WebGL2.

import {whiteBalance} from './exposure.js';

const PHOTOGRAPHIC_GLSL = /* glsl */ `
uniform highp float uSaltPhotoExposure;
uniform highp vec3 uSaltPhotoBalance;
uniform highp float uSaltPhotoToe;
uniform highp float uSaltPhotoShoulder;
uniform highp float uSaltPhotoDither;

// Neutral-preserving optical crosstalk matrix (column-major, row sums = 1).
// Cross-mix before compression so intense primaries roll off
// smoothly toward neutral white.
const highp mat3 SALT_PHOTO_INSET = mat3(
  0.85, 0.07, 0.02,
  0.11, 0.87, 0.10,
  0.04, 0.06, 0.88
);

// Exact inverse of SALT_PHOTO_INSET (column-major, row sums = 1) to preserve
// shadow and midtone chromaticity while keeping compressed highlights neutral.
const highp mat3 SALT_PHOTO_OUTSET = mat3(
   1.1894770, -0.0945819, -0.0162856,
  -0.1453179,  1.1700595, -0.1296586,
  -0.0441591, -0.0754776,  1.1459442
);

// Exact IEC 61966-2-1 sRGB OETF, branchless and NaN-safe on [0, 1].
highp vec3 saltPhotoOetf(highp vec3 linear) {
  highp vec3 lo = linear * 12.92;
  highp vec3 hi = 1.055 * pow(max(linear, vec3(0.0031308)), vec3(1.0 / 2.4)) - 0.055;
  return mix(lo, hi, step(vec3(0.0031308), linear));
}

// Static high-frequency triangular-PDF noise in [-1, 1] from pixel position.
highp float saltPhotoTpdf(highp vec2 pixel) {
  highp float u = fract(52.9829189 * fract(dot(pixel, vec2(0.06711056, 0.00583715))));
  highp float s = u * 2.0 - 1.0;
  return sign(s) * (1.0 - sqrt(max(0.0, 1.0 - abs(s))));
}

vec4 saltOutput(vec3 linear) {
  // Sanitize NaN, negative gamut excursions, and +Inf before scaling.
  highp vec3 c = max(linear, vec3(0.0));
  c = mix(c, vec3(0.0), isnan(linear));
  c = min(c, vec3(65504.0));
  c = min(c * uSaltPhotoBalance * max(uSaltPhotoExposure, 0.0), vec3(65504.0));


  // Steepen the slope around mid gray. The bounded rational weight avoids
  // a log/exp pair on each pixel and leaves deep black and neutrals intact.
  highp float lum = dot(c, vec3(0.2126, 0.7152, 0.0722));
  c *= 1.0 + 2.0 * uSaltPhotoToe * ((lum - 0.24) / (lum + 0.24));

    // Rational shoulder in optical crosstalk space, then outset.
  highp float shoulder = clamp(uSaltPhotoShoulder, 0.0, 1.0);
  highp vec3 w = SALT_PHOTO_INSET * c;
  highp vec3 u = w * (1.0 + shoulder * w / (1.0 + .20 * w * w));
  w = u / (1.0 + u);
  highp vec3 outRGB = SALT_PHOTO_OUTSET * w;
  float mid = dot(outRGB, vec3(.2126,.7152,.0722));
  // Restore midtone chroma without pushing a channel past the display gamut.
  float floorRGB = min(min(outRGB.r,outRGB.g),outRGB.b);
  float peak = max(max(outRGB.r,outRGB.g),outRGB.b);
  float headroom = min(floorRGB/max(mid-floorRGB,1.e-5),(1.-peak)/max(peak-mid,1.e-5));
  highp vec3 mapped = clamp(outRGB+(outRGB-mid)*clamp(headroom,0.,.26),0.,1.);


  highp vec3 srgb = saltPhotoOetf(mapped);

  // Neutral achromatic triangular dither <= 1/255, gated off at exact black/white.
  highp float dither = clamp(uSaltPhotoDither, 0.0, 1.0);
  if (dither > 0.0) {
    highp float noise = saltPhotoTpdf(gl_FragCoord.xy) * dither * (1.0 / 255.0);
    highp vec3 gate = step(vec3(1e-5), srgb) * step(srgb, vec3(1.0 - 1e-5));
    srgb = clamp(srgb + gate * noise, 0.0, 1.0);
  }

  return vec4(srgb, 1.0);
}
`;

function clampFinite(value, fallback, min, max) {
  if (value === null || value === undefined) return fallback;
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return n < min ? min : n > max ? max : n;
}

/**
 * Build a photographic LensOutput for linear HDR input and 8-bit sRGB output.
 * @param {object} [options]
 * @param {number} [options.dither=1] Triangular dither strength in [0, 1] (<= 1/255).
 * @param {number} [options.toe=0.14] Midtone contrast in [0, 0.5].
 * @param {number} [options.shoulder=0.8] Highlight roll-off firmness in [0, 1].
 * @param {number} [options.kelvin=6500] Neutral illuminant in kelvin.
 * @param {number} [options.exposure=1] Linear pre-curve exposure scale in [0, 64].
 */
export function photographicOutput({
  dither = 1,
  toe = 0.14,
  shoulder = 0.8,
  exposure = 1,
  kelvin = 6500,
} = {}) {
  const uniforms = {
    uSaltPhotoBalance: { value: whiteBalance(kelvin) },
    uSaltPhotoExposure: { value: clampFinite(exposure, 1, 0, 64) },
    uSaltPhotoToe: { value: clampFinite(toe, 0.14, 0, 0.5) },
    uSaltPhotoShoulder: { value: clampFinite(shoulder, 0.8, 0, 1) },
    uSaltPhotoDither: { value: clampFinite(dither, 1, 0, 1) },
  };
  return Object.freeze({
    glsl: PHOTOGRAPHIC_GLSL,
    uniforms,
  });
}

// Preserve color ratios across fine texture edges. Reuse the four taps of
// the lens sharpen stage and damp contrast at silhouettes and near black.
const adaptive=`vec3 sharpen(vec3 c,vec2 uv){
  vec2 dx=vec2(lensOutPixel.x,0.),dy=vec2(0.,lensOutPixel.y);
  const vec3 w=vec3(.2126,.7152,.0722);
  float ca=dot(c,w);
  float l=dot(shown(uv-dx),w),r=dot(shown(uv+dx),w);
  float u=dot(shown(uv-dy),w),d=dot(shown(uv+dy),w);
  float low=min(ca,min(min(l,r),min(u,d))),high=max(ca,max(max(l,r),max(u,d)));
  float band=high-low;
  float detail=ca-.25*(l+r+u+d);
  float gain=1.-smoothstep(.24,.85,band/(high+.002));
  float bound=min(.12*ca,.16*band)*gain;
  float delta=clamp(detail*optics.w*gain,low-ca-bound,high-ca+bound);
  return c*(1.+delta/max(ca,.002));
}
`;
export function sharpenLens(lens){
  if(typeof lens?.final?.fragmentShader!=='string')throw new TypeError('Expected LensPass');
  const changes=[];
  for(const material of new Set([lens.final,lens.standardFinal])){
    if(!material)continue;
    const source=material.fragmentShader;
    const start=source.indexOf('vec3 sharpen('),end=source.indexOf('float footprint(',start);
    if(start<0||end<=start)throw new TypeError('Unknown LensPass shader version');
    if(source.slice(start,end)!==adaptive)changes.push([material,source.slice(0,start)+adaptive+source.slice(end)])
  }
  for(const [material,source] of changes){material.fragmentShader=source;material.needsUpdate=true}
  return lens
}
