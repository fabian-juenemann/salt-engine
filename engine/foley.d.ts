export type FoleyVoice =
  | 'anvil' | 'piston' | 'concrete' | 'latch' | 'hydraulic' | 'steam' | 'sub'
  | 'bell' | 'glass' | 'ceramic' | 'wood' | 'stone' | 'doorSlam' | 'thunder' | 'whoosh';
export type FoleyScrapeMaterial = 'steel' | 'concrete' | 'hydraulic';
export type FoleySurface = 'gravel' | 'wood' | 'snow' | 'grass' | 'stone' | 'water' | 'metal';
export type FoleyAmbienceKind = 'rain' | 'wind' | 'ocean' | 'fire';

export interface IndustrialFoleyOptions {
  /** Optional Salt Mixer instance to route audio through (honors mixer.muted & master volume). */
  mixer?: { context?: AudioContext | null; master?: AudioNode | null; input?: AudioNode | null; muted?: boolean } | null;
  context?: AudioContext | null;
  /** Master output gain in 0..2. Default 0.7. */
  volume?: number;
}

export interface FoleyBeatOptions {
  bpm?: number;
  /** Eighth-note step sequence of voice names or null rests. */
  pattern?: readonly (FoleyVoice | null)[];
  intensity?: number;
  /** Optional callback fired on every step so 3D lights, pistons or CameraShake pulse in exact sync with the groove. */
  onBeat?: ((stepIndex: number, voice: FoleyVoice | null, intensity: number) => void) | null;
}

export class IndustrialFoley {
  constructor(options?: IndustrialFoleyOptions);
  volume: number;
  muted: boolean;
  readonly paused: boolean;
  setPaused(paused: boolean): this;
  /** Trigger a zero-latency procedural mechanical or physical-modal hit. */
  hit(kind?: FoleyVoice, intensity?: number, options?: { pitch?: number }): this;
  /** Procedural multi-surface footstep with seeded grain jitter. */
  footstep(surface?: FoleySurface, intensity?: number, options?: { pitch?: number }): this;
  /** Organic stick-slip wooden/iron door creak. */
  doorCreak(duration?: number, intensity?: number): this;
  /** Continuous loop-free procedural nature ambience ('rain' | 'wind' | 'ocean' | 'fire') at 0..1 level. */
  ambience(kind?: FoleyAmbienceKind, level?: number): this;
  /** Continuous velocity-coupled scrape/groan (intensity in 0..1, e.g. handle.speed). */
  scrape(intensity?: number, options?: { material?: FoleyScrapeMaterial }): this;
  /** Start an industrial machine percussion step sequencer synced to a beat grid. */
  startBeat(options?: FoleyBeatOptions): this;
  setBeatIntensity(intensity: number): this;
  stopBeat(): this;
  dispose(): void;
}
/** Neutral alias for IndustrialFoley. */
export { IndustrialFoley as FoleySynth };
export {};
