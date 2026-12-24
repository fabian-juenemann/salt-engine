import type { Camera, HalfFloatType, Mesh, Object3D, Scene, Sphere, UnsignedByteType, Vector3Like, WebGLRenderer, WebGLRenderTarget } from 'three';

export interface SmoothEdgesOptions {
  /** A sphere around everything that is drawn, in the frame of the root object. */
  bounds: Sphere;
  /** Samples per pixel, a whole number. A device may allow fewer. Where it allows fewer than two, the objects are drawn the ordinary way. Default 4. */
  samples?: number;
  /** renderOrder of the finished picture. The background belongs before it, lines and glow after it. Default 0. */
  order?: number;
  /** Number format of the colours. UnsignedByteType cuts colours above 1. Default HalfFloatType. */
  type?: typeof HalfFloatType | typeof UnsignedByteType;
}

/** The part of a view that a sphere covers, as [left, bottom, right, top] from -1 to 1, or null when it is outside or has no size. */
export function sphereBounds(centre: Vector3Like, radius: number, projection: ArrayLike<number>, near?: number): [number, number, number, number] | null;

/**
 * Draws the opaque meshes of one object with several samples per pixel into a view without multisampling. The lights, the
 * environment and the fog of the scene do not reach them. The constructor throws for materials that need lights.
 */
export class SmoothEdges {
  constructor(root: Object3D, options: SmoothEdgesOptions);
  readonly root: Object3D;
  /** Add this mesh to the scene. Without it, or in a hidden group, the objects are drawn the ordinary way. */
  readonly picture: Mesh;
  /** The target in use. Null before the first draw and after 90 draws without a use for it. */
  readonly target: WebGLRenderTarget | null;
  bounds: Sphere;
  /** False draws the objects in the ordinary way. */
  enabled: boolean;
  /** Prepare the picture before every draw of the scene. Returns a function that ends this. */
  attach(scene: Scene): () => void;
  /** Ends attach(). Null when no scene is attached. */
  detach: (() => void) | null;
  /** For a draw loop without attach(): call before the draw of the scene. True when the picture stands for the objects. It does not know the fog or an override material of the scene. */
  before(renderer: WebGLRenderer, camera: Camera): boolean;
  /** Give the target back now, for example when another scene takes over the view. The next draw makes a new one. */
  release(): void;
  /** Call after the draw of the scene. Gives the meshes their materials back. */
  after(): void;
  dispose(): void;
}
