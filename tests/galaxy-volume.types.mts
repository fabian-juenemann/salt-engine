// Compile only with tsc --strict --noEmit --target es2022 --module nodenext.
import type { Vector3 } from 'three';
import { buildGalaxy, buildStellarDisc, type StellarDiscOptions, type WarpedGalaxyOptions } from '../engine/galaxy-warped.js';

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

export function checkCatalogue(pixels: Uint8Array) {
  const atlas = { pixels, size: 32, count: 2 };
  buildStellarDisc({ ...atlas, catalogue: { position: new Int16Array(6), light: new Uint8Array(4) } }).dispose();
  // @ts-expect-error Packed coordinates are 16 bit integers.
  buildStellarDisc({ ...atlas, catalogue: { position: new Float32Array(6), light: new Uint8Array(4) } });
  // @ts-expect-error Every star needs its brightness and colour.
  buildStellarDisc({ ...atlas, catalogue: { position: new Int16Array(6) } });
}

export function checkInterleavedMarch(options: WarpedGalaxyOptions) {
  const galaxy = buildGalaxy({ ...options, temporal: true });
  const wait: boolean = galaxy.refining || galaxy.report().refining;
  galaxy.temporal = !galaxy.report().temporal;
  galaxy.cut();
  // @ts-expect-error The galaxy decides when a view at rest is finished.
  galaxy.refining = wait;
  // @ts-expect-error The option is a switch.
  buildGalaxy({ temporal: 'half' });
  galaxy.dispose();
}

export function checkStepShare(pixels: Uint8Array) {
  const disc = buildStellarDisc({ pixels, size: 32 });
  disc.stepShare = .5;
  const share: number = disc.stepShare;
  // @ts-expect-error The share is numeric.
  disc.stepShare = 'half';
  disc.dispose();
  return share;
}
