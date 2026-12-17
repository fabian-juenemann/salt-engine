# ScoreSession

Keep one editable score and one catalog audition active at a time while canceling stale requests and reusing unchanged audio.

Use this optional controller for alternate voice takes, scene soundtracks or a browser clip editor. It owns the prepared [Score](score.md) and its audition voice. Supply a [SoundLibrary](sound-library.md), or a callback returning one if the app builds a custom output in a user gesture. The caller owns that library, the device and any shared waveform cache.

```js
import {ScoreSession} from 'saltkit-webgl/score-session'
import {WaveformCache} from 'saltkit-webgl/audio-scope'

const waveforms = new WaveformCache({bytes:65536})
const session = new ScoreSession(library, {waveforms, parallel:2})
const cue = {duration:6, cues:[{sound:'bell-small', time:1}]}

playButton.onclick = async () => {
  try {
    await session.prepare(cue, revision)
    session.play(0)
  } catch (error) {
    if (error.name !== 'AbortError') showAudioError(error)
  }
}
```

- `prepare(data, revision = data)` requests activation and returns the prepared score. Use an immutable document or change the revision when editing. With the same library and revision, the same score and pins are reused. The next valid document releases old pins before decoding its new samples. If a replacement decode fails, prepare the previous revision again to restore it.
- `play(time = 0)` uses the library mixer's score bus. Use `session.time`, `session.current?.seek(t)` and `session.current?.wav(options)` for editing. `stop()` pauses the current score, cancels pending edits and stops auditioning. `cancel()` only cancels pending preparation.
- `await listen(id)` pauses the score and auditions a single recording. Calling it with the current id toggles playback off. `stopPreview()` stops just this voice. `preview` is the current id or an empty string. `onPreview(id)` signals status and waveform updates, possibly more than once for the same id.
- The default score budget is 24 MiB. `parallel` defaults to two concurrent unique acquisitions. The optional [waveform cache](audio-scope.md) stores reductions of newly acquired samples. An audition uses `playbackMode` to avoid evicting active clips. When streaming is necessary it skips preview decoding. The default `previewVolume` is .82.
- Start new operations from user activation. A superseded call can reject with `AbortError`. A blocked activation can reject with `NotAllowedError`. `clear()` releases the prepared score. `dispose()` closes the session and leaves the supplied library and cache intact. Release those separately after their final user.

Run `node --test spec/score-session.test.mjs spec/score.test.mjs spec/sound-library.test.mjs` to check lease counts, cancellation, out-of-order results, streaming and blocked activation.
