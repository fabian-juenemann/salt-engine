# Procedural aircraft model

createAircraftModel builds an optional, articulated touring aircraft with a working cockpit, moving landing gear and a speed-dependent propeller.

## Show a parked museum aircraft

Use a partial pose for a static exhibit. The model also accepts a complete `Aircraft.sample()` result or the interpolated state from [FlightPilot](flight-pilot.md).

```js
import {Scene} from 'three'
import {createAircraftModel} from 'saltkit-webgl/aircraft-model'

export const gallery = new Scene()
const model = createAircraftModel({
  lean: true,
  livery: {paint: '#e7e1d3', stripe: '#086057', registration: 'EX-52'}
})
gallery.add(model.root)
model.update({y: 1.04, yaw: .42, propeller: .82})
export const dimensions = model.stats
export const leave = model.dispose
```

## Pose and materials

The centre of mass is the root. The aircraft spans 11 m. +Y is up, +Z forward and +X toward the left wing. Use a unit quaternion or YXZ Euler angles in radians. A supplied quaternion controls orientation. The instruments also read yaw, pitch and roll. Feed the complete pose to keep both views consistent. Wheel compression, spin, steering, six hinged surfaces, engine speed, propeller angle and optional `damage` in 0..1 drive the animation. Static parts sharing a rigid frame and material are packed together. The main wheels share geometry. At high RPM the blades transition to a translucent shutter.

`setCockpit(true)` shows the cabin panels and hides the pilot and close wheel geometry. The `cockpit` mount is already aligned for a Three.js camera. [FlightCamera](flight-camera.md) performs this switch when given the model. The `instruments` property exposes the mounted [flight instruments](flight-instruments.md).

Pass `light` to share the scene's Lighting or `environment` to supply a texture for internal lighting. Optional livery keys are `paint`, `stripe`, `accent`, `leather` and `display` as six-digit hex colours. `registration` accepts three to seven uppercase Latin letters, digits or hyphens. The model accepts `waypoints`, `runway`, `terrainHeight`, `seaLevel`, `routeMap` and `atlas` for the displays.

## Cost and checks

Construction creates the mesh data and textures. The renderer uploads them when used. `lean` reduces mesh subdivisions and map size. `stats` counts triangles, distinct geometry buffers, geometry bytes and materials. The default livery uses 47,358 triangles and 1,043,013 bytes of geometry in full mode, or 27,724 triangles and 646,453 bytes with `lean: true`. Registration length can change the number of characters. Texture memory, CPU staging data and render passes are separate. A viewer showing several aircraft can share the route map, symbols and lighting. `dispose()` detaches the root and releases model-owned resources. The caller retains borrowed lighting, textures and attachments.

Run `node --test spec/aircraft-model.test.mjs spec/flight-instruments.test.mjs` to check wheel contact, cockpit visibility, hinges, geometry limits and disposal.
