import type { Mixer } from './audio.js';

export type ScoreScale = 'dorian' | 'minor' | 'lydian' | 'major' | 'pentaMinor' | 'pentaMajor' | 'phrygian' | 'insen';

export interface CinemaScoreOptions {
  /** MIDI root note (default 50 = D3). */
  root?: number;
  scale?: ScoreScale;
  volume?: number;
  /** Emotional tension 0..1 (adds upper extensions, filter resonance & harp activity). */
  tension?: number;
  /** Harmonic warmth 0..1 (controls low-pass brightness). */
  warmth?: number;
}

export const SCORE_SCALES: readonly ScoreScale[];

export class CinemaScore {
  readonly output: GainNode;
  readonly filter: BiquadFilterNode;
  root: number;
  scaleName: ScoreScale;
  constructor(mixerOrContext: Mixer | BaseAudioContext, options?: CinemaScoreOptions);
  noteAt(degree: number, octaveOffset?: number): number;
  setScale(scale: ScoreScale, root?: number): this;
  setTension(v: number): this;
  setWarmth(v: number): this;
  setVolume(v: number, glide?: number): this;
  playPad(degrees?: readonly number[], options?: { duration?: number; velocity?: number; octave?: number }): this;
  playPiano(degree?: number, options?: { octave?: number; velocity?: number; duration?: number }): this;
  playHarp(degree?: number, options?: { octave?: number; velocity?: number; decay?: number }): this;
  playBowl(degree?: number, options?: { octave?: number; velocity?: number; duration?: number }): this;
  start(options?: { bpm?: number }): this;
  stop(): this;
  dispose(): void;
}
