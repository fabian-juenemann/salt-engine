// Public-Domain Dattorro Figure-8 Plate Reverb AudioWorklet for Salt 1.5.
// Implements Jon Dattorro's JAES 1997 Lexicon-style modulated plate reverb as a
// zero-asset inline Blob AudioWorkletProcessor (0 KB audio downloads, works 100% offline!).
// Reference algorithm: Jon Dattorro (1997) / khoin/DattorroReverbNode (Public Domain).

const DATTORRO_WORKLET_CODE = `
class SaltDattorroPlate extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [
      { name: 'preDelay', defaultValue: 0.018, minValue: 0, maxValue: 0.15, automationRate: 'k-rate' },
      { name: 'bandwidth', defaultValue: 0.85, minValue: 0.05, maxValue: 0.999, automationRate: 'k-rate' },
      { name: 'inputDiffusion1', defaultValue: 0.75, minValue: 0, maxValue: 0.95, automationRate: 'k-rate' },
      { name: 'inputDiffusion2', defaultValue: 0.625, minValue: 0, maxValue: 0.95, automationRate: 'k-rate' },
      { name: 'decay', defaultValue: 0.72, minValue: 0, maxValue: 0.995, automationRate: 'k-rate' },
      { name: 'decayDiffusion1', defaultValue: 0.70, minValue: 0, maxValue: 0.95, automationRate: 'k-rate' },
      { name: 'decayDiffusion2', defaultValue: 0.50, minValue: 0, maxValue: 0.95, automationRate: 'k-rate' },
      { name: 'damping', defaultValue: 0.35, minValue: 0.005, maxValue: 0.98, automationRate: 'k-rate' },
      { name: 'excursionRate', defaultValue: 0.8, minValue: 0, maxValue: 4, automationRate: 'k-rate' },
      { name: 'excursionDepth', defaultValue: 0.65, minValue: 0, maxValue: 2, automationRate: 'k-rate' },
      { name: 'wet', defaultValue: 0.42, minValue: 0, maxValue: 1, automationRate: 'k-rate' },
      { name: 'dry', defaultValue: 1.0, minValue: 0, maxValue: 1, automationRate: 'k-rate' }
    ];
  }

  constructor() {
    super();
    const s = sampleRate / 29761;
    const mk = len => {
      const n = Math.max(4, Math.ceil(len * s));
      return { buf: new Float32Array(n), len: n, idx: 0 };
    };
    this.preBuf = new Float32Array(Math.ceil(sampleRate * 0.16) + 4);
    this.preIdx = 0;
    // 4 input allpass diffusers
    this.inAp = [mk(142), mk(107), mk(379), mk(277)];
    // Left and right figure-8 tank stages (AP1, Delay1, AP2, Delay2)
    this.tAp1 = [mk(672 + 24), mk(908 + 24)];
    this.tD1  = [mk(4453), mk(4217)];
    this.tAp2 = [mk(1800), mk(2656)];
    this.tD2  = [mk(3720), mk(3163)];
    this.inLp = 0;
    this.damp = [0, 0];
    this.tankOut = [0, 0];
    this.phase = 0;
    // Scaled output taps for stereo decorrelation
    const sc = v => Math.max(1, Math.round(v * s));
    this.tapsL = [sc(266), sc(2974), sc(1913), sc(1996), sc(1990), sc(187), sc(1066)];
    this.tapsR = [sc(353), sc(3627), sc(1228), sc(2673), sc(2111), sc(335), sc(121)];
    this.baseAp1 = [Math.round(672 * s), Math.round(908 * s)];
    this.excurScale = 8 * s;
  }

  read(d, offset) {
    const off = offset < 1 ? 1 : (offset > d.len - 2 ? d.len - 2 : offset);
    let i = d.idx - off;
    if (i < 0) i += d.len;
    const i0 = i | 0;
    const frac = i - i0;
    const a = d.buf[i0 % d.len];
    const b = d.buf[(i0 + 1) % d.len];
    return a + (b - a) * frac;
  }

  write(d, val) {
    d.buf[d.idx] = val;
    d.idx = (d.idx + 1) % d.len;
  }

  allpass(d, input, coeff, delayLen = d.len - 1) {
    const delayed = this.read(d, delayLen);
    const v = input + delayed * coeff;
    this.write(d, v);
    return delayed - v * coeff;
  }

  process(inputs, outputs, params) {
    const inp = inputs[0];
    const out = outputs[0];
    if (!out || !out.length) return true;
    const outL = out[0], outR = out[1] || out[0];
    const inL = inp && inp[0];
    const inR = inp && (inp[1] || inp[0]);
    const n = outL.length;

    const preDelay = Math.min(this.preBuf.length - 2, Math.max(1, Math.round(params.preDelay[0] * sampleRate)));
    const bw = params.bandwidth[0];
    const id1 = params.inputDiffusion1[0];
    const id2 = params.inputDiffusion2[0];
    const dec = params.decay[0];
    const dd1 = params.decayDiffusion1[0];
    const dd2 = params.decayDiffusion2[0];
    const dmp = params.damping[0];
    const excRate = (params.excursionRate[0] * 6.28318530718) / sampleRate;
    const excDepth = params.excursionDepth[0] * this.excurScale;
    const wet = params.wet[0];
    const dry = params.dry[0];
    const pLen = this.preBuf.length;

    for (let i = 0; i < n; i++) {
      const xL = inL ? inL[i] : 0;
      const xR = inR ? inR[i] : 0;
      const mono = 0.5 * (xL + xR);

      // Pre-delay
      const rIdx = (this.preIdx - preDelay + pLen) % pLen;
      const pre = this.preBuf[rIdx];
      this.preBuf[this.preIdx] = mono;
      this.preIdx = (this.preIdx + 1) % pLen;

      // Input bandwidth low-pass & 4 series allpass diffusers
      this.inLp = this.inLp * (1 - bw) + pre * bw;
      let diffused = this.allpass(this.inAp[0], this.inLp, id1);
      diffused = this.allpass(this.inAp[1], diffused, id1);
      diffused = this.allpass(this.inAp[2], diffused, id2);
      diffused = this.allpass(this.inAp[3], diffused, id2);

      // Modulated figure-8 cross-coupled tank
      this.phase += excRate;
      if (this.phase > 6.28318530718) this.phase -= 6.28318530718;
      const modL = Math.sin(this.phase) * excDepth;
      const modR = Math.cos(this.phase) * excDepth;

      let s0 = diffused + this.tankOut[1] * dec;
      s0 = this.allpass(this.tAp1[0], s0, -dd1, this.baseAp1[0] + modL);
      this.write(this.tD1[0], s0);
      const d10 = this.read(this.tD1[0], this.tD1[0].len - 1);
      this.damp[0] = this.damp[0] * dmp + d10 * (1 - dmp);
      let s0b = this.allpass(this.tAp2[0], this.damp[0] * dec, dd2);
      this.write(this.tD2[0], s0b);
      const nextOut0 = this.read(this.tD2[0], this.tD2[0].len - 1);

      let s1 = diffused + this.tankOut[0] * dec;
      s1 = this.allpass(this.tAp1[1], s1, -dd1, this.baseAp1[1] + modR);
      this.write(this.tD1[1], s1);
      const d11 = this.read(this.tD1[1], this.tD1[1].len - 1);
      this.damp[1] = this.damp[1] * dmp + d11 * (1 - dmp);
      let s1b = this.allpass(this.tAp2[1], this.damp[1] * dec, dd2);
      this.write(this.tD2[1], s1b);
      const nextOut1 = this.read(this.tD2[1], this.tD2[1].len - 1);

      this.tankOut[0] = nextOut0;
      this.tankOut[1] = nextOut1;

      const tL = this.tapsL, tR = this.tapsR;
      const wL = 0.6 * (
        this.read(this.tD1[1], tL[0]) +
        this.read(this.tD1[1], tL[1]) -
        this.read(this.tAp2[1], tL[2]) +
        this.read(this.tD2[1], tL[3]) -
        this.read(this.tD1[0], tL[4]) -
        this.read(this.tAp2[0], tL[5]) -
        this.read(this.tD2[0], tL[6])
      );
      const wR = 0.6 * (
        this.read(this.tD1[0], tR[0]) +
        this.read(this.tD1[0], tR[1]) -
        this.read(this.tAp2[0], tR[2]) +
        this.read(this.tD2[0], tR[3]) -
        this.read(this.tD1[1], tR[4]) -
        this.read(this.tAp2[1], tR[5]) -
        this.read(this.tD2[1], tR[6])
      );

      outL[i] = xL * dry + wL * wet;
      outR[i] = xR * dry + wR * wet;
    }
    return true;
  }
}
registerProcessor('salt-dattorro-plate', SaltDattorroPlate);
`;

