import type { Color, ColorRepresentation, DataTexture, IUniform, MeshStandardMaterial, Vector4 } from 'three';

/** GLSL declaration of the shared noise sampler `saltNoise`, guarded so several hooks may include it. */
export const NOISE_GLSL: string;

/**
 * Where the shared noise holds Lighting's default noise lattice (lighting.js noiseMap(128, 421)): channel B, tiled
 * 2 x 2. textureLod( saltNoise, uv * uvScale, 0.0 ).b equals textureLod( lightingNoise, uv, 0.0 ).r, so a cloud or
 * dither shader can share the saltNoise unit with no extra tap.
 */
export const SHARED_NOISE_CLOUD: {
  readonly channel: 'b';
  readonly uvScale: 0.5;
  readonly size: 128;
  readonly seed: 421;
};

/**
 * Build a new tileable 256 x 256 RGBA8 noise texture (mipmapped, repeat wrapping, linear data).
 * R and G hold coarse and medium noise with an even value spread; B holds fine white noise, Lighting's noise lattice
 * of cloudSeed (default 421) tiled 2 x 2; A holds cellular edge distance (0 on cracks).
 * Deterministic for its seeds. Most code wants the cached sharedNoise() instead.
 */
export function createNoiseTexture(seed?: number, cloudSeed?: number): DataTexture;

/** The one shared Salt noise texture, built on first use. */
export function sharedNoise(): DataTexture;

/**
 * The uniform object { value: sharedNoise() } every hook passes as `saltNoise`. Hooks that share this one object may
 * declare the sampler together on one material. Record it with the texture unit key "shared:saltNoise".
 */
export function sharedNoiseUniform(): IUniform<DataTexture>;

/** Hex-tiling of the material's own maps, after Mikkelsen (JCGT 2022). */
export interface HexTileOptions {
  /** Tiles per texture repeat. Default 1. */
  scale?: number;
  /** Random rotation per tile, 0..1 of a half turn. Default 1. */
  rotation?: number;
  /** How much the brighter sample wins in the blend, 0..1. Default 0.6. */
  contrast?: number;
  /** Sharpness of the blend between tiles. Default 7. */
  sharpness?: number;
}

/** Geometric specular anti-aliasing after Tokuyoshi and Kaplanyan (I3D 2019), as in Filament. */
export interface SpecularAAOptions {
  /** Screen-space variance of the normal. Default 0.15. */
  variance?: number;
  /** Largest roughness added. Default 0.2. */
  threshold?: number;
}

/** Amounts 0..1 that the live handle can change. */
export interface SurfaceDetailAmounts {
  /** Fine speckle in colour and roughness. */
  grain?: number;
  /** Grime along cellular cracks and in blotches. */
  patina?: number;
  /** Large soft variation of tone and gloss that hides repetition. */
  breakup?: number;
  /** Clear glossy coat that deepens the colour. */
  glaze?: number;
  /** Overall wetness: darker porous surfaces, lower roughness. */
  wetness?: number;
  /** Share of flat up-facing ground covered by puddles. */
  puddles?: number;
  /** Rain rings on the puddles. */
  rainRipples?: number;
  /** Snow on faces that look up. */
  snow?: number;
  /** Moss on upward and sheltered parts. */
  moss?: number;
}

export interface SurfaceDetailValues extends SurfaceDetailAmounts {
  /** Noise tiles per world unit. Default 0.25 (one tile per 4 units). */
  scale?: number;
  patinaColor?: ColorRepresentation;
  mossColor?: ColorRepresentation;
  snowColor?: ColorRepresentation;
}

export interface SurfaceDetailOptions extends SurfaceDetailValues {
  /** Hex-tile map, normalMap, roughnessMap, metalnessMap and aoMap of the material. Default false. */
  hexTile?: boolean | HexTileOptions;
  /** Widen highlights where the normal map would sparkle. Default true. */
  specularAA?: boolean | SpecularAAOptions;
  /** Rain rings follow this clock (any object with a numeric time in seconds, such as a WorldClock). */
  clock?: { readonly time: number } | null;
  /** Rain rings follow rig.clock. */
  rig?: { readonly clock?: { readonly time: number } } | null;
}

