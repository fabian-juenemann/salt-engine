import { Color, DataTexture, LinearFilter, LinearMipmapLinearFilter, NoColorSpace, RGBAFormat, RepeatWrapping, UnsignedByteType, Vector4 } from 'three';
import { claimUnits, hookMaterial, removeTextureUnits, snapshotUnits } from './material-hooks.js';
import { random } from './math.js';

// Surface detail for MeshStandardMaterial and MeshPhysicalMaterial: grain, patina, breakup, glaze, wetness, puddles
// with rain rings, snow and moss from one shared noise texture, plus hex-tiling of the material's own maps and geometric
// specular anti-aliasing. One texture unit in total (uniform saltNoise, key "shared:saltNoise").
// Every amount is a uniform, so the live setters never build a new program.

const NOISE_SIZE = 256;
const NOISE_UNIFORM = 'saltNoise';
const NOISE_KEY = `shared:${NOISE_UNIFORM}`;

/**
 * Where the shared noise holds Lighting's default noise lattice (lighting.js noiseMap(128, 421)): channel B, tiled
 * 2 x 2. With repeat wrapping and linear filtering, textureLod( saltNoise, uv * uvScale, 0.0 ).b equals
 * textureLod( lightingNoise, uv, 0.0 ).r, so a cloud or dither shader can share the saltNoise unit with no extra tap.
 */
export const SHARED_NOISE_CLOUD = Object.freeze({ channel: 'b', uvScale: 0.5, size: 128, seed: 421 });

/** GLSL declaration of the shared noise sampler. Guarded, so several hooks on one material may each include it. */
export const NOISE_GLSL = `#ifndef SALT_NOISE\n#define SALT_NOISE\nuniform sampler2D ${NOISE_UNIFORM};\n#endif\n`;

// lowbias32 integer hash (Chris Wellons, public domain).
function hash32(x) {
  x = Math.imul(x ^ (x >>> 16), 0x7feb352d);
  x = Math.imul(x ^ (x >>> 15), 0x846ca68b);
  return (x ^ (x >>> 16)) >>> 0;
}
const hash2 = (i, j, seed) => hash32(i ^ hash32((j + Math.imul(seed, 0x9e3779b9)) | 0));
const fade = t => t * t * t * (t * (t * 6 - 15) + 10);

// One octave of periodic gradient noise: `period` lattice cells across the texture, so it tiles. Walks each row cell by
// cell, so the corner gradients load once per span.
function addGradientOctave(out, size, period, weight, seed) {
  const gx = new Float32Array(period * period), gy = new Float32Array(period * period);
  for (let j = 0; j < period; j++) {
    for (let i = 0; i < period; i++) {
      const a = hash2(i, j, seed) / 4294967296 * Math.PI * 2;
      gx[j * period + i] = Math.cos(a);
      gy[j * period + i] = Math.sin(a);
    }
  }
  const step = period / size, xt = new Float32Array(size), xu = new Float32Array(size), start = new Int32Array(period + 1);
  let cell = 0;
  for (let x = 0; x < size; x++) {
    const f = (x + 0.5) * step, i = Math.floor(f);
    xt[x] = f - i;
    xu[x] = fade(f - i);
    while (cell < i) start[++cell] = x;
  }
  while (cell < period) start[++cell] = size;
  for (let y = 0; y < size; y++) {
    const f = (y + 0.5) * step, j = Math.floor(f), ty = f - j, v = fade(ty);
    const r0 = (j % period) * period, r1 = ((j + 1) % period) * period, row = y * size;
    for (let i = 0; i < period; i++) {
      const i1 = i + 1 === period ? 0 : i + 1;
      const ax = gx[r0 + i], ka = gy[r0 + i] * ty, bx = gx[r0 + i1], kb = gy[r0 + i1] * ty;
      const cx = gx[r1 + i], kc = gy[r1 + i] * (ty - 1), dx = gx[r1 + i1], kd = gy[r1 + i1] * (ty - 1);
      for (let x = start[i], end = start[i + 1]; x < end; x++) {
        const tx = xt[x], u = xu[x];
        const a = ax * tx + ka, b = bx * (tx - 1) + kb, c = cx * tx + kc, d = dx * (tx - 1) + kd;
        out[row + x] += weight * (a + (b - a) * u + v * ((c - a) + (a - b - c + d) * u));
      }
    }
  }
}

// Histogram equalisation into one byte channel: values become evenly spread over 0..255, so a threshold t in the shader
// covers a share of about t of the surface.
function equalize(field, data, channel) {
  let lo = Infinity, hi = -Infinity;
  for (let i = 0; i < field.length; i++) {
    const v = field[i];
    if (v < lo) lo = v;
    if (v > hi) hi = v;
  }
  const BINS = 4096, hist = new Uint32Array(BINS), scale = (BINS - 1) / Math.max(hi - lo, 1e-9);
  for (let i = 0; i < field.length; i++) hist[((field[i] - lo) * scale) | 0]++;
  const map = new Uint8Array(BINS), n = field.length;
  for (let b = 0, below = 0; b < BINS; b++) {
    map[b] = Math.min(255, Math.round((below + hist[b] * 0.5) / n * 255));
    below += hist[b];
  }
  for (let i = 0; i < field.length; i++) data[i * 4 + channel] = map[((field[i] - lo) * scale) | 0];
}

/**
 * RGBA bytes of the shared noise. All four channels tile.
 * R coarse and G medium gradient noise, each with an even value spread.
 * B fine white noise: the byte lattice of lighting.js noiseMap(LATTICE, cloudSeed), tiled 2 x 2 (one value per texel,
 * the same generator and order as Lighting, so Lighting's cloud noise can read it, see SHARED_NOISE_CLOUD).
 * A cellular edge distance (Worley F2 - F1, 0 on cracks).
 */
