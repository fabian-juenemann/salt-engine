export interface SkyPickerOptions {
  /** Words per source row. Signed x, y and z occupy the first three. Default 3. */
  stride?: number;
  /** Positive world units per signed word. Default 1. */
  scale?: number;
  /** Static filter evaluated once per original row on the first valid query. */
  accept?(row: number): boolean;
}

export interface SkyPick {
  /** Original zero-based row in the supplied catalogue. */
  index: number;
  /** Euclidean distance of the projected centre from the pointer in CSS pixels. */
  distPx: number;
  /** Positive distance along the camera's forward axis in world units. */
  depth: number;
  /** World position, including the optional origin translation. */
  x: number;
  y: number;
  z: number;
  /** The value of the `rank` option. Only a query with that option sets it. */
  rank?: number;
}

export interface SkyPickOptions {
  /** Maximum hits, ordered by rank, pixel distance, depth, then original row. Default 5. */
  limit?: number;
  /**
   * Judges every centre inside both the viewport and the pointer disc before the
   * limit applies. Lower numbers come first. `Infinity` or `NaN` leaves the row
   * out. Use it where a row covers more of the screen than its centre, such as a
   * symbol with an outline. The `margin` option adds the symbols whose centre
   * lies outside the viewport. The object is reused for the next row. The
   * function may start another query, also with the same `out`. If it disposes
   * of the picker, the query ends with an empty result. Without this option a
   * crowded disc ends the search early, with it every such row is visited.
   */
  rank?(hit: Readonly<SkyPick>): number;
  /**
   * How far outside the viewport a centre may lie, in CSS pixels. Use the radius
   * of the largest symbol, so that the visible part of one at the border can be
   * picked. The pointer disc still has to contain the centre. Default 0.
   */
  margin?: number;
  /** Translation applied after scaling, in world units. Default zero. */
  origin?: { x: number; y: number; z: number } | readonly [number, number, number];
  /** Exclude centres at or below this positive camera depth. Default 0. */
  minDepth?: number;
  /** Optional previous output. The array and its hit objects will be overwritten. */
  out?: SkyPick[];
}

export interface SkyPickCamera {
  /** Current column-major matrices. The view transform must be affine. */
  matrixWorldInverse: { elements: ArrayLike<number> };
  projectionMatrix: { elements: ArrayLike<number> };
  /** Three.js WebGL by default. WebGPU uses the zero-to-one clip depth range. */
  coordinateSystem?: number;
  reversedDepth?: boolean;
}

export interface SkyPicker {
  readonly built: boolean;
  /** Accepted rows, or zero before indexing and after disposal. */
  readonly size: number;
  /** Typed-array bytes retained by the index, excluding the source and caller's hits. */
  readonly byteLength: number;
  /** Centres in the viewport and in a closed CSS-pixel disc. NDC has positive y upwards. */
  pick(camera: SkyPickCamera, xNdc: number, yNdc: number, widthCss: number, heightCss: number,
    radiusCss: number, options?: SkyPickOptions): SkyPick[];
  /** Release the borrowed source and the index. Subsequent queries return an empty array. */
  dispose(): void;
}

/** Borrow a fixed catalogue without copying its XYZ words. Keep the source unchanged. */
export declare function createSkyPicker(coords: Int16Array, options?: SkyPickerOptions): SkyPicker;
