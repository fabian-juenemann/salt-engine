# Spatial music and sampled rooms

Use `SpaceAudio` when you need one soundtrack behind the listener and a common room for music, [Score](./score.md) and other Web Audio sources. Long tracks use the browser media player. Short room responses use a shared, decoded sound from [SoundLibrary](./sound-library.md). A single return keeps a room change consistent across all connected sources.

## First sound

The example uses a v1 catalog with `score-hot-roadway`, `ir-chapel` and `ir-karlskirche`. Replace the URL and identifiers with assets included in your build. Fetching the catalog reads metadata only. The constructor creates no audio context, node or media element. Call `unlock()` directly from a click and check its result. Start the stream before waiting for a room download.

```js
import {SoundLibrary} from 'saltkit-webgl/sound-library'
import {SpaceAudio} from 'saltkit-webgl/space-audio'

const library = await SoundLibrary.open('/sounds/catalog.json')
const space = new SpaceAudio(library, {
  dry: .85, wet: .45, volume: .8, music: .8,
  onError: (error, id) => console.warn(id, error.message)
})
const play = document.querySelector('#play')
play.onclick = async () => {
  try {
    if (!await space.unlock()) return
    await Promise.all([
      space.stream('score-hot-roadway', {width: .9, loop: true}),
      space.room('ir-chapel')
    ])
  } catch (error) {
    if (error.name !== 'AbortError') console.warn(error.message)
  }
}
function leave() {
  play.onclick = null
  space.dispose()
  library.dispose()
}
```