function noiseData(seed, cloudSeed) {
  const size = NOISE_SIZE, data = new Uint8Array(size * size * 4), field = new Float32Array(size * size);
  const octaves = [[[4, 0.65], [8, 0.35]], [[16, 0.65], [32, 0.35]]];
  octaves.forEach((list, channel) => {
    field.fill(0);
    list.forEach(([period, weight], k) => addGradientOctave(field, size, period, weight, seed * 31 + channel * 7 + k));
    equalize(field, data, channel);
  });
  // Lighting's lattice: one byte per texel from math.js random, two draws skipped after each (lighting.js noiseMap).
  const LATTICE = SHARED_NOISE_CLOUD.size, next = random(cloudSeed), lattice = new Uint8Array(LATTICE * LATTICE);
  for (let i = 0; i < lattice.length; i++) { lattice[i] = next() * 256; next(); next(); }
  for (let y = 0; y < size; y++) {
    const row = (y % LATTICE) * LATTICE;
    for (let x = 0, k = y * size * 4 + 2; x < size; x++, k += 4) data[k] = lattice[row + (x % LATTICE)];
  }
  // Cellular channel: distance between the nearest and second nearest feature point (Worley F2 - F1), 8 x 8 cells.
  // The point table is padded by one cell on each side with the wrapped points moved by the period, so it tiles.
  const CELLS = 8, W = CELLS + 2, fx = new Float32Array(W * W), fy = new Float32Array(W * W);
  for (let j = -1; j <= CELLS; j++) {
    for (let i = -1; i <= CELLS; i++) {
      const wi = (i + CELLS) % CELLS, wj = (j + CELLS) % CELLS, h = hash2(wi, wj, seed * 31 + 101);
      fx[(j + 1) * W + i + 1] = i + 0.1 + 0.8 * ((h & 0xffff) / 65535);
      fy[(j + 1) * W + i + 1] = j + 0.1 + 0.8 * ((h >>> 16) / 65535);
    }
  }
  const step = CELLS / size, gain = 1.6 * 255;
  for (let y = 0; y < size; y++) {
    const cy = (y + 0.5) * step, j = Math.floor(cy);
    for (let x = 0; x < size; x++) {
      const cx = (x + 0.5) * step, i = Math.floor(cx);
      let f1 = 9, f2 = 9;
      for (let k = j * W + i, r = 0; r < 3; r++, k += W) {
        for (let q = k; q < k + 3; q++) {
          const dx = fx[q] - cx, dy = fy[q] - cy, d = dx * dx + dy * dy;
          if (d < f1) { f2 = f1; f1 = d; } else if (d < f2) f2 = d;
        }
      }
      const e = (Math.sqrt(f2) - Math.sqrt(f1)) * gain;
      data[(y * size + x) * 4 + 3] = e >= 255 ? 255 : (e + 0.5) | 0;
    }
  }
  return data;
}

/**
 * Build a new tileable 256 x 256 RGBA8 noise texture (mipmapped, repeat wrapping, linear data).
 * R and G hold coarse and medium noise with an even value spread; B holds fine white noise, Lighting's noise lattice
 * of cloudSeed tiled 2 x 2 (see SHARED_NOISE_CLOUD); A holds cellular edge distance (0 on cracks).
 * Deterministic for its seeds. Most code wants the cached sharedNoise() instead.
 */
export function createNoiseTexture(seed = 7, cloudSeed = SHARED_NOISE_CLOUD.seed) {
  const texture = new DataTexture(noiseData(seed | 0, cloudSeed | 0), NOISE_SIZE, NOISE_SIZE, RGBAFormat, UnsignedByteType);
  texture.wrapS = texture.wrapT = RepeatWrapping;
  texture.magFilter = LinearFilter;
  texture.minFilter = LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.colorSpace = NoColorSpace;
  texture.name = 'salt-noise';
  texture.needsUpdate = true;
  return texture;
}

let noise = null;
const NOISE_SLOT = { value: null };

/** The one shared Salt noise texture, built on first use. */
export function sharedNoise() {
  return noise ??= createNoiseTexture();
}

/**
 * The uniform object { value: sharedNoise() } every hook passes as `saltNoise`. Hooks that share this one object may
 * declare the sampler together on one material (hookMaterial accepts the same uniform object from two hooks).
 */
export function sharedNoiseUniform() {
  NOISE_SLOT.value = sharedNoise();
  return NOISE_SLOT;
}

// ---------------------------------------------------------------------------------------------------------------------
// GLSL.

const VERTEX = /* glsl */`{
  vec4 saltDetailP = vec4( transformed, 1.0 );
  #ifdef USE_BATCHING
    saltDetailP = batchingMatrix * saltDetailP;
  #endif
  #ifdef USE_INSTANCING
    saltDetailP = instanceMatrix * saltDetailP;
  #endif
  vSaltDetailPos = ( modelMatrix * saltDetailP ).xyz;
}`;

