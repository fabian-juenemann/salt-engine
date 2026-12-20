# Drawing large astronomical scenes

Salt 2.2.0 contains reusable camera, volume and scheduling code. The documentary owns its survey selection, astronomical units, observing dates, narrative and artwork.

## Keep the camera precise

A camera hundreds of scene units from the origin may be less than a millionth of a unit from the centre of a galaxy. Rounding the position to a single precision vector can move the observer to the opposite side of the source. Keep the CPU position in JavaScript numbers. Split a second representation into two uniforms for the point shader.

```js
import { Vector3 } from 'three';
import { setRelativeEye } from 'saltkit-webgl/relative-eye';

const high = new Vector3();
const low = new Vector3();

function move(camera, x, y, z) {
  setRelativeEye(camera, high, low, x, y, z);
  camera.updateMatrixWorld();
}
```

Use these vectors as the values of the matching uniforms. Split each point in the same frame at load time. In the vertex shader subtract the high and low parts separately and apply only the rotation of the view matrix. Applying its translation a second time would displace the stars.

```glsl
vec3 relative = (aPosHi - uCamHi) + (aPosLo - uCamLo);
vec3 eye = mat3(viewMatrix) * relative;
gl_Position = projectionMatrix * vec4(eye, 1.0);
```

Use a common frame for the input position and points. A transformed parent changes that frame. Keep the unsplit camera for nearby meshes, ray casting and the CPU picking calculations. The unit test covers a subpixel projection, invalid coordinates and accidental reuse of the camera vector as a shader uniform.

## Volume and point rendering

* Call `sample` on the warped galaxy before `prepare`. Supply the full drawing buffer size in pixels. The volume pass can restrict its integration to the visible area and reuse an unchanged view. For a control run use the same scale, camera and inputs with the final two flags set to `false`. Compare the output before changing quality settings. See `reused`, `resting`, `marched` and `report()`.
* The illustrative `DeepField` backdrop pins depth in its vertex shader. Ordinary near and far clipping would lose distant light. The render callback checks only the four sides, with room for the largest sprite in the active viewport. Keep the built-in callbacks to retain this optimisation. Changing point positions requires `position.needsUpdate = true` and disables this early rejection.
* The `point-visibility` helper works conservatively. Its bounds must include the largest sprite. Disable rejection for uncertain bounds, an unsupported projection or an incomplete index. The geometry disposal event restores the previous callbacks.
* Use `sky-picker` for candidates under the pointer. The application still decides which visible observations can be selected. A selected point may represent a distant active nucleus with no measured host shape.
* The `Giant.sample` camera argument also accepts a shared world-space eye vector. Read it once after the last camera movement in a frame. Each body still performs its own local transformation. Galaxy and planet inverses are reused only while the whole world matrix is unchanged.
* The shared stellar pose code preserves customised getters and parent transformations. The lens pass can take position and rotation from one updated camera. A frame without glare sources still clears the previous selection.

## Flying across scales

Import `ScaleFlight` and `scaleFlightDistance` from `saltkit-webgl/scale-track`. Give the camera a fixed ray from its starting point through the destination. Keep the signed distance along that ray. A negative distance places the camera beyond the centre.

```js
import { ScaleFlight, scaleFlightDistance } from 'saltkit-webgl/scale-track';

const profile = new ScaleFlight();
let distance = 35;
const radius = 0.02;
distance = scaleFlightDistance(distance, radius, -0.96);
const speed = profile.sample(Math.abs(distance), radius, 1 / 60, 1, false);
```

For gestures, accumulate fractional input. Equal and opposite changes retrace the same path. A linear section through the centre joins a logarithmic outer track, with finer movement near the surface. Use `scaleFlightStep` when you only need a displacement for a freely moving camera. No per-event interpolation loop is required.

For a through flight, an optional fourth argument to `scaleFlightDistance` sets the distance past the centre where the exit becomes linear. Choose a finite scene distance at least as large as the radius. Keep it constant for the entire return journey. The speed at the join is continuous. This limits the displacement per gesture in a sparse field without changing the approach.

For keys, sample once per frame. Pass the absolute distance, working radius, seconds since the last frame, seconds held and whether the camera is moving away. Use `Math.max(speed.floor, Math.min(speed.coast, wanted))` as the base speed before applying your scene cap and input gain. Cap the damped velocity at `speed.limit`. The two blend factors `outer` and `cruise` allow a long approach to ignore irrelevant foreground geometry. Reset the bearing when the user turns or strafes.

## Still frames and delayed measurements

A static view can stop continuous rendering after it has settled. Use `createRestFrame(stage)` with a predicate that excludes flight, animation, pending uploads and visual transitions. A view key is optional. Include every visible input if you provide one. Call `wake()` when an external change invalidates the image. Keep the browser visibility and context restoration paths connected. A restored WebGL context needs fresh shader warm-up even if a previous preparation promise finished late.

`createGpuSampleCursor(stage.stats)` returns a reader for completed GPU measurements. Call `read()` once per frame for a frame-based controller. A zero result means there is no new duration. Do not treat it as a fast frame. Use `read(false)` when the sample belongs to an ineligible period. A timer reset or disjoint sample invalidates unread history. Without WebGL timer support, present CPU and frame timings separately.

The texture bank releases obsolete image decodes. Dispose each owner and any application-created resources when leaving the scene. The size of texture buffers is a budget estimate. The driver can allocate additional memory.

## Reproducing the checks

Use a source checkout with its Three.js peer installed. The [installation guide](install.md) describes the generated entry points, declarations and metadata.

```sh
node --test tests/relative-eye.test.mjs tests/giant-pose.test.mjs tests/world-inverse.test.mjs tests/stellar-pose.test.mjs tests/lens-pose.test.mjs
node --test tests/prewarm.test.mjs tests/gpu-samples.test.mjs tests/frame-queries.test.mjs
node --test tests/deep-field.test.mjs tests/scale-flight.test.mjs tests/shader-patch.test.mjs tests/image-bank.test.mjs
```

For a separate pixel comparison, install `esbuild` and `playwright-core` locally and run `node tools/check-deep-field.mjs` with Chrome installed. It compares a source beyond the far plane and partial discs at every edge with rejection disabled, then checks that the renderer skips a wholly invisible field.

With the same dependencies, `node tools/check-materials.mjs` draws a native, prepared, cached and interior Milky Way, local galaxies, cool and solar-type stars, black holes and a deep field in both presets. It checks shader linking, WebGL errors, non-empty images and the difference between packed and full colour.

The tests cover coordinate accuracy, matrix invalidation, resource lifetime and delayed measurements. Frame times depend on the scene, browser and device. Record the viewport, drawing buffer, renderer and sampling conditions for each browser comparison.
