# Drawing large astronomical scenes

Salt 2.3.0 contains reusable camera, volume and scheduling code. The documentary owns its survey selection, astronomical units, observing dates, narrative and artwork.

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

For a catalogue with more stars than one buffer should hold, use [StarField](star-field.md). It takes the eye in double precision, needs no split positions and loads the stars that a view needs.

## Volume and point rendering

* Call `sample` on the warped galaxy before `prepare`. Supply the full drawing buffer size in pixels. The volume pass can restrict its integration to the visible area and reuse an unchanged view. For a control run use the same scale, camera and inputs with the flags `reuse` and `crop` set to `false`. Compare the output before changing quality settings. See `reused`, `resting`, `marched` and `report()`.
* The illustrative `DeepField` backdrop pins depth in its vertex shader. Ordinary near and far clipping would lose distant light. The render callback checks only the four sides, with room for the largest sprite in the active viewport. Keep the built-in callbacks to retain this optimisation. Changing point positions requires `position.needsUpdate = true` and disables this early rejection.
* The `point-visibility` helper works conservatively. Its bounds must include the largest sprite. Disable rejection for uncertain bounds, an unsupported projection or an incomplete index. The geometry disposal event restores the previous callbacks.
* `point-triangles` draws a large static cloud as one triangle per point and never sends the blocks outside of the picture. Some drivers pay for each `gl_PointSize` point in a geometry stage, also for those that nobody sees. The Points keep their attributes, draw range, uniforms and callbacks, and `gl_VertexID` stays the row. The material belongs to these Points alone. An index, a `RawShaderMaterial` and attributes other than declared floats and vectors are refused with an error. Only the disc inside the square of a point is drawn, in the order of place. Use additive light or another blend mode without an order. `reach` below 1 leaves out the rim along three sides, for light that has faded there.
* Small sprites flicker while the camera pans, because one reading per pixel misses part of their light. [`steady-marks`](steady-marks.md) corrects the shaders of a point material or a thin line. For a whole catalogue take its `evenPoints`, before `point-triangles` where you use both.
* Use `sky-picker` for candidates under the pointer. The application still decides which visible observations can be selected. When symbols are larger than their points, pass a `rank` function that tests the drawn shape. It sees every centre that lies inside both the viewport and the pointer disc, and the limit applies to its order. For a symbol that reaches into the picture from a centre outside the viewport, set `margin` to the radius of the largest symbol. A selected point may represent a distant active nucleus with no measured host shape.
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

## Fly down to a surface

`createSurfaceApproach` from `saltkit-webgl/surface-approach` turns the zoom of a framed view into a distance from a body. Above `from` the application keeps its own framing. Below it the height above the surface shrinks by an even factor per step, down to 1.28 radii from the centre. The join is smooth and there is no state, so scrolling out retraces the way in.

```js
import { createSurfaceApproach, fadeNearCamera } from 'saltkit-webgl/surface-approach';

const way = createSurfaceApproach();
const near = { value: new Vector2(0, 1) };
fadeNearCamera(cloud.material, near); // once, before the first draw

way.set(star.radius, framedDistanceAt(way.from)); // each frame
if (zoom < way.from) camera.position.copy(star.position).addScaledVector(outward, way.distance(zoom));
yaw += drag * way.pace(zoom); // the ground passes at an even speed
way.fade(zoom, near.value);
camera.near = Math.min(camera.near, 0.3 * (way.distance(zoom) - star.radius));
```

Clamp the input at `way.closestZoom`. It depends on the body and on the framing, not on a table. State the radius along the current line for a flattened or stretched body. A third argument of `set` keeps the camera further out, for example while a disc covers the star. See-through materials lose opacity close to the camera and solid ones dissolve in a fixed grain. They are gone at 0.35 of the height, so the near plane at 0.3 never cuts one open. In the framed view the setting is neutral and the pixels stay as they were. The fade expects a perspective camera and normal or additive blending. A call with another setting links the material to that one instead, and a clone needs its own call.

## Still frames and delayed measurements

A static view can stop continuous rendering after it has settled. Use `createRestFrame(stage)` with a predicate that excludes flight, animation, pending uploads and visual transitions. A view key is optional. Include every visible input if you provide one. Call `wake()` when an external change invalidates the image. Keep the browser visibility and context restoration paths connected. A restored WebGL context needs fresh shader warm-up even if a previous preparation promise finished late.

