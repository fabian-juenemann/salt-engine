# experience-page

## Load one interactive view on demand

Mount after selection, await the page, inspect controls, then dispose the iframe before switching scenes.

```js
import {mountExperience} from 'saltkit-webgl/experience-page'
const view = mountExperience(host, 'quay', {base:'/lab/',params:{view:'cockpit',car:0}})
await view.ready
console.log(view.controls())
const leave = () => view.dispose()
```

`press(key)` clicks a visible button or checkbox. `set(key, value)` sets a visible range, numeric input, checkbox or selector and dispatches input and change events. Re-read controls after mode changes. Abort with an AbortSignal or call dispose. Only trusted same-origin content can be embedded.

## Cost and checks

Requires the optional lab on the same origin. Ready signals document load. Some controls depend on later media decoding. Sound still needs a user gesture.

After leave(), verify the frame is detached, controls() is empty and no further scene frames are submitted.
