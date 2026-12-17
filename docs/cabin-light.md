# cabin-light

## Reuse the shared panel light in custom cabins

Append cabinLightGLSL once to a fragment header. Pass local position and unit normal, panel center and half size in metres to saltPanelLight. The display faces negative Z.

```js
import {cabinLightGLSL} from 'saltkit-webgl/cabin-light'
const options = {fragmentHeader:cabinLightGLSL}
const panel = 'saltPanelLight(localP, localN, vec3(0.,.84,.418), vec2(.1,.04))'
```

## Cost and checks

The specialized road, flight and race hooks depend on the locals from their respective materials. The two common GLSL helpers are independent.

Move a matte test surface toward and behind the panel. Verify falloff and a finite result directly on the panel plane.
