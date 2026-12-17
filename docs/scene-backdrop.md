# Outdoor sky and distant terrain

SceneBackdrop adds a procedural sky, optional island silhouettes, instanced trees, points and a horizontal water surface to a Three scene.

Use it behind a hilltop weather station, for example. All effects are opt-in except the sky, animated clouds and exponential fog. Set `fog:false` to leave the existing fog alone. Pass the current camera after updating its pose and before drawing the main scene.

```js
import {SceneBackdrop, stripEnvironment} from 'saltkit-webgl/scene-backdrop'

const sky = stage.own(new SceneBackdrop(stage.scene, {
  seed: 83, sky: '#0f2542', horizon: '#d48760',
  islands: {radius: 95, height: 14, trees: 3},
  moon: {at: [22, 12, -75], radius: 3},
  stars: 650, capacity: 2
}))
stage.scene.environment = stage.own(stripEnvironment({width: 128}))
stage.use(({renderer, camera, time}) => sky.pass(renderer, camera, time))
```

## Controls

- `moon.at` is a world-axis direction from the viewer. Its apparent angular radius is about `radius / length(at)` radians. Use a scene light to illuminate objects. A zero aurora level skips its noise lookups. The shader evaluates craters only on the disc.
- `stars` and `dust` request separate point draws of up to 65,536 points each. `burst(position, tint, seconds)` copies a world-space Vector3. Buffers grow on demand up to `capacity`, eight by default, then replace the oldest burst. `burstSize` defaults to 164 points. The combined budget cannot exceed 131,072 points. `reset()` hides all bursts.
- `islands` builds two terrain rings sharing a 128-square texture. Trees share a single instanced cutout draw. `trees` sets 0 to 16 candidates per near section. Set it to zero without Canvas 2D.
- `water` accepts [RippleMirror](ripple-mirror.md) settings and shares the sky noise. For static reflections pass `false` as the fourth argument of `pass`. Moving objects or changing sky colours need dynamic refresh. Call `invalidate()` after an edit or graphics restore.

## Independent helpers

`stripEnvironment()` returns an equirectangular strip-light texture with 256 by 128 RGBA8 pixels, 128 KiB total. Three may allocate additional filtered environment maps. `glowStamp()` returns a 128-square sprite texture. Use `skyPoints({kind:'dust', count:160})` on its own by updating `material.uniforms.time.value` in seconds. `distantTerrain()` returns the island group. `backdropRandom(seed)` supplies the repeatable 32-bit sequence shared with the Canvas backdrop. A caller owns resources obtained from standalone helpers.

## Checks

Keep the camera far plane beyond the stars at 250 units. Trigger more bursts than the pool holds, then compare `memoryOf(scene)` before and after disposal. The rig removes its own objects and restores any original fog it replaced. Run `node --test spec/scene-backdrop.test.mjs`.