// Four uniform vectors in all (plus one for hex-tiling): the budget of a fully lit material is tight.
const PARS = /* glsl */`${NOISE_GLSL}uniform vec4 saltDetailA; // grain, patina, breakup, glaze
uniform vec4 saltDetailB; // wetness, puddles, rainRipples, ring time
uniform vec4 saltDetailC; // snow, moss, noise scale, specular AA variance
uniform vec4 saltDetailD; // patina, moss and snow colour as packed sRGB bytes, specular AA threshold
varying vec3 vSaltDetailPos;
// 0xRRGGBB in a float (exact below 2^24) to a linear colour.
vec3 saltDetailColor( float packed ) {
  vec3 c = vec3( floor( packed / 65536.0 ), floor( mod( packed, 65536.0 ) / 256.0 ), mod( packed, 256.0 ) ) / 255.0;
  return mix( c / 12.92, pow( ( c + 0.055 ) / 1.055, vec3( 2.4 ) ), step( 0.04045, c ) );
}
uint saltDetailHash( uint x ) {
  x ^= x >> 16; x *= 0x7feb352du; x ^= x >> 15; x *= 0x846ca68bu; x ^= x >> 16;
  return x;
}
vec4 saltDetailRandom( vec2 cell ) {
  ivec2 c = ivec2( cell );
  uint h = saltDetailHash( uint( c.x ) ^ saltDetailHash( uint( c.y ) + 0x9e3779b9u ) );
  uint k = saltDetailHash( h + 0x632be5abu );
  return vec4( float( h & 0xffffu ), float( h >> 16u ), float( k & 0xffffu ), float( k >> 16u ) ) / 65535.0;
}
vec4 saltDetailNoise( vec3 p, vec3 w ) {
  return texture( saltNoise, p.zy ) * w.x + texture( saltNoise, p.xz ) * w.y + texture( saltNoise, p.xy ) * w.z;
}
float saltDetailCover( float field, float amount, float soft ) {
  return smoothstep( 1.0 - amount, 1.0 - amount + soft, field ) * saturate( amount * 8.0 );
}
// Rain rings: one expanding ring per cell, kept inside its cell. Returns the slope of the water height in cell units.
vec2 saltDetailRings( vec2 p, float time, float rain ) {
  vec4 r = saltDetailRandom( floor( p ) );
  if ( r.z > rain ) return vec2( 0.0 );
  float t = fract( time * ( 0.55 + 0.5 * r.w ) + r.x * 7.0 );
  vec2 d = fract( p ) - 0.5 - ( r.xy - 0.5 ) * 0.24;
  float dist = length( d );
  float x = ( dist - t * 0.3 ) * 30.0;
  float slope = ( 1.0 - t ) * ( 1.0 - t ) * exp( - x * x * 0.5 ) * cos( x * 2.2 ) * 0.9;
  return dist > 1e-4 ? d / dist * slope : vec2( 0.0 );
}`;

// Hex-tiling after Mikkelsen, "Practical Real-Time Hex-Tiling", JCGT 11(2), 2022 (paper and MIT sample code), own GLSL.
// Three fetches with textureGrad per map on a triangle grid; each tile is shifted and rotated by a hash. Blend weights
// sharpen the barycentrics and favour the brighter sample (the paper's luminance falloff). The weights of the first
// tiled map are kept, so colour, normal, roughness, metalness and AO switch tiles at the same places. Normal maps rotate
// their xy back into the surface frame and blend as height slopes.
const HEX_PARS = /* glsl */`
uniform vec4 saltHexA;
vec3 saltHexWeights = vec3( -1.0 );
vec2 saltHexOffset( ivec2 v ) {
  uint h = saltDetailHash( uint( v.x ) ^ saltDetailHash( uint( v.y ) + 0x51ed270bu ) );
  return vec2( float( h & 0xffffu ), float( h >> 16u ) ) / 65535.0;
}
mat2 saltHexRotation( ivec2 v ) {
  float a = ( saltHexOffset( v + ivec2( 17, 5 ) ).x * 2.0 - 1.0 ) * PI * saltHexA.y;
  float c = cos( a ), s = sin( a );
  return mat2( c, s, - s, c );
}
void saltHexGrid( vec2 st, out vec3 w, out ivec2 v1, out ivec2 v2, out ivec2 v3 ) {
  st *= 3.4641016;
  vec2 skew = vec2( st.x - 0.57735027 * st.y, 1.15470054 * st.y );
  vec2 base = floor( skew );
  vec3 f = vec3( fract( skew ), 0.0 );
  f.z = 1.0 - f.x - f.y;
  float s = step( 0.0, - f.z );
  float s2 = 2.0 * s - 1.0;
  w = vec3( - f.z * s2, s - f.y * s2, s - f.x * s2 );
  ivec2 b = ivec2( base ), k = ivec2( int( s ) );
  v1 = b + k;
  v2 = b + ivec2( k.x, 1 - k.y );
  v3 = b + ivec2( 1 - k.x, k.y );
}
vec2 saltHexCentre( ivec2 v ) {
  return vec2( float( v.x ) + 0.5 * float( v.y ), 0.8660254 * float( v.y ) ) / ( 3.4641016 * saltHexA.x );
}
vec4 saltHexFetch( sampler2D tex, vec2 uv, vec2 dx, vec2 dy, ivec2 v, out mat2 r ) {
  r = saltHexRotation( v );
  vec2 c = saltHexCentre( v );
  return textureGrad( tex, r * ( uv - c ) + c + saltHexOffset( v ), r * dx, r * dy );
}
vec3 saltHexBlend( vec3 w, vec4 a, vec4 b, vec4 c, bool colour ) {
  if ( saltHexWeights.x < 0.0 ) {
    vec3 k = pow( max( w, vec3( 0.0 ) ), vec3( saltHexA.w ) );
    if ( colour ) {
      vec3 luma = vec3( dot( a.rgb, vec3( 0.299, 0.587, 0.114 ) ), dot( b.rgb, vec3( 0.299, 0.587, 0.114 ) ), dot( c.rgb, vec3( 0.299, 0.587, 0.114 ) ) );
      k *= mix( vec3( 1.0 ), luma, saltHexA.z );
    }
    saltHexWeights = k / max( k.x + k.y + k.z, 1e-6 );
  }
  return saltHexWeights;
}
vec4 saltHexTexture( sampler2D tex, vec2 uv ) {
  vec2 dx = dFdx( uv ), dy = dFdy( uv );
  vec3 w; ivec2 v1, v2, v3; mat2 r1, r2, r3;
  saltHexGrid( uv * saltHexA.x, w, v1, v2, v3 );
  vec4 a = saltHexFetch( tex, uv, dx, dy, v1, r1 );
  vec4 b = saltHexFetch( tex, uv, dx, dy, v2, r2 );
  vec4 c = saltHexFetch( tex, uv, dx, dy, v3, r3 );
  vec3 k = saltHexBlend( w, a, b, c, true );
  return a * k.x + b * k.y + c * k.z;
}
vec3 saltHexSlope( vec4 t, mat2 r ) {
  #if defined( SALT_HEX_NORMAL_RA )
    // UASTC-RA twin (photoreal core): x in .r, y in .a, z rebuilt.
    vec3 n = vec3( t.r, t.a, 0.0 ) * 2.0 - 1.0;
    n.z = sqrt( saturate( 1.0 - dot( n.xy, n.xy ) ) );
  #else
    vec3 n = t.xyz * 2.0 - 1.0;
    #if defined( USE_PACKED_NORMALMAP )
      n.z = sqrt( saturate( 1.0 - dot( n.xy, n.xy ) ) );
    #endif
  #endif
  return vec3( transpose( r ) * n.xy / max( n.z, 0.1 ), 1.0 );
}
vec4 saltHexNormal( sampler2D tex, vec2 uv ) {
  vec2 dx = dFdx( uv ), dy = dFdy( uv );
  vec3 w; ivec2 v1, v2, v3; mat2 r1, r2, r3;
  saltHexGrid( uv * saltHexA.x, w, v1, v2, v3 );
  vec4 a = saltHexFetch( tex, uv, dx, dy, v1, r1 );
  vec4 b = saltHexFetch( tex, uv, dx, dy, v2, r2 );
  vec4 c = saltHexFetch( tex, uv, dx, dy, v3, r3 );
  vec3 k = saltHexBlend( w, a, b, c, false );
  vec3 n = normalize( saltHexSlope( a, r1 ) * k.x + saltHexSlope( b, r2 ) * k.y + saltHexSlope( c, r3 ) * k.z );
  return vec4( n * 0.5 + 0.5, 1.0 );
}`;

