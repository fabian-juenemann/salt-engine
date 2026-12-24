import * as root from 'saltkit-webgl';
import { armRadiusKpc } from 'saltkit-webgl/galactic-structure';
import { createResolvedGalaxy } from 'saltkit-webgl/resolved-galaxy';
import { setRelativeEye } from 'saltkit-webgl/relative-eye';
import { Recede } from 'saltkit-webgl/recede';

// The eleven explicit groups and six new root modules share their value types.
type Shared =
  typeof import('saltkit-webgl/atmosphere') &
  typeof import('saltkit-webgl/frame-audit') &
  typeof import('saltkit-webgl/math') &
  typeof import('saltkit-webgl/photo') &
  typeof import('saltkit-webgl/rain') &
  typeof import('saltkit-webgl/runtime') &
  typeof import('saltkit-webgl/skin') &
  typeof import('saltkit-webgl/turbulence') &
  typeof import('saltkit-webgl/weather') &
  typeof import('saltkit-webgl/surface-detail') &
  typeof import('saltkit-webgl/env-light') &
  typeof import('saltkit-webgl/filament-field') &
  typeof import('saltkit-webgl/galaxy-field') &
  typeof import('saltkit-webgl/point-visibility') &
  typeof import('saltkit-webgl/rest-frame') &
  typeof import('saltkit-webgl/sky-picker') &
  typeof import('saltkit-webgl/gpu-samples');

const shared: Shared = root;
const alias: typeof import('saltkit-webgl/index') = root;
const optional = { armRadiusKpc, createResolvedGalaxy, setRelativeEye, Recede };
// Each of these helpers has its own subpath.
const privateToSubpaths: Record<Extract<keyof typeof root, keyof typeof optional>, never> = {};

const recede = new Recede<'near' | 'far'>({ floor: .1 });
recede.setFocus('near');
// @ts-expect-error Only the groups of this scene can be chosen.
recede.setFocus('middle');
