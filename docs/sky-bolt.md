# sky-bolt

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

The default sample hides flashes. Enable a modest nonzero scale only when requested. A strike is placed in metres around the supplied origin. Bolt.update reuses the geometry for a shared strike ID. Call dispose on release.

## Cost and checks

The bolt is a local mesh. Place the origin near the listener. Wind deformation needs roots at the instance origin and conservative bounds for the canopy.

Replay the same timestamp at 30 and 144 Hz. Compare gust and strike IDs. With flashScale zero the bolt stays invisible while wind continues.
