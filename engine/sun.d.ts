import type {
  DepthTexture, IUniform, Matrix4, MeshDepthMaterial, Object3D, OrthographicCamera,
  Scene, Texture, Vector2, Vector3, Vector3Like, WebGLRenderer, WebGLRenderTarget
} from 'three';

export interface SunCacheOptions {
  /** Square map resolution, 16 to 8192. */
  size?: number;
  span?: number;
  depth?: number;
  /** Three.js layer number from 0 to 31 for shadow casters. */
  layer?: number;
  bias?: number;
  strength?: number;
  /** Minimum interval in the time units passed to update. Infinity reuses static captures. */
  interval?: number;
  /** A positive value enables the extra blocker texture. */
  penumbra?: number;
  maxRadius?: number;
}
export type SunUniforms = {
  saltDepth: IUniform<DepthTexture>;
  saltShadowVP: IUniform<Matrix4>;
  saltShadowBias: IUniform<number>;
  saltShadowPower: IUniform<number>;
  saltShadowStep: IUniform<Vector2>;
  saltShadowX: IUniform<Vector3>;
  saltShadowY: IUniform<Vector3>;
  saltBlocker?: IUniform<Texture>;
  saltPenumbra?: IUniform<Vector2>;
};
export class SunCache {
  constructor(options?: SunCacheOptions);
  readonly size: number;
  readonly span: number;
  readonly depth: number;
  readonly layer: number;
  readonly contact: boolean;
  readonly target: WebGLRenderTarget;
  readonly camera: OrthographicCamera;
  readonly material: MeshDepthMaterial;
  readonly uniforms: SunUniforms;
  readonly lastTime: number;
  readonly dirty: boolean;
  readonly count: number;
  readonly direction: Vector3;
  readonly anchor: Vector3;
  interval: number;
  penumbra: number;
  /** Enables or disables the caster layer on descendant meshes. */
  cast(root: Object3D, enabled?: boolean): this;
  invalidate(): this;
  /** Use a normalized direction toward the light. True when the map was redrawn. */
  update(renderer: WebGLRenderer, scene: Scene, sun: Vector3Like, center: Vector3, time?: number, force?: boolean): boolean;
  dispose(): void;
}
