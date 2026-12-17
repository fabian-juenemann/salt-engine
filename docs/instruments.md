# Instruments

`instrumentAtlas` and `segmentDigit` put static labels and changing numeric displays on 3D surfaces without browser fonts or per-frame rasterization.

## Labels

Opt into a [DataTexture](https://threejs.org/docs/pages/DataTexture.html) only when labels are needed. This oven temperature display uses the degree symbol.

```js
import {instrumentLetters, instrumentAtlas} from 'saltkit-webgl/instruments'
const atlas = instrumentAtlas('Oven')
const cell = instrumentLetters.indexOf('°')
const uv = [(cell%8+.5)/8, (Math.floor(cell/8)+.5)/6]
```

Read the red channel. Use the complete cell from bottom left to top right for a label quad. The grid has eight columns and six rows of 24 by 32 texels. Cell 47 is blank. The 47 symbols are in `instrumentLetters`, starting with decimal digits followed by A to Z. Unsupported symbols return -1 from `indexOf`. The 192 by 192 R8 base level costs 36 KiB, plus mipmaps. Share the texture and call `atlas.dispose()` once when its last user leaves.

## Moving numbers

```js
import {Vector4} from 'three'
import {segmentDigit, segmentGLSL, setDriveReadout} from 'saltkit-webgl/instruments'
const digits = new Vector4(), bars = new Vector4()
for (let i=0; i<4; i++) segmentDigit(addQuad, i, .06-.04*i, 0, .026, .045)
const kmh = setDriveReadout(digits, bars, 3, 25, .75, .6, 0)
```

Supply `addQuad(a,b,c,d)` to your mesh builder. Each corner is `[x,y,z,channel,bit]`. Store channel and bit as unnormalized UVs. Optional arguments after width and height are local Z (0) and whether to emit the two extra diagonals for R and N (channel zero by default). Viewed toward +Z, +X runs left. Use one material with `segmentGLSL` in the vertex header. Declare your vec4 uniforms and call `saltSegment(digits,uv)` for binary illumination or `saltLevel(bars,uv)` for a threshold, with uv.y as the threshold on a bar.

`segmentMask` returns a mask for a number 0..9 or 'N' or 'R'. A space clears it. `setDriveReadout(digits,bars,gear,speed,rpm,throttle,brake,warning)` mutates the two vectors. Gear uses negative for reverse, 0 for neutral and 1..9 for forward. Speed in m/s becomes absolute rounded km/h capped at 999 with leading zeroes suppressed. Supply normalized revs and pedals. The four bar levels show the final 50% to 98% of redline, throttle, brake and a warning bit. The function returns displayed km/h. Static quads cost 60 triangles for four digits with gear. Changes require no texture or vertex uploads. Check with `node --test spec/instruments.test.mjs spec/formula-car.test.mjs`.

## Batched controls

One `panelBank` assembles labels, buttons, rolled rims and recessed pads into one indexed mesh. Use it for a thermostat or control cabinet.

```js
import {panelBank, panelFrame, panelInk} from 'saltkit-webgl/instruments'
const bank = panelBank({capacity:512, lean:true})
const face = panelFrame(0, 1.4, .5)
bank.pad(face, panelInk(0x293038), 0, 0, 0, .4, .18, .018, .025, .003)
bank.type(face,'12 C',0,0,.002,.048)
const geometry = bank.geometry()
```

`panelFrame(x,y,z,yaw=0,tilt=0)` maps panel coordinates to model points. Positive panel coordinates run right, up and toward an observer looking along +Z. `insetFrame(frame,x,y,z,angle=0)` positions another control in that frame. Angles are in radians. `panelInk(hex,kind=0,param=0)` packs RGB bytes plus two numeric mode bytes.

Use `pad` for a rounded rectangle with optional corner radius, depth and bevel. Use `disc` for a circular pad, `ring` for an angular sweep over a profile of radius offset, depth offset and optional occlusion, `strip` for one textured quad and `face` for a convex fan. `patch(ink,across,along,point)` samples a rectangular grid from `point(u,v,i,j)` returning XYZ and optional ambient visibility. `type` emits a strip per supported character. Numeric entries in a label array select raw IDs for shader-driven substitutions.

`capacity` defaults to 1024 vertices, `indexCapacity` to six times that size. The builder checks capacity and compacts occupied data on `geometry()`. Keep each bank under 65536 vertices. Lean mode reduces rounded detail. Supply a custom material reading `ink` (normalized RGBA8 with ambient visibility in alpha), `mode` (two raw bytes), `uv` (normalized U16 pair), position and signed normalized I16 normal. The total is 28 bytes per vertex plus two bytes per index. The default glyph mode is 13. Use mode.y as the cell ID with `instrumentAtlas`. Supply `glyphKind` and a default `label` ink to change conventions. Dispose geometry yourself.

## Live and estimated gauges

`new DriveGauge().update(frame, radius=.34)` consumes metres per second, seconds and radians. Reuse the same object. Supply integer `gear` and finite `rpm` for direct display. Otherwise it approximates automatic shifts from wheel speed with a 4 km/h return margin. Override `ratios`, one fewer `shifts` in increasing km/h and `finalDrive` to tune this visual estimate. Read `kmh`, `gear`, `rpm`, `glyph` and signed blinking `turn`. Use actual vehicle telemetry for gameplay.


For small serial marks on curved panels, include `plateDigitsGLSL` in the fragment header. `saltPlateDigit(int id, vec2 point)` returns a stroke distance near a glyph centred on the origin. IDs 0 to 9 draw digits and 10 and 11 draw Q and A. Smooth a threshold near 0.045 using the local pixel footprint. This path uses no glyph texture. The indicator in `DriveGauge` shares its pulse timing with `indicatorPulse` from `cabin-cues`.