export const PLATE_PRESETS = Object.freeze({
  room:      { preDelay: 0.008, bandwidth: 0.78, decay: 0.42, damping: 0.55, wet: 0.28, excursionDepth: 0.35 },
  studio:    { preDelay: 0.015, bandwidth: 0.88, decay: 0.62, damping: 0.38, wet: 0.34, excursionDepth: 0.55 },
  plate:     { preDelay: 0.022, bandwidth: 0.92, decay: 0.76, damping: 0.28, wet: 0.40, excursionDepth: 0.75 },
  hall:      { preDelay: 0.032, bandwidth: 0.82, decay: 0.84, damping: 0.34, wet: 0.45, excursionDepth: 0.85 },
  cathedral: { preDelay: 0.055, bandwidth: 0.76, decay: 0.93, damping: 0.40, wet: 0.52, excursionDepth: 1.0 },
  void:      { preDelay: 0.045, bandwidth: 0.65, decay: 0.98, damping: 0.22, wet: 0.62, excursionDepth: 1.35 }
});

const registeredContexts = new WeakMap();

async function ensurePlateWorklet(ctx) {
  if (!ctx?.audioWorklet) return false;
  let promise = registeredContexts.get(ctx);
  if (!promise) {
    const blob = new Blob([DATTORRO_WORKLET_CODE], { type: 'application/javascript' });
    const url = URL.createObjectURL(blob);
    promise = ctx.audioWorklet.addModule(url).then(() => true).catch(() => false).finally(() => URL.revokeObjectURL(url));
    registeredContexts.set(ctx, promise);
  }
  return promise;
}

