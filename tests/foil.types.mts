import type { DataTexture } from 'three';
import { FOIL_GLSL, FOIL_SLOPE, bakeFoilMap, foilMap, foilMapSteps, lineShare, releaseFoilMap, type FoilMapBake } from '../engine/foil.js';

const baked: FoilMapBake = bakeFoilMap({ size: 64, seed: 2 });
const last: boolean = releaseFoilMap(foilMap());
const step = foilMapSteps({ size: 64 }).next();
const map: DataTexture | undefined = step.done ? step.value : step.value;
const share: number = lineShare(0, 1, .1, .2) * FOIL_SLOPE;
const code: string = FOIL_GLSL;
// @ts-expect-error The size is a number.
bakeFoilMap({ size: '64' });
void [baked.data, last, map, share, code];
