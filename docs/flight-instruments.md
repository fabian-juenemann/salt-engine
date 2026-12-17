# Flight instruments

Create an attitude display, navigation chart and tachometer that share one mesh and update from a flight pose without redrawing textures.

## Build a remote observation console

The console below works in a control room without loading the aircraft. Add the returned group to any Three.js scene.

```js
import {Group} from 'three'
import {createFlightInstruments} from 'saltkit-webgl/flight-instruments'

export const consoleRoot = new Group()
const display = createFlightInstruments({
  waypoints: [{x: 0, z: 0}, {x: 2000, z: -900}],
  terrainHeight: (x, z) => 80 + 120 * Math.sin(x * .002) * Math.cos(z * .003)
})
display.screen(null, 'primary', -.52)
display.screen(null, 'chart', .52)
display.screen(null, 'tach', 1.28, 0, 0, .38, .38)
display.mount(consoleRoot)
display.update({x: 210, z: -140, y: 670, airspeed: 45, yaw: .45, rpm: 2000})

export const showPose = display.update
export const release = display.dispose
```

## Reuse the map and glyphs

`createFlightMap({waypoints, runway, terrainHeight, seaLevel, lean})` bakes a north-up [DataTexture](https://threejs.org/docs/pages/DataTexture.html) in world metres. +Z is south. The returned `cx, cz` are the world centre and `dx, dz` are the span. Terrain is sampled once per texel at construction. Set `seaLevel` to the water elevation in metres if it differs from zero. The shader updates the marker from uniforms. For several consoles, pass one result as `routeMap` and one `instrumentAtlas()` from `saltkit-webgl/instruments` as `atlas`. Borrowed textures remain yours. Dispose the map through `routeMap.map.dispose()` and the atlas through `atlas.dispose()` after the last user.

`screen(frame, kind, x, y, z, width, height)` appends a panel. A null frame uses XY. Pass a function from panel coordinates to a local point for another orientation. Choose `primary`, `chart` or `tach`. Call `mount(parent)` once after adding the screens. `update(pose)` writes four vector uniforms. `dispose()` removes the mesh and releases its geometry, material and internally created textures. The `accent` option accepts a Three.js colour.

## Low-rate HUD

`new FlightReadout(interval)` updates numerical fields every 0.068 seconds by default. Call `update(pose, dt, paused, now)` with dt in seconds and optional monotonic time in milliseconds. Use its boolean result to skip unchanged DOM writes. Read a non-null `fps` independently on every sample. `invalidate()` forces the next update. `reset()` clears the meter. Values include speed in knots, altitude in feet, climb in feet per minute, heading in degrees and throttle and flaps in percent. `warning` is empty, `stall` or `terrain`. `flightHeading(pose)` also works independently.

## Cost and checks

The route texture is 152 × 96 pixels, or 112 × 70 in lean mode. The shared monochrome atlas is 192 × 192 pixels. Both have mipmaps. Before mipmaps the route and symbols together occupy 95,232 bytes in full mode or 68,224 bytes in lean mode. Bundlers can retain only `FlightReadout` or `flightHeading` for a numerical display without the 3D panel code. Rebuild the map when the terrain or route changes. A moving marker outside the bounds stays near the chart edge. Test shared ownership, map reuse and HUD cadence with `node --test spec/flight-instruments.test.mjs`.
