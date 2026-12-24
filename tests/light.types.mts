import type { LensPass } from '../engine/lens.js';
import { LensGlare } from '../engine/glare.js';
import { discVeil, eyeSpread, veilReach } from '../engine/point-spread.js';
import { ToneCurve, toneFunction, toneMap, type ToneMode } from '../engine/tone.js';

declare const lens: LensPass;
const tone = new ToneCurve(lens, { mode: 'channel' }).add(lens.final);
tone.mode = 'hue'; tone.keep = .5;
const mode: ToneMode = tone.mode;
const rgb: number[] = toneMap([1, .5, .2], { mode });
// @ts-expect-error Unknown curve.
tone.mode = 'film';
const glare = new LensGlare({ response: 'eye', scatter: 1, rays: .3 }).attach(lens);
glare.response = 'image';
const curve: string = toneFunction(lens.final);
const angles: number = eyeSpread(1) + discVeil(1, .27) + veilReach(3);
void [rgb, curve, angles];
