# storm-wind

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

Use `bendInWind(surfaceOptions, {wind, time, height, flex, ground})` once per surface. Ground is the vertical root offset, height is in metres, and flex ranges from zero to one. The wind vector and time uniform can be shared across the scene. The hook changes world normals and position. Match displacement in a separate shadow material for close shadow shots.

## Cost and checks

The bolt is a local mesh. Place the origin near the listener. Wind deformation needs roots at the instance origin and conservative bounds for the canopy.

Replay the same timestamp at 30 and 144 Hz. Compare gust and strike IDs. With flashScale zero the bolt stays invisible while wind continues.
