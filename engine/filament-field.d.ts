export interface FilamentFieldOptions {
  count: number;
  junctions?: number;
  /** Empty inner radius in normalised coordinates, from zero to 0.75. */
  innerRadius?: number;
  seed?: number;
}
/** Procedural scenery. The normalised position and light arrays are packed into ten bytes per sample. */
export declare function createFilamentField(options:FilamentFieldOptions): {
  position:Int16Array;
  light:Uint8Array;
};
