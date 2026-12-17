# Birds

`Birds` adds one kingfisher and a group of blue tits to a Three.js scene.
The meshes, colour patterns, joint transforms and short calls are generated
locally. There are no model, texture or sound files to fetch.

## Place a group

The first supplied perch belongs to the kingfisher. Each point sits on the
**top** of a supporting branch. The host supplies the branches.

```js
import { Birds } from 'saltkit-webgl/birds'

const birds = new Birds({
  lighting,
  ground: (x, z) => terrain.heightAt(x, z),
  waterLevel: -0.19,
  perches: [[1.36, 1.08, 2], [1.96, 1.52, 1.52], [-2.46, 0.92, -0.9]],
  obstacles: [{ x: -0.7, z: 1, radius: 0.34 }],
  center: [0, 2.4, -9],
  radius: 10,
  seed: 41
})
scene.add(birds.group)

function tick(dt) {
  birds.update(dt, { camera, height: renderer.domElement.height, weather })
  renderer.render(scene, camera)
}
```

Update the camera projection first. Pass seconds and the actual drawing
buffer height. Omit `lighting` to use the standalone shader with neutral
skylight. With a Salt `Lighting` instance, detailed and medium meshes also
join its sun shadow layer. Refresh the host sun cache after moving the birds.

Call `birds.dispose()` at teardown. It removes the group and releases owned
meshes and materials. The host keeps its lighting, terrain, camera and mixer.

## Placement and interaction

- Use local metres and +Y up for `center`, `radius`, `waterLevel`, perches,
  obstacle footprints and `ground(x, z)`. Points accept triples or XYZ objects.
  The ground function should be deterministic and fast. A few available birds
  can occupy dry ground outside rock footprints. The others fly continuously.
  Obstacle radii are a height avoidance heuristic for rocks, without mesh collision.
- The camera acts as a player within `startleDistance`, initially 1.1 local
  metres. Supply `player` in world space to use a separate character. For a
  telephoto rig use `player: null` so the lens can get close. `birds.target` is
  a stable reference to the kingfisher's current world-space framing point.
- `birds.startle(worldPoint, radius)` alerts nearby birds and returns their
  count. The default local radius is 3.2 metres. A one-frame `disturbance`
  in `update` works the same way during an active step. A player remaining by
  a perch delays the return and can interrupt the final approach.
- `birds.inspect(index = 0)` copies a pose, including world position, velocity,
  local angles and wing extension. Flight progresses through `perched`,
  `takeoff`, `flight` and `landing`. The kingfisher takes a lower route.
  Cohorts of up to five blue tits use individual lanes. Predicted close
  passes change the flight paths. Crowded or tiny arenas can still overlap.
- The same seed and step sequence reproduce a run. Integration subdivides
  elapsed time into steps of at most 1/60 s. A frame consumes at most
  0.25 s. `report().dropped` records the remaining seconds. A zero step
  freezes the pose and lets a changed camera select appropriate geometry.
  Omitting the camera keeps all birds visible for simulation and debugging.

## Optional sound

`onChirp` reports the world position, species, playback pitch and gain at
the start of a call. The mandible follows its syllables. Daylight and rain
control call frequency and level. Wind affects the wrist and tail. These
weather inputs use the range 0 to 1.

Reuse a host [Mixer](./audio.md) and preload two short mono buffers. Audio
activation remains with the application and its user gesture.

```js
import { Birds, birdCall } from 'saltkit-webgl/birds'

for (const species of ['kingfisher', 'blue-tit']) {
  audio.add(species, birdCall(audio.context, species))
}

const birds = new Birds({
  onChirp({ species, position, pitch, volume }) {
    audio.play(species, { group: 'ambience', position, pitch, volume })
  }
})
```

Call `audio.update(camera)` alongside the simulation. The calls are original
synthesized approximations at 24 kHz. The kingfisher has two notes lasting
0.25 s in total, the blue tit three notes lasting 0.375 s.

## Rendering budget

`count` accepts 1 through 128 birds. `nearLimit` accepts 0 through 8.
A zero limit skips the detailed templates. `size` scales the birds. A
projected reference diameter of 0.26 local metres, scaled to each bird,
drives selection. The ranges below indicate complementary dither fades.

| Profile | Population | Near limit | Far to medium | Medium to near |
| --- | ---: | ---: | ---: | ---: |
| Default | 17 | 3 | 14 to 24 px | 88 to 125 px |
| `low: true` | 10 | 1 | 22 to 36 px | 126 to 179 px |

