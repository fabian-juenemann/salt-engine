import type { Mesh, Points } from 'three';

export interface LaterAttribute {
  /** Class of the array. */
  type: Int8ArrayConstructor | Uint8ArrayConstructor | Int16ArrayConstructor | Uint16ArrayConstructor |
    Int32ArrayConstructor | Uint32ArrayConstructor | Float32ArrayConstructor;
  itemSize: 1 | 2 | 3 | 4;
  normalized?: boolean;
}

export interface PointTrianglesOptions {
  /** Local units per unit of the position attribute, as the vertex shader applies them. Default 1. */
  extent?: number;
  /** Upper bound on every gl_PointSize that the shader writes, in render-target pixels. At least one. */
  maxDiameterPx: number;
  /** How far each triangle reaches around the centre, as a part of the radius of the point. Default 1, the whole disc.
   * A smaller value leaves out the rim along three sides. Use it only for light that has faded there. */
  reach?: number;
  /** Layout of the attributes that the shader declares and the geometry receives later.
   * Until then they read `material.defaultAttributeValues`, or 0, 0, 0, 1. */
  later?: Record<string, LaterAttribute>;
  /** Soft time budget per task in milliseconds while the rows are sorted and while attributes that arrive or change
   * later are copied. Zero (default) does both at once. With a positive value nothing is drawn until the rows are
   * sorted, and a later attribute shows from the first frame after its copy. */
  sliceMs?: number;
  /** Called when work in slices has finished, and when a change makes the layer return to plain points by itself.
   * Ask for a frame here. */
  ready?: () => void;
}

export interface PointTriangles {
  /** The child of the Points that draws. */
  readonly mesh: Mesh;
  /** Number of blocks and rows per block. */
  readonly blocks: number;
  readonly block: number;
  /** The rows are sorted and the triangles draw. False again after disposal, when plain points draw instead. */
  readonly ready: boolean;
  /** Slices are still to come. A picture that has to last should wait for them. */
  readonly waiting: boolean;
  /** Bytes in main memory for the textures and the boxes. Zero after disposal. */
  readonly byteLength: number;
  /** Return to plain points. The layer also does this by itself when the geometry is disposed, when its positions,
   * the geometry or the material are replaced and when an attribute arrives in another layout than announced.
   * Plain points then draw from the next frame on. */
  dispose(): void;
}

/**
 * Draw large static Points as one triangle per point and leave out whole blocks outside of the picture.
 * Some drivers expand every gl_PointSize point in a geometry stage, which costs time even for points that nobody sees.
 *
 * The Points stay the object to work with: attributes, draw range, visibility, uniforms and render callbacks keep
 * their meaning, and gl_VertexID is still the row in the attributes. The material must be a ShaderMaterial, used by
 * these Points alone, that projects `position`, multiplied by `extent`, without moving it. An index, a
 * RawShaderMaterial, attributes other than float and vec, and the attributes that Three.js declares by itself, such
 * as `color`, are refused with an error. Set renderOrder before the call, or on the mesh. An override material of the
 * scene does not see the cloud. Only the disc inside each square is drawn. The points draw in the order
 * of their place and not of their row, so use a blend mode that does not depend on the order. The camera layers of
 * the Points move to the mesh, so a Raycaster with ordinary layers no longer meets them.
 */
export declare function attachPointTriangles(points: Points, options: PointTrianglesOptions): PointTriangles;
