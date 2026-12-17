# A black garden ant in close-up

`Ant` animates one roughly 4 mm *Lasius niger* worker. Add its Three.js group once and call `sample(seconds)` with absolute time before rendering. The first pose is ready at construction. The actor can seek backwards or skip frames. It generates its mesh and small surface textures locally. Prepare it before the shot.

```js
import { Scene, PerspectiveCamera, HemisphereLight, DirectionalLight } from 'three'
import { Ant } from 'saltkit-webgl/ant'

const scene = new Scene()
const camera = new PerspectiveCamera(26, 16 / 9, 0.025, 100)
const key = new DirectionalLight(0xffebcc, 4)
key.position.set(2, 4, 8)
const ant = new Ant()
scene.add(key, new HemisphereLight(0xe4eeff, 0xe7be96, 1.4), ant.root)

function frame(seconds) {
  ant.sample(seconds)
  camera.position.copy(ant.head)
  camera.position.x += 7.5
  camera.position.y += 2.3
  camera.position.z += 1.5
  camera.lookAt(ant.head)
  // Render scene with camera here.
}

frame(0.57)
// Call ant.dispose() after the final frame.
```

All positions use **millimetres in the coordinate system of the parent of `ant.root`**. Up is +Y, forward +Z and right +X. The actor owns the root position and heading. To place it in a scene measured in metres, put the root under a group with scale 0.001. Convert a copy of the focus point with `group.localToWorld(ant.head.clone())` before using it with a world-space camera. Keep the parent near the world origin for macro precision.

## Build ahead of a close-up

Use `Ant.create` when approaching a detailed shot during playback. Pass the URL of a separately bundled module worker. The caller only launches the worker when it requests this actor. A normal `new Ant()` stays synchronous.

```js
import { Ant } from 'saltkit-webgl/ant'

const controller = new AbortController()
const pending = Ant.create({
  workerURL: new URL('./ant-worker.js', import.meta.url),
  signal: controller.signal,
  timeoutMs: 12000
})
// Keep playing the current shot. Call controller.abort() if the viewer leaves.
const ant = await pending
scene.add(ant.root)
if (!ant.workerBuilt) console.info('Ant built locally')
```