// Inside these chunks texture2D( map, uv ) becomes a hex-tiled fetch. The anchors stay in place for later hooks.
const HEX_ON = '#undef texture2D\n#define texture2D saltHexTexture';
const HEX_NORMAL_ON = '#undef texture2D\n#ifdef USE_NORMALMAP_OBJECTSPACE\n#define texture2D saltHexTexture\n#else\n#define texture2D saltHexNormal\n#endif';
const HEX_OFF = '#undef texture2D\n#define texture2D texture';
const HEX_CHUNKS = ['map_fragment', 'roughnessmap_fragment', 'metalnessmap_fragment', 'aomap_fragment'];

const MAIN = /* glsl */`if ( max( max( max( saltDetailA.x, saltDetailA.y ), max( saltDetailA.z, saltDetailA.w ) ),
    max( max( saltDetailB.x, saltDetailB.y ), max( saltDetailC.x, saltDetailC.y ) ) ) > 0.0 ) {
  vec3 saltWN = inverseTransformDirection( nonPerturbedNormal, viewMatrix );
  vec3 saltTw = saltWN * saltWN;
  saltTw *= saltTw;
  saltTw /= max( saltTw.x + saltTw.y + saltTw.z, 1e-5 );
  vec3 saltP = vSaltDetailPos * saltDetailC.z;
  vec4 saltN = saltDetailNoise( saltP, saltTw );
  float saltUp = saltWN.y;
  // Breakup: large soft variation of tone and gloss that hides texture repetition.
  float saltLow = saltN.r - 0.5;
  diffuseColor.rgb *= 1.0 + saltLow * 0.8 * saltDetailA.z;
  roughnessFactor *= 1.0 + saltLow * 0.5 * saltDetailA.z;
  // Grain: fine speckle in colour and roughness.
  if ( saltDetailA.x > 0.0 ) {
    float saltFine = saltDetailNoise( saltP * 3.67 + 0.37, saltTw ).b - 0.5;
    diffuseColor.rgb *= 1.0 + saltFine * 0.6 * saltDetailA.x;
    roughnessFactor += saltFine * 0.3 * saltDetailA.x;
  }
  // Patina: grime along cellular cracks and in medium blotches; rougher and no longer metallic there.
  if ( saltDetailA.y > 0.0 ) {
    float saltCrack = 1.0 - smoothstep( 0.0, 0.2, saltN.a );
    float saltPat = saltDetailCover( saltN.g * 0.75 + saltCrack * 0.35, saltDetailA.y, 0.25 );
    diffuseColor.rgb = mix( diffuseColor.rgb, saltDetailColor( saltDetailD.x ) * ( 0.8 + 0.2 * ( saltN.b + 1.0 - saltN.g ) ), saltPat );
    roughnessFactor = mix( roughnessFactor, 0.85, saltPat * 0.7 );
    metalnessFactor *= 1.0 - saltPat;
  }
  // Glaze: a clear glossy coat that deepens the colour.
  diffuseColor.rgb *= 1.0 - 0.15 * saltDetailA.w;
  roughnessFactor = mix( roughnessFactor, 0.06, saltDetailA.w );
  // Wetness after the porosity idea in Lagarde's water notes (2013): porous, rough dielectrics darken most.
  float saltFlat = smoothstep( 0.9, 0.98, saltUp );
  float saltField = saltN.r * 0.65 + saltN.g * 0.35;
  float saltPool = saltFlat * saltDetailCover( saltField, saltDetailB.y, 0.05 );
  float saltWet = max( saltDetailB.x, saltFlat * saltDetailCover( saltField, saltDetailB.y * 1.25, 0.12 ) );
  float saltPorous = 1.0 - metalnessFactor;
  diffuseColor.rgb *= 1.0 - saltWet * saltPorous * ( 0.25 + 0.3 * saturate( roughnessFactor ) );
  roughnessFactor = mix( roughnessFactor, 0.18, saltWet * 0.8 );
  // Puddles: flat pools on up-facing ground; with rain, rings run across them.
  if ( saltPool > 0.0 ) {
    diffuseColor.rgb *= 1.0 - saltPool * 0.25 * saltPorous;
    roughnessFactor = mix( roughnessFactor, 0.035, saltPool );
    metalnessFactor = mix( metalnessFactor, 0.0, saltPool );
    vec3 saltWater = nonPerturbedNormal;
    if ( saltDetailB.z > 0.0 ) {
      vec2 saltRain = saltDetailRings( vSaltDetailPos.xz * 3.0, saltDetailB.w, saltDetailB.z )
        + saltDetailRings( vSaltDetailPos.xz * 4.1 + 7.3, saltDetailB.w * 1.13 + 0.5, saltDetailB.z );
      saltWater = normalize( ( viewMatrix * vec4( normalize( vec3( - saltRain.x, 1.0, - saltRain.y ) ), 0.0 ) ).xyz );
    }
    normal = normalize( mix( normal, saltWater, saltPool ) );
  }
  // Moss: on upward and sheltered parts, in patches; not inside puddles.
  if ( saltDetailC.y > 0.0 ) {
    float saltMoss = saltDetailCover( saltN.g * 0.5 + ( 1.0 - saltN.a ) * 0.2 + saturate( saltUp ) * 0.3, saltDetailC.y, 0.15 )
      * smoothstep( -0.3, 0.3, saltUp ) * ( 1.0 - saltPool );
    diffuseColor.rgb = mix( diffuseColor.rgb, saltDetailColor( saltDetailD.y ) * ( 0.75 + 0.5 * saltN.b ), saltMoss );
    roughnessFactor = mix( roughnessFactor, 0.92, saltMoss );
    metalnessFactor = mix( metalnessFactor, 0.0, saltMoss );
    normal = normalize( mix( normal, nonPerturbedNormal, saltMoss * 0.5 ) );
  }
  // Snow: settles on faces that look up, with a noisy edge; smooths the relief below it.
  if ( saltDetailC.x > 0.0 ) {
    float saltSnow = smoothstep( 0.0, 0.12, saltUp + ( saltN.g - 0.5 ) * 0.45 - 1.0 + saltDetailC.x * 1.7 ) * saturate( saltDetailC.x * 8.0 );
    diffuseColor.rgb = mix( diffuseColor.rgb, saltDetailColor( saltDetailD.z ), saltSnow );
    roughnessFactor = mix( roughnessFactor, 0.62, saltSnow );
    metalnessFactor = mix( metalnessFactor, 0.0, saltSnow );
    normal = normalize( mix( normal, nonPerturbedNormal, saltSnow * 0.85 ) );
  }
  roughnessFactor = clamp( roughnessFactor, 0.0, 1.0 );
  metalnessFactor = clamp( metalnessFactor, 0.0, 1.0 );
}`;

