# storm-audio

## Let thunder follow the flash at a distance

Create one audio graph after a user gesture, call start once, and update it from the same tempest frame. The owner resumes and closes the audio context.

```js
import {StormAudio} from 'saltkit-webgl/storm-audio'
const weatherSound = new StormAudio(context, {volume:.35})
weatherSound.start()
const update = seconds => weatherSound.update(storm.sample(seconds))
const stop = () => weatherSound.dispose()
```

## Cost and checks

A bounded pool synthesizes wind and thunder and retains a short noise buffer. Dispose it while a long-lived scene is inactive.

Verify the trigger delay equals distance divided by 343. Pause the context and resume after a long gap. Stale strikes must stay silent.
