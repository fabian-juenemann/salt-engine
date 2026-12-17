import type { IUniform, Material, Mesh, Object3D, Texture, Vector2, Vector3Like, Vector4, WebGLRenderer } from 'three';

export type TrackFollow = Object3D | Vector3Like | readonly [number, number] | (() => { x: number; z: number } | null) | null;

export interface TrackFieldOptions {
  /** Side of the square area in metres. Default 24. */
  size?: number;
  /** Texels per side, 16 to 4096. Default 512. */
  resolution?: number;
  /**
   * What the buffer follows: an object, a point, [x, z] or a function. Default null (fixed at center).
   * It is read first by the first stamp() or update(), never by makeTrackField(), so a function may refer to
   * objects that do not exist yet. Only its kind is checked at once.
   */
  follow?: TrackFollow;
  /** Fixed [x, z] center without follow. Default [0, 0]. */
  center?: readonly [number, number];
  /** Deepest imprint in metres; depths are stored relative to it. Default 0.25. */
  maxDepth?: number;
  /** Scroll only after the target moved this many texels. Default 16. */
  step?: number;
  /** Rim height as a share of the depth. Default 0.35. */
  rim?: number;
  /** Length to width ratio of stamps with a heading. Default 1.35. */
  stretch?: number;
  /** Queued stamps kept between updates; the oldest drop first. Default 4096. */
  maxQueue?: number;
  /** Stamps per instanced draw. Default 256. */
  batch?: number;
}

export interface TrackUniforms {
  saltTrackMap: IUniform<Texture | null>;
  /** min x, min z, 1 / size, on (0 before the first stamp). */
  saltTrackRect: IUniform<Vector4>;
  /** maxDepth, 1 / resolution, edge fade, unused. */
  saltTrackParams: IUniform<Vector4>;
}

/** Counters of a track field. stamps = flushed + culled + dropped + cleared + queued. */
export interface TrackStats {
  /** Accepted stamp() calls. */
  stamps: number;
  /** Stamps drawn into the buffer. */
  flushed: number;
  /** Stamps outside the buffer when they were drawn. */
  culled: number;
  /** Oldest stamps dropped from a full queue. */
  dropped: number;
  /** Queued stamps removed by clear() or dispose(). */
  cleared: number;
  /** Stamps waiting for the next update(). */
  queued: number;
  /** stamp() calls ignored for a position, radius or depth that is not a positive finite number. */
  rejected: number;
  /** Instanced stamp draws. */
  draws: number;
  allocated: boolean;
  /** GPU bytes of both buffers. */
  bytes: number;
}

/** One point of the field read back from the graphics processor. */
export interface TrackReadback {
  /** Cavity and rim in 0..1 of maxDepth, as saltTrackSample() returns them. */
  cavity: number;
  rim: number;
  /** Height in metres, as saltTrackHeight() returns it, with 8-bit precision. */
  height: number;
  /** False outside the buffer or before the first stamp. */
  inside: boolean;
}

/** Anything with uniforms: a ShaderMaterial, a RawShaderMaterial or the shader of onBeforeCompile. */
export interface TrackBindable {
  uniforms: { [name: string]: IUniform };
}

export interface TrackField {
  readonly renderer: WebGLRenderer;
  readonly size: number;
  readonly resolution: number;
  /** Metres per texel. */
  readonly texel: number;
  follow: TrackFollow;
  readonly maxDepth: number;
  rim: number;
  stretch: number;
  /** Minimum corner (x, z) of the buffer, always a whole number of texels. */
  readonly min: Vector2;
  /** Shift of the last scroll in texels. */
  readonly lastShift: [number, number];
  /** Stamps drawn so far, and stamps dropped from a full queue. */
  readonly stamps: number;
  readonly dropped: number;
  /** Flat [x, z, radius, depth, dirX, dirZ, stretch, rim] per queued stamp. */
  readonly queue: number[];
  readonly uniforms: TrackUniforms;
  /** Null until the first stamp. */
  readonly texture: Texture | null;
  readonly allocated: boolean;
  /** GPU bytes of both buffers; 0 before the first stamp. */
  readonly bytes: number;
  /** The GLSL chunk for own shaders, the same text as TRACKS_GLSL. */
  readonly glsl: string;
  /**
   * Add the field uniforms (saltTrackMap, saltTrackRect, saltTrackParams) to a material or shader. They are the
   * same objects as field.uniforms, so the shader follows every scroll and stamp. Returns the target.
   */
  bind<B extends TrackBindable>(target: B): B;
  /** Counters that show where stamps went. Allocates only the returned object. */
  stats(): TrackStats;
  /**
   * Read the field at world (x, z) back from the graphics processor. For tests and QA, not every frame.
   * Resolves to zeros with inside false before the first stamp. Throws a RangeError for a position that is not finite.
   */
  readback(x: number, z: number, renderer?: WebGLRenderer): Promise<TrackReadback>;
  /** Queue an imprint. dirAngle is a heading as Object3D.rotation.y (0 faces +Z); NaN gives a round print. */
  stamp(x: number, z: number, radius: number, depth: number, dirAngle?: number): this;
  /** Follow, scroll by whole texels and draw queued stamps. Returns true when it drew. */
  update(renderer?: WebGLRenderer): boolean;
  /** Compile the stamp and scroll passes without allocating the buffer. */
  warmup(renderer?: WebGLRenderer): this;
  clear(renderer?: WebGLRenderer): this;
  dispose(): void;
  toJSON(): { kind: 'tracks'; size: number; resolution: number; allocated: boolean; stamps: number; queued: number };
}

/**
 * GLSL ES 3.00 chunk for own shaders: the three uniforms and
 *   vec2 saltTrackSample(vec2 worldXZ)  cavity and rim in 0..1 of maxDepth,
 *   float saltTrackHeight(vec2 worldXZ) height in metres,
 * plus saltTrackUV, saltTrackFade and saltTrackHeightUV. Both are 0 before the first stamp. applyTracks() uses the
 * same chunk. Bind the uniforms with field.bind(material) and put the chunk once before main() in each stage.
 */
export const TRACKS_GLSL: string;

/** Whole-texel scroll toward (x, z). Returns the new minimum corner and the shift in texels. */
export function trackScroll(minX: number, minZ: number, x: number, z: number, size: number, resolution: number, step?: number):
  { minX: number; minZ: number; dx: number; dz: number };

/** Create a camera-following track buffer. Nothing is allocated before the first stamp. */
export function makeTrackField(renderer: WebGLRenderer, options?: TrackFieldOptions): TrackField;

export interface ApplyTracksOptions {
  /** Vertex displacement: true, false or 'auto' (mesh edges at most 4 texels long). Default 'auto'. */
  displace?: boolean | 'auto';
  /** Normal strength. Default 1. */
  strength?: number;
  /** Cavity darkening, 0 to 1. Default 0.18. */
  darken?: number;
}

export interface TracksHandle {
  readonly materials: Material[];
  readonly displace: boolean;
  /** Removes the hook, the saltUnits entry and the mesh tags. */
  remove(): boolean;
}

/**
 * Show a field's tracks on a lit built-in material or on every material of a mesh.
 * Adds 1 fragment texture unit (userData.saltUnits.tracks). A mesh gets userData.saltKind = 'tracks'.
 */
export function applyTracks(target: Mesh | Material, field: TrackField, options?: ApplyTracksOptions): TracksHandle;