The two changes are independent. If the impulse fails to load, direct music can still play. A rejected media start keeps the current track. The [HTML media specification](https://html.spec.whatwg.org/multipage/media.html#dom-media-currenttime) permits an offset before metadata arrives. The controller checks the actual duration after starting and retries a dropped or deferred initial seek before fading in. Display playback controls after the promise resolves. Autoplay policy can reject a script start as described by [MDN for HTMLMediaElement.play](https://developer.mozilla.org/en-US/docs/Web/API/HTMLMediaElement/play).

## Route a scene

Pass a `SoundLibrary`, a [Mixer](./audio.md), a live `AudioContext` or an `OfflineAudioContext`. Only a library resolves catalog IDs. The other hosts take a matching `AudioBuffer` for the room and a dedicated `HTMLMediaElement` for live music. Offline contexts support the room and direct input. To render a Score offline, take the channels of `score.mix()`, copy them to an AudioBuffer and route a buffer source to `space.input`. Live `score.play` needs a running AudioContext.

```js
// In a scene with an unlocked space, its library and a prepared live Score.
score.play(space.context, {output: space.input})
await space.room('ir-karlskirche', {seconds: 1.2})
space.mix({dry: .65, wet: .55, music: .42}, .6)
function frame(camera) {
  library.update(camera)
  space.behind(2.4)
}
function leaveScene() {
  score.dispose()
  space.dispose()
}
```

Music reaches a dedicated music gain before joining `space.input`. The external input retains its authored stereo balance. The common path splits into direct and convolved signals. Both pass through the output gain to the same destination. The default destination is `mixer.bus('music')` with a library or Mixer, otherwise `context.destination`. A custom `destination` must belong to the same context. Routing into the music bus also applies speech ducking to any connected score. Keep dialogue on its own bus. Route each source only once to avoid doubling and feedback.

`mix({dry,wet,music,volume},seconds)` sets any subset of the four linear gains from 0 to 1. Defaults are .9, .35, 1 and 1. The default ramp lasts .08 s. A change supersedes pending automation from the current value. Controls report their targets. There is no automatic limiter. Leave headroom when layering loud material. Muting the return retains the room. Use `await space.room(null)` to release its processor and lease after the fade.

## Place a track

For a positional cue through the current room, call `space.strike(buffer, {position:[1,.5,-2], onEnded})`. The caller provides a short AudioBuffer. A new strike replaces the previous one, leaves streaming music untouched and uses a point HRTF emitter. Pass `position:null` for native stereo. The optional callback runs on natural completion. `space.stopStrike()` disconnects early. `space.report().strikeBytes` reports the active sample's PCM bytes separately from music and room responses.

Set `transientImpulses:true` in the SpaceAudio constructor for a room tour. Impulses borrowed exclusively for this tour can leave the SoundLibrary cache immediately after their final audio-clock fade. The default retains idle recordings for reuse. Other owners, ordinary preloads and independent leases stay valid.

`SoundOrbit` maps degrees around the origin to a borrowed point in metres. Front is negative Z and positive angles turn right. Reset on a seek or pause. The default update interval is .04 seconds. A large clock jump advances at most .15 seconds per update. Keep calling `advance` only during an active orbit.

```js
import {SoundOrbit} from 'saltkit-webgl/space-audio'

const orbit = new SoundOrbit({speed:18}).reset(space.context.currentTime)
function update() {
  if (orbit.advance(space.context.currentTime)) space.place(orbit.position(3, .4), .085)
}
```

| Control | Effect |
|---|---|
| `stream(id,options)` | Load an approved catalog track through a new media element with metadata preload. The default loop flag comes from the asset. Set `offset` in seconds and per-track `volume` in 0..1. |
| `position: [0,0,2]` | Default world position in metres, behind the default Web Audio listener facing negative Z. Positive X is right. |
| `width: .5` | Stereo pair half-width along world X in metres. The two HRTF emitters preserve separate channels. A mono feed is duplicated before splitting. |
| `width: 0` | Use one point emitter to reduce processing. |
| `position: null` | Leave music in its original stereo image and bypass both spatializers. |
| `place([x,y,z],seconds)` | Move the active pair in world space with a default .08 s glide. |
| `behind(distance,seconds)` | Follow the current listener using its forward and up axes. Defaults to 2 m and .04 s. Call after moving the listener. Requires modern AudioListener parameters. |
| `seek(time)` | Move the active or paused media element to a time in seconds. Accuracy depends on codec, duration and seekable ranges. |
| `await pause(flag)` | Pause or resume just the stream. Pause disconnects the spatializers. Pause the external score separately. A suspended live context pauses the stream and releases any previous room still fading. Resume explicitly after activation. |
| `stop(seconds)` | Cancel a pending start and fade the current track over .25 s by default. Zero releases it immediately. Dry input and room remain live. |

Use headphones to judge placement. The [browser HRTF model](https://developer.mozilla.org/en-US/docs/Web/API/PannerNode/panningModel) uses a generic head response. Individual front/back perception varies. A pair of emitters costs more than a single point. Neither `place` nor `behind` alters the listener or starts a timer. Both ignore a stream that bypasses spatialization. Choose one placement strategy per update.

For a dedicated, unbound `HTMLMediaElement`, set source and CORS policy before starting. The engine starts and pauses the supplied element. On release it restores the original loop flag and leaves the source URL intact. It can reuse this element in the same context. Do not bind it elsewhere. [Web Audio reroutes the element's output](https://developer.mozilla.org/en-US/docs/Web/API/AudioContext/createMediaElementSource). Disconnecting the node cannot restore its original path to the speakers. Cross-origin media needs permission from the server or [Web Audio must silence it](https://www.w3.org/TR/webaudio/#MediaElementAudioSourceNode-security). For fast seeking use a server supporting byte ranges. Streaming loop boundaries can have gaps.

## Room changes and costs

`room(id, {seconds,signal})` accepts a catalog entry with `category: 'impulse'`, an AudioBuffer, or null. Each response must have 1, 2 or 4 channels and match the context sample rate after decoding. The library decodes at the host rate. It checks a catalog estimate before loading and the controller checks decoded length again. Defaults per impulse are 6 s and 2 MiB of Float32 PCM. Set `maxImpulseSeconds` and `maxImpulseBytes` on construction to adjust. For higher sample rates allow extra bytes. The mixer budget must cover pinned score samples and concurrent room loads.

The return uses one native convolver per active room, with [normalization set before the buffer](https://developer.mozilla.org/en-US/docs/Web/API/ConvolverNode/normalize). A switch fades out the prior return and fades in the new one. The default room fade lasts .7 s and a track fade .8 s. Fades accept 0 through 30 s. Cleanup follows the audio clock. Changing rooms cuts off the old tail at the end of the fade. A rapid third selection retires the oldest fading branch first. The live graph keeps at most two returns and two playing tracks after a switch. Use the same ID for unchanged rooms to avoid a new decode. Returning to the previous room during a fade reuses its native processor with the existing decay history. Fast superseding requests reject older pending operations with `AbortError`. A supplied signal cancels the pending change only.

`report()` gives controls, `ready`, `loading`, room ID in `impulse`, previous fading ID in `tailImpulse`, `impulseBytes`, `convolvers`, `track`, `mediaTime`, `duration`, `progress` in 0..1, `streams`, `position`, `paused` and `ended`. Duration is null if unknown. Natural end keeps the last time and ID and releases the player. Start again with `stream(id)`. The callback `onError(error,id)` receives errors after a successful start. Activation and load errors reject their promises.

`impulseBytes` counts PCM assigned to this controller, including the fading room. Shared data may also appear in other reports. Browser media buffers, native convolution storage and idle mixer cache are outside this number. Music goes directly through Web Audio and is absent from Mixer voice and stream counts. For multiple scenes keep a single controller per music bus. The supplied host remains responsible for its own lifetime. On exit disconnect external sources, dispose the controller and finally release any library or mixer you own.

## Implementation references and verification

The split between streaming large files and decoding short clips follows [howler.js streaming guidance](https://github.com/goldfire/howler.js#examples). The element-to-node connection is also used in [Three.js Audio](https://threejs.org/docs/pages/Audio.html). The implementation uses native nodes directly. The [Web Audio convolver design](https://webaudio.github.io/web-audio-api/#ConvolverNode) motivates a fresh processor per response. No extra runtime package is needed.

Run `node --test spec/space-audio.test.mjs` for lifecycle, cancellation, limits, listener rotation and media ownership. With the local sound pack installed, `node tools/check-space-audio.mjs` runs muted Chrome with GPU disabled. It starts a real soundtrack from a click, seeks, changes rooms, reuses a borrowed media element, checks a live Score through 1,000 seeks and measures the stereo decay after a rendered note ends. A separate offline comparison sums two sources through a common response and subtracts the matching per-source returns. Residual RMS must be below 0.000001.
