# Sound catalog

Use `saltkit-webgl/sound-search` to choose recordings in an agent, worker or Node tool. Use `saltkit-webgl/sound-library` in a scene for playback, world positions, cancellation and memory accounting. The core package contains code. Serve the recordings, credits and catalog from your project. The local collection lives in `dist/sounds/`.

## Start with one sound

Add a `<button id="listen" disabled>Listen</button>` and serve the sounds directory beside the page.

```js
import { SoundLibrary } from 'saltkit-webgl/sound-library'

const sounds = await SoundLibrary.open('./sounds/catalog.json')
const button = document.querySelector('#listen')
button.disabled = false
button.onclick = async () => {
  if (await sounds.unlock()) await sounds.play('bell-small', { volume: 0.3 })
}
```

## Add a scene

This example starts light rain and places four different shoe contacts at a moving character. Supply a button, an Object3D for the actor, and a camera. Fetch the catalog before enabling the button.

```js
import { SoundLibrary } from 'saltkit-webgl/sound-library'

export async function makeRainScene(button, actor) {
  button.disabled = true
  const sounds = await SoundLibrary.open('./sounds/catalog.json')
  const steps = sounds.search('Schritte auf Holz', { limit: 4, loop: false })
  let step = 0
  let rain
  let closed = false

  async function toggle() {
    button.disabled = true
    try {
      if (!(await sounds.unlock())) return
      if (rain?.active) {
        rain.stop(0.25)
        rain = null
        return
      }
      rain = await sounds.loop('rain-window', { volume: 0.22, fade: 0.4 })
      await Promise.all(steps.map(row => sounds.load(row.id)))
    } catch (error) {
      if (error.name !== 'AbortError') console.warn(error)
    } finally {
      if (!closed) button.disabled = false
    }
  }

  button.addEventListener('click', toggle)
  button.disabled = false
  return {
    contact() {
      if (!rain?.active || !sounds.ready || !steps.length) return
      const { id } = steps[step++ % steps.length]
      sounds.at(id, actor, { volume: 0.38, refDistance: 1.4 }).catch(console.warn)
    },
    frame(camera, speed = 1) { sounds.update(camera, speed) },
    dispose() {
      closed = true
      button.disabled = true
      button.removeEventListener('click', toggle)
      sounds.dispose()
    }
  }
}
```

Call `contact()` when the foot hits the ground. Call `frame(camera)` once per rendered frame after updating transforms. Call `dispose()` on scene exit. The button above also controls future footstep events. To stop current steps immediately use `sounds.release(id)` for each step id.

