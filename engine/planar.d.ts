import type {
  IUniform, Matrix4, Object3D, OrthographicCamera, PerspectiveCamera, Plane,
  Scene, ShaderMaterial, Texture, Vector3, Vector4, WebGLRenderer, WebGLRenderTarget
} from 'three';
import type { SkyLUT } from './sky-lut.js';

type ReflectionCamera = PerspectiveCamera | OrthographicCamera;
type ReflectionPoint = Vector3 | readonly [number, number, number];

/** Apply an oblique near plane in world space. False leaves the projection unchanged. */
export function clipProjection(camera: ReflectionCamera, plane: Plane, bias?: number): boolean;
export function mirrorTransform(plane: Plane, out?: Matrix4): Matrix4;

export interface ViewTargetOptions {
  width?: number;
  height?: number;
  /** true or 'half': RGBA16F, 'r11g11b10f': packed float, false: RGBA8. */
  hdr?: boolean | 'half' | 'r11g11b10f';
  mips?: boolean;
  exclude?: Iterable<Object3D>;
  bias?: number;
  /** Camera layer bit mask. Defaults to the source camera's mask. */
  layers?: number;
}
export class ViewTarget {
  constructor(options?: ViewTargetOptions);
  readonly hdr: boolean | 'half' | 'r11g11b10f';
  readonly mips: boolean;
  bias: number;
  layers?: number;
  readonly target: WebGLRenderTarget;
  readonly camera: ReflectionCamera | null;
  readonly vp: Matrix4;
  readonly previous: Matrix4;
  readonly oldProjection: Matrix4;
  readonly lastEpoch?: number;
  readonly enabled: boolean;
  readonly busy: boolean;
  readonly count: number;
  readonly ready: boolean;
  readonly dirty?: boolean;
  readonly ignored: Set<Object3D>;
  /** Estimated color, depth and mip storage, excluding driver overhead. */
  readonly bytes: number;
  setSize(width: number, height: number): this;
  exclude(...objects: Object3D[]): this;
  invalidate(): this;
  enable(flag?: boolean): this;
  changed(camera: ReflectionCamera, epoch?: number): boolean;
  /** Reuses an internal capture camera. Update the source world matrix first. */
  prepare(camera: PerspectiveCamera, transform: Matrix4, mirror?: boolean): PerspectiveCamera;
  prepare(camera: OrthographicCamera, transform: Matrix4, mirror?: boolean): OrthographicCamera;
  prepare(camera: ReflectionCamera, transform: Matrix4, mirror?: boolean): ReflectionCamera;
  /**
   * Call after prepare, outside the main draw. The third argument is the source camera. The draw runs
   * inside beginCapture() / endCapture() (capture-scope.js), so the visibility buffer and the prepass
   * EQUAL state of the main view are suspended.
   */
  render(renderer: WebGLRenderer, scene: Scene, camera: ReflectionCamera, epoch?: number): boolean;
  /** The aerial-resolved image after setAerial(sky), else target.texture. Receivers read this. */
  readonly view: Texture;
  /** Second image of the aerial resolve, or null. */
  readonly fogged: WebGLRenderTarget | null;
  /** Resolve pass material of setAerial(sky), or null. For warmup. */
  readonly aerialMaterial: ShaderMaterial | null;
  /**
   * RGB aerial perspective of a SkyLUT inside the capture (aerial.js, shared uniforms), for the path
   * from the mirror plane to the surface. Adds a depth texture and one resolve per refresh. null
   * turns it off. Call before warmup. background (default true): sky texels (depth 1) show the SkyLUT
   * sky through its lookupGLSL, matching the sky pass of the main view; false keeps the captured background.
   */
  setAerial(sky: SkyLUT | null, options?: { background?: boolean }): this;
  dispose(): void;
}

export interface PlanarReflectionOptions extends ViewTargetOptions {
  point?: ReflectionPoint;
  normal?: ReflectionPoint;
  distortion?: number;
  power?: number;
  blur?: number;
  /** Wider field of view of the capture, 1 to 2. Keeps the screen edge valid between two refreshes. Default 1. */
  overscan?: number;
}
export class PlanarReflection extends ViewTarget {
  constructor(options?: PlanarReflectionOptions);
  readonly plane: Plane;
  readonly transform: Matrix4;
  readonly eye: Vector3;
  overscan: number;
  blur: number;
  readonly header: string;
  readonly sample: string;
  readonly uniforms: {
    planarView: IUniform<Texture>;
    planarVP: IUniform<Matrix4>;
    planarFlags: IUniform<Vector4>;
  };
  setPlane(point: ReflectionPoint, normal: ReflectionPoint): this;
  /** Change epoch for moving content. True means a fresh capture was made. */
  capture(renderer: WebGLRenderer, scene: Scene, camera: ReflectionCamera, epoch?: number): boolean;
}
export {};
