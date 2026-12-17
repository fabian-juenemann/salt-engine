/** Internal procedural surfaces used only by FishSchool. */
import type { BufferGeometry } from 'three';
export function fishShape(tier: 0 | 1 | 2): BufferGeometry;
export function wakeShape(): BufferGeometry;
export const poseFragment: string;
export const swimVertex: string;
export const wakeFragment: string;
export const fishFragment: string;