`open()` downloads only the version 1 JSON catalog. Run `await sounds.unlock()` directly inside a user gesture and check its boolean result. Before activation, playback and loading reject with `NotAllowedError`. Nothing waits in a replay queue. An owned mixer and its context are created on the first activation. A supplied mixer retains its original ownership. The library never requests microphone access. See [MDN on user activation](https://developer.mozilla.org/en-US/docs/Web/API/UserActivation) and [Web Audio startup](https://developer.mozilla.org/en-US/docs/Web/API/Web_Audio_API/Best_practices).

## Select recordings without an audio device

```js
import { readFile } from 'node:fs/promises'
import { indexSounds, estimateSound } from 'saltkit-webgl/sound-search'

const catalog = JSON.parse(await readFile('dist/sounds/catalog.json', 'utf8'))
const index = indexSounds(catalog.entries)
const hits = index.search('Regentropfen auf Blättern', {
  loop: true, limit: 3, maxMemory: 12 * 1024 ** 2, rate: 48000
})
console.log(hits.map(row => ({
  id: row.id, title: row.title, seconds: row.duration,
  fileBytes: row.bytes, pcmBytes: estimateSound(row), license: row.license
})))
```

1. Try a short query such as `Vogelgezwitscher im Wald`, `car engine starting`, `Tür knarrt` or `Schritte auf Schnee`. The current catalog gives `forest-birds`, `car-engine-start`, `door-creak-01` and `step-snow-01` respectively.
2. Select an exact id. `get('rain-window')` and `get('sound/rain-window')` select the same immutable row. An unknown id throws a `RangeError` with suggestions when available. `entries` returns a snapshot map.
3. Save the id in your project. Copy the corresponding files alongside a smaller catalog containing just the selected rows. Retain the source and license information. Keep the local files and catalog together when changing paths.

`sounds.search` and `index.search` share a deterministic keyword search. `soundTerms(query)` returns the folded term set for other indexes. All meaningful terms must occur. The weights descend from exact id, id words, title and tags to category. Search folds accents, supports common German compounds and English variants, and uses no embeddings. An empty query browses the catalog. An empty result usually means that fewer terms or a broader budget will help.

| Option | Meaning |
| --- | --- |
| `limit` | Maximum matches, default 12 |
| `category` | Exact category, for example `footsteps`, `weather` or `ambience` |
| `loop` | Filter on declared loop suitability. A recording starts once unless looping is requested. |
| `maxDuration` | Inclusive duration in seconds |
| `maxBytes` | Inclusive encoded file size in bytes |
| `maxMemory` | Inclusive estimated decoded PCM size per clip |
| `rate` | Sample rate in Hz used for estimates. The library uses the mixer's rate when known. Otherwise 48,000 Hz. |

## Start, control and release

Playback methods return a promise for a [Mixer voice](audio.md). The voice supports `fade(volume, seconds)`, `occlude(amount)` and `stop(seconds)`. Times are seconds. Volume is a linear multiplier. Options include `volume`, `fade`, `pitch`, `offset`, `priority`, `group`, `refDistance`, `rolloff`, `occlusion` and `onEnded`. A full voice pool may steal a lower priority voice. A rejected launch reports an invalid offset or full capacity.

| Call | Behavior |
| --- | --- |
| `await sounds.play(id, options)` | One shot in group `sfx` by default |
| `await sounds.loop(id, options)` | Loop in group `world` by default |
| `await sounds.at(id, position, options)` | Spatial voice in group `world`. Pass `{ loop: true }` for a continuous source. Position accepts an Object3D, a vector or an XYZ tuple. |
| `await sounds.load(id, { signal })` | Warm the evictable clip cache after activation. Returns the metadata row. |
| `await sounds.acquire(id, { signal })` | Borrow pinned PCM for a scheduler. Returns a lease with `buffer` and `release()`. |
| `sounds.url(id)` | Absolute media URL resolved against the catalog location |
| `sounds.release(id)` | Cancel requests and stop all voices and leases for that id owned by this library. The last owner unloads the asset. |
| `sounds.dispose()` | Release the library and dispose an owned mixer. Repeated calls are safe. |

Pass an `AbortSignal` to any playback method. Aborting before launch rejects that request with `AbortError`. Aborting afterward stops that voice. Cancellation of one waiter leaves other waiters intact. Native decoding already in progress holds its concurrency slot until it settles.

```js
const stop = new AbortController()
const motor = await sounds.at('car-engine-idle', car, {
  loop: true, volume: 0.3, signal: stop.signal
})
motor.occlude(0.6)
stop.abort()
```

## Manage memory

For an audition, use `await sounds.play(id, {mode:'auto'})` on a live context. `sounds.playbackMode(id)` exposes the same recommendation for a preview UI. An existing decoded recording can be reused even when the remaining budget is zero. Otherwise the decision checks the encoded file limit and the decoded bytes left after active, loading and borrowed catalog sources on this mixer. Concurrent changes and external Mixer allocations may still exhaust the budget. The ordinary default stays `'buffer'`. Offline playback needs decoded buffers.

Use `acquire(id, {transient:true})` for one-time work such as sampled room responses. Releasing its final lease also drops that owner's temporary cache entry. If a normal load, voice or lease uses the same recording, its normal cache policy wins. A transient release never stops a voice or another library's lease. Use `release(id)` only to cancel all uses by this library.

`sounds.estimate(id, rate)` returns float PCM bytes, using channels times resampled frames times four. [The browser decodes at the context rate](https://developer.mozilla.org/en-US/docs/Web/API/BaseAudioContext/decodeAudioData). Each playback uses a fresh source node and shares the decoded samples, following the [Web Audio buffer model](https://developer.mozilla.org/en-US/docs/Web/API/AudioBufferSourceNode).

The owning library defaults to a 24 MiB decoded cache, two concurrent jobs and the other [Mixer limits](audio.md). Pass `{ bytes, parallel, maxVoices }` at creation to tune it. To share data across scenes, pass the same external `{ mixer }` to each library and configure limits on that mixer. Activate each library in the start gesture. Update the shared mixer once per frame. Dispose the mixer after all borrowers finish.

At 48 kHz, the two stereo loops `rain-drips` and `forest-birds` need about 25,344,000 bytes together. That exceeds the default 25,165,824 bytes. Choose a shorter bed, release one voice, explicitly raise the budget or use `await sounds.loop('forest-birds', { mode: 'stream' })`. Like [howler.js](https://github.com/goldfire/howler.js), this approach uses an HTML media element for a large track. Streaming trades precise loop boundaries for lower decoded-cache usage. The browser manages its own buffering. It requires a live context. A blocked or pending stream has `voice.started === false`. Use a new activation and call `unlock()` again to retry.

`report()` includes the shared mixer counters. `used` is resident PCM, `limit` its cap and `reserved` the bytes active, leased or loading through the libraries on this mixer, counted once per URL. These overlap. A native decoder, the browser's stream buffer, direct mixer users and externally retained AudioBuffers can consume additional memory. The preflight uses metadata. The Mixer enforces its final cap on the actual decoded size. `ownVoices` and `leases` count this library's active handles. `sounds` counts all catalog rows.

Borrowed buffers share the mixer's existing eviction pins. A released lease becomes invalid. Stop all scheduled sources using its buffer before releasing it. Hold no external references beyond the lease. Reserve the internal mixer keys for the library.

```js
const lease = await sounds.acquire('bell-small')
try {
  await runScoreUntilStopped(lease.buffer)
} finally {
  lease.release()
}
```

## Add a recording

Keep one adjacent file per id. Use lowercase letters, digits, hyphens and underscores, beginning with a letter or digit. The file extension may be wav, mp3, ogg, opus, m4a, flac or webm. Confirm codec support in the browsers you target. The following illustrates a 270 ms mono 16-bit WAV with a 44-byte header. Set duration, rate, channel count and encoded bytes from the actual file.

```json
{
  "version": 1,
  "entries": [{
    "id": "bead-click",
    "file": "bead-click.wav",
    "title": "Glasperle auf Holz",
    "tags": ["Glas", "Holz", "glass", "wood", "bead", "click"],
    "category": "objects",
    "loop": false,
    "duration": 0.27,
    "rate": 48000,
    "channels": 1,
    "bytes": 25964
  }]
}
```

Add `author`, `source`, `license` and `sha256` for provenance. Use `new SoundLibrary(data, absoluteCatalogURL, options)` with a parsed object or `SoundLibrary.open(url, options)` to read JSON. The search module takes `data.entries` directly. Rebuild the index when the catalog changes.
