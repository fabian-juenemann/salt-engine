# Named keyframe channels

KeyChannels samples scalar and XYZ properties from JSON tracks on an absolute clock with reusable output vectors and deterministic backward seeking.

Use it when the same keys drive several properties, such as a lift position and a status lamp. The sampler leaves the application in charge of units, scene objects and rendering.

```js
import {KeyChannels} from 'saltkit-webgl/key-channels'

const ride = new KeyChannels([{
  target: 'lift', ease: 'smooth', keys: [
    {time: 0, at: [0, 0, 0], power: 0.2},
    {time: 3, at: [0, 8, 0], power: 1}
  ]
}])
const {lift} = ride.sample(1.5)
platform.position.fromArray(lift.at)
lamp.intensity = lift.power
```

## Contract

Each track has one target ID, optional `loop` and `ease`, and two or more keys. Begin at time zero and strictly increase seconds. Every key in a track has the same properties. One track owns each target/property pair. Use short identifiers beginning with a letter. Values are finite scalars or XYZ arrays. Endpoints of different dimensions promote a scalar to uniform XYZ for that segment. `blendChannel(from, to, fraction, out?)` performs this mix independently. `smooth` applies a cubic easing function and `linear` is the default.

`sample(seconds, values?)` writes into a supplied target dictionary or returns an internal one. Results are borrowed until the next sample. Copy a vector before retaining it as the start of an interactive transition. Keep source keys immutable. Each looping track wraps at its own last key. Other tracks hold their final value. `duration` is the latest authored key time. `looping` indicates any repeating track.

## Cost and checks

A track reuses its last time segment and binary-searches the keys after a jump. Limits are 256 tracks, 4096 keys per track, 32 properties per track and 65,536 property values overall. Use `Director` for camera cuts and branching sequences.

Run `node --test spec/key-channels.test.mjs`. Compare the result after a backward seek with a fresh sample, test a loop boundary and verify that an interrupted transition retains its starting position.
