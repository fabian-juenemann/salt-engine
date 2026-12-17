import type {SoundParameters,SoundPCM} from './synthesis.js';

export interface StringOptions extends SoundParameters {
  /** Normalized peak from zero to one. Default 0.72. */
  volume?: number;
  /** Fundamental in Hz. 24 through 15 percent of the render sample rate. */
  frequency?: number;
  /** Buffer length, 0.04 through 8 seconds, default 2.8. */
  seconds?: number;
  /** Fundamental loop decay time to -60 dB. 0.06 through 18 seconds. */
  decay?: number;
  /** Fraction along the string from the nearest bridge. 0.04 through 0.5. */
  position?: number;
  /** Sustain of upper partials, zero through one. */
  brightness?: number;
  /** Pick noise amplitude, zero through 0.4. */
  friction?: number;
  /** Detuning of the secondary wire in cents. -18 through 18. Zero disables it. */
  detune?: number;
}
/** Bake reproducible mono PCM. */
export function renderString(options?:StringOptions):SoundPCM;
/** Allocate and populate only the returned mono AudioBuffer. */
export function stringBuffer(context:Pick<BaseAudioContext,'createBuffer'>,options?:StringOptions):AudioBuffer;
