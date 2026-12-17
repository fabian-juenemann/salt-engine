# blizzard

## Use one camera-local draw for dense flurries

Pass the physical gust vector to the particle field. Set pixels to the drawing buffer height and fade intensity to zero when sheltered. Keep the layer in the linear HDR scene.

```js
import {Blizzard} from 'saltkit-webgl/blizzard'
const flakes = new Blizzard({count:8192,radius:20})
scene.add(flakes.mesh)
flakes.update(seconds,{windX:13,windZ:-2,intensity:.7,pixels:height,ground:0})
```

## Cost and checks

Instancing limits geometry memory. Transparent overlap and close particles can still dominate fragment cost. The ground option is a single reference height.

At intensity zero verify zero instances. Check the wrap boundary during lateral movement. Profile GPU time while looking both into and across the storm.