/**
 * Create a live morphable Dattorro Figure-8 Plate Reverb node attached to a Salt `Mixer` or `AudioContext`.
 * Works 100% offline with 0 KB audio downloads and smoothly glides room size/decay during scene transitions!
 */
export async function createPlateReverb(mixerOrContext, presetOrOptions = 'hall') {
  const isMixer = !!(mixerOrContext && mixerOrContext.context && mixerOrContext.master);
  const ctx = isMixer ? mixerOrContext.context : mixerOrContext;
  if (!ctx) throw TypeError('createPlateReverb requires a Mixer or AudioContext');

  const opts = typeof presetOrOptions === 'string'
    ? { ...(PLATE_PRESETS[presetOrOptions] ?? PLATE_PRESETS.hall) }
    : { ...(PLATE_PRESETS[presetOrOptions?.preset] ?? PLATE_PRESETS.hall), ...presetOrOptions };

  const input = ctx.createGain();
  const output = ctx.createGain();
  const ok = await ensurePlateWorklet(ctx);
  let node = null;

  if (ok) {
    node = new AudioWorkletNode(ctx, 'salt-dattorro-plate', {
      numberOfInputs: 1,
      numberOfOutputs: 1,
      outputChannelCount: [2]
    });
    input.connect(node);
    node.connect(output);
  } else {
    // Graceful fallback on contexts without AudioWorklet: honor `dry` so send buses never double dry gain.
    const dryGain = ctx.createGain();
    dryGain.gain.value = Math.max(0, Math.min(2, Number(opts.dry ?? 0) || 0));
    input.connect(dryGain);
    dryGain.connect(output);
  }

  if (isMixer) {
    output.connect(mixerOrContext.master);
  }

  function applyParams(p, glideSec = 0) {
    if (!node) return;
    const now = ctx.currentTime;
    const t = Math.max(0, Number(glideSec) || 0);
    for (const [k, v] of Object.entries(p)) {
      const param = node.parameters.get(k);
      if (!param || !Number.isFinite(v)) continue;
      if (t > 0.001) {
        param.cancelScheduledValues(now);
        param.setValueAtTime(param.value, now);
        param.linearRampToValueAtTime(v, now + t);
      } else {
        param.setValueAtTime(v, now);
      }
    }
  }

  applyParams({ ...opts, dry: opts.dry ?? 0 }, 0);

  const attachedBuses = new Set();
  return {
    input,
    output,
    node,
    workletActive: !!node,
    /** Send a Mixer bus ('music', 'sfx', 'world', 'speech') into this reverb send cleanly. */
    sendFrom(busOrNode, level = 0.5) {
      const src = typeof busOrNode === 'string' && isMixer ? mixerOrContext.bus(busOrNode) : busOrNode;
      if (!src?.connect) return null;
      const sendGain = ctx.createGain();
      sendGain.gain.value = Math.max(0, Math.min(2, Number(level) || 0));
      src.connect(sendGain);
      sendGain.connect(input);
      attachedBuses.add({ src, sendGain });
      return sendGain;
    },
    /** Smoothly morph reverb parameters or switch preset over `seconds`. */
    set(presetOrPatch, seconds = 0.8) {
      const patch = typeof presetOrPatch === 'string'
        ? (PLATE_PRESETS[presetOrPatch] ?? PLATE_PRESETS.hall)
        : (presetOrPatch || {});
      applyParams(patch, seconds);
      return this;
    },
    dispose() {
      for (const { src, sendGain } of attachedBuses) {
        try { src.disconnect(sendGain); } catch {}
        try { sendGain.disconnect(); } catch {}
      }
      attachedBuses.clear();
      try { input.disconnect(); } catch {}
      try { node?.disconnect(); } catch {}
      try { output.disconnect(); } catch {}
    }
  };
}
