// Compile only with tsc --strict --noEmit --target es2022 --module nodenext.
import type { Vector3 } from 'three';
import { buildStellarDisc, type StellarDiscOptions } from '../engine/galaxy-warped.js';

export function checkClusterOptions(pixels: Uint8Array, centre: Vector3) {
  const atlas = { pixels, size: 32 };
  const core = { centre, radius: .002, count: 8, peak: .75 };
  const ridge = { ...core, extension: { x: .005, y: .009, z: 0 } };
  const clusters = [core, ridge] as const;
  const options: StellarDiscOptions = { ...atlas, clusters };
  buildStellarDisc(atlas).dispose();
  buildStellarDisc(options).dispose();

  // @ts-expect-error A cluster position includes depth.
  buildStellarDisc({ ...atlas, clusters: [{ ...core, centre: { x: 0, y: 1 } }] });
  // @ts-expect-error A brightness coefficient is required.
  buildStellarDisc({ ...atlas, clusters: [{ centre, radius: .1, count: 4 }] });
  // @ts-expect-error The sample budget is numeric.
  buildStellarDisc({ ...atlas, clusters: [{ ...core, count: '25' }] });
}
