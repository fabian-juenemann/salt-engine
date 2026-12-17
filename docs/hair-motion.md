# Hair motion

Animate packed locks with a shared set of damped springs that respond to parent motion, gusts and a steady breeze.

Import `HairMotion` from `saltkit-webgl/hair-motion` after creating and committing one or more [CubicLocks](locks.md) in the same local frame. The controller starts disabled. Construction leaves the static materials and geometry untouched.

## Swing a brush and let it settle

Use the paintbrush from the locks guide. The same setup works for several cuts that follow one head.

```js
import {Group} from 'three'
import {HairMotion} from 'saltkit-webgl/hair-motion'

/** @param {import('saltkit-webgl/locks').CubicLocks} tuft */
export function swing(tuft) {
  const handle = new Group()
  handle.add(tuft)
  const wind = new HairMotion(tuft)
  wind.enabled = true
  wind.step(0, handle)
  wind.gust(0.7)
  return {
    handle,
    tick(dt = 1 / 60, angle = 0) {
      handle.rotation.z = angle
      return wind.step(dt, handle)
    },
    dispose() { wind.dispose() }
  }
}
```

Call `tick` after posing the parent and before rendering. Keep stepping while it returns true or when the parent moves. Present the final frame even when it returns false.

## Lifetime and limits

- Use local metres and a normalized parent quaternion. Set `pivot` on the locks to the local center of rotation. The optional `guard` planes reduce bending near a protected region such as an ear. Leave static clearance when placing strands.
- `enabled = true` installs the vertex deformation on each distinct material. Prefer enabling before warmup. Keep exclusive ownership with one controller. A second controller cannot patch an active material.
- `gust(power)` restarts a pulse and enables motion for positive power. `breeze` is a continuous load when enabled. Both amplitudes are clamped to [0,1]. A positive breeze intentionally keeps motion active.
- `step(seconds, parent)` tracks the latest pose. A zero step tracks movement without advancing the springs. A long resume advances by at most 0.12 s, limiting midpoint gust integration to 15 substeps. Use `reset()` after teleporting to clear impulses and breeze while retaining the shader.
- Five vector modes are shared across the layers. Resting poses skip spring integration. The enabled shader still checks activity per vertex. It reuses packed geometry and static density, with no simulation texture or per-strand CPU update. This is a bounded first-order bend for short locks. It cannot resolve collisions between moving strands.
- `enabled = false` or `dispose()` restores the original shaders and removes motion uniforms. Changing the shader can trigger compilation. Keep the controller enabled through short pauses. Release the locks separately.

Run `node --test spec/hair-motion.test.mjs spec/locks.test.mjs`. Compare a pulse at 30, 60 and 120 Hz, stop the parent and check that motion settles with no new geometry uploads.
