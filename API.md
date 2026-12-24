# Salt API field guide

Use this page to choose modules, plan ownership and assemble a render loop. The [installation guide](docs/install.md) starts with two runnable pages. The [AI reference](dist/ai-reference.json) (`dist/ai-reference.json`) lists every public module, its named exports, peers and declaration file. The declarations beside the source are the reference for the exact archive installed. Use its SHA-256 to distinguish development builds.

## Boundaries for code generation

1. Target ES modules. Import from `saltkit-webgl/<module>` without a filename suffix. Use a single compatible `three` peer across the app. In the source workspace some examples use paths relative to its root. Convert `./engine/time.js` to `saltkit-webgl/time` in an installed project. Optional entries such as `physics` require their own subpath and peers.
2. Keep the staging canvas, renderer and application outside the individual level. Start from [Stage](engine/runtime.d.ts) for WebGL 2 or [createPortableStage](docs/fallback.md) for a scene with a simpler CPU representation. Custom GLSL needs WebGL. Query actual capabilities for extensions, memory budgets and optional presentation paths.
3. Give each resource one owner and a way to release it. `stage.own(item)` registers a disposable for the lifetime of the view. `context.own(item)` on a [Game](engine/game.d.ts) scene registers a disposable or cleanup function for that scene. A stream, atlas, skeleton or material shared across levels belongs above the levels. Store a lease on the level. Close image data only when restoration can recreate it.
4. Choose metres, Y up, seconds and linear light for world calculations. Cameras face local negative Z. Browser timestamps, frame reports and GPU timers are in milliseconds. Use actual drawing buffer dimensions for projected size and screen space effects. Use CSS coordinates for pointer hit testing before converting to the intended viewport.
5. The host supplies art, dialogue, audio files, application state rules and UI. The package excludes the lab's media. See [provenance](docs/provenance.md) for the licensing boundary. Treat scene descriptions, budgets and input mappings as application data.

## A minimal moving view with independent clocks

Give an unbound HTML canvas a nonzero CSS size. Use this module in an ES module bundler with the package installed. The camera moves independently while the shape slows down. `pause(true)` stops the whole view. Calling `dispose()` releases the view.

```js
import { Stage } from 'saltkit-webgl/runtime'
import { TimeDomains } from 'saltkit-webgl/time'
import { BoxGeometry, Mesh, MeshNormalMaterial } from 'three'

export async function makeView(canvas) {
  const view = new Stage({ canvas, fps: 0, minFps: 30, offscreen: true })
  try {
    const clock = new TimeDomains()
    const cube = new Mesh(view.own(new BoxGeometry()), view.own(new MeshNormalMaterial()))
    view.scene.add(cube)
    view.camera.position.set(0, 0.6, 3)
    view.camera.lookAt(0, 0, 0)
    await view.warmup()
    view.start(dt => {
      clock.advance(dt)
      cube.rotation.y = clock.world.time
      view.camera.position.x = 0.6 * Math.sin(clock.camera.time)
      view.camera.lookAt(0, 0, 0)
    })
    return {
      slow() { clock.bullet({ scale: 0.08, hold: 1.6, attack: 0.18, release: 0.5 }) },
      pause(value) { view.pause(value) },
      dispose() { view.dispose() }
    }
  } catch (error) {
    view.dispose()
    throw error
  }
}
```

For an idle viewer, set `continuous: false` and call `request()` on changes. [BrowserLink](docs/browser-link.md) can keep the view awake through drags and easing. Keep only one owner of the animation loop.

## An order of operations for a game

| Phase | Owner and action | Check |
| --- | --- | --- |
| Prepare | Create the Stage, choose the final pass, load a [Game](docs/game.md) scene and pass its abort signal into asset loads. Register light filters and uniforms before creating materials. | Cancel a load immediately. The old level stays usable and partial resources are freed. |
| Warm | Compile visible variants and the pass for the correct render target. Schedule texture and mesh preparation with one [UploadQueue](docs/upload-queue.md) per renderer. | Record cold start separately. Exercise the first change of weather, hairstyle, camera, costume and lighting. |
| Simulate | Read [input](docs/input.md) once, advance [time domains](engine/time.d.ts), then advance gameplay, fixed steps, poses and sound using their own deltas. | Avoid two fixed step accumulators around the same simulation. Check discarded time after a long interruption. |
| Place | Resolve contacts and the final camera pose, then update [origin](docs/origin.md), world matrices, [visibility and streaming](docs/streaming.md). Preload the next viewpoint. | A cut resets blend history. If the high detail load misses the cut, keep a resident representation visible. |
| Capture | In `stage.use` tasks update shadow maps, probes, local reflections, transmitted views and any dependent effects before the main draw. Keep sampling surfaces out of their own captures. | Invalidate caches when lights, visible objects, projection, layers or targets change. Rebuild invalid state after context restoration. |
| Present | Use one final [lens pass](docs/lens.md), then the selected display path. Invalidate temporal history on a cut or discontinuity. | Check [HDR](docs/hdr.md) separately from scene brightness. Verify SDR output. Inspect captions, viewport changes and keyboard access. |
| Suspend | Clear held input and suspend the mix with activity changes. Release nested holds in `finally`. | Test blur, an invisible canvas, back-forward cache, delayed fetch, pause and recovery from context loss. |
| Exit | Unregister per-level tasks, release leases and dispose the game and Stage. Workers, externally owned renderers and audio contexts need explicit owners too. | Repeat entry and exit. Track live resources as well as process memory. Caches and drivers can return bytes later. |

