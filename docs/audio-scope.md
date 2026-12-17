# AudioScope

Read audio channels separately, feed animation envelopes and cache compact timeline previews without keeping the original PCM alive.

This optional module creates no audio context and has no import-time DOM work. Connect a source to the speakers as usual and attach a scope only for monitoring. For example, an audio guide can illuminate a map with the loudest side of a stereo recording.

```js
import {AudioScope, LevelMeter} from 'saltkit-webgl/audio-scope'
import {Envelope} from 'saltkit-webgl/rhythm'

const scope = new AudioScope(guideOutput, {fftSize:512, channels:2})
const left = new Envelope()
const meter = new LevelMeter(document.querySelector('#leftLevel'), {
  floor:-52, colors:['#75beb4','#f4bd6f','#dd6068']
})
function draw(nowSeconds, showSpectrum) {
  const frame = scope.read(showSpectrum ? 0 : undefined)
  left.sample(frame.wave[0], nowSeconds)
  meter.update(frame.levels[0])
  updateMap(frame.energy, left.level, frame.spectrum)
}
```

- `AudioScope(source, {channels:2, fftSize:512, decay:.87})` attaches a [channel splitter](https://developer.mozilla.org/en-US/docs/Web/API/BaseAudioContext/createChannelSplitter) to a separate branch. Choose 1 to 32 channels supported by the device and a power of two from 32 to 32768. Unused splitter channels are silent. Borrow `analysers` for direct [Envelope](rhythm.md) use without calling `read` when only RMS is needed. Leave their FFT size unchanged.
- `read()` fills reusable [float sample arrays](https://developer.mozilla.org/en-US/docs/Web/API/AnalyserNode/getFloatTimeDomainData) and holds each absolute peak with elapsed-time decay. The configured factor is per 1/60 second, using the audio clock between reads. Override the interval with `read(channel, deltaSeconds)`. A suspended or interrupted device returns silence and skips analyser reads. The `energy` field is the instantaneous largest absolute sample across all channels. It can exceed one. Pass a zero-based channel to `read(channel)` for that channel's [byte FFT spectrum](https://developer.mozilla.org/en-US/docs/Web/API/AnalyserNode/getByteFrequencyData). An omitted channel skips the FFT read. All returned frame data is borrowed until the next call.
- Two default wave arrays take 4096 bytes. Requesting the spectrum adds one 256-byte array. Browser analyser storage is separate. `pause()` disconnects the monitoring branch and returns silence on reads. `pause(false)` resumes. Dispose envelopes before `scope.dispose()`. Existing output routes remain connected.
- `new LevelMeter(element, {floor:-52, ceiling:0, steps:256, warning:-9, colors})` takes dB limits and an optional array of normal, warning and clipping colors. `update(amplitude)` maps linear amplitude to a fraction and only writes the CSS transform or background when its step or color changes. Set the element's transform origin at its left edge.

## Preview a long catalog without decoding every entry

For a live oscilloscope, create `new WaveTrace({gain:3, edge:0})` once. `trace.path(ctx, frame.wave[0], x, baseline, width, radius)` starts a tapered Canvas 2D path. Set a stroke and call `ctx.stroke()`. Reuse the same object for both channels. It caches two Float64 values per sample for x positions and the sine window. The separate `sineWindow(count, edge = 0)` function also supplies a precomputed envelope for vibrating geometry.

```js
import {WaveformCache, waveformPeaks} from 'saltkit-webgl/audio-scope'

const previews = new WaveformCache({bytes:128*1024, capacity:128})
const small = previews.get(row, thumbnails[row.id])
await score.prepare(library, {
  parallel:2,
  onBuffer(id, buffer) { previews.capture(library.get(id), buffer) }
})
const peaks = previews.get(row)
```

`waveformPeaks(buffer, bins)` returns one byte per bin up to the sample length. It accepts an AudioBuffer or a PCM object with Float32 channel arrays and a sample rate. Each byte represents the square root of the largest absolute channel sample in the bin, clamped to one and rounded to 0 through 255. Recover an approximate linear amplitude with `(byte / 255) ** 2`. Reduction visits every sample once, so do it during preparation or offline.

`WaveformCache` defaults to 256 KiB of peak bytes and 256 entries. `get(row, preview?)` optionally decodes a tuple of 16 to 64 hexadecimal SHA-256 prefix characters and base64 peak data, only when the catalog digest matches. The prefix detects stale previews. It does not authenticate data. Without a matching preview or capture it returns undefined. The id and optional digest identify a recording. Supply a changing digest when reusing an id for revised PCM.

`capture(row, buffer, bins?)` upgrades a thumbnail once per recording. Default resolution is 140 bins per second, bounded to 120 through 2400 and the available sample count and byte limit. Repeated captures reuse the first reduction. The least recently used entry leaves first. Treat peak arrays as read-only. The cache keeps no source buffer. Inspect `bytes`, `size`, `captured` or `hasPCM(row)`, then call `clear()` on teardown.

To draw a thumbnail in a canvas's backing pixels, set its fill style and call `waveformBars(ctx, peaks, {sourceSeconds:row.duration, seconds:clip.duration, level:t => trackLevel(clip,t)})`. Import `trackLevel` from [score-editor](score-editor.md). A shorter window trims the source. A longer one repeats it. The optional `level` is a linear gain or a local-time function. `gain` multiplies the displayed height. `step`, `offsetPixels`, `barWidth` and `minimum` use pixels. `maximum` is a fraction of half the canvas height.

Run `node --test spec/audio-scope.test.mjs spec/score.test.mjs` to verify routing, FFT selection, pause, CSS writes, stereo peaks, digest mismatch, bounded storage and lease cleanup.