// Geometric specular anti-aliasing after Tokuyoshi and Kaplanyan, "Improved Geometric Specular Antialiasing" (I3D 2019)
// as written in Filament's normal filtering (Apache-2.0). It widens the highlight where the shading normal (with its
// normal map) changes quickly across a pixel. Three already does this for the unperturbed normal.
// Variance in saltDetailC.w, threshold in saltDetailD.w.
const SAA_MAIN = /* glsl */`{
  vec3 saltSaaDx = dFdx( normal ), saltSaaDy = dFdy( normal );
  float saltSaaKernel = min( 2.0 * saltDetailC.w * ( dot( saltSaaDx, saltSaaDx ) + dot( saltSaaDy, saltSaaDy ) ), saltDetailD.w );
  // Three's roughness is perceptual; the kernel widens alpha = roughness^2 (Filament normalFiltering).
  float saltSaaAlpha = material.roughness * material.roughness;
  material.roughness = sqrt( sqrt( saturate( saltSaaAlpha * saltSaaAlpha + saltSaaKernel ) ) );
}`;

// ---------------------------------------------------------------------------------------------------------------------

const AMOUNTS = {
  grain: ['saltDetailA', 'x'], patina: ['saltDetailA', 'y'], breakup: ['saltDetailA', 'z'], glaze: ['saltDetailA', 'w'],
  wetness: ['saltDetailB', 'x'], puddles: ['saltDetailB', 'y'], rainRipples: ['saltDetailB', 'z'],
  snow: ['saltDetailC', 'x'], moss: ['saltDetailC', 'y']
};
const COLORS = { patinaColor: 'x', mossColor: 'y', snowColor: 'z' }; // packed into saltDetailD
const packColor = value => new Color(value).getHex(); // sRGB bytes 0xRRGGBB
const HANDLES = new WeakMap(); // material -> live handle
const clamp01 = v => Math.min(Math.max(Number(v) || 0, 0), 1);
const TIME_WRAP = 3600;
const OPTIONS = new Set([...Object.keys(AMOUNTS), ...Object.keys(COLORS), 'scale', 'hexTile', 'specularAA', 'rig', 'clock']);

// The uniform slot of saltDetailB: w is the ring time, offset (moved by update) plus the clock's time when there is
// one. Three reads value once per draw of a program that uses it, so a clock costs nothing when the detail is unused.
function clocked(vector, clock) {
  return {
    offset: 0,
    get value() {
      vector.w = clock ? (clock.time + this.offset) % TIME_WRAP : this.offset;
      return vector;
    }
  };
}

/**
 * Add surface detail to a MeshStandardMaterial or MeshPhysicalMaterial.
 * Amounts 0..1: grain, patina, breakup, glaze, wetness, puddles, rainRipples, snow, moss. scale = noise tiles per world
 * unit (default 0.25: one tile per 4 m). hexTile (true or { scale, rotation, contrast, sharpness }) hex-tiles the
 * material's own map, normalMap, roughnessMap, metalnessMap and aoMap. specularAA (default true) widens highlights
 * where the normal map would sparkle. Rain rings run on update(dt), or on their own with clock (any object with a
 * numeric time in seconds, such as a WorldClock) or rig (uses rig.clock). Returns a live handle; its setters only change
 * uniforms. Calling it again on the same material replaces the earlier detail.
 */