[Runtime](docs/runtime.md) explains the exact callbacks and [worker execution](docs/worker-stage.md) covers transferring canvas ownership.

## Choose a subsystem

| Goal | Start here | Extend when needed |
| --- | --- | --- |
| Continuous movement, doors and travel | [Walk](docs/walk.md), [hands and targets](docs/interaction.md), [navigation](docs/navigation.md) | [Ladders](docs/ladder.md), [swimming](docs/swim.md), [portals](docs/portal.md), [checkpoints](docs/game.md) |
| Rigid motion and collapse | [Physics, structure and replay](docs/physics.md) | [Impact response](docs/impacts.md), [suspension](docs/suspension.md), [haptics](docs/haptics.md) |
| Districts and traffic | [Static batches](docs/batches.md), [windows](docs/interiors.md), [traffic](docs/traffic.md) | [Traffic sound](docs/traffic-sound.md), [crowds](docs/population.md), [LOD](docs/mesh-lod.md) |
| A face or moving character | [Models](docs/models.md), [skin](docs/skin.md), [expressions](docs/morph.md), [hair](docs/bound-fibres.md) | [Retargeting](docs/retarget.md), [IK](docs/ik.md), [cloth](docs/cloth.md), [animation LOD](docs/animation-lod.md) |
| Indirect light and reflections | [Lighting](docs/lighting.md), [native probe bake](engine/native/README.md), [surface lightmaps](docs/lightmaps.md) | [Glass](docs/refract.md), [filled vessels](docs/vessel.md), [fog, particles and lights](docs/fx.md) |
| Material detail | [Texture preparation](docs/texture-pack.md), [library](docs/material-library.md) | [Ceramics](docs/ceramics.md), [knit](docs/knit.md), [foil and thin lines](docs/foil.md) (`foil`), [GPU block compression](docs/block-textures.md) (`block-textures`). Validate the final material at grazing angles and with motion. |
| Storms and surface water | [Weather fronts](docs/fronts.md), [catchments](docs/runoff.md), [surface waves](docs/ripple-displacement.md) | [Refraction](docs/water.md), [waterline](docs/waterline.md), [caustics](docs/caustics.md), [droplets](docs/droplets.md), [bubbles](docs/bubbles.md) |
| Living worlds | [Vegetation, weather and tracks](docs/nature.md), [flocking](docs/flock.md) | [Birds](docs/birds.md), [pollinators](docs/pollinators.md), [hares](docs/hares.md), [astronomical views](docs/cosmos.md) |
| Astronomical scenes | [Large astronomical scenes](docs/astronomical-scenes.md) (`surface-approach`, `recede`, `point-triangles`), [star catalogues](docs/star-field.md) (`star-field`, `star-cells`) | [Milky Way model](MILKY-WAY.md), [sky light](docs/sky-lut.md), [globe](docs/globe.md), [stars](docs/stellar.md) |
| Reactive sound | [Audio](docs/audio.md), [synthesis](docs/synthesis.md), [rhythm](docs/rhythm.md) | [Acoustics](docs/acoustics.md), [propagation](docs/propagation.md), [rooms](docs/room.md) |
| Shots, effects and exports | [Direction, subtitles and clocks](docs/cinematics.md), [camera and temporal effects](docs/lens.md) | [Still images at rest](docs/lens.md#a-still-image-at-rest) (`still-image`), [tone curves](docs/tone.md) (`tone`), [eye glare response](docs/glare.md#the-response-of-an-eye) (`point-spread`), [steady points and lines](docs/steady-marks.md) (`steady-marks`), [smooth edges](docs/smooth-edges.md) (`smooth-edges`), [group receding](docs/astronomical-scenes.md#letting-parts-of-a-scene-step-back) (`recede`), [multi-exposure photos](docs/photo.md), [video clips](docs/clip.md) |
| Visual and timing checks | [Same picture, less time](docs/picture-proof.md) (`reference-image`, `picture-distance`, `ab-timing`) | [Frame audit](docs/frame-audit.md) |

## Performance acceptance

Record browser, device, refresh rate, viewport, buffer, quality settings and route. Preserve the slowest intervals including scene transitions. Use [FrameAudit](docs/frame-audit.md) with actual frame times over complete seconds. Separate warmup, continuous movement and intentional suspension. A browser callback measures scheduling. It cannot certify scanout or physical display latency.

- Keep `fps: 0` for uncapped motion. A target of `minFps: 30` gives 33.33 ms per frame. Report the lowest rolling second, maximum gap and count over budget beside the mean. Inspect [resolution feedback](docs/budget.md) and report its minimum delivered pixel count. For known heavy scenes evaluate the optional [startup probe](docs/preflight.md) and include its cost in cold start.
- Compare images at identical poses. For streaming also examine moving pairs, object presence and first-use uploads. For textures include mip levels, masks and extra shader work. Measure host memory separately from estimates of live graphics resources.
- Exercise a real weak device where available. A narrow viewport on a fast device tests layout. A browser with WebGL disabled tests the fallback. Neither reproduces the thermal or memory constraints of a phone.

