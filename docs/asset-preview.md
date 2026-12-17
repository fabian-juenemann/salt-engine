# Asset preview

Window a large catalog, replace one live actor within a memory budget and draw a lit inspection view only when it changes.

Import named helpers from `saltkit-webgl/asset-preview`. Importing it creates no viewer, renderer, event listeners or image requests. The shelf can run without WebGL.

## A floor-plan furniture picker

Assume `catalog` is an open `ModelCatalog` and `stage` is a dedicated `Stage` with `continuous:false`. This keeps the live chair independent of the catalog thumbnails.

```js
import { ModelPreview, previewDistance, previewPose } from 'saltkit-webgl/asset-preview'
import { Vector3 } from 'three'

const preview = stage.own(new ModelPreview(catalog))
async function inspect(key) {
  const actor = await preview.select(key)
  if (!actor || actor !== preview.actor) return
  stage.scene.add(actor.root)
  const bounds = actor.bounds()
  const center = bounds.getCenter(new Vector3())
  const size = bounds.getSize(new Vector3())
  const view = { azimuth: 0.6, elevation: 0.2, padding: 1.15 }
  const distance = previewDistance(size, stage.camera, view)
  previewPose(stage.camera, center, distance, view.azimuth, view.elevation)
  stage.request()
}
```

`select(key, actorOptions)` borrows the catalog and owns the lease and actor. A later selection supersedes queued work. Stale callers receive `null`. A decoder that ignores cancellation keeps a single waiter until it finishes. The newest choice then starts. The old actor remains on screen if both estimated payloads fit. A tight budget can require dropping it before loading. A failed replacement in that case leaves no actor. Watch `preview.entry`, `preview.memory` and `catalog.report()`. `release()` clears a reusable preview. `dispose()` closes it. Dispose the catalog after the preview.

## Shelf and camera

- `previewWindow(count,columns,pitch,height,scrollTop,{overscan,reveal})` returns row bounds `start` and `end`, the item range `[lo,hi)`, clamped `scrollTop` and total list height. `pitch` includes the gap. One extra row per side is the default. Use `reveal` for keyboard jumps.
- `new PreviewGrid(root,{make,key,update})` uses a relatively positioned root containing only absolutely positioned tiles. Call `render(items,{columns,pitch,height,scrollTop,cell,gap})` after filtering, scrolling or resizing. Set the root height from `total`. `cell` is the tile width. Give a stable unique key and a new array when items change. The default key is the index, so call `clear()` before changing item identities in an index-based list.
- `make(item,index)` creates one element. `update(node,item,near,index)` can attach an image only when near. Remove it when far. Keyboard focus can pin one extra tile. `mountAll:true` keeps small lists mounted while still reporting proximity. Call `clear()` on teardown and remove your own listeners and observers. [Windowing with overscan](https://web.dev/articles/virtualize-long-lists-react-window) bounds DOM work. [Image loading hints](https://developer.mozilla.org/en-US/docs/Web/API/HTMLImageElement/loading) are optional browser scheduling hints.
- `previewSize(w,h,{pixelRatio,maxDpr,pixels})` returns drawing-buffer dimensions with a default 2x and 2,400,000-pixel limit. Retain logical CSS sizes for picking. Skip `setSize` when dimensions match.
- `previewDistance` projects eight bounding corners for a centered perspective camera and includes zoom. Set near and far planes for the asset. Fit at selection or resize. `previewPose` uses radians, a Y-up axis and optional minimum camera height.
- `new PreviewOrbit([yaw,pitch,zoom,spread])` exposes `state`, `goal`, `aim` and `target`. Call `turn(dx,dy,low,high)` or set the goal and target. On a stage tick call `step(seconds,reducedMotion)`, apply the resulting state, then request the next frame only if it returns true. On a dedicated camera, `orbit.pose(camera,distance,minY)` skips matrix work if the orbit is unchanged. The optional fourth component eases an exploded view. `previewHit(hits,minOpacity)` takes sorted ray hits and skips hidden parents and low-opacity material groups. The default threshold is 0.15.

## Opt-in lighting

`previewShadows(renderer,key,{size,frame,normalBias,bias,radius})` sets manual PCF shadow updates for the entire dedicated renderer and returns the directional shadow. The optional frame is `[left,right,bottom,top,near,far]`. Mark `renderer.shadowMap.needsUpdate=true` when casters or lights change and after context restoration. Dispose the returned shadow with the studio.

`studioEnvironment(renderer,scene,{size,blur,intensity,rotation})` filters a room once per renderer, face size and blur value. Three r187 has a 256-pixel face minimum. Request powers of two up to 1024. The [filtered radiance target](https://threejs.org/docs/pages/PMREMGenerator.html) costs GPU memory and a generation pass, with no ongoing capture. Use one handle per scene. Call `refresh()` once per shared target after context restoration. The last `dispose()` frees it. The scene's earlier environment is restored if the preview still owns that slot.

`lampSpill(48)` shares a small RGBA texture and a quad. `make(width,height,color,opacity)` adds one depth-tested additive mesh per emitter for you to position. Disposing the fixture detaches all its quads. Follow [Three's resource ownership guidance](https://threejs.org/manual/en/how-to-dispose-of-objects.html) for the other scene resources.

## Checks

Run `node --test spec/asset-preview.test.mjs`. Inspect the first and last shelf rows, keyboard focus, a failed selection and rapid replacements while monitoring the catalog reservation peak. Compare a static view against a spinning one. Only the latter should keep requesting frames.
