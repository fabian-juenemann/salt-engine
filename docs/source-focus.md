# Stable source selection

Assign one local light or looping voice to a moving source and skip candidate scans while that identity stays eligible.

## Usage

SourceFocus expects items with a position and a reference point in the same XYZ coordinates. choose(items, origin, current) returns the held item, the nearest eligible item inside radius or null. keeps(item, origin) checks only the current identity. The caller retains the selection and owns the effect.

Use release greater than radius for hysteresis. Infinity holds until the retain predicate fails. accept defaults to every item, retain defaults to accept and vertical defaults to 1. The score is squared distance with the squared Y term multiplied by vertical. Ties keep iteration order.

```js
import {SourceFocus} from 'saltkit-webgl/source-focus'
const listener = {x:0,y:1,z:0}
const engines = [{position:{x:1,y:0,z:0}},{position:{x:2,y:0,z:0}}]
const engineVoice = new SourceFocus({radius:3,release:5})
const first = engineVoice.choose(engines,listener)
listener.x = 2
const held = engineVoice.choose(engines,listener,first)
console.log(held === first)
```

## Costs and checks

Holding costs a predicate and a squared distance check. Acquisition visits the candidates once with no sorting. Mark removed sources ineligible through retain or clear the current reference when the pool changes. Identity retention deliberately delays a nearer replacement. Verify crossings and departures with one active light or [spatial audio source](https://threejs.org/docs/pages/PositionalAudio.html).

Run `node --test spec/source-focus.test.mjs` for the CPU checks.
