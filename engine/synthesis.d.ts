export interface SoundParameters {
  /** A 32-bit seed. Default 42. */
  seed?:number;
  /** 8000 to 96000 Hz. Default 24000 Hz. */
  sampleRate?:number;
  /** PCM allocation cap for one buffer. Default 8 MiB. */
  bytes?:number;
  /** Linear level from zero to one. Default 0.65. */
  volume?:number;
}
export interface ToneRecipe extends SoundParameters {
  kind:'tone';
  frequency?:number;
  endFrequency?:number;
  wave?:'sine'|'triangle';
  attack?:number;
  decay?:number;
  sustain?:number;
  sustainLevel?:number;
  release?:number;
  jitter?:number;
  echo?:number;
}
export interface ContactRecipe extends SoundParameters {
  kind:'contact';
  material?:'wood'|'stone'|'cloth'|'glass'|'metal';
  strength?:number;
  size?:number;
}
export interface CueRecipe extends SoundParameters {
  kind:'cue';
  /** MIDI pitches, simultaneous groups of up to four pitches, or null for a rest. */
  notes?:readonly (number|readonly number[]|null)[];
  bpm?:number;
  /** Spacing between events in beats. */
  beats?:number;
  voice?:'pluck'|'bell';
}
export interface EmberRecipe extends SoundParameters {kind:'ember';strength?:number}
export interface SplashRecipe extends SoundParameters {kind:'splash';strength?:number}
export interface AmbienceRecipe extends SoundParameters {
  kind:'rain'|'wind'|'fire'|'water';
  seconds?:number;
  density?:number;
}
export type SoundRecipe=ToneRecipe|ContactRecipe|CueRecipe|EmberRecipe|SplashRecipe|AmbienceRecipe;
export interface SoundInfo {
  length:number;
  sampleRate:number;
  numberOfChannels:1|2;
  bytes:number;
  duration:number;
  loop:boolean;
}
export interface SoundPCM extends SoundInfo {channels:Float32Array[]}
export function soundInfo(recipe:SoundRecipe):SoundInfo;
export function renderSound(recipe:SoundRecipe):SoundPCM;
export function synthesize(context:BaseAudioContext,recipe:SoundRecipe):AudioBuffer;
