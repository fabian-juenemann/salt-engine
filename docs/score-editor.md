# ScoreEditor

Create, trim and validate catalog sound clips with level automation and stereo sweeps before starting Web Audio.

This optional editor works on plain tracks. Each document belongs to the caller. Build a new list with `parse`, inspect its PCM cost and replace the old list only on success. Use [Score](score.md) for playback and [AudioScope](audio-scope.md) for waveforms.

```js
import {ScoreEditor, trackCost, trackLevel} from 'saltkit-webgl/score-editor'
import {Score} from 'saltkit-webgl/score'

const editor = new ScoreEditor({seconds:30, maxTracks:8, bytes:12*1024**2})
const bell = editor.create(library.get('bell-small'), 'platform', 3)
editor.edit(bell, 'pan', -.8, library)
editor.edit(bell, 'to', .6, library)
const tracks = [bell]
const level = trackLevel(bell, .04)
const cost = trackCost(tracks, library, 48000)
if (cost.pcm > editor.bytes) throw Error('Shorten or replace the source recording')
const data = editor.data(tracks)
const score = new Score(data.cues, {duration:data.duration, bytes:editor.bytes})
const copy = editor.parse(JSON.stringify(data), library)
```

- Defaults are 12 seconds, 12 tracks and 24 MiB. The maximums match Score at one day, 256 tracks and 128 MiB. `create(row, id, time)` uses the row's loop hint and fits the clip. `edit(track, field, value, catalog)` mutates one track with millisecond precision. Controls are `time`, `duration`, `gain`, `pan`, `to`, `loop` and `muted`. The catalog can be a SoundIndex or SoundLibrary.
- `trackCost` counts whole non-muted, nonzero-gain recordings once per canonical id, including after trims. It returns encoded `bytes`, estimated decoded `pcm` and an `ids` set. A changed device rate changes the estimate. `trackLevel` returns the animated gain at a clip-local time in seconds.
- `data(tracks)` produces `{duration,cues}`. Pass true as a second argument for `{duration,sounds}`. Silent tracks are omitted. Each curve tuple holds a duration fraction and a multiplier on the base gain. Imported curves retain their original times and gains. Edits merge keys landing in the same millisecond, cap key gains at four and preserve a separate end pan.
- `parse(json, catalog, rate = 48000)` accepts one nonempty list, local catalog identifiers, a matching duration, base gains 0.01 to 1.5, up to 16 gain keys and one end pan. JSON input is limited to 49,152 characters. URLs, synths, world positions, offsets and arbitrary fields are rejected. This is a restricted editor format. The full Score API can express more. `ScoreImportError` exposes `path`, `issue` and `detail` for localization.
- No sample is decoded during editing. `parse` checks the PCM estimate. Direct edits can exceed the budget, so check `trackCost` and configure the actual Score and library limits as well. The example uses a catalog with a bell and needs a separate user gesture to unlock playback.

`new TrackHistory(32)` stores a bounded undo stack of plain track arrays and selected indices. Call `history.begin({tracks, selected})` before editing, even if a drag produces many input events. It retains the first snapshot until `commit()` or `cancel()`. Apply the result of `history.undo()` to restore one step. The result is undefined on an empty stack. Curves are copied, so later gain edits do not affect old snapshots. Keep PCM and live audio objects outside track data. Call `clear()` to release all snapshots.

Run `node --test spec/score-editor.test.mjs spec/foley.test.mjs` to check round trips, time limits, stereo automation, gain previews, deduplication and rejected imports.
