import type { Mixer } from './audio.js';

export type PlateReverbPreset = 'room' | 'studio' | 'plate' | 'hall' | 'cathedral' | 'void';

export interface PlateReverbOptions {
  preset?: PlateReverbPreset;
  preDelay?: number;
  bandwidth?: number;
  inputDiffusion1?: number;
  inputDiffusion2?: number;
  decay?: number;
  decayDiffusion1?: number;
  decayDiffusion2?: number;
  damping?: number;
  excursionRate?: number;
  excursionDepth?: number;
  wet?: number;
  dry?: number;
}

export interface PlateReverbHandle {
  readonly input: GainNode;
  readonly output: GainNode;
  readonly node: AudioWorkletNode | null;
  readonly workletActive: boolean;
  sendFrom(busOrNode: string | AudioNode, level?: number): GainNode | null;
  set(presetOrPatch: PlateReverbPreset | PlateReverbOptions, seconds?: number): this;
  dispose(): void;
}

export const PLATE_PRESETS: Readonly<Record<PlateReverbPreset, PlateReverbOptions>>;
export function createPlateReverb(mixerOrContext: Mixer | BaseAudioContext, presetOrOptions?: PlateReverbPreset | PlateReverbOptions): Promise<PlateReverbHandle>;