Each species and detail level uses one batch. The maximum is six draws in
the primary view. Frustum culling and subpixel rejection happen on the CPU.
Adjacent levels share a screen-space threshold while blending. An animal
outside the near budget retains its medium or far mesh.

| Geometry | Kingfisher triangles | Blue tit triangles |
| --- | ---: | ---: |
| Near | 10,396 | 10,196 |
| Medium | 948 | 948 |
| Far | 56 | 56 |

The detailed rig opens the folded feathers, banks the body and rotates the
upper arm, forearm and hand about separate pivots. Skinning weights overlap
at both hinges. A separate tail fan widens while braking. The feet stay
anchored during breathing. The flying poses update continuously. Folded poses
reuse joint ranges until the estimated accumulated motion reaches 0.09 px.

The far mesh is an `InstancedMesh`. It keeps 64 vertices per species in
GPU buffers. Its vertex shader uses the same wing pivots as the detailed
rig. A changing instance sends a 64-byte transform and fourteen signed
16-bit values for angles, joint weights, breathing and fade. That totals
92 bytes per visible bird, or 11,776 bytes for 128 moving birds. This
level skips feet, eye caps, fine feather surfaces and shadow casting.
For distant interaction use a world-space proximity test. For a precise
triangle raycast set `gpuFar: false`. That keeps the same joints and flying
poses on the CPU so Three.js can intersect a moving wing. It writes the
distant mesh's vertex positions and normals during each active step.

`update` returns live counters. `report()` takes a copy. `near`, `mid` and
`far` count each visible bird once using the dominant level. `triangles`
and `draws` include both levels during a transition. `bytes` counts retained
typed arrays in the module, excluding driver copies, JS objects and the
host's lighting. `uploadBytes` counts changed dynamic attributes for the
current step. `fullUploadBytes` is the same active geometry with every
position, normal and fade weight rewritten. Initial allocations and any
driver overhead are separate.

## Verify

```sh
node --test spec/birds.test.mjs
node tools/check-birds.mjs
```

The browser check renders portraits, a banking turn, a glide and a flock.
It sweeps the projection and frame edge, compiles the standalone material,
checks visible draw counts, measures five workloads and disposes resources.
It audits actual WebGL subrange uploads over 60 warmed frames for a perched
bird and a 128-bird flock using both distance paths. The CPU timing test
alternates 24 pairs of 24 simulation steps following eight warm-up pairs.
At each boundary it checks the positions, velocities, states and selected
joint angles of all 128 birds. A separate 256 by 208 target magnifies the
far and medium shapes across 24 matching poses. The report records mask
intersection over union and the centroid separation in target pixels.
It also renders the CPU and instanced versions of the same distant pose
to check that the vertex shader still follows the reference motion.
`checks/birds.json` records the device, CPU updates, render submission, GPU
queries where supported, changed bytes and geometry counts. The timed pass
renders only the bird group. It includes the clear and buffer updates.
The sky, branches, scene effects and shadow cache refresh are excluded.
The `empty` control clears the default framebuffer. `distanceTarget` and
`emptyTarget` compare the distant flock and a clear on a separate 4x MSAA
target. Renderer cost and timing noise also appear in empty passes.

## References and licence

The markings and proportions draw on the
[common kingfisher account at Naturalis](https://birds-europe.linnaeus.naturalis.nl/linnaeus_ng/app/views/species/taxon.php?id=130758),
[Animal Diversity Web](https://animaldiversity.org/accounts/Alcedo_atthis/)
and the [RSPB blue tit account](https://www.rspb.org.uk/birds-and-wildlife/blue-tit).
The animals are stylized. The motion is a procedural approximation.

The shoulder, elbow and wrist rotations adapt
[wingFK by Majid Manzarpour and contributors](https://github.com/majidmanzarpour/threejs-procedural-animals/blob/c95ae49346aa8e140a924376cec6cf0073d99512/src/core/rig/bird.js#L142-L178).
The [MIT licence](https://github.com/majidmanzarpour/threejs-procedural-animals/blob/c95ae49346aa8e140a924376cec6cf0073d99512/LICENSE)
is retained in [birds.js](../engine/birds.js). The form, feather geometry,
shading, path scheduling and sounds were authored for Salt.
