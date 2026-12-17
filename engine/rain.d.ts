import type {
  Color, ColorRepresentation, InstancedBufferGeometry, IUniform, Mesh,
  ShaderMaterial, Vector2, Vector3, Vector4, Texture
} from 'three';

/** Return contact height, tracing from the floor footprint along the tilted trajectory. */
export type RainGround = (x: number, z: number, tiltX: number, tiltZ: number) => number;
export interface RainImpacts {
  readonly cell: number;
  impact(x: number, z: number, radius: number, strength: number): boolean;
}
export interface RainOptions {
  count?: number;
  min?: readonly [x: number, z: number];
  max?: readonly [x: number, z: number];
  bottom?: number;
  height?: number;
  period?: number;
  tilt?: readonly [x: number, z: number];
  seed?: number;
  color?: ColorRepresentation;
  halfLength?: number;
  /** Multiply the radius and opacity of impacts above the base plane by 0 to 1. Default 1. */
  soilSplash?: number;
  ground?: RainGround | null;
  /** Reuses optional point and cone uniforms in the vertex shader. */
  lights?: import('./local-lights.js').LocalLights | null;
  /** Red channel, intensity across the rain rectangle in XZ order. */
  field?: Texture | null;
  /** Decode height as G squared times this range in metres. Requires field. */
  depthScale?: number;
  /** False for static contacts such as leaves or roof tiles, true for the water bed. */
  onTerrain?: ((x:number,z:number,contactY:number)=>boolean) | null;
  /** Initial time freeze in [0,1]. Default 0. See {@link Rain.freeze}. */
  freeze?: number;
}
export class Rain {
  constructor(options?: RainOptions);
  readonly count: number;
  readonly field: Texture | null;
  readonly depthScale: number;
  readonly onTerrain: RainOptions['onTerrain'];
  readonly seeds: Uint16Array;
  seed: number;
  readonly rect: Vector4;
  readonly bottom: number;
  readonly height: number;
  period: number;
  readonly phase: number;
  readonly tint: Color;
  readonly tilt: Vector2;
  readonly impacts: number;
  readonly mesh: Mesh<InstancedBufferGeometry, ShaderMaterial>;
  readonly uniforms: {
    rainInfo: IUniform<Vector4>;
    rainTint: IUniform<Color>;
    rainRect: IUniform<Vector4>;
    rainPhase: IUniform<Vector3>;
    rainTilt: IUniform<Vector2>;
    rainFreeze: IUniform<number>;
  };
  /**
   * Time freeze in [0,1], clamped; non-finite values throw. Streaks shorten
   * along their fall axis into camera-facing lens beads (clear body, Fresnel
   * rim, broad sky highlight, bright lower caustic glint above 1 for bloom),
   * and the fall slows by the same factor, so 1 suspends every drop, splash
   * and ring even while the clock runs. A paused clock (dt 0) also holds them.
   * RunoffWakes does not read freeze yet: keep freeze at 0 on a volume it drives.
   */
  freeze: number;
  /** Recompute contacts when tilt or shelter geometry changes. */
  bind(ground?: RainGround | null): this;
  /** Supply elapsed seconds, intensity in [0,1] and drawing buffer height in pixels.
   * The fall advances by dt * (1 - freeze).
   * Returns the number of floor impacts accepted by the optional wave field. */
  update(dt: number, intensity: number, waves?: RainImpacts | null, pixels?: number, levelAt?: ((x:number,z:number)=>number) | null): number;
  dispose(): void;
}

/** Hook id of the rain film graft (surfaceDetail family of the canonical hook order). */
export const RAIN_FILM_ID: 'salt-detail-rainfilm-v1';
/** Rain film GLSL (uniforms saltRainFilmA and saltRainFilmB, gates, rings, streaks). Needs WEATHER_GLSL before it. */
export const RAIN_FILM_GLSL: string;

export interface RainFilmValues {
  /** Film on every face, 0..1. Default 0.6. */
  wetness?: number;
  /** Share of flat up-facing ground under puddles, 0..1. Default 0.3. */
  puddles?: number;
  /** Rain rings on faces with world normal y above 0.6, 0..1. Default 0.5. */
  rings?: number;
  /** Runoff streaks on faces with |world normal y| below 0.5, 0..1. Default 0.5. */
  streaks?: number;
  /** How much porous dielectrics darken, 0..1. Default 1. */
  porosity?: number;
  /** Clock in seconds (as update). */
  time?: number;
  /** Puddle noise per metre. Default 0.35. */
  scale?: number;
  /** Roughness inside a puddle, 0..1. Default 0.06. */
  puddleRoughness?: number;
}

export interface RainFilmHandle {
  readonly material: import('three').MeshStandardMaterial;
  readonly id: 'salt-detail-rainfilm-v1';
  readonly uniforms: { saltRainFilmA: IUniform<Vector4>; saltRainFilmB: IUniform<Vector4> };
  readonly active: boolean;
  /** Change values live; only uniforms change. */
  set(values: RainFilmValues): this;
  /** Set the ring and streak clock to the absolute time in seconds (wrapped every hour). Allocation free. */
  update(time: number): this;
  /** Remove the hook. Safe to call twice. */
  dispose(): void;
}

/**
 * Rain film graft on a MeshStandardMaterial or MeshPhysicalMaterial: porosity darkening, puddles with roughness toward
 * 0.06, animated rain rings and runoff streaks. 0 texture units (procedural). Its surface code runs right before
 * clearcoat_normal_fragment_begin, after every chunk hook (surface detail, tracks, photoreal core), in any
 * registration order. Calling it again on the same material replaces the earlier film. Throws on unknown options.
 */
export function applyRainFilm(material: import('three').MeshStandardMaterial, options?: RainFilmValues): RainFilmHandle;

export interface RainFilmSample {
  pool: number; water: number; albedo: number; roughness: number; metalness: number; ring: number; streak: number;
}
/** CPU mirror of the rain film's per-pixel factors (up = world normal y, field = puddle noise 0..1). */
export function rainFilmSurface(values?: RainFilmValues, surface?: { up?: number; field?: number; albedo?: number; roughness?: number; metalness?: number }): RainFilmSample;
