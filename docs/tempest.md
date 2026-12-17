# tempest

## Drive wind and lightning from a shared clock

Sample one Tempest at absolute seconds and reuse its returned object immediately. Wind is in metres per second. Keep an unscaled direction and magnitude for bendInWind. Set flashScale to zero for a low-motion view.

```js
import {Tempest} from 'saltkit-webgl/tempest'
import {SkyBolt} from 'saltkit-webgl/sky-bolt'
import {bendInWind} from 'saltkit-webgl/storm-wind'
const sky = new Tempest({seed:17,flashScale:0,rate:6})
const bolt = new SkyBolt()
scene.add(bolt.mesh)
const trees = light.surface(bendInWind({}, {wind,height:5,flex:.37}))
function animate(seconds) {
  const pulse = sky.sample(seconds)
  wind.set(pulse.windX,0,pulse.windZ)
  light.setTime(seconds)
  bolt.update(pulse)
}
```

The seed fixes the timeline. Rate is strikes per minute from zero to 24 and bearing is in radians. Air pressure is a procedural cue in hPa. Copy the returned state before storing it in a replay. Wind gusts and thunder continue with visible flashes disabled.

## Cost and checks

The bolt is a local mesh. Place the origin near the listener. Wind deformation needs roots at the instance origin and conservative bounds for the canopy.

Replay the same timestamp at 30 and 144 Hz. Compare gust and strike IDs. With flashScale zero the bolt stays invisible while wind continues.
