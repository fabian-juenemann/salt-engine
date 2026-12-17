import type {
  ColorRepresentation, Matrix4, Mesh, Object3D, OrthographicCamera, PerspectiveCamera,
  PlaneGeometry, Ray, Scene, ShaderMaterial, Vector3, Vector4, WebGLRenderer, WebGLRenderTarget
} from 'three';

export interface PortalOptions {
  /** Local +Z points toward the viewer at entry and into the remote world at exit. */
  entry?: Object3D;
  exit: Object3D;
  /** Local width and height in scene units. */
  size?: readonly [number, number];
  /** Hard width and height limits in target pixels. */
  width?: number;
  height?: number;
  resolution?: number;
  /** Minimum projected area in physical pixels. */
  minPixels?: number;
  /** Clip this far inside the exit in destination world units. */
  bias?: number;
  fallback?: ColorRepresentation;
  exclude?: Iterable<Object3D>;
  /** Destination camera layer bit mask. */
  layers?: number;
  hdr?: boolean;
  /** Capture a wider part of the door than the screen shows, 1 to 2. Default 1. */
  overscan?: number;
}
export class Portal {
  constructor(options: PortalOptions);
  readonly entry: Object3D;
  readonly exit: Object3D;
  readonly mesh: Mesh<PlaneGeometry, ShaderMaterial>;
  readonly width: number;
  readonly height: number;
  readonly target: WebGLRenderTarget;
  readonly camera: PerspectiveCamera | OrthographicCamera | null;
  readonly ready: boolean;
  readonly enabled: boolean;
  readonly disposed: boolean;
  readonly count: number;
  readonly bytes: number;
  readonly pixels: number;
  readonly epoch: number;
  /** Borrowed normalized-device bounds, left, bottom, right, top. */
  readonly crop: Vector4;
  /** Borrowed world-space entry to exit transform. */
  readonly transform: Matrix4;
  readonly scale: number;
  enable(flag?: boolean): this;
  invalidate(): this;
  /** Release inactive target storage. The next visible capture resizes it. */
  trim(): boolean;
  exclude(...objects: Object3D[]): this;
  /** True when a new capture completed. Consult ready when a cached view might be valid. */
  capture(renderer: WebGLRenderer, scene: Scene, camera: PerspectiveCamera | OrthographicCamera, epoch?: number): boolean;
  point(point: Vector3, out?: Vector3): Vector3;
  vector(vector: Vector3, out?: Vector3): Vector3;
  matrix(world: Matrix4, out?: Matrix4): Matrix4;
  /** One-way plane crossing inside the opening, with an optional world-space margin. */
  crosses(from: Vector3, to: Vector3, margin?: number): boolean;
  /** Pass the nearest source-world hit distance to reject occluded interactions. */
  ray(ray: Ray, out?: Ray, maxDistance?: number): Ray | null;
  dispose(): void;
}
