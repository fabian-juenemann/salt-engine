# Gesture-driven scene audio

SceneAudio connects a looping Score, named one-shot sounds and a moving listener to a single scene clock, with a silent mode for automated captures.

For an interactive train platform, load the catalog metadata while building the scene. The first call to `set(true)` must happen directly in a user gesture. Device creation, sample preparation and playback begin there. A failed unlock releases partial resources and permits a retry on the next gesture.

```js
import {SceneAudio} from 'saltkit-webgl/scene-audio'

const sound = stage.own(await SceneAudio.open(catalogURL, {
  camera: stage.camera, objects: {train}, duration: 20,
  cues: [{time: 0, sound: 'sound/bell-small', follow: 'train', gain: 0.3}]
}))
button.onclick = () => {
  sound.set(true).catch(error => console.warn(error.message))
  sound.play({sound: 'sound/bell-small', follow: 'train'})
}
stage.use(({time}) => sound.tick(time))
stage.onActivity = active => sound.pause(!active)
```

## Controls

Use `new SceneAudio({camera, cues, catalog, url})` if metadata is already available. Supply an absolute catalog URL to resolve files. For synthesizer cues alone use `new SceneAudio({cues})`. Cue format follows [Score](score.md). The default loop lasts 120 seconds at 100 BPM. `tick(seconds)` updates the listener and follows objects in the supplied dictionary. One-shot `play` accepts either a bare ID or a `sound/` key, plus `gain`, `pitch` and `follow`.

`set(false)` cancels a pending start or mutes a ready session. `pause(true)` suspends output during inactivity. `pause(false)` and the next tick resume once the context is running. `dispose()` cancels work and releases owned audio resources. Live defaults allow 16 Mixer voices, 24 MiB in the Mixer and a separate score budget using the same byte limit. A wet send uses a generated impulse response. Set `wet:0` to disable it.

## Silent checks

`new SceneAudio({silent:true})` skips the catalog, device and score. `play(action, seconds)` records up to eight logical actions and counts subsequent ones. Read `report().triggered` and `triggerCount`, then call `clear()` before another take. The log describes requested one-shots. It cannot verify audible playback, cue timing or clip data.

Run `node --test spec/scene-audio.test.mjs spec/world-recovery.test.mjs`. Check rapid mute during preparation, failed unlock followed by a fresh click, and a suspended tab restored to the same scene time.