export function surfaceDetail(material, options = {}) {
  if (!material?.isMeshStandardMaterial) throw TypeError('surfaceDetail expects a MeshStandardMaterial or MeshPhysicalMaterial');
  options ??= {};
  for (const key of Object.keys(options)) if (!OPTIONS.has(key)) throw TypeError(`surfaceDetail: unknown option "${key}"`);
  const clock = options.clock ?? options.rig?.clock ?? null;
  if (clock !== null && typeof clock?.time !== 'number') throw TypeError('surfaceDetail: clock needs a numeric time in seconds');
  HANDLES.get(material)?.dispose();
  const {
    scale = 0.25, hexTile = false, specularAA = true,
    patinaColor = 0x3d3a30, mossColor = 0x3f5a1e, snowColor = 0xf2f5fa
  } = options;
  const hex = hexTile ? { scale: 1, rotation: 1, contrast: 0.6, sharpness: 7, ...(typeof hexTile === 'object' ? hexTile : {}) } : null;
  const saa = specularAA ? { variance: 0.15, threshold: 0.2, ...(typeof specularAA === 'object' ? specularAA : {}) } : null;
  const u = {
    [NOISE_UNIFORM]: sharedNoiseUniform(),
    saltDetailA: { value: new Vector4(0, 0, 0, 0) },
    saltDetailB: clocked(new Vector4(0, 0, 0, 0), clock),
    saltDetailC: { value: new Vector4(0, 0, Math.max(Number(scale) || 0, 1e-4), saa ? Math.max(Number(saa.variance) || 0, 0) : 0) },
    saltDetailD: { value: new Vector4(packColor(patinaColor), packColor(mossColor), packColor(snowColor), saa ? Math.max(Number(saa.threshold) || 0, 0) : 0) }
  };
  if (hex) u.saltHexA = { value: new Vector4(Math.max(Number(hex.scale) || 0, 1e-3), clamp01(hex.rotation), clamp01(hex.contrast), Math.max(Number(hex.sharpness) || 0, 1)) };
  const setAmount = (name, value) => {
    const [uniform, axis] = AMOUNTS[name];
    u[uniform].value[axis] = clamp01(value);
  };
  for (const name of Object.keys(AMOUNTS)) if (options[name] !== undefined) setAmount(name, options[name]);

  const id = `salt-detail-v1${hex ? '-hex' : ''}${saa ? '-saa' : ''}`;
  // Claim before the hook: a refused claim installs nothing, a failed hook gives the claim back.
  const restoreUnits = snapshotUnits(material, NOISE_KEY);
  claimUnits(material, 1, NOISE_KEY);
  let hook;
  try {
    hook = hookMaterial(material, id, patch => {
      patch.uniforms(u)
        .vertex('common', 'varying vec3 vSaltDetailPos;')
        .vertex('worldpos_vertex', VERTEX)
        .fragment('common', PARS + (hex ? HEX_PARS : ''))
        .fragment('normal_fragment_maps', (hex ? `${HEX_OFF}\n` : '') + MAIN);
      if (hex) {
        for (const chunk of HEX_CHUNKS) patch.fragment(chunk, HEX_ON, 'before').fragment(chunk, HEX_OFF);
        patch.fragment('normal_fragment_maps', HEX_NORMAL_ON, 'before');
      }
      if (saa) patch.fragment('lights_physical_fragment', SAA_MAIN);
    });
  } catch (error) { restoreUnits(); throw error; }
  let disposed = false;

  const handle = {
    material,
    id,
    uniforms: u,
    get active() { return !disposed && hook.active; },
    setWetness(value) { setAmount('wetness', value); return handle; },
    setPuddles(value) { setAmount('puddles', value); return handle; },
    setRainRipples(value) { setAmount('rainRipples', value); return handle; },
    setSnow(value) { setAmount('snow', value); return handle; },
    setMoss(value) { setAmount('moss', value); return handle; },
    /** Change any amount, scale or colour live. hexTile and specularAA are fixed at creation. */
    set(values = {}) {
      for (const name of Object.keys(AMOUNTS)) if (values[name] !== undefined) setAmount(name, values[name]);
      for (const [name, axis] of Object.entries(COLORS)) if (values[name] !== undefined) u.saltDetailD.value[axis] = packColor(values[name]);
      if (values.scale !== undefined) u.saltDetailC.value.z = Math.max(Number(values.scale) || 0, 1e-4);
      return handle;
    },
    /** Advance the rain rings. Call once per frame with the frame time in seconds while rainRipples > 0. */
    update(dt) {
      u.saltDetailB.offset = (u.saltDetailB.offset + (Number(dt) || 0)) % TIME_WRAP;
      return handle;
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      if (HANDLES.get(material) === handle) HANDLES.delete(material);
      removeTextureUnits(material, NOISE_KEY);
      hook.remove();
    }
  };
  HANDLES.set(material, handle);
  return handle;
}

// ---------------------------------------------------------------------------------------------------------------------
// Weather grafts (Salt 2.0 Stage 3B): the rain film (rain.js applyRainFilm) and the snow graft below. Both are
// procedural (integer hash and value noise), so they add 0 texture units, with or without saltNoise on the material.
// Both belong to the surfaceDetail slot of the canonical hook order
//   world-mask -> surfaceDetail -> tracks -> lightMaterials -> salt-skin -> photoreal core
// and their ids start with "salt-detail-". Their surface code goes right before clearcoat_normal_fragment_begin,
// where a "before" insert keeps registration order. So it runs after every hook that writes at map_fragment,
// roughnessmap_fragment, metalnessmap_fragment or normal_fragment_maps (surface detail, tracks, an ARM or photoreal
// core hook), whatever order they were registered in, and before lights_physical_fragment. Registering a graft after
// the photoreal core hook therefore still composes: the graft sees the final albedo, roughness, metalness and normal.

/** Shared vertex declaration of the world position varying of the weather grafts. Guarded. */
export const WEATHER_VERTEX_PARS = '#ifndef SALT_WEATHER_V\n#define SALT_WEATHER_V\nvarying vec3 vSaltWeatherPos;\n#endif\n';

/** Shared vertex code (after worldpos_vertex) that writes vSaltWeatherPos once per shader. */
export const WEATHER_VERTEX = /* glsl */`#ifndef SALT_WEATHER_SET
#define SALT_WEATHER_SET
{
  vec4 saltWeatherP = vec4( transformed, 1.0 );
  #ifdef USE_BATCHING
    saltWeatherP = batchingMatrix * saltWeatherP;
  #endif
  #ifdef USE_INSTANCING
    saltWeatherP = instanceMatrix * saltWeatherP;
  #endif
  vSaltWeatherPos = ( modelMatrix * saltWeatherP ).xyz;
}
#endif`;