export interface SurfaceDetailHandle {
  readonly material: MeshStandardMaterial;
  /** Hook id; it names the variant (hex-tiling, specular AA). */
  readonly id: string;
  readonly uniforms: Record<string, IUniform>;
  readonly active: boolean;
  setWetness(amount: number): this;
  setPuddles(amount: number): this;
  setRainRipples(amount: number): this;
  setSnow(amount: number): this;
  setMoss(amount: number): this;
  /** Change any amount, scale or colour live. hexTile and specularAA are fixed at creation. */
  set(values: SurfaceDetailValues): this;
  /** Advance the rain rings by dt seconds (added to the clock time when there is a clock). */
  update(dt: number): this;
  /** Remove the hook and its texture unit record. Safe to call twice. */
  dispose(): void;
}

/**
 * Add surface detail to a MeshStandardMaterial or MeshPhysicalMaterial: grain, patina, breakup, glaze, wetness,
 * puddles with rain rings, snow and moss from one shared noise texture (one texture unit), plus optional hex-tiling and
 * specular anti-aliasing. Every amount is a uniform, so the setters never build a new program.
 * Calling it again on the same material replaces the earlier detail. Throws on unknown options.
 */
export function surfaceDetail(material: MeshStandardMaterial, options?: SurfaceDetailOptions): SurfaceDetailHandle;

// Weather grafts (Salt 2.0 Stage 3B). Procedural: 0 texture units with or without saltNoise. Both sit in the
// surfaceDetail slot of the canonical hook order (world-mask -> surfaceDetail -> tracks -> lightMaterials -> salt-skin
// -> photoreal core) and insert their surface code right before clearcoat_normal_fragment_begin, so they see the final
// albedo, roughness, metalness and normal of every earlier chunk hook, also when registered after the photoreal core.

/** Vertex declaration of the shared world position varying vSaltWeatherPos. Guarded. */
export const WEATHER_VERTEX_PARS: string;
/** Vertex code (after worldpos_vertex) that writes vSaltWeatherPos once per shader. Guarded. */
export const WEATHER_VERTEX: string;
/** Fragment helpers of the weather grafts: varying, integer hash and value noise. Guarded. */
export const WEATHER_GLSL: string;

/** Insert the shared weather GLSL into a hook patch once per shader (see hookMaterial). Returns the patch. */
export function weatherShared<P extends import('./material-hooks.js').ShaderPatch>(patch: P): P;

/** Hook id of the snow graft. */
export const SNOW_ID: 'salt-detail-snow-v1';
/** Snow GLSL: uniforms saltSnowA, saltSnowB, saltSnowColor, cover, glint and an RE_Direct wrapper. */
export const SNOW_GLSL: string;

export interface SnowValues {
  /** Strength of the snow, 0..1. Default 1. */
  amount?: number;
  /** How far down the slopes it reaches, 0..1. Default 0.6. */
  coverage?: number;
  /** Noise breakup of the edge, 0..1. Default 0.45. */
  breakup?: number;
  /** View-dependent sparkle under direct light, 0..1. Default 0.5. */
  sparkle?: number;
  /** Wrapped forward scatter, 0..1. Default 0.5. */
  scatter?: number;
  /** Breakup noise per metre. Default 0.4. */
  scale?: number;
  /** Roughness of snow, 0..1. Default 0.62. */
  roughness?: number;
  /** Cell size of the fine sparkle in metres (the coarse scale is 3.7 times larger). Default 0.006. */
  sparkleSize?: number;
  /** Albedo. Default 0xeef3fb, a cold blue-white. */
  color?: ColorRepresentation;
}

export interface SnowHandle {
  readonly material: MeshStandardMaterial;
  readonly id: 'salt-detail-snow-v1';
  readonly uniforms: { saltSnowA: IUniform<Vector4>; saltSnowB: IUniform<Vector4>; saltSnowColor: IUniform<Color> };
  readonly active: boolean;
  /** Change values live; only uniforms change. */
  set(values: SnowValues): this;
  /** Snow is static; present for the same handle shape as the rain film. */
  update(time?: number): this;
  /** Remove the hook. Safe to call twice. */
  dispose(): void;
}

/**
 * Snow graft: world-up accumulation with noise breakup, cold blue-white albedo and roughness, wrapped forward scatter
 * and a dual-scale view-dependent sparkle. 0 texture units. Calling it again on the same material replaces the
 * earlier graft. Throws on unknown options.
 */
export function applySnowGraft(material: MeshStandardMaterial, options?: SnowValues): SnowHandle;

/** CPU mirror of the shader's snow cover: up is the world normal y, noise in [0, 1]. Returns 0..amount. */
export function snowCover(up: number, noise: number, options?: { amount?: number; coverage?: number; breakup?: number }): number;

export {};