In this example the emitted `ant-worker.js` sits beside the requesting module. Serve it from the [same origin](https://developer.mozilla.org/en-US/docs/Web/API/Worker/Worker) as the page. Bundle the package subpath `saltkit-webgl/ant-worker` as its own entry or build an entry file like this one. Resolve Three.js and all transitive imports in that build. Deploy the application and worker from the same package version.

```js
// Custom module worker entry
import { installAntWorker } from 'saltkit-webgl/ant-worker'
installAntWorker(self)
```

The packaged entry activates automatically in the dedicated worker named `salt-ant-v1` created by `Ant.create`. An explicit `installAntWorker(port)` also works on a dedicated [MessagePort](https://developer.mozilla.org/en-US/docs/Web/API/MessagePort/start) in a custom worker adapter. It owns the message handler, answers one request and closes that port. Use a fresh port per build. The packet format is internal. Importing the entry on a page or in an unrelated worker installs no handler.

The worker and the synchronous builder write the static cuticle directly into typed buffers. For 59,296 vertices and 72,569 triangles, that avoids staging 1,166,443 numeric entries in growable JavaScript arrays before normal calculation. It [transfers ownership](https://developer.mozilla.org/en-US/docs/Web/API/Web_Workers_API/Transferable_objects) of nine buffers totalling 4,754,646 bytes. They carry six vertex attributes, the triangle indices and two texture maps. The receiver checks the layout, protocol version and ordered bone names, then wraps the original storage in [BufferAttribute](https://threejs.org/docs/pages/BufferAttribute.html) and DataTexture objects. It reconstructs the same 53 bones and identity bind transforms locally. Your `path` and `yAt` functions stay on the calling thread. This keeps closures and borrowed path objects usable.

The worker exits after one build. Missing worker support, a blocked or missing entry, a malformed layout, an execution error or a timeout triggers the synchronous builder. Omitting `workerURL` also builds locally. The default timeout is 12,000 ms. Cancellation before completion rejects with the abort reason and discards late results. A page discarded during the worker request aborts the job. A temporary move to the back-forward cache preserves it. Handle rejection if a scene can be cancelled. Call `ant.dispose()` on any actor already delivered.

Worker startup can increase elapsed preparation time. Start early and keep the previous shot rendering while waiting. Local fallback can still occupy the main thread. The first draw may also require GPU buffer and texture uploads, shader compilation and shadow maps. Include those costs in a separate rendering warm-up.

In a local Node 24.19.0 test with five separate worker threads and the Voyage path, the median time from message delivery through local binding and the first pose was 1.15 ms. The first run took 6.90 ms. Median elapsed time from request to a ready actor was 141 ms, compared with 41.54 ms for a synchronous build on the caller. The test used the source modules and a Node messaging adapter. Browser scheduling, script fetching and GPU work can change the result.

When editing the procedural sculpture itself, keep the vertex and triangle capacities in `engine/ant.js` in sync. The local builder reports both new counts if a profile change alters them. The current model fits 16-bit indices. Rebuild both entries after an edit.

## Walk a path on a surface

```js
import { Ant } from 'saltkit-webgl/ant'

const yAt = (x, z) => 0.045 * Math.sin(x * 2 + z) * Math.cos(z * 2.7)
const point = { x: 0, z: 0, yaw: 0, distance: 0 }
const ant = new Ant({
  yAt,
  path(seconds) {
    const radius = 8
    const distance = 4 * seconds
    const yaw = distance / radius
    point.x = radius * (1 - Math.cos(yaw))
    point.z = radius * Math.sin(yaw)
    point.yaw = yaw
    point.distance = distance
    return point
  }
})
```

Use the same `yAt(x, z)` to displace the ground beneath the ant. The actor only creates the animal. Gentle continuous relief works best. Small pits can stay in a normal map. Sharp ledges, walls, collisions with scenery and arbitrary changes of gravity are outside this walking model.

| Input | Meaning |
| --- | --- |
| `speed` | Built-in straight walk in mm/s, default 5.5. Zero holds the stance while the antennae explore. The default walk briefly pauses around 1.6 seconds. |
| `path(t)` | Overrides the built-in walk. Return finite `{x, z, yaw, distance}`. Heading in radians about Y turns +Z towards +X. Distance is nondecreasing horizontal arc length in mm. Keep it constant together with position and heading during a pause. |
| `yAt(x, z)` | Finite ground height in mm. Defaults to zero. Supply a deterministic function of position. |

Keep both callbacks cheap and independent of playback state. The foot solver samples the path before and after the current time, including at negative times. It searches up to 8.064 seconds in either direction. A finite shot can clamp time at both ends. In that case the solver extends the end tangent for a partial stride. For a smooth stop, ease speed to zero. Stopping at a multiple of 1.28 mm puts both tripods in stance together. Avoid spinning in place or teleporting a moving ant.

`sample(t)` returns the actor. `head` is a stable focus point near the head centre. It follows ground slope while omitting gait bob. `feet` holds six toe targets in left front, left middle, left hind, right front, right middle, right hind order. `planted` tells which toes are down. `reachable` flags whether the solver can reach each target at normal limb length. If a target is out of reach, the last segment extends to maintain contact. `tips` holds the left and right antenna endpoints. These vectors and arrays update in place. Clone a vector to keep a previous value.

`dispose()` detaches the root and releases its geometry, material, textures and skeleton. Calling it twice is safe. TypeScript users can import `AntOptions`, `AntCreateOptions` and `AntPathPoint` from the same subpath.

## Motion and rendering

Each tripod shares a stance centre along the path. Inverting arc length locates that centre even after a seek. During stance, each foot stays at that location in the parent frame. A quintic swing moves it to the next location. The actor alternates left front, right middle and left hind with the other three legs. The tripods overlap in stance. Terrain sampled across the body gives pitch and roll, while each toe uses the local surface height. The engine's `solveTwoBone` places femur and tibia analytically. The segmented tarsus follows the surface slope.

The visual rig uses [Three.js SkinnedMesh](https://threejs.org/docs/pages/SkinnedMesh.html), one indexed colour draw, 53 bones and one standard material. Each surface belongs to one rigid plate. Two 256 by 256 textures supply roughness and normal variation. Antennae have individual moving segments. The five visible tarsal sections on each leg move together. Eye lenses and joint rims reuse the engine's sphere generator. The current model has 59,296 vertices and 72,569 triangles. Casting a shadow adds a draw per shadow pass. Use a tightly fitted directional shadow camera and soft fill to reveal fine hairs and dark chitin. This level of detail suits a single foreground animal.

## Keeping sampling cheap

A custom `path` may reuse a single return object. When using [ScaleTrack](../engine/scale-track.js), pass a persistent output row of the correct length to `sample`. Keep both buffers local to the actor's callback. The solver copies values it needs before asking for the next point. The two tripods share identical bracket probes only within the current call to `Ant.sample`. Reverse seeks, retries after invalid input and changes to a path between frames all resample the path.

The built-in path computes distances as numbers and stores the native stop time once. One private, unparented two-link chain serves all six legs in sequence. It uses [Three.js matrix composition](https://threejs.org/docs/pages/Matrix4.html) and the existing `solveTwoBone` calculation. Only the private solver transforms bypass [scene-graph updates](https://threejs.org/docs/pages/Object3D.html). The 53 visible bones still receive full world updates. Breathing and antenna motion continue during pauses. A planted foot still needs a fresh leg solution as its hip moves. Freezing the whole pose on an unchanged root would miss those movements.

### CPU comparison

The reference was the previous `engine/ant.js` with SHA-256 `9dac8657d762178178ba12109af717865fd40c7721116d7470c4740506e05ac3`. In Node 24.19.0, 10 traces of 1,440 poses each covered the straight walk, the curved path, the Voyage track, stillness, extreme relief, clamped ends, reverse seeks, heading wraps and slow restarts. All 12,772,800 comparisons using `Object.is` matched. Each pose included 53 world matrices, head, six feet, two antenna tips and all planted and reachable flags.

| Sampling path | Median time saved | Faster pairs out of 363 | Estimated temporary JS allocation per sample, before and after |
| --- | ---: | ---: | ---: |
| Straight default walk | 25.6% | 292 | 2.56 to 1.03 kB |
| Curved walk over uneven ground | 15.3% | 231 | Not sampled |
| Voyage close-up | 21.7% | 244 | 12.07 to 5.28 kB |

Each timing run warmed both implementations for 2,880 poses, then alternated execution order across 121 pairs of 120 poses each. The table gives the median of three runs of paired elapsed-time reductions. The Voyage trace sampled the close-up path and height field at 60 Hz starting at 87 s with one reusable track row and one reusable return object in both versions. Path callback counts fell from 101,569 to 97,048 over 1,440 frames. Both versions made 36,000 terrain queries.

The [V8 sampling heap profiler](https://chromedevtools.github.io/devtools-protocol/tot/HeapProfiler/#method-startSampling) used a 2,048-byte interval including collected objects. The table gives medians of three estimates for 5,760 poses per version, with decimal kB. Results vary with JIT and system load. That sampling-only change added 355 bytes to the isolated module after esbuild minification and gzip, before the separate worker option. These measurements cover the JS animation step. Measure rendering and whole-frame latency separately.

## Measurement and references

The reference is [Antscan specimen CASENT0745067](https://biomedisa.info/antscan/specimen/960), GAGA-178, *Lasius niger* worker, contributed by GAGA, collected by S. Aron, held at OIST, [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). The preserved worker has folded appendages. The reconstruction uses measurements of the head, middle body and abdomen. The walking pose, surface plates, eyes, setae and articulated appendages were built separately. No CT triangle data or reference photograph is bundled with the actor.

In the source checkout, run `node tools/atlas/ant-rig.mjs path/to/11-34.stl` on a local copy of the specimen's [binary surface model](https://biomedisa.info/media/antscan/processed/5x/11-34.stl) to reproduce the measurements. The tool verifies the SHA-256 digest and streams 6,131,630 faces. It samples one vertex per face, aligns three anatomical axes and prints 70 micrometre sections. Width and height span the 2nd to 98th percentiles. Central sections gave about 0.92 mm head width and 1.3 mm abdominal width. The crops can include adjoining structures. These are sculpting guides.

[Seifert's 1992 revision, section 6.19](https://bwars.com/sites/default/files/diary_downloads/2561_Seifert%20Lasius%201992.pdf#page=28) and [the CASENT0005404 profile photograph](https://commons.wikimedia.org/wiki/File:Lasius_niger_casent0005404_profile_1.jpg) informed the proportions, jaws, colouring and distribution of hairs. [Zollikofer's stepping study](https://pubmed.ncbi.nlm.nih.gov/9317406/) informed the alternating tripod pattern and the orientation of footprints on curves. The step duration, pause, feeler sweeps and micro-movements are authored animation choices.

Run `node --test --test-concurrency=1 spec/ant.test.mjs spec/ant-worker.test.mjs` for the CPU checks. Two real Node worker threads exercise module loading, buffer transfer, a dedicated MessagePort, byte equality of the geometry and texture data, and matching poses after seeks. Simulated failures check cancellation, blocked workers, timeout and cleanup. On a configured graphics test host, `node tools/review-ant.mjs` uses the project's browser session lock and writes three 1920 by 1080 lighting views to `build/test-ant/`. Its timed batch includes a slab and directional shadow, with a GPU readback at the end. Measure the complete shot separately.
