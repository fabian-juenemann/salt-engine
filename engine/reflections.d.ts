import type {
  Box3, CubeCamera, CubeTexture, IUniform, Object3D, Scene, Vector3, WebGLCubeRenderTarget, WebGLRenderer
} from 'three';

type ProbePoint = Vector3 | readonly [number, number, number];
export interface ReflectionProbeOptions {
  position?: ProbePoint;
  min?: ProbePoint;
  max?: ProbePoint;
  /** Box projection bounds. Takes precedence over min and max. */
  box?: Box3;
  /** Face resolution, 16 to 2048. */
  size?: number;
  near?: number;
  far?: number;
  hdr?: boolean;
  power?: number;
  exclude?: Iterable<Object3D>;
  /** Leave open rays transparent at capture and evaluate the live sky through them. Exclude your sky mesh. */
  liveSky?:boolean;
}
export class ReflectionProbe {
  constructor(options?: ReflectionProbeOptions);
  readonly size: number;
  readonly hdr: boolean;
  readonly liveSky: boolean;
  readonly target: WebGLCubeRenderTarget;
  readonly camera: CubeCamera;
  readonly position: Vector3;
  readonly box: Box3 | null;
  readonly ignore: Set<Object3D>;
  readonly uniforms: {
    saltLocal: IUniform<CubeTexture | null>;
    saltLocalEye: IUniform<Vector3>;
    saltLocalReady: IUniform<number>;
    saltLocalSize: IUniform<number>;
    saltLocalPower: IUniform<number>;
    saltLocalMin: IUniform<Vector3 | undefined>;
    saltLocalMax: IUniform<Vector3 | undefined>;
  };
  readonly header: string;
  readonly sample: string;
  readonly count: number;
  readonly dirty: boolean;
  readonly busy: boolean;
  readonly enabled: boolean;
  /** Estimated storage for all six faces, depth and mipmaps. */
  readonly bytes: number;
  exclude(...objects: Object3D[]): this;
  invalidate(): this;
  enable(flag?: boolean): this;
  /** Redraws all six faces when dirty or forced. A cached view returns false. */
  capture(renderer: WebGLRenderer, scene: Scene, force?: boolean): boolean;
  dispose(): void;
}
export {};
