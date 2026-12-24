# Tone curves

A display ends at 1, light does not. The film curve of three.js (`ACESFilmicToneMapping`) treats red, green and blue separately. In a bright orange the red channel saturates first, then green, then blue, so the colour drifts to yellow and ends white. `ToneCurve` treats the three together.

```js
import { ToneCurve } from 'saltkit-webgl/tone'
const tone = stage.own(new ToneCurve(lens, { mode: 'hue' }))
```

| Mode | What it does | Origin |
| --- | --- | --- |
| `channel` | The curve per channel, the shader stays as it is | ACES fit in three.js |
| `luminance` | One gain from the curve at the luminance. Saturated light still clips | common |
| `hue` | The curve on the largest and the smallest channel, the middle one keeps its place between them | idea of `RefBaselineRGBTone` in the [DNG SDK](https://android.googlesource.com/platform/external/dng_sdk/+/refs/heads/main/source/dng_reference.cpp), written anew |
| `neutral` | Colours stay as they are up to .76, brighter light is compressed and bleached | Khronos PBR Neutral in three.js |

Greys look the same in the first three. `keep`, from 0 to 1, holds back the bleaching of `hue`: at 0 bright light turns pale as on film, at 1 it keeps its saturation at any brightness.

The renderer keeps `toneMapping = ACESFilmicToneMapping` and its exposure. Create the curve before `lens.warmup()`. A change of `mode` or `keep` compiles the final pass again. `tone.add(material)` includes a second camera material, for example a copy without glare. `tone.map(color)` gives the same result on the CPU, for labels and swatches. `StillImage` and `capturePhoto(stage, { lens })` use the same curve. A `toneMapping` in the options of a photo comes first. Code that inverts the film curve to hit a display colour has to use the new curve too.