Once the view rests, `StillImage` averages a few shifted frames into a [still image](lens.md#a-still-image-at-rest) before the Stage stops. A volume that gains samples of its own, such as the Milky Way with `temporal: true`, finishes first: keep `stage.continuous` true while `galaxy.refining` is true. Prepare the volume from the camera before the lens pass. Then it never sees the shift, and all frames of the still image reuse the finished volume.

`createGpuSampleCursor(stage.stats)` returns a reader for completed GPU measurements. Call `read()` once per frame for a frame-based controller. A zero result means there is no new duration. Do not treat it as a fast frame. Use `read(false)` when the sample belongs to an ineligible period. A timer reset or disjoint sample invalidates unread history. Without WebGL timer support, present CPU and frame timings separately.

The texture bank releases obsolete image decodes. Dispose each owner and any application-created resources when leaving the scene. The size of texture buffers is a budget estimate. The driver can allocate additional memory.

## Letting parts of a scene step back

`Recede` from `saltkit-webgl/recede` keeps the light of one group and dims all others where they are. Depth, blending and order stay the same, so a dimmed planet still hides the stars behind it. The groups are any values you choose except `null` and `undefined`, one per object that draws.

```js
import { Recede } from 'saltkit-webgl/recede';

const recede = new Recede({ floor: 0.1, seconds: 0.45 });
recede.assign([[planet, 'measured'], [rings, 'drawn'], [sky, 'measured']]);
stage.use((_, dt) => { if (recede.update(dt, stage.renderer)) stage.request(1); });

await recede.prepare(stage, { shouldYield: () => cameraMoves });
recede.setFocus('measured');  // then stage.request(1)
recede.setFocus(null);
```

Register the task after everything that changes a material or the visibility of an object. Until a group is chosen, and again once the last fade has ended, each material runs its own program, so a scene at rest looks and costs the same as without this module. An object whose second program is not linked yet keeps its light. `prepare` links the programs of the visible objects while the scene goes on. If the scene is drawn into a target of its own, as for a lens pass, it also draws each new one once into a single pixel beside the picture, because many drivers finish a program only then. This needs a moment without motion on the screen, since one large program can hold the next frame back. `isReady(renderer, 'measured')` tells when a fade to that group can include all others. The chosen group keeps its own programs, so a scene with one group alone needs no preparation. A chosen group with little light of its own, such as the sky behind a planet, would leave a nearly black picture. Set a higher `floor` before `setFocus` then. Groups that have already stepped back reach it within one fade. Call `prepare` again after a change of view and after a restored context. A context that comes back while `prepare` waits starts it anew. `release` ends it and brings all light back at once. A shader that changes while its object is dimmed links in the next frame, as it would without this module. A context lost during a focus brings all light back, and the focus returns once `prepare` has run. An object whose second program the driver refuses keeps its light, and nothing waits for it. Without a lens pass the tone curve runs inside each material, so the floor then scales the finished colour. A floor of 0.2 there looks like 0.1 with a lens pass. Raw GLSL 3 materials, node materials, materials with locked shader callbacks, the two darkening blend modes and shaders without a plain `void main()` never step back. `keepsLight(object, renderer)` tells once `isReady` is true. Such an object stays as bright as the chosen group, so do not let the picture claim that it belongs there. Light belongs to the material. One that two groups share follows the brighter group, so give each group a material of its own, and put all objects that share a material on the list. For a cloud that `attachPointTriangles` draws, list the Points or the mesh below them. For objects with `SmoothEdges`, list the objects and never the picture that it lays over them, or they dim twice. Materials that share only their uniforms, such as a globe and its rings, each keep a light of their own. Use `presence(group)` for light that is added later, such as the glare of a star in the lens pass.

## Reproducing the checks

Use a source checkout with its Three.js peer installed. The [installation guide](install.md) describes the generated entry points, declarations and metadata.

```sh
node --test tests/relative-eye.test.mjs tests/giant-pose.test.mjs tests/world-inverse.test.mjs tests/stellar-pose.test.mjs tests/lens-pose.test.mjs
node --test tests/prewarm.test.mjs tests/recede.test.mjs tests/gpu-samples.test.mjs tests/frame-queries.test.mjs
node --test tests/deep-field.test.mjs tests/scale-flight.test.mjs tests/shader-patch.test.mjs tests/image-bank.test.mjs
```

For a separate pixel comparison, install `esbuild` and `playwright-core` locally and run `node tools/check-deep-field.mjs` with Chrome installed. It compares a source beyond the far plane and partial discs at every edge with rejection disabled, then checks that the renderer skips a wholly invisible field.

With the same dependencies, `node tools/check-materials.mjs` draws a native, prepared, cached and interior Milky Way, local galaxies, cool and solar-type stars, black holes and a deep field in both presets. It checks shader linking, WebGL errors, non-empty images and the difference between packed and full colour.

The tests cover coordinate accuracy, matrix invalidation, resource lifetime and delayed measurements. Frame times depend on the scene, browser and device. Record the viewport, drawing buffer, renderer and sampling conditions for each browser comparison.