/**
 * Shared fragment GLSL of the weather grafts (guarded): the world position varying, a lowbias32 integer hash
 * (Chris Wellons, public domain) and a two-octave value noise in [0, 1]. No sampler.
 */
export const WEATHER_GLSL = /* glsl */`#ifndef SALT_WEATHER
#define SALT_WEATHER
varying vec3 vSaltWeatherPos;
uint saltWeatherHash( uint x ) {
  x ^= x >> 16; x *= 0x7feb352du; x ^= x >> 15; x *= 0x846ca68bu; x ^= x >> 16;
  return x;
}
vec4 saltWeatherRandom( vec2 cell ) {
  uvec2 c = uvec2( ivec2( floor( cell ) ) & ivec2( 0xffff ) );
  uint h = saltWeatherHash( c.x ^ saltWeatherHash( c.y + 0x9e3779b9u ) );
  uint k = saltWeatherHash( h + 0x632be5abu );
  return vec4( float( h & 0xffffu ), float( h >> 16u ), float( k & 0xffffu ), float( k >> 16u ) ) / 65535.0;
}
vec4 saltWeatherRandom3( vec3 cell ) {
  uvec3 c = uvec3( ivec3( floor( cell ) ) & ivec3( 0xffff ) );
  uint h = saltWeatherHash( c.x ^ saltWeatherHash( c.y + 0x9e3779b9u ^ saltWeatherHash( c.z + 0x51ed270bu ) ) );
  uint k = saltWeatherHash( h + 0x632be5abu );
  return vec4( float( h & 0xffffu ), float( h >> 16u ), float( k & 0xffffu ), float( k >> 16u ) ) / 65535.0;
}
float saltWeatherNoise( vec2 p ) {
  vec2 i = floor( p ), f = fract( p );
  vec2 s = f * f * ( 3.0 - 2.0 * f );
  float a = saltWeatherRandom( i ).x, b = saltWeatherRandom( i + vec2( 1.0, 0.0 ) ).x;
  float c = saltWeatherRandom( i + vec2( 0.0, 1.0 ) ).x, d = saltWeatherRandom( i + vec2( 1.0, 1.0 ) ).x;
  return mix( mix( a, b, s.x ), mix( c, d, s.x ), s.y );
}
float saltWeatherField( vec2 p ) {
  return saltWeatherNoise( p ) * 0.65 + saltWeatherNoise( p * 2.71 + 5.3 ) * 0.35;
}
#endif
`;

/**
 * Insert the shared weather GLSL into a hook patch once per shader: the varying declarations, the vertex write and the
 * fragment helpers. A second weather graft on the same material finds them and adds nothing.
 */
export function weatherShared(patch) {
  if (!patch.has('vertex', '#define SALT_WEATHER_V')) patch.vertex('common', WEATHER_VERTEX_PARS);
  if (!patch.has('vertex', '#define SALT_WEATHER_SET')) patch.vertex('worldpos_vertex', WEATHER_VERTEX);
  if (!patch.has('fragment', '#define SALT_WEATHER\n')) patch.fragment('common', WEATHER_GLSL);
  return patch;
}

/** Hook id of the snow graft (surfaceDetail family). */
export const SNOW_ID = 'salt-detail-snow-v1';

const SNOW_DIRECT_ARGS = 'const in IncidentLight directLight, const in vec3 geometryPosition, const in vec3 geometryNormal, ' +
  'const in vec3 geometryViewDir, const in vec3 geometryClearcoatNormal, const in PhysicalMaterial material, inout ReflectedLight reflectedLight';
const SNOW_DIRECT_CALL = 'directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight';

/**
 * GLSL of the snow graft: uniforms, the CPU-mirrored cover function (snowCover), the dual-scale glint and an
 * RE_Direct wrapper that adds wrapped forward scatter and view-dependent sparkle on snow. Goes after
 * lights_physical_pars_fragment. Uniform vectors: saltSnowA (amount, coverage, breakup, sparkle), saltSnowB
 * (scatter, noise scale per metre, roughness, sparkle cell size in metres), saltSnowColor (linear).
 */
export const SNOW_GLSL = /* glsl */`
uniform vec4 saltSnowA;
uniform vec4 saltSnowB;
uniform vec3 saltSnowColor;
float saltSnowMask = 0.0;
float saltSnowCover( float up, float noise ) {
  return smoothstep( 0.0, 0.12, up - 1.0 + saltSnowA.y * 0.95 + ( noise - 0.5 ) * saltSnowA.z ) * saltSnowA.x;
}
// Length-guarded normalize: a zero vector gives 0, never NaN.
vec3 saltSnowUnit( vec3 v ) { return v * inversesqrt( max( dot( v, v ), 1e-8 ) ); }
float saltSnowGlint( vec3 p, vec3 n, vec3 h ) {
  vec4 r = saltWeatherRandom3( p );
  if ( r.w > 0.25 ) return 0.0;
  // The facet tilt is drawn in world space and turned into view space, so the sparkle stays on the snow when
  // the camera turns. Its length is at most 0.55 * sqrt( 3 ) < 1, so n plus the tilt never cancels.
  vec3 facet = saltSnowUnit( n + mat3( viewMatrix ) * ( r.xyz * 2.0 - 1.0 ) * 0.55 );
  return smoothstep( 0.9985, 0.9998, dot( facet, h ) );
}
// Light visibility of the extra terms (Stage 4B, U-S4-06). When the VisBuffer or the sun-shadow bind sits inside
// this wrapper (hooked later, the pipeline order) its factor is read from its globals; when it sits outside, the
// light already arrives attenuated and this returns 1. The same rule as actor-shading.js and foliage-light.js.
float saltSnowLightVis( vec3 dir ) {
  float v = 1.0;
#ifdef SALT_VIS
  if ( dot( dir, saltVisSunView ) > 0.99996 ) v *= saltVis.g;
#endif
#ifdef SALT_SUN_BOUND
  if ( dot( dir, saltSunBoundDir ) > 0.99996 ) v *= saltSunBound;
#endif
  return v;
}
void saltSnowDirect( ${SNOW_DIRECT_ARGS} ) {
  RE_Direct( ${SNOW_DIRECT_CALL} );
  if ( saltSnowMask > 0.0 ) {
    float vis = saltSnowLightVis( directLight.direction );
    float nl = dot( geometryNormal, directLight.direction );
    // Wrapped diffuse (w = 0.5) above plain Lambert, plus a forward lobe toward the viewer.
    float wrap = max( saturate( ( nl + 0.5 ) / 1.5 ) - saturate( nl ), 0.0 );
    float forward = pow( saturate( dot( - geometryViewDir, directLight.direction ) ), 6.0 ) * 0.35;
    reflectedLight.directDiffuse += directLight.color * saltSnowColor * RECIPROCAL_PI * ( saltSnowMask * saltSnowB.x * ( wrap + forward ) * vis );
    if ( saltSnowA.w > 0.0 && nl > 0.0 && vis > 0.0 ) {
      vec3 h = saltSnowUnit( directLight.direction + geometryViewDir );
      vec3 p = vSaltWeatherPos / max( saltSnowB.w, 1e-4 );
      float glint = saltSnowGlint( p, geometryNormal, h ) + 0.6 * saltSnowGlint( p * 0.27 + 11.0, geometryNormal, h );
      reflectedLight.directSpecular += directLight.color * ( nl * glint * saltSnowA.w * saltSnowMask * 4.0 * vis );
    }
  }
}
#undef RE_Direct
#define RE_Direct saltSnowDirect
`;

