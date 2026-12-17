import type { Camera, Group } from 'three';

export interface BlackHoleStage {
  group: Group;
  cam: Record<string, number>;
  lens: Record<string, number>;
  hideParallax?: boolean;
  configure?(rc: Record<string, unknown>): void;
  update(phase: number, time: number, flux: { g: number; bp?: number; rp?: number }, camera: Camera, height: number): void;
}

export function buildBlackHoleStage(
  lean: boolean,
  track: <T>(resource: T) => T
): BlackHoleStage;
