import type {BufferGeometry, ColorRepresentation, Group, Mesh, PlaneGeometry, Points, ShaderMaterial,
             Vector3, Vector3Like, WebGLRenderer} from 'three';

export interface StarfieldOptions {
  /** Number of points on the full sphere, 0 to 250,000. Default 47,000. */
  count?: number;
  seed?: number;
  /** Intensity of the surrounding band. Zero hides the band. */
  dust?: number;
}

/** Directional background for a perspective camera. Rotate group to orient it. */
export class Starfield {
  constructor(options?: StarfieldOptions);
  readonly group: Group;
  readonly sky: Mesh<PlaneGeometry, ShaderMaterial>;
  readonly stars: Points<BufferGeometry, ShaderMaterial>;
  /** Packed star attributes plus noise texture, excludes backend overhead. */
  readonly bytes: number;
  dust: number;
  dispose(): void;
}

export interface PlanetOptions {
  /** World units, defaults to 1. */
  radius?: number;
  /** Even atlas width from 256 to 4096. Height is half the width. */
  mapSize?: number;
  seed?: number;
  /** World-space direction toward the light. Must be nonzero. */
  sun?: Vector3Like;
  /** Effect strengths in [0,1]. */
  clouds?: number;
  atmosphere?: number;
  lights?: number;
  sea?: ColorRepresentation;
  rock?: ColorRepresentation;
  ice?: ColorRepresentation;
}

/** Orbital background body for a perspective camera outside the sphere. */
export class Planet {
  constructor(options?: PlanetOptions);
  readonly mesh: Mesh<PlaneGeometry, ShaderMaterial>;
  readonly radius: number;
  readonly seed: number;
  readonly sun: Vector3;
  /** RGBA8 atlas including its mip chain, plus the 3D detail field. */
  readonly bytes: number;
  clouds: number;
  atmosphere: number;
  lights: number;
  /** Longitudinal cloud offset in radians, wrapped once per turn. */
  wind: number;
  /** Call before rendering, including after context restore. True on a new bake. */
  prepare(renderer: WebGLRenderer): boolean;
  dispose(): void;
}
