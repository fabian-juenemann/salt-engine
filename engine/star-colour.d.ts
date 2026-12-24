/** Effective temperature in kelvin of a dwarf from BP minus RP without reddening. Calibrated from 0.39 to 1.50. */
export function colourToKelvin(bpRp: number): number;
/** 256 linear sRGB colours with a luminance of 1 for the colour steps of a star file. */
export function starPalette(scale: { name?: 'bp_rp' | 'kelvin'; min: number; step: number }): Float32Array;