const SNOW_MAIN = /* glsl */`if ( saltSnowA.x > 0.0 ) {
  vec3 saltSnowWN = inverseTransformDirection( nonPerturbedNormal, viewMatrix );
  saltSnowMask = saltSnowCover( saltSnowWN.y, saltWeatherField( vSaltWeatherPos.xz * saltSnowB.y ) );
  diffuseColor.rgb = mix( diffuseColor.rgb, saltSnowColor, saltSnowMask );
  roughnessFactor = mix( roughnessFactor, saltSnowB.z, saltSnowMask );
  metalnessFactor = mix( metalnessFactor, 0.0, saltSnowMask );
  normal = saltSnowUnit( mix( normal, nonPerturbedNormal, saltSnowMask * 0.85 ) );
}`;

const smooth01 = (a, b, x) => { const t = Math.min(Math.max((x - a) / (b - a), 0), 1); return t * t * (3 - 2 * t); };

/**
 * CPU mirror of the snow cover in the shader: up is the world normal's y, noise the value noise in [0, 1].
 * Returns the snow mask in [0, amount].
 */
export function snowCover(up, noise, { amount = 1, coverage = 0.6, breakup = 0.45 } = {}) {
  return smooth01(0, 0.12, up - 1 + clamp01(coverage) * 0.95 + (noise - 0.5) * clamp01(breakup)) * clamp01(amount);
}

const SNOW_HANDLES = new WeakMap();
const SNOW_OPTIONS = new Set(['amount', 'coverage', 'breakup', 'sparkle', 'scatter', 'scale', 'roughness', 'sparkleSize', 'color']);

/**
 * Snow graft on a MeshStandardMaterial or MeshPhysicalMaterial: world-up accumulation broken up by value noise,
 * cold blue-white albedo and roughness, wrapped forward scatter and a dual-scale view-dependent sparkle on direct
 * light. 0 texture units, 2 uniform vectors plus one colour. Live handle; setters only write uniforms.
 * Calling it again on the same material replaces the earlier graft. Throws on unknown options.
 */
export function applySnowGraft(material, options = {}) {
  if (!material?.isMeshStandardMaterial) throw TypeError('applySnowGraft expects a MeshStandardMaterial or MeshPhysicalMaterial');
  options ??= {};
  for (const key of Object.keys(options)) if (!SNOW_OPTIONS.has(key)) throw TypeError(`applySnowGraft: unknown option "${key}"`);
  SNOW_HANDLES.get(material)?.dispose();
  const u = {
    saltSnowA: { value: new Vector4(1, 0.6, 0.45, 0.5) },
    saltSnowB: { value: new Vector4(0.5, 0.4, 0.62, 0.006) },
    saltSnowColor: { value: new Color(0xeef3fb) }
  };
  let disposed = false;
  const hook = hookMaterial(material, SNOW_ID, patch => {
    weatherShared(patch.uniforms(u))
      .fragment('lights_physical_pars_fragment', SNOW_GLSL)
      .fragment('clearcoat_normal_fragment_begin', SNOW_MAIN, 'before');
  });
  const handle = {
    material,
    id: SNOW_ID,
    uniforms: u,
    get active() { return !disposed && hook.active; },
    /** Change amounts (0..1: amount, coverage, breakup, sparkle, scatter), scale, roughness, sparkleSize or color. */
    set(values = {}) {
      const a = u.saltSnowA.value, b = u.saltSnowB.value;
      if (values.amount !== undefined) a.x = clamp01(values.amount);
      if (values.coverage !== undefined) a.y = clamp01(values.coverage);
      if (values.breakup !== undefined) a.z = clamp01(values.breakup);
      if (values.sparkle !== undefined) a.w = clamp01(values.sparkle);
      if (values.scatter !== undefined) b.x = clamp01(values.scatter);
      if (values.scale !== undefined) b.y = Math.max(Number(values.scale) || 0, 1e-4);
      if (values.roughness !== undefined) b.z = clamp01(values.roughness);
      if (values.sparkleSize !== undefined) b.w = Math.max(Number(values.sparkleSize) || 0, 1e-4);
      if (values.color !== undefined) u.saltSnowColor.value.set(values.color);
      return handle;
    },
    /** Snow is static; present for the same handle shape as the rain film. */
    update() { return handle; },
    dispose() {
      if (disposed) return;
      disposed = true;
      if (SNOW_HANDLES.get(material) === handle) SNOW_HANDLES.delete(material);
      hook.remove();
    }
  };
  handle.set(options);
  SNOW_HANDLES.set(material, handle);
  return handle;
}
