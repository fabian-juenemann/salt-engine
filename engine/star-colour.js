import { kelvinColor } from './photometry.js';

// Effective temperature of a dwarf from Gaia BP minus RP without reddening:
// Mucciarelli, Bellazzini & Massari 2021, A&A 653, A90, equation 1 and table 1,
// for solar metallicity, theta = 5040 K / T. Calibrated from 0.39 to 1.50 with a
// scatter of 61 K. Outside that range the curve only continues, so hot and very
// cool stars get a plausible colour and no measured temperature.
export function colourToKelvin(bpRp) {
  if (!Number.isFinite(bpRp)) throw RangeError('Expected a colour');
  const c = Math.min(5, Math.max(-0.6, bpRp));
  return 5040 / (0.4929 + 0.5092 * c - 0.0353 * c * c);
}

// 256 linear sRGB colours with a luminance of 1 for the steps of a star file.
export function starPalette({ name = 'bp_rp', min, step }) {
  if (name !== 'bp_rp' && name !== 'kelvin') throw RangeError('Give a palette for the colour ' + name);
  if (!Number.isFinite(min) || !(step > 0)) throw RangeError('Expected a rising colour scale');
  const out = new Float32Array(768);
  for (let i = 0; i < 256; i++) {
    const v = min + step * i, k = name === 'kelvin' ? v : colourToKelvin(v);
    kelvinColor(Math.min(25000, Math.max(1667, k))).toArray(out, 3 * i);
  }
  return out;
}
