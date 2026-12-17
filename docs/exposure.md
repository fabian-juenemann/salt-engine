# exposure

## Meter a camera before grading linear light

Compute one linear gain from the shutter, aperture and ISO, or supply incident lux. Apply that gain once. Use 6500 K as the neutral reference.

```js
import {ev100,sceneExposure,whiteBalance} from 'saltkit-webgl/exposure'
const ev = ev100({aperture:4,seconds:1/125,iso:100})
const gain = sceneExposure(ev, {compensation:.5})
const balance = whiteBalance(6500)
```

Use `exposureForLux(lux, {middleGray, compensation})` for an incident reading. `whiteBalance` returns linear RGB gains normalized to unit luminance. The temperature curve is clamped between 2000 and 25000 K.

## Cost and checks

These gains assume physical luminance units. Authored exposure values in arbitrary units need calibration. Very warm illuminants can produce large blue gains.

Double shutter duration. EV falls one stop and gain doubles. At 6500 K each color channel has unit gain.
